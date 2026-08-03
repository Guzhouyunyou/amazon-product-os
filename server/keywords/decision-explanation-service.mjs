import { createHash } from "node:crypto";
import OpenAI from "openai";
import { ClassifierConfigurationError } from "./classifier-config.mjs";

// v2: 所有用于人工审核的说明文字统一为简体中文；枚举代码仍保持英文，便于程序校验。
export const DECISION_PROMPT_VERSION = "keyword-decision-explanation-v2";
export const DECISION_BATCH_SIZE = 30;
export function decisionBatchSize(config = {}) {
  // 解释结果比分类结果长得多：按现有 DeepSeek 关键词批量配置收紧，绝不超过规格上限 30。
  return Math.min(DECISION_BATCH_SIZE, Math.max(1, Number(config.batchSize || 8)));
}
const TYPES = new Set(["priority", "negative", "conflict_review"]);
const MISMATCH = new Set(["wrong_object", "wrong_product_form", "wrong_function", "wrong_scenario", "wrong_audience", "wrong_material", "wrong_size_or_spec", "wrong_compatibility", "competitor_brand", "informational_only", "ambiguous", "other"]);
const MATCH = new Set(["exact", "phrase", "observe", "do_not_negative"]);
const RISK = new Set(["low", "medium", "high"]);
const USAGE = new Set(["title", "bullet_points", "search_terms", "exact_ads", "phrase_ads", "listing_and_ads", "exploration_only", "do_not_use"]);
const ENUM_ALIASES = {
  mismatchType: { wrong_category: "wrong_object", wrong_item: "wrong_object", brand: "competitor_brand", "不适用": "", "其他": "other" },
  negativeMatch: { exact_match: "exact", phrase_match: "phrase", "精准": "exact", "词组": "phrase", "观察": "observe", "不建议否定": "do_not_negative", "不否定": "do_not_negative", "不适用": "" },
  falseRisk: { low_risk: "low", medium_risk: "medium", high_risk: "high", "低": "low", "中": "medium", "高": "high", "不适用": "" },
  usage: { listing_ads: "listing_and_ads", "listing和广告": "listing_and_ads", "不使用": "do_not_use", "不建议使用": "do_not_use", "不适用": "" },
};
const text = (value, max) => typeof value === "string" && value.trim() ? Array.from(value.trim()).slice(0, max).join("") : "";
const containsChinese = (value) => /[\u3400-\u9fff]/.test(value || "");
const effective = (c, name) => c?.[`final_${name}`] ?? c?.[`ai_${name}`] ?? null;
const stable = (value) => JSON.stringify(value, Object.keys(value).sort());

export function buildExplanationTargets(rows, scope = "priority_and_negative", selectedIds = []) {
  const candidates = rows.filter((row) => {
    const c = row.classification || {}; const category = effective(c, "primary_category"); const fit = effective(c, "product_fit"); const negative = effective(c, "negative_level");
    return !row.deleted_at && c && category !== "irrelevant" && fit !== "not_fit" && negative !== "strong" && c.review_status !== "rejected";
  }).sort((a, b) => Number(b.final_research_priority_score ?? b.research_priority_score ?? 0) - Number(a.final_research_priority_score ?? a.research_priority_score ?? 0) || Number(b.semantic_priority_score || 0) - Number(a.semantic_priority_score || 0) || Number(b.market_opportunity_score || 0) - Number(a.market_opportunity_score || 0) || a.id - b.id);
  const priority = candidates.slice(0, Math.max(1, Math.ceil(candidates.length * .2))).map((row) => ({ ...row, analysis_type: "priority" }));
  const negative = rows.filter((row) => ["candidate", "strong"].includes(effective(row.classification || {}, "negative_level"))).map((row) => ({ ...row, analysis_type: "negative" }));
  const priorityIds = new Set(priority.map((row) => row.id)); const negativeIds = new Set(negative.map((row) => row.id));
  const merged = new Map();
  priority.forEach((row) => merged.set(row.id, row)); negative.forEach((row) => merged.set(row.id, priorityIds.has(row.id) ? { ...row, analysis_type: "conflict_review" } : row));
  let targets = [...merged.values()];
  if (scope === "priority_only") targets = targets.filter((item) => item.analysis_type === "priority");
  if (scope === "negative_only") targets = targets.filter((item) => item.analysis_type === "negative");
  if (scope === "selected") targets = targets.filter((item) => selectedIds.includes(item.id));
  return { targets, priorityCount: priority.length, negativeCount: negative.length, conflictCount: targets.filter((item) => item.analysis_type === "conflict_review").length };
}

