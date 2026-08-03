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
    ["semantic_priority_score", "REAL NOT NULL DEFAULT 0"],
    ["market_opportunity_score", "REAL"],
    ["competitor_validation_score", "REAL"],
    ["market_data_coverage", "REAL NOT NULL DEFAULT 0"],
    ["latest_market_snapshot_id", "INTEGER"],
    ["score_version", "TEXT NOT NULL DEFAULT ''"],
    ["score_updated_at", "TEXT NOT NULL DEFAULT ''"],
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

    CREATE TABLE IF NOT EXISTS keyword_classification_run_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL,
      batch_index INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      keyword_ids_json TEXT NOT NULL DEFAULT '[]',
      total_count INTEGER NOT NULL DEFAULT 0,
      processed_count INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      request_count INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      request_ids_json TEXT NOT NULL DEFAULT '[]',
      failed_keyword_ids_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL DEFAULT '',
      completed_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(run_id) REFERENCES keyword_classification_runs(id),
      UNIQUE(run_id, batch_index)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_classification_run_batches_run
      ON keyword_classification_run_batches(run_id, batch_index);

    CREATE TABLE IF NOT EXISTS keyword_import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      source TEXT NOT NULL,
      report_type TEXT NOT NULL,
      marketplace TEXT NOT NULL,
      source_asin TEXT NOT NULL DEFAULT '',
      period_type TEXT NOT NULL DEFAULT 'rolling_30d',
      period_start TEXT NOT NULL DEFAULT '',
      period_end TEXT NOT NULL DEFAULT '',
      captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      original_filename TEXT NOT NULL DEFAULT '',
      selected_sheet TEXT NOT NULL DEFAULT '',
      file_sha256 TEXT NOT NULL,
      file_key TEXT NOT NULL DEFAULT '',
      import_mode TEXT NOT NULL DEFAULT 'update',
      status TEXT NOT NULL DEFAULT 'pending',
      total_rows INTEGER NOT NULL DEFAULT 0,
      valid_rows INTEGER NOT NULL DEFAULT 0,
      created_keywords INTEGER NOT NULL DEFAULT 0,
      updated_keywords INTEGER NOT NULL DEFAULT 0,
      market_snapshots INTEGER NOT NULL DEFAULT 0,
      asin_snapshots INTEGER NOT NULL DEFAULT 0,
      skipped_rows INTEGER NOT NULL DEFAULT 0,
      failed_rows INTEGER NOT NULL DEFAULT 0,
      warning_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT NOT NULL DEFAULT '',
      FOREIGN KEY(product_id) REFERENCES products(id)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_import_batches_product
      ON keyword_import_batches(product_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_keyword_import_batches_file
      ON keyword_import_batches(product_id, file_key);

    CREATE TABLE IF NOT EXISTS keyword_import_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      row_number INTEGER NOT NULL,
      keyword_id INTEGER,
      raw_keyword TEXT NOT NULL DEFAULT '',
      normalized_keyword TEXT NOT NULL DEFAULT '',
      source_translation_zh TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      warning_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT NOT NULL DEFAULT '',
      raw_row_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(batch_id) REFERENCES keyword_import_batches(id),
      FOREIGN KEY(product_id) REFERENCES products(id),
      FOREIGN KEY(keyword_id) REFERENCES keywords(id)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_import_rows_batch
      ON keyword_import_rows(batch_id, row_number);

    CREATE TABLE IF NOT EXISTS keyword_market_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      batch_id INTEGER NOT NULL,
      marketplace TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'seller_sprite',
      period_type TEXT NOT NULL DEFAULT 'rolling_30d',
      period_start TEXT NOT NULL DEFAULT '',
      period_end TEXT NOT NULL DEFAULT '',
      captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      source_translation_zh TEXT NOT NULL DEFAULT '',
      aba_weekly_rank INTEGER,
      monthly_search_volume INTEGER,
      monthly_purchase_count INTEGER,
      search_to_purchase_rate REAL,
      monthly_impressions INTEGER,
      monthly_clicks INTEGER,
      market_ctr REAL,
      spr_8d INTEGER,
      title_density INTEGER,
      product_count INTEGER,
      demand_supply_ratio REAL,
      advertising_competitor_count_7d INTEGER,
      top3_click_share REAL,
      top3_conversion_share REAL,
      ppc_phrase_bid REAL,
      ppc_bid_min REAL,
      ppc_bid_max REAL,
      top10_asins_json TEXT NOT NULL DEFAULT '[]',
      data_coverage REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(keyword_id) REFERENCES keywords(id),
      FOREIGN KEY(product_id) REFERENCES products(id),
      FOREIGN KEY(batch_id) REFERENCES keyword_import_batches(id)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_market_latest
      ON keyword_market_snapshots(keyword_id, period_end DESC, captured_at DESC);
    CREATE INDEX IF NOT EXISTS idx_keyword_market_product_period
      ON keyword_market_snapshots(product_id, marketplace, period_end DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_keyword_market_period_unique
      ON keyword_market_snapshots(keyword_id, source, marketplace, period_end);

    CREATE TABLE IF NOT EXISTS keyword_asin_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      batch_id INTEGER NOT NULL,
      marketplace TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'seller_sprite',
      source_asin TEXT NOT NULL,
      period_type TEXT NOT NULL DEFAULT 'rolling_30d',
      period_start TEXT NOT NULL DEFAULT '',
      period_end TEXT NOT NULL DEFAULT '',
      captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      asin_traffic_share REAL,
      asin_estimated_weekly_exposure INTEGER,
      asin_keyword_type TEXT NOT NULL DEFAULT '',
      asin_conversion_effect_raw TEXT NOT NULL DEFAULT '',
      asin_traffic_channels_json TEXT NOT NULL DEFAULT '[]',
      asin_organic_traffic_share REAL,
      asin_ad_traffic_share REAL,
      asin_organic_rank INTEGER,
      asin_organic_rank_status TEXT NOT NULL DEFAULT 'unknown',
      asin_organic_rank_page TEXT NOT NULL DEFAULT '',
      asin_organic_rank_updated_raw TEXT NOT NULL DEFAULT '',
      asin_ad_rank INTEGER,
      asin_ad_rank_status TEXT NOT NULL DEFAULT 'unknown',
      asin_ad_rank_page TEXT NOT NULL DEFAULT '',
      asin_ad_rank_updated_raw TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(keyword_id) REFERENCES keywords(id),
      FOREIGN KEY(product_id) REFERENCES products(id),
      FOREIGN KEY(batch_id) REFERENCES keyword_import_batches(id)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_asin_latest
      ON keyword_asin_snapshots(keyword_id, source_asin, period_end DESC, captured_at DESC);
    CREATE INDEX IF NOT EXISTS idx_keyword_asin_product
      ON keyword_asin_snapshots(product_id, source_asin, period_end DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_keyword_asin_period_unique
      ON keyword_asin_snapshots(keyword_id, source_asin, source, period_end);

    CREATE TABLE IF NOT EXISTS keyword_decision_explanations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL, keyword_id INTEGER NOT NULL,
      analysis_type TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '', semantic_reason TEXT NOT NULL DEFAULT '', market_reason TEXT NOT NULL DEFAULT '', competitor_reason TEXT NOT NULL DEFAULT '', risk_note TEXT NOT NULL DEFAULT '',
      mismatch_type TEXT NOT NULL DEFAULT '', actual_search_intent TEXT NOT NULL DEFAULT '', negative_match_recommendation TEXT NOT NULL DEFAULT '', false_negative_risk TEXT NOT NULL DEFAULT '',
      recommended_usage TEXT NOT NULL DEFAULT '', recommended_action TEXT NOT NULL DEFAULT '', confidence REAL NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '', prompt_version TEXT NOT NULL DEFAULT '', input_hash TEXT NOT NULL DEFAULT '', input_snapshot_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'current', generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(keyword_id) REFERENCES keywords(id)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_decision_explanations_product ON keyword_decision_explanations(product_id, analysis_type, status);
    CREATE INDEX IF NOT EXISTS idx_keyword_decision_explanations_keyword ON keyword_decision_explanations(keyword_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_keyword_decision_explanations_current ON keyword_decision_explanations(keyword_id, analysis_type) WHERE status = 'current';

    CREATE TABLE IF NOT EXISTS keyword_explanation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', total_count INTEGER NOT NULL DEFAULT 0, processed_count INTEGER NOT NULL DEFAULT 0, success_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0, skipped_count INTEGER NOT NULL DEFAULT 0,
      total_batches INTEGER NOT NULL DEFAULT 0, completed_batches INTEGER NOT NULL DEFAULT 0, current_batch INTEGER NOT NULL DEFAULT 0,
      priority_count INTEGER NOT NULL DEFAULT 0, negative_count INTEGER NOT NULL DEFAULT 0, conflict_count INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', prompt_version TEXT NOT NULL DEFAULT '', request_count INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, request_ids_json TEXT NOT NULL DEFAULT '[]', error_message TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL DEFAULT '', completed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id)
    );
    CREATE TABLE IF NOT EXISTS keyword_explanation_run_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, batch_index INTEGER NOT NULL, keyword_ids_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'pending', total_count INTEGER NOT NULL DEFAULT 0, processed_count INTEGER NOT NULL DEFAULT 0, success_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0, skipped_count INTEGER NOT NULL DEFAULT 0, request_count INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, request_ids_json TEXT NOT NULL DEFAULT '[]', failed_keyword_ids_json TEXT NOT NULL DEFAULT '[]', error_message TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL DEFAULT '', completed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(run_id) REFERENCES keyword_explanation_runs(id), UNIQUE(run_id, batch_index)
    );
    CREATE INDEX IF NOT EXISTS idx_keyword_explanation_runs_product ON keyword_explanation_runs(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_keyword_explanation_batches_run ON keyword_explanation_run_batches(run_id, batch_index);
  `);

  [
    ["provider", "TEXT NOT NULL DEFAULT 'mock'"], ["request_count", "INTEGER NOT NULL DEFAULT 0"],
    ["input_tokens", "INTEGER NOT NULL DEFAULT 0"], ["output_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["total_tokens", "INTEGER NOT NULL DEFAULT 0"], ["request_ids_json", "TEXT NOT NULL DEFAULT '[]'"],
  ].forEach(([column, definition]) => ensureColumn(db, "keyword_classification_runs", column, definition));
  ensureColumn(db, "keyword_classification_run_batches", "failed_keyword_ids_json", "TEXT NOT NULL DEFAULT '[]'");
  [
    ["processed_count", "INTEGER NOT NULL DEFAULT 0"], ["skipped_count", "INTEGER NOT NULL DEFAULT 0"],
    ["total_batches", "INTEGER NOT NULL DEFAULT 0"], ["completed_batches", "INTEGER NOT NULL DEFAULT 0"],
    ["current_batch", "INTEGER NOT NULL DEFAULT 0"], ["task_type", "TEXT NOT NULL DEFAULT 'single'"],
    ["cancel_requested", "INTEGER NOT NULL DEFAULT 0"],
  ].forEach(([column, definition]) => ensureColumn(db, "keyword_classification_runs", column, definition));
  [
    ["provider", "TEXT NOT NULL DEFAULT 'mock'"], ["request_id", "TEXT NOT NULL DEFAULT ''"],
    ["input_tokens", "INTEGER NOT NULL DEFAULT 0"], ["output_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["total_tokens", "INTEGER NOT NULL DEFAULT 0"], ["context_version", "INTEGER NOT NULL DEFAULT 0"],
    ["ai_translation_zh", "TEXT NOT NULL DEFAULT ''"],
    ["ai_market_note", "TEXT NOT NULL DEFAULT ''"],
  ].forEach(([column, definition]) => ensureColumn(db, "keyword_classifications", column, definition));
  ensureColumn(db, "keyword_import_batches", "file_key", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "keyword_explanation_run_batches", "target_types_json", "TEXT NOT NULL DEFAULT '{}'");
  db.prepare("UPDATE keyword_import_batches SET file_key = file_sha256 WHERE file_key = ''").run();
  db.exec("DROP INDEX IF EXISTS idx_keyword_import_batches_file; CREATE UNIQUE INDEX IF NOT EXISTS idx_keyword_import_batches_file ON keyword_import_batches(product_id, file_key);");

  const rows = db.prepare("SELECT id, keyword, created_at, normalized_keyword, token_count, updated_at FROM keywords").all();
  const update = db.prepare("UPDATE keywords SET normalized_keyword = ?, token_count = ?, updated_at = ? WHERE id = ?");
  transaction(db, () => rows.forEach((row) => update.run(normalizeKeyword(row.keyword), tokenCount(row.keyword), row.updated_at || row.created_at || "", row.id)));

  db.prepare(`UPDATE keywords SET
    semantic_priority_score = research_priority_score,
    market_data_coverage = 0,
    score_version = 'kw-priority-v1-legacy',
    score_updated_at = COALESCE(NULLIF(updated_at, ''), NULLIF(created_at, ''), '')
    WHERE score_version = ''`).run();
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
