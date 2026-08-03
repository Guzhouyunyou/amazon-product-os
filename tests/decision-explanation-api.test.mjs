import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import { runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";
import { installKeywordRoutes } from "../server/keywords/keyword-routes.mjs";

test("Mock 二次解释可从运行记录保存到当前解释", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, code TEXT, name TEXT, category TEXT, marketplace TEXT, positioning TEXT); CREATE TABLE keywords (id INTEGER PRIMARY KEY, product_id INTEGER, keyword TEXT, marketplace TEXT, created_at TEXT); CREATE TABLE ad_search_terms (id INTEGER PRIMARY KEY, product_id INTEGER, term TEXT);");
  db.prepare("INSERT INTO products VALUES (1,'P-1','Card stand','Display','US','')").run();
  db.prepare("INSERT INTO keywords VALUES (1,1,'card display stand','US','2026-01-01')").run();
  runKeywordMigrations(db);
  db.prepare("INSERT INTO keyword_classifications (product_id,keyword_id,taxonomy_version,prompt_version,model,provider,ai_primary_category,ai_subcategories_json,ai_relevance_level,ai_purchase_intent_level,ai_product_fit,ai_ad_role,ai_negative_level,ai_roots_json,ai_confidence,ai_reason) VALUES (1,1,'v','v','mock','mock','core_exact','[]',5,4,'exact','core_conversion','none','[]',.9,'ok')").run();
  db.prepare("UPDATE keywords SET semantic_priority_score=90,research_priority_score=90").run();
  const classifier = { config: { provider: "mock", model: "mock", batchSize: 8, maxRetries: 0 }, classifyKeywords: async () => ({ items: [] }) };
  const app = express(); app.use(express.json()); installKeywordRoutes({ app, db, classifier });
  const server = await new Promise((resolve) => { const value = app.listen(0, "127.0.0.1", () => resolve(value)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const started = await fetch(`${base}/api/products/1/keywords/generate-explanations`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) });
    assert.equal(started.status, 202); const { runId } = await started.json();
    for (let index = 0; index < 50; index += 1) { const response = await fetch(`${base}/api/products/1/keywords/explanation-runs/${runId}`); const body = await response.json(); if (["completed", "partial_failed", "failed"].includes(body.run.status)) { assert.equal(body.run.status, "completed"); break; } await new Promise((resolve) => setTimeout(resolve, 10)); }
    assert.equal(db.prepare("SELECT count(*) count FROM keyword_decision_explanations WHERE status='current'").get().count, 1);
  } finally { await new Promise((resolve) => server.close(resolve)); db.close(); }
});