export function explanationInput(row, context, promptVersion = DECISION_PROMPT_VERSION) {
  const c = row.classification || {}; const market = row.market || {}; const competitors = row.competitors || [];
  const payload = { keyword_id: row.id, keyword: row.keyword, analysis_type: row.analysis_type, product_context: { standard_name: context.standard_name || "", product_form: context.product_form || "", core_functions: context.core_functions || [], unsupported_functions: context.unsupported_functions || [], compatible_objects: context.compatible_objects || [], irrelevant_objects: context.irrelevant_objects || [], context_version: context.context_version || 0 }, semantic_result: { primary_category: effective(c, "primary_category"), relevance_level: effective(c, "relevance_level"), purchase_intent_level: effective(c, "purchase_intent_level"), product_fit: effective(c, "product_fit"), ad_role: effective(c, "ad_role"), negative_level: effective(c, "negative_level") }, scores: { semantic_priority_score: row.semantic_priority_score ?? null, market_opportunity_score: row.market_opportunity_score ?? null, competitor_validation_score: row.competitor_validation_score ?? null, final_research_priority_score: row.final_research_priority_score ?? row.research_priority_score ?? null }, market_metrics: { monthly_search_volume: market.monthly_search_volume ?? null, search_to_purchase_rate: market.search_to_purchase_rate ?? null, demand_supply_ratio: market.demand_supply_ratio ?? null, ppc_phrase_bid: market.ppc_phrase_bid ?? null, title_density: market.title_density ?? null, product_count: market.product_count ?? null, period_end: market.period_end ?? null }, competitor_summary: { competitor_count: competitors.length, best_organic_rank: competitors.map((x) => x.asin_organic_rank).filter(Number.isFinite).sort((a,b)=>a-b)[0] ?? null, best_ad_rank: competitors.map((x) => x.asin_ad_rank).filter(Number.isFinite).sort((a,b)=>a-b)[0] ?? null, period_end: competitors.map((x) => x.period_end).sort().at(-1) ?? null }, prompt_version: promptVersion };
  return { payload, inputHash: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
}

export function validateExplanation(raw, target) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some((key) => !["keyword_id","analysis_type","summary","semantic_reason","market_reason","competitor_reason","risk_note","mismatch_type","actual_search_intent","negative_match_recommendation","false_negative_risk","recommended_usage","recommended_action","confidence"].includes(key))) throw new Error("模型返回字段不符合解释规范。");
  if (Number(raw.keyword_id) !== Number(target.id) || raw.analysis_type !== target.analysis_type || !TYPES.has(raw.analysis_type)) throw new Error("模型返回关键词或解释类型不匹配。");
  const clean = (value, aliases = {}) => { const normalized = typeof value === "string" ? value.trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_") : ""; return aliases[normalized] ?? aliases[String(value || "").trim()] ?? normalized; };
  const item = { keywordId: target.id, analysisType: raw.analysis_type, summary: text(raw.summary,80), semanticReason: text(raw.semantic_reason,140), marketReason: text(raw.market_reason,140), competitorReason: text(raw.competitor_reason,120), riskNote: text(raw.risk_note,100), mismatchType: clean(raw.mismatch_type, ENUM_ALIASES.mismatchType), actualSearchIntent: text(raw.actual_search_intent,120), negativeMatchRecommendation: clean(raw.negative_match_recommendation, ENUM_ALIASES.negativeMatch), falseNegativeRisk: clean(raw.false_negative_risk, ENUM_ALIASES.falseRisk), recommendedUsage: clean(raw.recommended_usage, ENUM_ALIASES.usage), recommendedAction: text(raw.recommended_action,120), confidence: Number(raw.confidence) };
  // 这些字段不属于该解释类型的业务输出，不能因模型随手填的说明文字而阻断可用结果。
  if (item.analysisType === "priority") { item.mismatchType = ""; item.actualSearchIntent = ""; item.negativeMatchRecommendation = ""; item.falseNegativeRisk = ""; }
  if (item.analysisType === "negative") item.recommendedUsage = "";
  if (item.analysisType === "conflict_review") { item.mismatchType = ""; item.actualSearchIntent = ""; item.negativeMatchRecommendation = ""; item.falseNegativeRisk = ""; item.recommendedUsage = ""; }
  const invalid = [];
  if (!item.summary) invalid.push("summary"); if (!item.semanticReason) invalid.push("semantic_reason"); if (!item.recommendedAction) invalid.push("recommended_action");
  // 说明性字段面向中文审核人员；枚举字段仍按英文代码保存。空的非适用字段不要求中文。
  [
    ["summary", item.summary], ["semantic_reason", item.semanticReason], ["market_reason", item.marketReason],
    ["competitor_reason", item.competitorReason], ["risk_note", item.riskNote], ["actual_search_intent", item.actualSearchIntent],
    ["recommended_action", item.recommendedAction],
  ].forEach(([field, value]) => { if (value && !containsChinese(value)) invalid.push(`${field}_must_be_zh`); });
  if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) invalid.push("confidence");
  if (item.mismatchType && !MISMATCH.has(item.mismatchType)) invalid.push("mismatch_type");
  if (item.negativeMatchRecommendation && !MATCH.has(item.negativeMatchRecommendation)) invalid.push("negative_match_recommendation");
  if (item.falseNegativeRisk && !RISK.has(item.falseNegativeRisk)) invalid.push("false_negative_risk");
  if (item.recommendedUsage && !USAGE.has(item.recommendedUsage)) invalid.push("recommended_usage");
  if (invalid.length) throw new Error(`模型解释字段无效：${invalid.join(",")}。`);
  return item;
}

