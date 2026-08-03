import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { classifyKeywords } from "../server/keywords/mock-classifier.mjs";
import { getKeywordDuplicatePreview, runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";
import { calculateResearchPriorityScore, normalizeKeyword, tokenCount, toPublicContext } from "../server/keywords/keyword-service.mjs";

test("normalizes keyword text without semantic rewriting", () => {
  assert.equal(normalizeKeyword("  Black   Acrylic-CARD  123  "), "black acrylic-card 123");
  assert.equal(tokenCount("  Black   Acrylic-CARD  123  "), 3);
  assert.equal(normalizeKeyword(""), "");
});

test("keyword migration is idempotent and duplicate preview is read-only", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY); CREATE TABLE keywords (id INTEGER PRIMARY KEY, product_id INTEGER, keyword TEXT, marketplace TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);");
  db.prepare("INSERT INTO keywords (id, product_id, keyword, marketplace) VALUES (?, ?, ?, ?)").run(1, 1, "Card  Display Stand", "美国站");
  db.prepare("INSERT INTO keywords (id, product_id, keyword, marketplace) VALUES (?, ?, ?, ?)").run(2, 1, " card display stand ", "美国站");
  const preview = getKeywordDuplicatePreview(db);
  assert.equal(preview.length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keywords").get().count, 2);
  runKeywordMigrations(db);
  runKeywordMigrations(db);
  const columns = db.prepare("PRAGMA table_info(keywords)").all().map((item) => item.name);
  const classificationColumns = db.prepare("PRAGMA table_info(keyword_classifications)").all().map((item) => item.name);
  assert.ok(columns.includes("normalized_keyword"));
  assert.ok(classificationColumns.includes("ai_translation_zh"));
  assert.ok(classificationColumns.includes("ai_market_note"));
  assert.equal(db.prepare("SELECT normalized_keyword FROM keywords WHERE id = 1").get().normalized_keyword, "card display stand");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM keywords").get().count, 2);
  db.close();
});

test("mock classifier is stable and follows keyword content", () => {
  const items = classifyKeywords({
    context: { standard_name: "Trading card display stand", product_form: "Desktop stand" },
    keywords: [
      { id: 1, keyword: "black acrylic card display stand" },
      { id: 2, keyword: "business card holder" },
      { id: 3, keyword: "DIY card display ideas" },
    ],
  });
  assert.deepEqual(items.map((item) => item.primaryCategory), ["attribute_exact", "irrelevant", "exploration"]);
  assert.ok(items[0].subcategories.includes("color"));
  assert.ok(items[0].subcategories.includes("material"));
  assert.equal(items[2].purchaseIntentLevel, 1);
  assert.deepEqual(items.map((item) => item.translationZh), ["黑色亚克力卡牌展示架", "商务名片夹", "卡牌展示灵感"]);
  assert.deepEqual(items.map((item) => item.marketNote), ["", "", ""]);
});

test("context responses never pass malformed raw JSON through", () => {
  const context = toPublicContext({ id: 1, materials_json: "not-json", colors_json: '["black"]' });
  assert.deepEqual(context.materials, []);
  assert.deepEqual(context.colors, ["black"]);
  assert.equal("materials_json" in context, false);
});

test("research priority cannot make irrelevant keywords valuable", () => {
  assert.equal(calculateResearchPriorityScore({ primaryCategory: "irrelevant", relevanceLevel: 5, purchaseIntentLevel: 5, productFit: "exact", searchVolumeTier: "S", competition: "低", negativeLevel: "none" }), 0);
  assert.ok(calculateResearchPriorityScore({ primaryCategory: "core_exact", relevanceLevel: 5, purchaseIntentLevel: 5, productFit: "exact", searchVolumeTier: "S", competition: "低", negativeLevel: "none" }) > 80);
});
