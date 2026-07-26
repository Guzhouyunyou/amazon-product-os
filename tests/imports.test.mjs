import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import Papa from "papaparse";
import test, { after, before } from "node:test";
import { parseOperationsRows, proposeOperationsMapping } from "../server/operations/operations-service.mjs";
import { request, startTestServer, stopTestServer } from "./server-test-helper.mjs";

let server;
let product;
before(async () => {
  server = await startTestServer("amazon-product-os-imports-");
  product = (await request(server.baseUrl, "/api/bootstrap")).body.products[0];
});
after(async () => { await stopTestServer(server); });

const payload = (hash, rows, extra = {}) => ({
  productId: product.id,
  fileName: `${hash}.csv`,
  fileHash: hash,
  headers: ["开始日期", "结束日期", "销量", "销售额", "利润", "利润率", "广告花费", "ACoS", "可售库存", "库存天数", "币种", "站点", "店铺"],
  rows,
  ...extra,
});

test("CSV parser handles BOM, quoted commas, percentages, currency and formulas safely", () => {
  const csv = "\uFEFF开始日期,结束日期,销量,销售额,利润率,币种,店铺\n2026-07-01,2026-07-07,8,\"1,234.50\",18.5%,USD,\"US, Main\"";
  const parsedCsv = Papa.parse(csv, { header: true, skipEmptyLines: true });
  const headers = parsedCsv.meta.fields.map((header) => header.replace(/^\uFEFF/, ""));
  const mapping = proposeOperationsMapping(headers);
  const parsed = parseOperationsRows({ rows: parsedCsv.data, mapping, defaults: {} });
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.validRows[0].revenue, 1234.5);
  assert.equal(parsed.validRows[0].profit_margin, 18.5);
  assert.equal(parsed.validRows[0].currency, "USD");
  assert.equal(parsed.validRows[0].store, "US, Main");
  const formula = parseOperationsRows({ rows: [{ 开始日期: "2026-07-01", 结束日期: "2026-07-07", 销量: "=1+1", 销售额: "10" }], mapping: proposeOperationsMapping(["开始日期", "结束日期", "销量", "销售额"]) });
  assert.equal(formula.errors.length, 1);
});

test("preview maps Chinese headers and rejects missing required mappings", async () => {
  const preview = await request(server.baseUrl, "/api/imports/lingxing/operations/preview", { method: "POST", body: JSON.stringify(payload("preview-ok", [{ 开始日期: "2026-07-01", 结束日期: "2026-07-07", 销量: "8", 销售额: "800", 币种: "USD" }])) });
  assert.equal(preview.response.status, 200);
  assert.equal(preview.body.mapping.period_start, "开始日期");
  assert.equal(preview.body.counts.create, 1);
  const missing = await request(server.baseUrl, "/api/imports/lingxing/operations/preview", { method: "POST", body: JSON.stringify({ productId: product.id, fileName: "bad.csv", fileHash: "missing", headers: ["销量"], rows: [{ 销量: 3 }] }) });
  assert.equal(missing.body.requiredMissing.includes("period_start"), true);
  assert.equal(missing.body.errors.length > 0, true);
});

test("commit persists an audited snapshot, blocks duplicate hash, and survives refresh", async () => {
  const body = payload("commit-a", [{ 开始日期: "2026-07-01", 结束日期: "2026-07-07", 销量: "8", 销售额: "800", 利润: "160", 利润率: "20%", 广告花费: "80", ACoS: "10%", 可售库存: "120", 库存天数: "15", 币种: "USD", 站点: "US", 店铺: "Main" }]);
  const committed = await request(server.baseUrl, "/api/imports/lingxing/operations/commit", { method: "POST", body: JSON.stringify(body) });
  assert.equal(committed.response.status, 201);
  assert.equal(committed.body.createdRows, 1);
  const duplicate = await request(server.baseUrl, "/api/imports/lingxing/operations/commit", { method: "POST", body: JSON.stringify(body) });
  assert.equal(duplicate.response.status, 409);
  const analysis = (await request(server.baseUrl, `/api/products/${product.id}/operations-analysis?limit=24`)).body;
  assert.equal(analysis.latest.revenue, 800);
  assert.equal(analysis.latest.currency, "USD");
  const detail = (await request(server.baseUrl, `/api/import-batches/${committed.body.batchId}`)).body;
  assert.equal(detail.changes[0].action, "created");
});