export function mockExplain(target) {
  const keyword = target.keyword;
  if (target.analysis_type === "negative") return { keyword_id: target.id, analysis_type: target.analysis_type, summary: `“${keyword}”与当前产品目标不匹配。`, semantic_reason: "原始英文词的对象或用途与产品上下文不一致。", market_reason: "市场数据仅用于辅助判断，不改变语义结论。", competitor_reason: "竞品可见性不代表该词适合当前产品。", risk_note: "执行前请人工确认避免误伤相关长尾词。", mismatch_type: "wrong_object", actual_search_intent: "用户可能在寻找其他对象或用途的商品。", negative_match_recommendation: "phrase", false_negative_risk: "medium", recommended_usage: "do_not_use", recommended_action: "建议人工审核后作为词组否定候选，不自动执行。", confidence: .86 };
  if (target.analysis_type === "conflict_review") return { keyword_id: target.id, analysis_type: target.analysis_type, summary: `“${keyword}”的优先级与否定结论存在冲突。`, semantic_reason: "语义结论与当前商业优先级信号需要人工复核。", market_reason: "市场数据不能覆盖语义适配判断。", competitor_reason: "竞品可见性仅作辅助证据。", risk_note: "不建议自动用于 Listing 或广告。", mismatch_type: "ambiguous", actual_search_intent: "需结合产品规格和最终分类进一步确认。", negative_match_recommendation: "do_not_negative", false_negative_risk: "high", recommended_usage: "do_not_use", recommended_action: "请人工检查最终分类、评分和市场数据后再决定。", confidence: .75 };
  return { keyword_id: target.id, analysis_type: target.analysis_type, summary: `“${keyword}”进入当前产品重点研究范围。`, semantic_reason: "原始英文关键词与产品形态、对象或用途具有较高关联。", market_reason: "市场快照为后续验证提供需求与竞争参考。", competitor_reason: "竞品快照可作为可见性验证，但不代表必然转化。", risk_note: "仍需结合实际投放和 Listing 测试验证。", mismatch_type: "", actual_search_intent: "", negative_match_recommendation: "", false_negative_risk: "", recommended_usage: "listing_and_ads", recommended_action: "建议人工审核后纳入 Listing 与广告测试计划。", confidence: .84 };
}

