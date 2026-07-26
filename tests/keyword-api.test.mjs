import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function waitForServer(baseUrl, processHandle) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (processHandle.exitCode !== null) throw new Error("关键词 API 测试服务提前退出。");
    try {
      const response = await fetch(`${baseUrl}/api/bootstrap`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("关键词 API 测试服务未在预期时间内启动。");
}

async function request(baseUrl, pathName, options = {}) {
  const response = await fetch(`${baseUrl}${pathName}`, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const rawBody = await response.text();
  try {
    return { response, body: JSON.parse(rawBody) };
  } catch {
    throw new Error(`关键词 API 测试收到非 JSON 响应：${pathName} (${response.status}) ${rawBody.slice(0, 120)}`);
  }
}

async function main() {
  const tempDir = await mkdtemp(path.join(tmpdir(), "amazon-product-os-keywords-"));
  const databasePath = path.join(tempDir, "test.sqlite");
  const port = 18900 + Math.floor(Math.random() * 900);
  const baseUrl = `http://127.0.0.1:${port}`;
  const processHandle = spawn(process.execPath, ["server/server.mjs"], {
    cwd: rootDir,
    env: { ...process.env, AMAZON_PRODUCT_OS_DB_PATH: databasePath, PORT: String(port), KEYWORD_CLASSIFIER_PROVIDER: "mock" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  processHandle.stdout.on("data", (chunk) => { serverOutput += String(chunk); });
  processHandle.stderr.on("data", (chunk) => { serverOutput += String(chunk); });
  try {
    await waitForServer(baseUrl, processHandle).catch((error) => { throw new Error(`${error.message}\n${serverOutput}`); });
    const bootstrap = await request(baseUrl, "/api/bootstrap");
    const [product, otherProduct] = bootstrap.body.products;
    const imported = await request(baseUrl, `/api/products/${product.id}/keywords/import`, { method: "POST", body: JSON.stringify({ mode: "add", rows: [{ keyword: "quoted, card display stand", marketplace: product.marketplace, search_volume: "1,234", suggested_cpc: "$0.86" }, { keyword: "" }] }) });
    assert.equal(imported.response.status, 201);
    assert.equal(imported.body.created, 1);
    assert.equal(imported.body.failed, 1);
    const created = await request(baseUrl, "/api/records/keywords", { method: "POST", body: JSON.stringify({ product_id: product.id, keyword: "black acrylic card display stand", marketplace: product.marketplace, ad_status: "未投放" }) });
    assert.equal(created.response.status, 201);
    const keywordId = created.body.id;

    const context = await request(baseUrl, `/api/products/${product.id}/keyword-context`, { method: "PUT", body: JSON.stringify({ standard_name: "Trading card display stand", product_form: "Desktop acrylic stand", materials: ["acrylic"], colors: ["black"], core_functions: ["display graded cards"], unsupported_functions: ["storage box"] }) });
    assert.equal(context.response.status, 200);
    assert.deepEqual(context.body.context.materials, ["acrylic"]);

    const crossProduct = await request(baseUrl, `/api/products/${otherProduct.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [keywordId] }) });
    assert.equal(crossProduct.response.status, 400);
    const analyzed = await request(baseUrl, `/api/products/${product.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [keywordId] }) });
    assert.equal(analyzed.response.status, 201);
    assert.equal(analyzed.body.successCount, 1);
    const runId = analyzed.body.runId;
    const firstRun = await request(baseUrl, `/api/keyword-runs/${runId}?productId=${product.id}`);
    assert.equal(firstRun.body.classifications[0].ai_primary_category, "attribute_exact");
    assert.equal(firstRun.body.classifications[0].ai_translation_zh, "黑色亚克力卡牌展示架");
    assert.equal(firstRun.body.classifications[0].ai_market_note, "");
    const scored = await request(baseUrl, `/api/products/${product.id}/keywords/recalculate-scores`, { method: "POST", body: JSON.stringify({}) });
    assert.equal(scored.response.status, 200);
    assert.ok(scored.body.recalculatedCount >= 1);
    const scoredWorkbench = await request(baseUrl, `/api/products/${product.id}/keyword-workbench`);
    const scoredKeyword = scoredWorkbench.body.keywords.find((item) => item.id === keywordId);
    assert.equal(typeof scoredKeyword.semantic_priority_score, "number");
    assert.equal(scoredKeyword.score_explanation.version, "kw-priority-v2");
    assert.equal((await request(baseUrl, `/api/keyword-runs/${runId}?productId=${otherProduct.id}`)).response.status, 404);

    const accepted = await request(baseUrl, `/api/keywords/${keywordId}/classification/accept`, { method: "POST", body: JSON.stringify({ reviewer: "测试员" }) });
    assert.equal(accepted.body.classification.review_status, "accepted");
    assert.equal(accepted.body.classification.final_primary_category, accepted.body.classification.ai_primary_category);
    assert.equal((await request(baseUrl, `/api/keywords/${keywordId}/classification/accept`, { method: "POST", body: JSON.stringify({}) })).body.idempotent, true);
    assert.deepEqual((await request(baseUrl, `/api/products/${product.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [keywordId] }) })).body.skippedReviewedIds, [keywordId]);

    const reanalyzed = await request(baseUrl, `/api/products/${product.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [keywordId], overwriteReviewed: true }) });
    assert.equal(reanalyzed.body.successCount, 1);
    const reviewed = await request(baseUrl, `/api/keywords/${keywordId}/classification/review`, { method: "PATCH", body: JSON.stringify({ final_primary_category: "core_exact", final_subcategories: ["product", "display"], final_relevance_level: 5, final_purchase_intent_level: 5, final_product_fit: "exact", final_ad_role: "core_conversion", final_negative_level: "none", review_note: "人工确认" }) });
    assert.equal(reviewed.body.classification.review_status, "modified");
    assert.equal(reviewed.body.classification.ai_primary_category, "attribute_exact");
    assert.equal(reviewed.body.classification.final_primary_category, "core_exact");
    assert.equal((await request(baseUrl, `/api/records/keywords/${keywordId}`, { method: "PATCH", body: JSON.stringify({ ad_status: "测试中" }) })).body.ad_status, "测试中");

    const rejectKeyword = await request(baseUrl, "/api/records/keywords", { method: "POST", body: JSON.stringify({ product_id: product.id, keyword: "card storage box", marketplace: product.marketplace, ad_status: "未投放" }) });
    await request(baseUrl, `/api/products/${product.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [rejectKeyword.body.id] }) });
    const rejected = await request(baseUrl, `/api/keywords/${rejectKeyword.body.id}/classification/reject`, { method: "POST", body: JSON.stringify({ reason: "产品不提供收纳功能" }) });
    assert.equal(rejected.body.classification.review_status, "rejected");
    assert.equal(rejected.body.classification.ai_primary_category, "adjacent_category");
    const afterReject = await request(baseUrl, `/api/products/${product.id}/keyword-workbench`);
    assert.equal(afterReject.body.keywords.find((item) => item.id === rejectKeyword.body.id).ad_status, "未投放");
    assert.equal(afterReject.body.keywords.find((item) => item.id === rejectKeyword.body.id).classification.review_status, "rejected");
    const selectedRecalculation = await request(baseUrl, `/api/products/${product.id}/keywords/recalculate-scores`, { method: "POST", body: JSON.stringify({ keywordIds: [keywordId] }) });
    assert.equal(selectedRecalculation.response.status, 200);
    assert.equal(selectedRecalculation.body.recalculatedCount, 1);
    assert.equal((await request(baseUrl, `/api/products/${product.id}/keyword-workbench`)).body.keywords.find((item) => item.id === keywordId).classification.review_status, "modified");

    const bulkKeyword = await request(baseUrl, "/api/records/keywords", { method: "POST", body: JSON.stringify({ product_id: product.id, keyword: "white card display stand", marketplace: product.marketplace, ad_status: "未投放" }) });
    await request(baseUrl, `/api/products/${product.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [bulkKeyword.body.id] }) });
    const bulkAccepted = await request(baseUrl, `/api/products/${product.id}/keywords/classifications/bulk-accept`, { method: "POST", body: JSON.stringify({ keywordIds: [bulkKeyword.body.id], minConfidence: 0.9 }) });
    assert.equal(bulkAccepted.body.acceptedCount, 1);

    const secondKeyword = await request(baseUrl, "/api/records/keywords", { method: "POST", body: JSON.stringify({ product_id: otherProduct.id, keyword: "card display stand", marketplace: otherProduct.marketplace, ad_status: "未投放" }) });
    const secondRun = await request(baseUrl, `/api/products/${otherProduct.id}/keywords/analyze`, { method: "POST", body: JSON.stringify({ keywordIds: [secondKeyword.body.id] }) });
    assert.equal(secondRun.body.successCount, 1);
    assert.equal((await request(baseUrl, `/api/products/${otherProduct.id}`, { method: "DELETE" })).response.status, 200);
    assert.equal((await request(baseUrl, `/api/keyword-runs/${secondRun.body.runId}`)).response.status, 404);
    console.log("keyword API integration: passed");
  } finally {
    if (processHandle.exitCode === null) {
      processHandle.kill();
      await once(processHandle, "exit");
    }
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
