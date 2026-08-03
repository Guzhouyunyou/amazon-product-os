import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test, { after, before } from "node:test";
import path from "node:path";
import { request, rootDir, startTestServer, stopTestServer } from "./server-test-helper.mjs";

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await stopTestServer(server); });

test("navigation and product tabs match the simplified information architecture", async () => {
  const navigation = await readFile(path.join(rootDir, "src/app/navigation.js"), "utf8");
  const app = await readFile(path.join(rootDir, "src/App.jsx"), "utf8");
  assert.deepEqual([...navigation.matchAll(/\["([^"]+)",\s*[A-Za-z0-9]+\]/g)].slice(0, 5).map((match) => match[1]), ["决策首页", "产品项目", "分析中心", "任务与复盘", "数据接入"]);
  for (const label of ["广告中心", "供应商库", "数据中心", "工作台", "产品库"]) assert.equal(navigation.includes(label), false);
  for (const tab of ["概览", "产品上下文", "阶段关卡", "选品/改品", "关键词", "Listing 分析", "经营分析", "任务与决策"]) assert.match(navigation, new RegExp(`"${tab.replace("/", "\\/")}"`));
  for (const removed of ["VariantPanel", "SupplyPanel", "AdsPanel", "AdsCenter", "SupplierCenter", "SalesPanel", "ProfitRestockPanel", "DataCenter"]) assert.equal(app.includes(removed), false);
});

test("bootstrap is slim and legacy tables remain intact", async () => {
  const bootstrap = await request(server.baseUrl, "/api/bootstrap");
  assert.equal(bootstrap.response.status, 200);
  assert.deepEqual(Object.keys(bootstrap.body), ["products", "activeProduct", "tasks", "decisions", "selectionProjects", "teamMembers", "systemSettings", "currentMember", "latestImportBatches"]);
  assert.equal(bootstrap.body.currentMember.configured, false);
  assert.equal(bootstrap.body.currentMember.member, null);
  const db = new DatabaseSync(server.databasePath, { readOnly: true });
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
  for (const table of ["suppliers", "supplier_quotes", "quality_inspections", "ad_campaigns", "ad_search_terms", "sales_daily", "inventory_snapshots", "restock_plans", "product_variants", "sku_profit_snapshots"]) assert.equal(tables.has(table), true, `${table} should remain`);
  db.close();
});

test("migrations add the decision and snapshot model idempotently", async () => {
  const db = new DatabaseSync(server.databasePath, { readOnly: true });
  const productColumns = new Set(db.prepare("PRAGMA table_info(products)").all().map((row) => row.name));
  for (const column of ["lingxing_product_id", "lingxing_spu", "primary_sku", "external_sync_at", "external_sync_source"]) assert.equal(productColumns.has(column), true);
  const gateColumns = new Set(db.prepare("PRAGMA table_info(product_stage_gates)").all().map((row) => row.name));
  for (const column of ["evidence_note", "confirmed_by", "confirmed_at"]) assert.equal(gateColumns.has(column), true);
  const selectionColumns = new Set(db.prepare("PRAGMA table_info(selection_projects)").all().map((row) => row.name));
  for (const column of ["market_evidence", "competitor_asins", "customer_pain_points", "product_opportunity", "differentiation_plan", "patent_compliance_risk", "target_cost", "cost_ceiling", "validation_plan", "lingxing_reference"]) assert.equal(selectionColumns.has(column), true);
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
  for (const table of ["data_import_batches", "product_operations_snapshots", "data_import_changes"]) assert.equal(tables.has(table), true);
  db.close();
});

test("decision overview reports product-scoped pending work and missing operating data", async () => {
  const bootstrap = (await request(server.baseUrl, "/api/bootstrap")).body;
  const product = bootstrap.products[0];
  const overview = await request(server.baseUrl, `/api/products/${product.id}/decision-overview`);
  assert.equal(overview.response.status, 200);
  assert.equal(overview.body.product.id, product.id);
  assert.equal(Array.isArray(overview.body.gateSummary.gates), true);
  assert.equal(typeof overview.body.keywordSummary.pendingReview, "number");
  assert.equal(overview.body.operationsSnapshot.freshness.status, "missing");
  assert.equal(overview.body.riskSignals.some((signal) => signal.key === "operations_missing"), true);
});

test("operations analysis is product-scoped and exposes missing freshness", async () => {
  const products = (await request(server.baseUrl, "/api/bootstrap")).body.products;
  const first = await request(server.baseUrl, `/api/products/${products[0].id}/operations-analysis?period=30d&limit=24`);
  const second = await request(server.baseUrl, `/api/products/${products[1].id}/operations-analysis?period=30d&limit=24`);
  assert.equal(first.body.productId, products[0].id);
  assert.equal(second.body.productId, products[1].id);
  assert.equal(first.body.latest, null);
  assert.equal(second.body.history.length, 0);
});

test("stage gate manual completion persists without local ERP records", async () => {
  const bootstrap = (await request(server.baseUrl, "/api/bootstrap")).body;
  const member = bootstrap.teamMembers.find((item) => item.status === "启用");
  const noCurrentMember = await request(server.baseUrl, "/api/current-member/work");
  assert.equal(noCurrentMember.response.status, 409);
  const invalidMember = await request(server.baseUrl, "/api/settings", { method: "PUT", body: JSON.stringify({ settings: { current_member_id: "999999" } }) });
  assert.equal(invalidMember.response.status, 400);
  const savedSettings = await request(server.baseUrl, "/api/settings", { method: "PUT", body: JSON.stringify({ settings: { current_member_id: member.id } }) });
  assert.equal(savedSettings.response.status, 200);
  const currentMember = (await request(server.baseUrl, "/api/bootstrap")).body.currentMember;
  assert.equal(currentMember.member.id, member.id);
  const myWork = await request(server.baseUrl, "/api/current-member/work");
  assert.equal(myWork.response.status, 200);
  assert.equal(myWork.body.member.id, member.id);
  const product = bootstrap.products.find((item) => item.stage === "开发中");
  const overview = (await request(server.baseUrl, `/api/products/${product.id}/decision-overview`)).body;
  const gate = overview.gateSummary.gates.find((item) => item.stage === product.stage && item.status !== "已完成");
  const withoutEvidence = await request(server.baseUrl, `/api/records/stageGates/${gate.id}`, { method: "PATCH", body: JSON.stringify({ status: "已完成" }) });
  assert.equal(withoutEvidence.response.status, 400);
  const completed = await request(server.baseUrl, `/api/records/stageGates/${gate.id}`, { method: "PATCH", body: JSON.stringify({ status: "已完成", evidence_note: "领星记录 LX-TEST 已复核" }) });
  assert.equal(completed.body.status, "已完成");
  assert.equal(completed.body.evidence_note, "领星记录 LX-TEST 已复核");
  assert.equal(completed.body.confirmed_by, member.name);
  assert.match(completed.body.confirmed_at, /^\d{4}-\d{2}-\d{2}T/);
  const refreshed = (await request(server.baseUrl, `/api/products/${product.id}/decision-overview`)).body.gateSummary.gates.find((item) => item.id === gate.id);
  assert.equal(refreshed.status, "已完成");
  const reopened = await request(server.baseUrl, `/api/records/stageGates/${gate.id}`, { method: "PATCH", body: JSON.stringify({ status: "待完成" }) });
  assert.equal(reopened.body.evidence_note, "");
  assert.equal(reopened.body.confirmed_by, "");
  assert.equal(reopened.body.confirmed_at, "");
});
