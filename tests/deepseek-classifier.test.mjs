import assert from "node:assert/strict";
import test from "node:test";
import { ClassifierConfigurationError, getKeywordClassifierConfig } from "../server/keywords/classifier-config.mjs";
import { createKeywordClassifier } from "../server/keywords/classifier-provider.mjs";
import { buildDeepSeekPromptInput, DeepSeekClassifierError, DeepSeekKeywordClassifier } from "../server/keywords/deepseek-classifier.mjs";

const keywords = [{ id: 1, keyword: "card display stand" }, { id: 2, keyword: "card storage box" }];
const product = { id: 7, name: "卡牌展示架", category: "Display Stands" };
const context = { standard_name: "Trading card display stand", product_form: "Desktop acrylic stand", core_functions: ["display cards"], unsupported_functions: ["storage"] };
const roots = { product: ["card display stand"], object: ["card"], material: [], color: [], structure: [], quantity: [], size: [], scenario: [], audience: [], function: ["display"], brand: [] };
const item = (keyword, changes = {}) => ({ keyword_id: keyword.id, keyword: keyword.keyword, translation_zh: "卡牌展示架", primary_category: "core_exact", subcategories: ["product", "display"], relevance_level: 5, purchase_intent_level: 5, product_fit: "exact", ad_role: "core_conversion", negative_level: "none", roots, confidence: 0.95, review_required: false, reason: "关键词直接指向当前卡牌展示架。", market_note: "市场数据仅用于人工评估。", ...changes });
const config = (overrides = {}) => ({ ...getKeywordClassifierConfig({ KEYWORD_CLASSIFIER_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "test-secret-key", DEEPSEEK_MAX_RETRIES: "0" }), ...overrides });
const response = (content, extra = {}) => ({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }, _request_id: "req-test", ...extra });
const classifierFor = (steps, overrides = {}) => {
  let calls = 0;
  const client = { chat: { completions: { create: async () => { const step = steps[Math.min(calls++, steps.length - 1)]; if (step instanceof Error) throw step; return step; } } } };
  return { classifier: new DeepSeekKeywordClassifier({ config: config(overrides), client, sleepFn: async () => {} }), calls: () => calls };
};

test("DeepSeek 分类器解析合法 JSON 并仅读取 content", async () => {
  const testCase = classifierFor([response(JSON.stringify({ items: keywords.map((keyword) => item(keyword)) }))]);
  const result = await testCase.classifier.classifyKeywords({ product, context, keywords });
  assert.equal(result.items.length, 2); assert.equal(result.invalid.length, 0); assert.equal(result.items[0].translationZh, "卡牌展示架"); assert.equal(result.usage.totalTokens, 20); assert.equal(result.requestId, "req-test");
});

test("DeepSeek 单次请求硬性限制为 40 个关键词", async () => {
  const testCase = classifierFor([response(JSON.stringify({ items: [] }))]);
  const oversized = Array.from({ length: 41 }, (_, index) => ({ id: index + 1, keyword: `keyword ${index + 1}` }));
  await assert.rejects(() => testCase.classifier.classifyKeywords({ product, context, keywords: oversized }), (error) => error instanceof DeepSeekClassifierError && error.code === "deepseek_batch_too_large");
  assert.equal(testCase.calls(), 0);
});

test("DeepSeek 中文释义缺失或超长不会阻断分类保存", async () => {
  const tooLong = "卡".repeat(81);
  const testCase = classifierFor([response(JSON.stringify({ items: [item(keywords[0], { translation_zh: undefined }), item(keywords[1], { translation_zh: tooLong })] }))]);
  const result = await testCase.classifier.classifyKeywords({ product, context, keywords });
  assert.equal(result.items.length, 2); assert.equal(result.invalid.length, 0);
  assert.deepEqual(result.items.map((entry) => entry.translationZh), ["", ""]);
});

test("DeepSeek 市场说明需要是受限字符串，且输入只包含精简市场摘要", async () => {
  const valid = classifierFor([response(JSON.stringify({ items: [item(keywords[0], { market_note: "月搜索量为 4,151。" })] }))]);
  const result = await valid.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] });
  assert.equal(result.items[0].marketNote, "月搜索量为 4,151。");
  const tooLong = classifierFor([response(JSON.stringify({ items: [item(keywords[0], { market_note: "市".repeat(241) })] }))]);
  const invalid = await tooLong.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] });
  assert.equal(invalid.items.length, 0);

  const input = buildDeepSeekPromptInput({ product, context, keywords: [{ ...keywords[0], market_metrics: { monthly_search_volume: 4151, ppc_phrase_bid: 1.2 }, competitor_visibility: { source_asin: "B0GL1XGNQM", organic_rank: 4, organic_rank_status: "ranked" }, deterministic_scores: { market_opportunity_score: 72 }, data_freshness: { source: "seller_sprite", period_end: "2026-07-26" }, raw_row_json: { top10_asins_json: ["B0GL1XGNQM"] }, authorization: "should-never-send" }] });
  const serialized = JSON.stringify(input);
  assert.ok(serialized.includes("monthly_search_volume"));
  assert.equal(serialized.includes("top10_asins_json"), false);
  assert.equal(serialized.includes("should-never-send"), false);
  assert.equal(serialized.includes("DEEPSEEK_API_KEY"), false);
});