export async function explainWithProvider({ config, targets, clientFactory } = {}) {
  if (config.provider === "mock") return { items: targets.map(mockExplain), usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, requestId: "" };
  if (!config.apiKey) throw new ClassifierConfigurationError("DeepSeek 分类器缺少 DEEPSEEK_API_KEY，未切换到 Mock。");
  const client = clientFactory ? clientFactory() : new OpenAI({ apiKey: config.apiKey, baseURL: config.baseUrl, timeout: config.requestTimeoutMs });
  const inputs = targets.map((target) => target.input.payload);
  const prompt = `你正在对已经完成语义分类和商业评分的 Amazon 关键词做二次决策解释。不得重新分类或重算分数；市场数据不能使无关词变相关；缺失数据不得猜测；不得自动执行广告或修改 Listing。

所有给人工阅读的说明性文本必须使用简体中文：summary、semantic_reason、market_reason、competitor_reason、risk_note、actual_search_intent、recommended_action。不得输出英文完整句。产品品牌、ASIN、缩写或原始英文关键词可按原样保留在中文句子中。枚举字段必须保持下方规定的英文代码，不能翻译。

必须只输出一个完整、合法 JSON 对象，禁止 Markdown、代码块、注释和额外字段。顶层必须为 {"items":[]}。每个输入关键词必须返回且只能返回一项，keyword_id 和 analysis_type 必须原样复制；每一项必须包含所有字段：keyword_id,analysis_type,summary,semantic_reason,market_reason,competitor_reason,risk_note,mismatch_type,actual_search_intent,negative_match_recommendation,false_negative_risk,recommended_usage,recommended_action,confidence。所有枚举字段只能使用以下英文代码：mismatch_type = wrong_object|wrong_product_form|wrong_function|wrong_scenario|wrong_audience|wrong_material|wrong_size_or_spec|wrong_compatibility|competitor_brand|informational_only|ambiguous|other；negative_match_recommendation = exact|phrase|observe|do_not_negative；false_negative_risk = low|medium|high；recommended_usage = title|bullet_points|search_terms|exact_ads|phrase_ads|listing_and_ads|exploration_only|do_not_use。无适用值填空字符串，不得使用中文或 N/A。confidence 必须为 0 到 1 的小数。示例：{"items":[{"keyword_id":123,"analysis_type":"priority","summary":"该词与卡牌展示架高度相关，建议优先研究。","semantic_reason":"搜索对象和产品形态直接匹配。","market_reason":"市场数据可作为需求和竞争验证依据。","competitor_reason":"存在可参考的竞品可见性数据。","risk_note":"仍需通过小预算投放验证转化。","mismatch_type":"","actual_search_intent":"","negative_match_recommendation":"","false_negative_risk":"","recommended_usage":"listing_and_ads","recommended_action":"人工审核后纳入 Listing 与广告测试计划。","confidence":0.8}]}。\n输入：${JSON.stringify(inputs)}`;
  const completion = await client.chat.completions.create({ model: config.model, messages: [{ role: "system", content: "输出严格 JSON。" }, { role: "user", content: prompt }], response_format: { type: "json_object" }, max_tokens: config.maxOutputTokens, stream: false, extra_body: { thinking: { type: config.thinkingEnabled ? "enabled" : "disabled" } }, ...(config.thinkingEnabled ? { reasoning_effort: config.reasoningEffort } : {}) });
  const content = completion?.choices?.[0]?.message?.content; if (!content?.trim()) throw new Error("DeepSeek 未返回完整解释 JSON。");
  let parsed; try { parsed = JSON.parse(content); } catch { throw new Error("DeepSeek 解释 JSON 解析失败。"); }
  if (!Array.isArray(parsed?.items)) throw new Error("DeepSeek 解释结果缺少 items。");
  return { items: parsed.items, usage: { inputTokens: Number(completion.usage?.prompt_tokens || 0), outputTokens: Number(completion.usage?.completion_tokens || 0), totalTokens: Number(completion.usage?.total_tokens || 0) }, requestId: String(completion?._request_id || completion?.id || "").slice(0,200) };
}
