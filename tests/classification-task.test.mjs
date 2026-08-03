import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import { installKeywordRoutes } from "../server/keywords/keyword-routes.mjs";
import { runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";
import { classifyKeywords as mockClassifyKeywords } from "../server/keywords/mock-classifier.mjs";

function createClassifier({ fail = () => false, delay = 0 } = {}) {
  const calls = []; let active = 0; let maxActive = 0;
  return {
    calls,
    get maxActive() { return maxActive; },
    config: { provider: "mock", model: "mock-keyword-classifier-v1", taxonomyVersion: "kw-taxonomy-v1", promptVersion: "mock-classifier-v1", batchSize: 20 },
    async classifyKeywords({ context, keywords }) {
      active += 1; maxActive = Math.max(maxActive, active); calls.push(keywords.map((item) => item.id));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      active -= 1;
      if (fail(keywords, calls.length)) throw new Error("模拟批次失败");
      return { items: mockClassifyKeywords({ context, keywords }), invalid: [], usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }, requestId: `request-${calls.length}`, attempts: 1 };
    },
  };
}

async function setup({ classifier = createClassifier() } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE products (id INTEGER PRIMARY KEY, code TEXT, name TEXT, category TEXT, marketplace TEXT, positioning TEXT);
    CREATE TABLE keywords (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword TEXT NOT NULL, marketplace TEXT NOT NULL, ad_status TEXT DEFAULT '', listing_placement TEXT DEFAULT '', search_volume INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE ad_search_terms (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, term TEXT NOT NULL, clicks INTEGER DEFAULT 0, spend REAL DEFAULT 0, sales REAL DEFAULT 0);
  `);
  db.prepare("INSERT INTO products (id, code, name, category, marketplace, positioning) VALUES (1, 'P-1', 'Card display stand', 'Display', '美国站', '')").run();
  runKeywordMigrations(db);
  const app = express(); app.use(express.json()); installKeywordRoutes({ app, db, classifier });
  const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, options = {}) => {
    const response = await fetch(`${baseUrl}${path}`, { headers: { "content-type": "application/json" }, ...options });
    return { response, body: await response.json() };
  };
  const close = async () => { await new Promise((resolve) => server.close(resolve)); db.close(); };
  return { db, classifier, request, close };
}

function addKeywords(db, count, start = 1) {
  const insert = db.prepare("INSERT INTO keywords (product_id, keyword, marketplace, ad_status, listing_placement) VALUES (1, ?, '美国站', '未投放', '未布局')");
  return Array.from({ length: count }, (_, index) => Number(insert.run(`card display stand ${start + index}`).lastInsertRowid));
}

function addProtectedClassification(db, keywordId, { status, manual = 0, final = false }) {
  db.prepare(`INSERT INTO keyword_classifications (product_id, keyword_id, taxonomy_version, prompt_version, model, provider,
    ai_primary_category, ai_subcategories_json, ai_relevance_level, ai_purchase_intent_level, ai_product_fit, ai_ad_role, ai_negative_level,
    ai_roots_json, ai_confidence, ai_reason, review_status, manual_override, final_primary_category, final_subcategories_json,
    final_relevance_level, final_purchase_intent_level, final_product_fit, final_ad_role, final_negative_level)
    VALUES (1, ?, 'v1', 'v1', 'mock', 'mock', 'core_exact', '["product"]', 5, 5, 'exact', 'core_conversion', 'none', '[]', .9, '人工结果', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(keywordId, status, manual, final ? "core_exact" : null, final ? '["product"]' : null, final ? 5 : null, final ? 5 : null, final ? "exact" : null, final ? "core_conversion" : null, final ? "none" : null);
}

async function waitForTerminal(request, runId) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await request(`/api/products/1/keywords/classification-runs/${runId}`);
    if (["completed", "partial_failed", "failed", "cancelled"].includes(result.body.run.status)) return result.body;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("批量分析任务未完成");
}

test("200 条未分类关键词按 40 条串行拆为五批，并汇总 token 与请求 ID", async () => {
  const fixture = await setup({ classifier: createClassifier({ delay: 3 }) });
  try {
    addKeywords(fixture.db, 200);
    const created = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    assert.equal(created.response.status, 202);
    const completed = await waitForTerminal(fixture.request, created.body.runId);
    assert.equal(completed.run.status, "completed");
    assert.equal(completed.run.total_count, 200); assert.equal(completed.run.processed_count, 200);
    assert.equal(completed.run.total_batches, 5); assert.equal(completed.run.completed_batches, 5);
    assert.equal(completed.run.success_count, 200); assert.equal(completed.run.total_tokens, 75);
    assert.deepEqual(fixture.classifier.calls.map((ids) => ids.length), [40, 40, 40, 40, 40]);
    assert.equal(fixture.classifier.maxActive, 1);
    assert.equal(completed.run.request_ids.length, 5);
    assert.equal(fixture.db.prepare("SELECT count(1) AS count FROM keyword_classifications WHERE is_current = 1").get().count, 200);
  } finally { await fixture.close(); }
});

test("41 条和少于 40 条分别创建正确数量的批次，重复启动被阻止", async () => {
  const fixture = await setup({ classifier: createClassifier({ delay: 20 }) });
  try {
    addKeywords(fixture.db, 41);
    const first = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    const duplicate = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    assert.equal(first.response.status, 202); assert.equal(duplicate.response.status, 409);
    const completed = await waitForTerminal(fixture.request, first.body.runId);
    assert.deepEqual(completed.batches.map((batch) => batch.total_count), [40, 1]);
    addKeywords(fixture.db, 3, 1000);
    const small = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    const smallCompleted = await waitForTerminal(fixture.request, small.body.runId);
    assert.equal(smallCompleted.run.total_batches, 1); assert.equal(smallCompleted.batches[0].total_count, 3);
  } finally { await fixture.close(); }
});

test("中间批次失败保留已成功结果，并且仅重试失败项", async () => {
  let shouldFail = true;
  const fixture = await setup({ classifier: createClassifier({ fail: (_keywords, call) => shouldFail && call === 2 }) });
  try {
    addKeywords(fixture.db, 120);
    const started = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    const partial = await waitForTerminal(fixture.request, started.body.runId);
    assert.equal(partial.run.status, "partial_failed"); assert.equal(partial.run.success_count, 80); assert.equal(partial.run.failed_count, 40);
    assert.equal(fixture.db.prepare("SELECT count(1) AS count FROM keyword_classifications WHERE is_current = 1").get().count, 80);
    shouldFail = false;
    const retried = await fixture.request(`/api/products/1/keywords/classification-runs/${started.body.runId}/retry-failed`, { method: "POST" });
    assert.equal(retried.response.status, 202);
    const retriedDone = await waitForTerminal(fixture.request, retried.body.runId);
    assert.equal(retriedDone.run.total_count, 40); assert.equal(retriedDone.run.status, "completed");
    assert.equal(fixture.classifier.calls.at(-1).length, 40);
    assert.equal(fixture.db.prepare("SELECT count(1) AS count FROM keyword_classifications WHERE is_current = 1").get().count, 120);
  } finally { await fixture.close(); }
});

test("人工结果被跳过，取消任务不会启动后续批次，详情可在刷新后读取", async () => {
  const fixture = await setup({ classifier: createClassifier({ delay: 35 }) });
  try {
    const ids = addKeywords(fixture.db, 83);
    addProtectedClassification(fixture.db, ids[0], { status: "accepted", final: true });
    addProtectedClassification(fixture.db, ids[1], { status: "modified", manual: 1, final: true });
    addProtectedClassification(fixture.db, ids[2], { status: "pending_review", manual: 1, final: true });
    const started = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    assert.equal(started.body.run.total_count, 80);
    const cancelled = await fixture.request(`/api/products/1/keywords/classification-runs/${started.body.runId}/cancel`, { method: "POST" });
    assert.equal(cancelled.response.status, 200);
    const done = await waitForTerminal(fixture.request, started.body.runId);
    assert.equal(done.run.status, "cancelled"); assert.ok(fixture.classifier.calls.length <= 1);
    const protectedRows = fixture.db.prepare("SELECT review_status, manual_override, final_primary_category FROM keyword_classifications WHERE keyword_id IN (?, ?, ?) ORDER BY keyword_id").all(ids[0], ids[1], ids[2]);
    assert.deepEqual(protectedRows.map((row) => row.review_status), ["accepted", "modified", "pending_review"]);
    assert.ok(protectedRows.every((row) => row.final_primary_category === "core_exact"));
  } finally { await fixture.close(); }
});

test("关键词执行字段批量修改只用一个事务，并保留人工审核结果", async () => {
  const fixture = await setup();
  try {
    const [firstId, secondId] = addKeywords(fixture.db, 2);
    addProtectedClassification(fixture.db, firstId, { status: "modified", manual: 1, final: true });
    const updated = await fixture.request("/api/products/1/keywords/batch", {
      method: "PATCH",
      body: JSON.stringify({
        keywordIds: [firstId, secondId, secondId, 999999],
        changes: { ad_status: "测试中", listing_placement: "标题" },
      }),
    });
    assert.equal(updated.response.status, 200);
    assert.deepEqual({ updated: updated.body.updatedCount, failed: updated.body.failedCount, skipped: updated.body.skippedCount }, { updated: 2, failed: 1, skipped: 1 });
    assert.deepEqual(
      fixture.db.prepare("SELECT ad_status, listing_placement FROM keywords WHERE id IN (?, ?) ORDER BY id").all(firstId, secondId).map((row) => ({ ...row })),
      [
        { ad_status: "测试中", listing_placement: "标题" },
        { ad_status: "测试中", listing_placement: "标题" },
      ],
    );
    assert.deepEqual(
      { ...fixture.db.prepare("SELECT review_status, manual_override, final_primary_category FROM keyword_classifications WHERE keyword_id = ?").get(firstId) },
      { review_status: "modified", manual_override: 1, final_primary_category: "core_exact" },
    );
    const rejected = await fixture.request("/api/products/1/keywords/batch", {
      method: "PATCH",
      body: JSON.stringify({ keywordIds: [firstId], changes: { final_primary_category: "irrelevant" } }),
    });
    assert.equal(rejected.response.status, 400);
    assert.equal(fixture.db.prepare("SELECT ad_status FROM keywords WHERE id = ?").get(firstId).ad_status, "测试中");
  } finally { await fixture.close(); }
});

test("关键词长任务状态接口可在任务执行期间读取已保存进度", async () => {
  const fixture = await setup({ classifier: createClassifier({ delay: 20 }) });
  try {
    addKeywords(fixture.db, 41);
    const started = await fixture.request("/api/products/1/keywords/classify-all-unclassified", { method: "POST" });
    const status = await fixture.request(`/api/products/1/keywords/classification-runs/${started.body.runId}/status`);
    assert.equal(status.response.status, 200);
    assert.equal(status.body.run.total_count, 41);
    assert.equal(status.body.batches.length, 2);
    const completed = await waitForTerminal(fixture.request, started.body.runId);
    assert.equal(completed.run.status, "completed");
    assert.equal(completed.run.processed_count, completed.run.total_count);
  } finally { await fixture.close(); }
});