test("same-period overwrite requires explicit intent and rollback restores the prior value", async () => {
  const updateBody = payload("commit-b", [{ 开始日期: "2026-07-01", 结束日期: "2026-07-07", 销量: "10", 销售额: "1000", 利润: "220", 币种: "USD", 站点: "US", 店铺: "Main" }]);
  const blocked = await request(server.baseUrl, "/api/imports/lingxing/operations/commit", { method: "POST", body: JSON.stringify(updateBody) });
  assert.equal(blocked.response.status, 409);
  const committed = await request(server.baseUrl, "/api/imports/lingxing/operations/commit", { method: "POST", body: JSON.stringify({ ...updateBody, overwriteExisting: true }) });
  assert.equal(committed.body.updatedRows, 1);
  assert.equal((await request(server.baseUrl, `/api/products/${product.id}/operations-analysis`)).body.latest.revenue, 1000);
  const rolledBack = await request(server.baseUrl, `/api/import-batches/${committed.body.batchId}/rollback`, { method: "POST", body: "{}" });
  assert.equal(rolledBack.body.restored, 1);
  assert.equal((await request(server.baseUrl, `/api/products/${product.id}/operations-analysis`)).body.latest.revenue, 800);
  const secondRollback = await request(server.baseUrl, `/api/import-batches/${committed.body.batchId}/rollback`, { method: "POST", body: "{}" });
  assert.equal(secondRollback.body.idempotent, true);
});

test("different currencies remain separate and invalid rows are partially audited", async () => {
  const body = payload("commit-c", [
    { 开始日期: "2026-07-08", 结束日期: "2026-07-14", 销量: "5", 销售额: "500", 币种: "USD", 站点: "US", 店铺: "Main" },
    { 开始日期: "2026-07-08", 结束日期: "2026-07-14", 销量: "4", 销售额: "400", 币种: "EUR", 站点: "US", 店铺: "Main" },
    { 开始日期: "bad", 结束日期: "2026-07-14", 销量: "x", 销售额: "400", 币种: "EUR", 站点: "US", 店铺: "Main" },
  ]);
  const committed = await request(server.baseUrl, "/api/imports/lingxing/operations/commit", { method: "POST", body: JSON.stringify(body) });
  assert.equal(committed.response.status, 201);
  assert.equal(committed.body.status, "partial_failed");
  assert.equal(committed.body.createdRows, 2);
  assert.equal(committed.body.failedRows, 1);
  const db = new DatabaseSync(server.databasePath, { readOnly: true });
  const currencies = db.prepare("SELECT currency FROM product_operations_snapshots WHERE product_id = ? AND period_start = '2026-07-08' ORDER BY currency").all(product.id).map((row) => row.currency);
  db.close();
  assert.deepEqual(currencies, ["EUR", "USD"]);
});

test("failed same-period commit leaves batch and snapshots unchanged", async () => {
  const before = (await request(server.baseUrl, "/api/import-batches")).body.batches.length;
  const blocked = await request(server.baseUrl, "/api/imports/lingxing/operations/commit", { method: "POST", body: JSON.stringify(payload("commit-d", [{ 开始日期: "2026-07-08", 结束日期: "2026-07-14", 销量: "99", 销售额: "9999", 币种: "USD", 站点: "US", 店铺: "Main" }])) });
  assert.equal(blocked.response.status, 409);
  const after = (await request(server.baseUrl, "/api/import-batches")).body.batches.length;
  assert.equal(after, before);
  assert.notEqual((await request(server.baseUrl, `/api/products/${product.id}/operations-analysis`)).body.latest.revenue, 9999);
});