test("DeepSeek 缺失空词根时补全为空数组，但仍拒绝未知词根", async () => {
  const partialRoots = { product: ["card display stand"], object: ["card"], function: ["display"] };
  const valid = classifierFor([response(JSON.stringify({ items: [item(keywords[0], { roots: partialRoots })] }))]);
  const validResult = await valid.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] });
  assert.equal(validResult.items.length, 1);
  assert.deepEqual(validResult.items[0].roots.material, []);
  assert.deepEqual(validResult.items[0].roots.brand, []);

  const invalid = classifierFor([response(JSON.stringify({ items: [item(keywords[0], { roots: { ...partialRoots, unknown_root: [] } })] }))]);
  const invalidResult = await invalid.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] });
  assert.equal(invalidResult.items.length, 0);
  assert.equal(invalidResult.invalid.length, 1);
  assert.equal(invalidResult.invalid[0].reason, "模型返回的词根结构不符合规范。");
});

test("DeepSeek 无效输出被安全拦截而非保存", async () => {
  const cases = [
    [response(""), "deepseek_empty_content"], [response("not-json"), "deepseek_json_invalid"],
    [response(JSON.stringify({})), "deepseek_items_missing"], [response("{\"items\":["), "deepseek_json_invalid"],
    [{ choices: [{ finish_reason: "length", message: { content: JSON.stringify({ items: [item(keywords[0])] }) } }] }, "deepseek_output_truncated"],
  ];
  for (const [apiResponse, code] of cases) {
    const testCase = classifierFor([apiResponse]);
    await assert.rejects(() => testCase.classifier.classifyKeywords({ product, context, keywords }), (error) => error instanceof DeepSeekClassifierError && error.code === code);
  }
});

test("DeepSeek 将未知 ID、重复 ID、字段缺失、无效枚举和越界置信度作为单项失败", async () => {
  const malformed = [
    item(keywords[0], { keyword_id: 99 }), item(keywords[0]), item(keywords[0]),
    item(keywords[1], { primary_category: "invented" }), item(keywords[1], { confidence: 1.2 }),
  ];
  const testCase = classifierFor([response(JSON.stringify({ items: malformed }))]);
  const result = await testCase.classifier.classifyKeywords({ product, context, keywords });
  assert.equal(result.items.length, 1); assert.ok(result.invalid.length >= 4);
  assert.ok(result.invalid.some((entry) => entry.reason === "模型返回了无效分类枚举。"));
});

test("DeepSeek 部分合法结果保留，并标记缺失项目", async () => {
  const testCase = classifierFor([response(JSON.stringify({ items: [item(keywords[0])] }))]);
  const result = await testCase.classifier.classifyKeywords({ product, context, keywords });
  assert.equal(result.items.length, 1); assert.equal(result.invalid.length, 1); assert.equal(result.invalid[0].keywordId, 2);
});

test("DeepSeek 只对 429 和超时有限重试，401 不重试", async () => {
  const rateLimited = Object.assign(new Error("rate"), { status: 429 });
  const successful = response(JSON.stringify({ items: [item(keywords[0])] }));
  const retryCase = classifierFor([rateLimited, successful], { maxRetries: 1 });
  await retryCase.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] }); assert.equal(retryCase.calls(), 2);
  const authError = Object.assign(new Error("auth"), { status: 401 });
  const authCase = classifierFor([authError], { maxRetries: 3 });
  await assert.rejects(() => authCase.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] }), (error) => error.code === "deepseek_auth_failed"); assert.equal(authCase.calls(), 1);
  const timeout = Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
  const timeoutCase = classifierFor([timeout], { maxRetries: 0 });
  await assert.rejects(() => timeoutCase.classifier.classifyKeywords({ product, context, keywords: [keywords[0]] }), (error) => error.code === "deepseek_timeout");
});

test("provider 配置缺 Key 明确失败，Mock 不创建 DeepSeek 客户端", async () => {
  const missingKey = new DeepSeekKeywordClassifier({ config: config({ apiKey: "" }) });
  await assert.rejects(() => missingKey.classifyKeywords({ product, context, keywords: [keywords[0]] }), ClassifierConfigurationError);
  let factoryCalled = false;
  const mock = createKeywordClassifier({ config: getKeywordClassifierConfig({ KEYWORD_CLASSIFIER_PROVIDER: "mock" }), deepseekClientFactory: () => { factoryCalled = true; } });
  const result = await mock.classifyKeywords({ product, context, keywords: [keywords[0]] });
  assert.equal(result.items.length, 1); assert.equal(factoryCalled, false);
});
