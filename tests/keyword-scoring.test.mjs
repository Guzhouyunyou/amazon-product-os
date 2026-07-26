import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { buildKeywordScoreSnapshot, recalculateKeywordScores } from "../server/keywords/keyword-scoring-service.mjs";
import { runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE products (id INTEGER PRIMARY KEY, marketplace TEXT); CREATE TABLE keywords (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, search_volume REAL, suggested_cpc REAL, ad_status TEXT NOT NULL DEFAULT '', listing_placement TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO products (id, marketplace) VALUES (1, '美国站')").run();
  runKeywordMigrations(db);
  return db;
}

function addKeyword(db, keyword) {
  return Number(db.prepare("INSERT INTO keywords (product_id, keyword, marketplace, normalized_keyword, token_count, ad_status, listing_placement) VALUES (1, ?, '美国站', ?, ?, '未投放', '未布局')").run(keyword, keyword, keyword.split(" ").length).lastInsertRowid);
}

function addClassification(db, keywordId, { primary = "core_exact", relevance = 5, fit = "exact", negative = "none", status = "pending_review", manual = 0, final = false } = {}) {
  const finalValues = final ? [primary, "[]", relevance, 5, fit, "core_conversion", negative] : [null, null, null, null, null, null, null];
  db.prepare(`INSERT INTO keyword_classifications (product_id, keyword_id, taxonomy_version, prompt_version, model, ai_primary_category, ai_subcategories_json, ai_relevance_level, ai_purchase_intent_level, ai_product_fit, ai_ad_role, ai_negative_level, ai_roots_json, ai_confidence, ai_reason, review_status, manual_override, final_primary_category, final_subcategories_json, final_relevance_level, final_purchase_intent_level, final_product_fit, final_ad_role, final_negative_level)
    VALUES (1, ?, 'v1', 'v1', 'mock', ?, '[]', ?, 5, ?, 'core_conversion', ?, '[]', 0.9, '语义测试', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(keywordId, primary, relevance, fit, negative, status, manual, ...finalValues);
}

function addBatch(db, sourceAsin = "B0PRIMARY1") {
  return Number(db.prepare("INSERT INTO keyword_import_batches (product_id, source, report_type, marketplace, source_asin, file_sha256, file_key, status) VALUES (1, 'seller_sprite', 'reverse_asin', '美国站', ?, ?, ?, 'completed')").run(sourceAsin, `hash-${sourceAsin}`, `hash-${sourceAsin}`).lastInsertRowid);
}

function addMarket(db, batchId, keywordId, periodEnd, values = {}) {
  return Number(db.prepare(`INSERT INTO keyword_market_snapshots (keyword_id, product_id, batch_id, marketplace, source, period_end, monthly_search_volume, search_to_purchase_rate, demand_supply_ratio, market_ctr, title_density, product_count, advertising_competitor_count_7d, ppc_phrase_bid, top3_conversion_share)
    VALUES (?, 1, ?, '美国站', 'seller_sprite', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(keywordId, batchId, periodEnd, values.volume ?? 1000, values.purchaseRate ?? 0.04, values.demandSupply ?? 4, values.ctr ?? 0.02, values.titleDensity ?? 10, values.productCount ?? 100, values.advertisers ?? 20, values.ppc ?? 1, values.top3Conversion ?? 0.2).lastInsertRowid);
}

function addAsin(db, batchId, keywordId, sourceAsin, periodEnd, values = {}) {
  db.prepare(`INSERT INTO keyword_asin_snapshots (keyword_id, product_id, batch_id, marketplace, source, source_asin, period_end, asin_traffic_share, asin_estimated_weekly_exposure, asin_organic_rank, asin_organic_rank_status, asin_ad_rank, asin_ad_rank_status)
    VALUES (?, 1, ?, '美国站', 'seller_sprite', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(keywordId, batchId, sourceAsin, periodEnd, values.traffic ?? 0.05, values.exposure ?? 500, values.organicRank ?? 4, values.organicStatus ?? "ranked", values.adRank ?? 2, values.adStatus ?? "ranked");
}

test("评分稳定选择最新市场快照，并按多个 ASIN 聚合竞品验证", () => {
  const db = setup(); const batch = addBatch(db); const keywordId = addKeyword(db, "card display stand"); const peerId = addKeyword(db, "card display riser");
  addClassification(db, keywordId); addClassification(db, peerId);
  addMarket(db, batch, keywordId, "2026-06-26", { volume: 10 });
  const latestMarketId = addMarket(db, batch, keywordId, "2026-07-26", { volume: 1000 });
  addMarket(db, batch, peerId, "2026-07-26", { volume: 5000, purchaseRate: 0.08 });
  addAsin(db, batch, keywordId, "B0PRIMARY1", "2026-06-26", { organicRank: 50 });
  addAsin(db, batch, keywordId, "B0PRIMARY1", "2026-07-26", { organicRank: 1, adRank: 1 });
  addAsin(db, batch, keywordId, "B0SECOND02", "2026-07-26", { traffic: 0.02, organicRank: 3, adRank: null, adStatus: "not_ranked_top_3_pages" });
  const row = buildKeywordScoreSnapshot(db, 1).byKeyword.get(keywordId);
  assert.equal(row.latest_market_snapshot_id, latestMarketId);
  assert.equal(row.market.monthly_search_volume, 1000);
  assert.equal(row.competitorCount, 2);
  assert.equal(row.primaryCompetitor.source_asin, "B0PRIMARY1");
  assert.ok(row.competitor_validation_score > 0);
  db.close();
});

test("缺失市场或竞品数据不当作零，且按规格切换最终公式", () => {
  const db = setup(); const batch = addBatch(db); const noMarket = addKeyword(db, "no market"); const noCompetitor = addKeyword(db, "no competitor"); const peer = addKeyword(db, "peer");
  [noMarket, noCompetitor, peer].forEach((id) => addClassification(db, id));
  addMarket(db, batch, noCompetitor, "2026-07-26", { volume: 1000 }); addMarket(db, batch, peer, "2026-07-26", { volume: 2000 });
  const snapshot = buildKeywordScoreSnapshot(db, 1);
  const missing = snapshot.byKeyword.get(noMarket); const marketOnly = snapshot.byKeyword.get(noCompetitor);
  assert.equal(missing.market_opportunity_score, null);
  assert.equal(missing.competitor_validation_score, null);
  assert.equal(missing.final_research_priority_score, missing.semantic_priority_score);
  assert.equal(missing.data_quality.market, "missing");
  assert.equal(marketOnly.competitor_validation_score, null);
  assert.equal(marketOnly.score_explanation.final.formula, "semantic*0.65 + market*0.35");
  assert.equal(marketOnly.data_quality.competitor, "missing");
  db.close();
});

test("R0、R1、无关与强否定不能被高流量抬高", () => {
  const db = setup(); const batch = addBatch(db); const irrelevant = addKeyword(db, "business card holder"); const r1 = addKeyword(db, "card holder"); const strong = addKeyword(db, "strong negative"); const peer = addKeyword(db, "peer");
  addClassification(db, irrelevant, { primary: "irrelevant", relevance: 0, fit: "not_fit", negative: "none" });
  addClassification(db, r1, { primary: "adjacent_category", relevance: 1, fit: "possible", negative: "none" });
  addClassification(db, strong, { primary: "core_exact", relevance: 5, fit: "exact", negative: "strong" }); addClassification(db, peer);
  [irrelevant, r1, strong, peer].forEach((id) => addMarket(db, batch, id, "2026-07-26", { volume: id === irrelevant ? 999999 : 2000, purchaseRate: 0.2, demandSupply: 9, ctr: 0.1 }));
  [irrelevant, r1, strong].forEach((id) => addAsin(db, batch, id, "B0PRIMARY1", "2026-07-26", { traffic: 0.9, organicRank: 1, adRank: 1, exposure: 99999 }));
  const scores = buildKeywordScoreSnapshot(db, 1).byKeyword;
  assert.ok(scores.get(irrelevant).final_research_priority_score <= 10);
  assert.ok(scores.get(r1).final_research_priority_score <= 10);
  assert.ok(scores.get(strong).final_research_priority_score <= 5);
  db.close();
});

test("评分重算不覆盖人工审核、广告或 Listing 状态", () => {
  const db = setup(); const batch = addBatch(db); const keywordId = addKeyword(db, "manual card display stand"); const peer = addKeyword(db, "peer");
  addClassification(db, keywordId, { status: "modified", manual: 1, final: true }); addClassification(db, peer);
  addMarket(db, batch, keywordId, "2026-07-26"); addMarket(db, batch, peer, "2026-07-26", { volume: 2000 });
  const result = recalculateKeywordScores(db, 1);
  assert.equal(result.recalculatedCount, 2);
  assert.deepEqual({ ...db.prepare("SELECT review_status, manual_override, final_primary_category FROM keyword_classifications WHERE keyword_id = ?").get(keywordId) }, { review_status: "modified", manual_override: 1, final_primary_category: "core_exact" });
  assert.deepEqual({ ...db.prepare("SELECT ad_status, listing_placement, score_version FROM keywords WHERE id = ?").get(keywordId) }, { ad_status: "未投放", listing_placement: "未布局", score_version: "kw-priority-v2" });
  db.close();
});
