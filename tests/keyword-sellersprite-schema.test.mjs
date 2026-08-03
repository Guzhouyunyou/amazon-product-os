import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

function indexInfo(db, table) {
  return db.prepare(`PRAGMA index_list(${table})`).all();
}

function foreignKeyTables(db, table) {
  return db.prepare(`PRAGMA foreign_key_list(${table})`).all().map((row) => row.table).sort();
}

test("SellerSprite keyword data model migrates idempotently without changing legacy records", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE products (id INTEGER PRIMARY KEY); CREATE TABLE keywords (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, research_priority_score REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO products (id) VALUES (1)").run();
  db.prepare("INSERT INTO keywords (id, product_id, keyword, marketplace, research_priority_score) VALUES (?, ?, ?, ?, ?)").run(11, 1, "card display stand", "美国站", 83);

  runKeywordMigrations(db);
  const beforeSecondMigration = db.prepare("SELECT id, keyword, research_priority_score, semantic_priority_score, score_version, market_opportunity_score, competitor_validation_score, market_data_coverage FROM keywords WHERE id = 11").get();
  runKeywordMigrations(db);

  assert.deepEqual(
    db.prepare("SELECT id, keyword, research_priority_score, semantic_priority_score, score_version, market_opportunity_score, competitor_validation_score, market_data_coverage FROM keywords WHERE id = 11").get(),
    beforeSecondMigration,
  );
  assert.equal(beforeSecondMigration.semantic_priority_score, 83);
  assert.equal(beforeSecondMigration.score_version, "kw-priority-v1-legacy");
  assert.equal(beforeSecondMigration.market_opportunity_score, null);
  assert.equal(beforeSecondMigration.competitor_validation_score, null);
  assert.equal(beforeSecondMigration.market_data_coverage, 0);

  const keywordColumns = columnNames(db, "keywords");
  ["semantic_priority_score", "market_opportunity_score", "competitor_validation_score", "market_data_coverage", "latest_market_snapshot_id", "score_version", "score_updated_at"].forEach((column) => assert.ok(keywordColumns.includes(column)));
  ["monthly_search_volume", "asin_organic_rank", "top10_asins_json"].forEach((column) => assert.equal(keywordColumns.includes(column), false));
  assert.ok(columnNames(db, "keyword_classifications").includes("ai_market_note"));

  ["keyword_import_batches", "keyword_import_rows", "keyword_market_snapshots", "keyword_asin_snapshots"].forEach((table) => assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)));
  assert.deepEqual(foreignKeyTables(db, "keyword_import_batches"), ["products"]);
  assert.deepEqual(foreignKeyTables(db, "keyword_market_snapshots"), ["keyword_import_batches", "keywords", "products"].sort());
  assert.deepEqual(foreignKeyTables(db, "keyword_asin_snapshots"), ["keyword_import_batches", "keywords", "products"].sort());
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('keyword_import_batches', 'keyword_import_rows', 'keyword_market_snapshots', 'keyword_asin_snapshots')").get().count, 4);
  db.close();
});

test("SellerSprite batch and snapshots enforce the specified unique keys while preserving multi-ASIN history", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE products (id INTEGER PRIMARY KEY); CREATE TABLE keywords (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, research_priority_score REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO products (id) VALUES (1)").run();
  db.prepare("INSERT INTO keywords (id, product_id, keyword, marketplace) VALUES (?, ?, ?, ?)").run(1, 1, "card display stand", "美国站");
  runKeywordMigrations(db);

  const insertBatch = db.prepare("INSERT INTO keyword_import_batches (product_id, source, report_type, marketplace, file_sha256, file_key) VALUES (?, ?, ?, ?, ?, ?)");
  const batchId = Number(insertBatch.run(1, "seller_sprite", "reverse_asin", "美国站", "hash-1", "hash-1").lastInsertRowid);
  assert.throws(() => insertBatch.run(1, "seller_sprite", "reverse_asin", "美国站", "hash-1", "hash-1"));
  assert.doesNotThrow(() => insertBatch.run(1, "seller_sprite", "reverse_asin", "美国站", "hash-1", "hash-1:force:1"));

  const insertMarket = db.prepare("INSERT INTO keyword_market_snapshots (keyword_id, product_id, batch_id, marketplace, source, period_end, monthly_search_volume) VALUES (?, ?, ?, ?, ?, ?, ?)");
  insertMarket.run(1, 1, batchId, "美国站", "seller_sprite", "2026-07-26", 4151);
  assert.throws(() => insertMarket.run(1, 1, batchId, "美国站", "seller_sprite", "2026-07-26", 4152));

  const insertAsin = db.prepare("INSERT INTO keyword_asin_snapshots (keyword_id, product_id, batch_id, marketplace, source, source_asin, period_end) VALUES (?, ?, ?, ?, ?, ?, ?)");
  insertAsin.run(1, 1, batchId, "美国站", "seller_sprite", "B0GL1XGNQM", "2026-07-26");
  insertAsin.run(1, 1, batchId, "美国站", "seller_sprite", "B0GYF4D1B5", "2026-07-26");
  assert.throws(() => insertAsin.run(1, 1, batchId, "美国站", "seller_sprite", "B0GL1XGNQM", "2026-07-26"));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keyword_asin_snapshots WHERE keyword_id = 1").get().count, 2);

  const batchIndexes = new Map(indexInfo(db, "keyword_import_batches").map((row) => [row.name, row]));
  const marketIndexes = new Map(indexInfo(db, "keyword_market_snapshots").map((row) => [row.name, row]));
  const asinIndexes = new Map(indexInfo(db, "keyword_asin_snapshots").map((row) => [row.name, row]));
  assert.equal(batchIndexes.get("idx_keyword_import_batches_file").unique, 1);
  assert.equal(marketIndexes.get("idx_keyword_market_period_unique").unique, 1);
  assert.equal(asinIndexes.get("idx_keyword_asin_period_unique").unique, 1);
  db.close();
});
