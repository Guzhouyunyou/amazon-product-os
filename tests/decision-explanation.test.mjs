import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { runKeywordMigrations } from "../server/keywords/keyword-schema.mjs";
import { DECISION_BATCH_SIZE, buildExplanationTargets, decisionBatchSize, explanationInput, mockExplain, validateExplanation } from "../server/keywords/decision-explanation-service.mjs";

const base = (id, overrides = {}) => ({ id, keyword: `card display stand ${id}`, semantic_priority_score: 70, market_opportunity_score: 60, final_research_priority_score: 65, market: {}, competitors: [], classification: { ai_primary_category: "core_exact", ai_product_fit: "exact", ai_negative_level: "none", ai_relevance_level: 5, ai_purchase_intent_level: 4, ai_ad_role: "core_conversion", review_status: "pending_review" }, ...overrides });

test("重点词稳定选择前 20%，并遵守最终字段、否定与冲突规则", () => {
  const rows = Array.from({ length: 41 }, (_, index) => base(index + 1, { final_research_priority_score: 100 - index }));
  rows[0].classification.ai_negative_level = "candidate"; rows[1].classification.ai_primary_category = "irrelevant"; rows[2].classification.final_product_fit = "not_fit"; rows[3].classification.ai_negative_level = "strong"; rows[4].classification.ai_negative_level = "watch";
  const result = buildExplanationTargets(rows);
  assert.equal(result.priorityCount, 8); assert.equal(result.conflictCount, 1);
  assert.ok(result.targets.some((item) => item.id === 1 && item.analysis_type === "conflict_review"));
  assert.ok(!result.targets.some((item) => item.id === 2 && item.analysis_type === "priority"));
  assert.ok(!result.targets.some((item) => item.id === 4 && item.analysis_type === "priority"));
  assert.ok(!result.targets.some((item) => item.id === 5 && item.analysis_type === "negative"));
});

test("前 20% 最低一条、61 条可按 30 条安全拆批，输入哈希追踪市场变化", () => {
  assert.equal(buildExplanationTargets([base(1), base(2), base(3), base(4), base(5)]).priorityCount, 1);
  assert.equal(Math.ceil(61 / DECISION_BATCH_SIZE), 3); assert.equal(decisionBatchSize({ batchSize: 8 }), 8); assert.equal(decisionBatchSize({ batchSize: 99 }), 30);
  const row = { ...base(1), analysis_type: "priority" }; const context = { standard_name: "卡牌展示架", context_version: 1, core_functions: [] };
  const first = explanationInput(row, context).inputHash;
  assert.notEqual(first, explanationInput({ ...row, market: { period_end: "2026-07-26" } }, context).inputHash);
});

test("解释 Schema 严格校验且 Mock 输出可被保存", () => {
  const target = { ...base(9), analysis_type: "negative" }; const valid = validateExplanation(mockExplain(target), target);
  assert.equal(valid.analysisType, "negative"); assert.throws(() => validateExplanation({ ...mockExplain(target), unknown: true }, target)); assert.throws(() => validateExplanation({ ...mockExplain(target), confidence: 2 }, target));
  const priority = { ...base(10), analysis_type: "priority" };
  assert.equal(validateExplanation({ ...mockExplain(priority), mismatch_type: "不适用", recommended_usage: "Listing和广告" }, priority).recommendedUsage, "listing_and_ads");
  assert.equal(validateExplanation({ ...mockExplain(target), recommended_usage: "不适用", negative_match_recommendation: "词组", false_negative_risk: "中" }, target).negativeMatchRecommendation, "phrase");
});

test("解释文本超长时安全截断，枚举错误会定位到字段", () => {
  const target = { ...base(10), analysis_type: "negative" }; const long = { ...mockExplain(target), summary: "很".repeat(100) };
  assert.equal(Array.from(validateExplanation(long, target).summary).length, 80);
  assert.throws(() => validateExplanation({ ...mockExplain(target), negative_match_recommendation: "词组否定" }, target), /negative_match_recommendation/);
});

test("人工阅读的二次解释必须为简体中文，英文完整句不能保存", () => {
  const target = { ...base(11), analysis_type: "priority" };
  assert.throws(() => validateExplanation({ ...mockExplain(target), summary: "This is an English explanation." }, target), /summary_must_be_zh/);
  assert.doesNotThrow(() => validateExplanation({ ...mockExplain(target), summary: "该词与产品高度匹配，建议优先测试。" }, target));
});

test("解释表迁移幂等且不修改现有关键词", () => {
  const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY); CREATE TABLE keywords (id INTEGER PRIMARY KEY, product_id INTEGER, keyword TEXT, created_at TEXT); INSERT INTO products VALUES (1); INSERT INTO keywords VALUES (1,1,'card stand','2026-01-01');");
  runKeywordMigrations(db); runKeywordMigrations(db);
  assert.equal(db.prepare("SELECT count(*) count FROM keywords").get().count, 1); assert.equal(db.prepare("SELECT count(*) count FROM sqlite_master WHERE type='table' AND name='keyword_decision_explanations'").get().count, 1); db.close();
});
