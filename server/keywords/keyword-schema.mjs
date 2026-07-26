import { normalizeKeyword, tokenCount } from "./keyword-service.mjs";

function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function transaction(db, callback) {
  db.exec("BEGIN");
  try { const result = callback(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

export function runKeywordMigrations(db) {
  [
    ["normalized_keyword", "TEXT NOT NULL DEFAULT ''"],
    ["token_count", "INTEGER NOT NULL DEFAULT 0"],
    ["search_volume_tier", "TEXT NOT NULL DEFAULT 'unknown'"],
    ["research_priority_score", "REAL NOT NULL DEFAULT 0"],
    ["performance_status", "TEXT NOT NULL DEFAULT 'not_tested'"],
    ["last_classified_at", "TEXT NOT NULL DEFAULT ''"],
    ["updated_at", "TEXT NOT NULL DEFAULT ''"],
  ].forEach(([column, definition]) => ensureColumn(db, "keywords", column, definition));

  db.exec(`
    CREATE TABLE IF NOT EXISTS product_keyword_contexts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL UNIQUE,
      standard_name TEXT NOT NULL DEFAULT '', product_form TEXT NOT NULL DEFAULT '',
      materials_json TEXT NOT NULL DEFAULT '[]', colors_json TEXT NOT NULL DEFAULT '[]', structures_json TEXT NOT NULL DEFAULT '[]',
      compatible_objects_json TEXT NOT NULL DEFAULT '[]', compatible_specs_json TEXT NOT NULL DEFAULT '[]',
      target_audiences_json TEXT NOT NULL DEFAULT '[]', use_scenarios_json TEXT NOT NULL DEFAULT '[]',
      core_functions_json TEXT NOT NULL DEFAULT '[]', unsupported_functions_json TEXT NOT NULL DEFAULT '[]',
      irrelevant_objects_json TEXT NOT NULL DEFAULT '[]', conditional_objects_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '', context_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id)
    );
    CREATE TABLE IF NOT EXISTS keyword_classification_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL,
      taxonomy_version TEXT NOT NULL, prompt_version TEXT NOT NULL, model TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', total_count INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0,
      input_snapshot_json TEXT NOT NULL DEFAULT '{}', error_message TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, completed_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id)
    );
    CREATE TABLE IF NOT EXISTS keyword_classifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword_id INTEGER NOT NULL, run_id INTEGER,
      taxonomy_version TEXT NOT NULL, prompt_version TEXT NOT NULL, model TEXT NOT NULL,
      ai_primary_category TEXT NOT NULL, ai_subcategories_json TEXT NOT NULL DEFAULT '[]',
      ai_relevance_level INTEGER NOT NULL, ai_purchase_intent_level INTEGER NOT NULL,
      ai_product_fit TEXT NOT NULL, ai_ad_role TEXT NOT NULL, ai_negative_level TEXT NOT NULL,
      ai_roots_json TEXT NOT NULL DEFAULT '[]', ai_confidence REAL NOT NULL DEFAULT 0,
      ai_reason TEXT NOT NULL DEFAULT '', ai_translation_zh TEXT NOT NULL DEFAULT '', ai_review_required INTEGER NOT NULL DEFAULT 1,
      final_primary_category TEXT, final_subcategories_json TEXT, final_relevance_level INTEGER,
      final_purchase_intent_level INTEGER, final_product_fit TEXT, final_ad_role TEXT, final_negative_level TEXT,
      review_status TEXT NOT NULL DEFAULT 'pending_review', manual_override INTEGER NOT NULL DEFAULT 0,
      reviewer TEXT NOT NULL DEFAULT '', review_note TEXT NOT NULL DEFAULT '', reviewed_at TEXT NOT NULL DEFAULT '',
      input_snapshot_json TEXT NOT NULL DEFAULT '{}', is_current INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(keyword_id) REFERENCES keywords(id),
      FOREIGN KEY(run_id) REFERENCES keyword_classification_runs(id)
    );
    CREATE INDEX IF NOT EXISTS idx_keywords_product_normalized ON keywords(product_id, normalized_keyword);
    CREATE INDEX IF NOT EXISTS idx_keyword_contexts_product ON product_keyword_contexts(product_id);
    CREATE INDEX IF NOT EXISTS idx_keyword_runs_product_started ON keyword_classification_runs(product_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_keyword_classifications_product_review ON keyword_classifications(product_id, review_status, is_current);
    CREATE INDEX IF NOT EXISTS idx_keyword_classifications_run ON keyword_classifications(run_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_keyword_classifications_current ON keyword_classifications(keyword_id) WHERE is_current = 1;
  `);

  [
    ["provider", "TEXT NOT NULL DEFAULT 'mock'"], ["request_count", "INTEGER NOT NULL DEFAULT 0"],
    ["input_tokens", "INTEGER NOT NULL DEFAULT 0"], ["output_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["total_tokens", "INTEGER NOT NULL DEFAULT 0"], ["request_ids_json", "TEXT NOT NULL DEFAULT '[]'"],
  ].forEach(([column, definition]) => ensureColumn(db, "keyword_classification_runs", column, definition));
  [
    ["provider", "TEXT NOT NULL DEFAULT 'mock'"], ["request_id", "TEXT NOT NULL DEFAULT ''"],
    ["input_tokens", "INTEGER NOT NULL DEFAULT 0"], ["output_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["total_tokens", "INTEGER NOT NULL DEFAULT 0"], ["context_version", "INTEGER NOT NULL DEFAULT 0"],
    ["ai_translation_zh", "TEXT NOT NULL DEFAULT ''"],
  ].forEach(([column, definition]) => ensureColumn(db, "keyword_classifications", column, definition));

  const rows = db.prepare("SELECT id, keyword, created_at, normalized_keyword, token_count, updated_at FROM keywords").all();
  const update = db.prepare("UPDATE keywords SET normalized_keyword = ?, token_count = ?, updated_at = ? WHERE id = ?");
  transaction(db, () => rows.forEach((row) => update.run(normalizeKeyword(row.keyword), tokenCount(row.keyword), row.updated_at || row.created_at || "", row.id)));
}

export function getKeywordDuplicatePreview(db) {
  const groups = new Map();
  db.prepare("SELECT id, product_id, marketplace, keyword FROM keywords ORDER BY id").all().forEach((row) => {
    const key = `${row.product_id}|${row.marketplace}|${normalizeKeyword(row.keyword)}`;
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  });
  return [...groups.values()].filter((group) => group.length > 1).map((group) => ({
    productId: group[0].product_id, marketplace: group[0].marketplace,
    normalizedKeyword: normalizeKeyword(group[0].keyword), keywordIds: group.map((row) => row.id),
  }));
}
