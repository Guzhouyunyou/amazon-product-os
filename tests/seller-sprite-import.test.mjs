import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import ExcelJS from "exceljs";
import { parseSellerSpriteWorkbook } from "../server/keywords/seller-sprite-parser.mjs";
import { importSellerSpriteWorkbook } from "../server/keywords/seller-sprite-import-service.mjs";
import { runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";
import { startTestServer, stopTestServer } from "./server-test-helper.mjs";

const fileName = "ReverseASIN-US-B0GL1XGNQM-Last-30-days.xlsx";
const headers = ["关键词", "关键词翻译", "流量占比", "预估周曝光量", "关键词类型", "转化效果", "流量词类型", "自然流量占比", "广告流量占比", "自然排名", "自然排名页码", "更新时间", "广告排名", "广告排名页码", "更新时间", "ABA周排名", "月搜索量", "SPR", "标题密度", "购买量", "购买率", "展示量", "点击量", "商品数", "需供比", "近7天广告竞品数", "点击总占比", "转化总占比", "PPC价格", "建议竞价范围", "前十ASIN"];

async function createFixture({ includeSparseMarketRow = false } = {}) {
  const workbook = new ExcelJS.Workbook();
  const notes = workbook.addWorksheet("Notes"); notes.addRow(["不是关键词主表"]);
  const worksheet = workbook.addWorksheet("US-B0GL1XGNQM-Keywords(200)_");
  worksheet.addRow(headers);
  worksheet.addRow(["card risers for display case", "卡片展示架增高台", 0.054181, 785, "", "", "自然搜索词/品牌广告词/视频广告词/SP广告词", 0.19358, 0.80642, 4, "1", "自然更新", 1, "1", "广告更新", 284264, 4151, 1, 17, 24, 0.006, 104417, 1967, 886, 4.69, 195, 0.3581, 0.1875, "$1.20", "$0.70-$1.33", "B0GL1XGNQM,B0GYF4D1B5,INVALID"]);
  worksheet.addRow(["riser", "", 0, 0, "", "", "SP广告词", 0, 0, 62, "2", "自然更新时间", "前3页无排名", "", "广告更新时间", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, "$1.18", "$0.89 - $1.48", "B0GL1XGNQM"]);
  worksheet.addRow(["card display", "卡片显示", 0.01, 100, "", "", "自然搜索词", 0.5, 0.5, 8, "1", "自然更新时间", 9, "1", "广告更新时间", 12, 50, 1, 2, 3, 0.06, 1000, 20, 80, 1.5, 2, 0.1, 0.2, "¥6.2", "￥6.2-￥8.5", "B0GL1XGNQM"]);
  worksheet.addRow(["card display", "重复词", 0.02, 110, "", "", "自然搜索词", 0.5, 0.5, 8, "1", "自然更新时间", 9, "1", "广告更新时间", 12, 50, 1, 2, 3, 0.06, 1000, 20, 80, 1.5, 2, 0.1, 0.2, "¥6.2", "￥6.2-￥8.5", "B0GL1XGNQM"]);
  if (includeSparseMarketRow) worksheet.addRow(["sparse market", "稀疏市场数据", 0.01, 100, "", "", "SP广告词", 0.4, 0.6, 12, "1", "自然更新时间", 3, "1", "广告更新时间", 12, "", 0, 0, "", "", "", "", 42, 2.1, "", "", "", "$1.20", "$0.70-$1.33", "B0GL1XGNQM"]);
  worksheet.addRow(["", "仅有翻译的空关键词行", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function formFor(buffer, extra = {}) {
  const form = new FormData();
  form.set("file", new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName);
  Object.entries(extra).forEach(([key, value]) => form.set(key, String(value)));
  return form;
}

async function requestForm(baseUrl, path, form) {
  const response = await fetch(`${baseUrl}${path}`, { method: "POST", body: form });
  return { response, body: await response.json() };
}

test("SellerSprite parser selects the keyword sheet and preserves duplicate 更新时间 positions", async () => {
  const parsed = await parseSellerSpriteWorkbook({ buffer: await createFixture(), fileName, now: new Date("2026-07-26T00:00:00Z") });
  assert.equal(parsed.selectedSheet, "US-B0GL1XGNQM-Keywords(200)_");
  assert.equal(parsed.headers.length, 31);
  assert.equal(parsed.totalRows, 5);
  assert.equal(parsed.validRows, 4);
  assert.equal(parsed.failedRows, 1);
  assert.equal(parsed.detected.marketplace, "美国站");
  assert.equal(parsed.detected.sourceAsin, "B0GL1XGNQM");
  const first = parsed.rows[0];
  assert.equal(first.fields.asin_organic_rank, 4);
  assert.equal(first.fields.asin_organic_rank_updated_raw, "自然更新");
  assert.equal(first.fields.asin_ad_rank, 1);
  assert.equal(first.fields.asin_ad_rank_updated_raw, "广告更新");
  assert.equal(first.fields.search_to_purchase_rate, 0.006);
  assert.equal(first.fields.ppc_phrase_bid, 1.2);
  assert.equal(first.fields.ppc_bid_min, 0.7);
  assert.equal(first.fields.ppc_bid_max, 1.33);
  assert.deepEqual(JSON.parse(first.fields.top10_asins_json), ["B0GL1XGNQM", "B0GYF4D1B5"]);
  const riser = parsed.rows[1];
  assert.equal(riser.fields.asin_organic_rank, 62);
  assert.equal(riser.fields.asin_ad_rank, null);
  assert.equal(riser.fields.asin_ad_rank_status, "not_ranked_top_3_pages");
  assert.equal(riser.fields.asin_traffic_share, 0);
  assert.equal(riser.fields.monthly_search_volume, 0);
});

test("SellerSprite preview and import preserve classifications, block duplicates, and retain row history", async () => {
  const handle = await startTestServer("amazon-product-os-seller-sprite-");
  try {
    const bootstrap = await fetch(`${handle.baseUrl}/api/bootstrap`).then((response) => response.json());
    const productId = bootstrap.products[0].id;
    await fetch(`${handle.baseUrl}/api/products/${productId}/keywords/import`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows: [{ keyword: "card display", marketplace: "美国站" }] }) });
    const buffer = await createFixture();
    const preview = await requestForm(handle.baseUrl, `/api/products/${productId}/keywords/import/seller-sprite/preview`, formFor(buffer));
    assert.equal(preview.response.status, 200);
    assert.equal(preview.body.selectedSheet, "US-B0GL1XGNQM-Keywords(200)_");
    assert.equal(preview.body.totalRows, 5);
    assert.equal(preview.body.validRows, 4);
    assert.equal(preview.body.failedRows, 1);
    assert.equal(preview.body.fileDuplicates, 1);
    assert.equal(preview.body.existingKeywords, 1);

    const imported = await requestForm(handle.baseUrl, `/api/products/${productId}/keywords/import/seller-sprite`, formFor(buffer, { marketplace: "美国站", sourceAsin: "B0GL1XGNQM", periodType: "rolling_30d", periodStart: "2026-06-27", periodEnd: "2026-07-26", mode: "update" }));
    assert.equal(imported.response.status, 201);
    assert.equal(imported.body.createdKeywords, 2);
    assert.equal(imported.body.updatedKeywords, 1);
    assert.equal(imported.body.marketSnapshots, 3);
    assert.equal(imported.body.asinSnapshots, 3);
    assert.equal(imported.body.skippedRows, 1);
    assert.equal(imported.body.failedRows, 1);
    const workbench = await fetch(`${handle.baseUrl}/api/products/${productId}/keyword-workbench`).then((response) => response.json());
    const scored = workbench.keywords.find((row) => row.keyword === "card risers for display case");
    assert.equal(scored.market.monthly_search_volume, 4151);
    assert.equal(scored.score_explanation.version, "kw-priority-v2");

    const duplicate = await requestForm(handle.baseUrl, `/api/products/${productId}/keywords/import/seller-sprite`, formFor(buffer, { marketplace: "美国站", sourceAsin: "B0GL1XGNQM", periodEnd: "2026-07-26" }));
    assert.equal(duplicate.response.status, 409);
    assert.ok(duplicate.body.existingBatch.id);
    const histories = await fetch(`${handle.baseUrl}/api/products/${productId}/keyword-import-batches`).then((response) => response.json());
    assert.equal(histories.batches.length, 1);
    assert.equal(histories.batches[0].original_filename, fileName);
    const batchDetail = await fetch(`${handle.baseUrl}/api/products/${productId}/keyword-import-batches/${histories.batches[0].id}`).then((response) => response.json());
    assert.equal(batchDetail.rows.length, 5);
    assert.equal(batchDetail.rows[4].error_message, "缺少关键词。");
    const forced = await requestForm(handle.baseUrl, `/api/products/${productId}/keywords/import/seller-sprite`, formFor(buffer, { marketplace: "美国站", sourceAsin: "B0GL1XGNQM", periodEnd: "2026-07-26", mode: "update", force: true }));
    assert.equal(forced.response.status, 201);
  } finally { await stopTestServer(handle); }
});

test("SellerSprite import stores snapshots and import rows without changing an accepted classification", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE products (id INTEGER PRIMARY KEY, marketplace TEXT); CREATE TABLE keywords (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, research_priority_score REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO products (id, marketplace) VALUES (1, '美国站')").run();
  runKeywordMigrations(db);
  const keywordId = Number(db.prepare("INSERT INTO keywords (product_id, keyword, marketplace, normalized_keyword, token_count) VALUES (1, 'card display', '美国站', 'card display', 2)").run().lastInsertRowid);
  db.prepare(`INSERT INTO keyword_classifications (product_id, keyword_id, taxonomy_version, prompt_version, model, ai_primary_category, ai_subcategories_json, ai_relevance_level, ai_purchase_intent_level, ai_product_fit, ai_ad_role, ai_negative_level, ai_roots_json, ai_confidence, ai_reason, ai_translation_zh, review_status, manual_override, final_primary_category, final_subcategories_json, final_relevance_level, final_purchase_intent_level, final_product_fit, final_ad_role, final_negative_level) VALUES (1, ?, 'v1', 'v1', 'mock', 'core_exact', '[]', 5, 5, 'exact', 'core_conversion', 'none', '[]', 1, '原始分类', '原始中文释义', 'accepted', 1, 'core_exact', '[]', 5, 5, 'exact', 'core_conversion', 'none')`).run(keywordId);
  const result = await importSellerSpriteWorkbook({ db, product: { id: 1, marketplace: "美国站" }, buffer: await createFixture(), fileName, input: { marketplace: "美国站", sourceAsin: "B0GL1XGNQM", periodEnd: "2026-07-26", mode: "update" } });
  assert.equal(result.createdKeywords, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keyword_import_rows").get().count, 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keyword_market_snapshots").get().count, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keyword_asin_snapshots").get().count, 3);
  assert.deepEqual({ ...db.prepare("SELECT ai_translation_zh, review_status, manual_override, final_primary_category FROM keyword_classifications WHERE keyword_id = ?").get(keywordId) }, { ai_translation_zh: "原始中文释义", review_status: "accepted", manual_override: 1, final_primary_category: "core_exact" });
  assert.deepEqual({ ...db.prepare("SELECT asin_organic_rank, asin_ad_rank, asin_ad_rank_status FROM keyword_asin_snapshots WHERE keyword_id = (SELECT id FROM keywords WHERE product_id = 1 AND normalized_keyword = 'riser')").get() }, { asin_organic_rank: 62, asin_ad_rank: null, asin_ad_rank_status: "not_ranked_top_3_pages" });
  db.close();
});

test("SellerSprite rows without monthly search volume keep ASIN evidence but skip market snapshots", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE products (id INTEGER PRIMARY KEY, marketplace TEXT); CREATE TABLE keywords (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, research_priority_score REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO products (id, marketplace) VALUES (1, '美国站')").run();
  runKeywordMigrations(db);
  const result = await importSellerSpriteWorkbook({ db, product: { id: 1, marketplace: "美国站" }, buffer: await createFixture({ includeSparseMarketRow: true }), fileName, input: { marketplace: "美国站", sourceAsin: "B0GL1XGNQM", periodEnd: "2026-07-26" } });
  assert.equal(result.marketSnapshots, 3);
  assert.equal(result.asinSnapshots, 4);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keyword_market_snapshots WHERE keyword_id = (SELECT id FROM keywords WHERE normalized_keyword = 'sparse market')").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keyword_asin_snapshots WHERE keyword_id = (SELECT id FROM keywords WHERE normalized_keyword = 'sparse market')").get().count, 1);
  db.close();
});

test("SellerSprite database failures roll back batches, keywords, and snapshots", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE products (id INTEGER PRIMARY KEY, marketplace TEXT); CREATE TABLE keywords (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, research_priority_score REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO products (id, marketplace) VALUES (1, '美国站')").run();
  runKeywordMigrations(db);
  db.exec("CREATE TRIGGER fail_asin_insert BEFORE INSERT ON keyword_asin_snapshots BEGIN SELECT RAISE(ABORT, 'forced ASIN failure'); END;");
  const buffer = await createFixture();
  await assert.rejects(importSellerSpriteWorkbook({ db, product: { id: 1, marketplace: "美国站" }, buffer, fileName, input: { marketplace: "美国站", sourceAsin: "B0GL1XGNQM", periodEnd: "2026-07-26" } }), /forced ASIN failure/);
  ["keyword_import_batches", "keyword_import_rows", "keyword_market_snapshots", "keyword_asin_snapshots", "keywords"].forEach((table) => assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0));
  db.close();
});
