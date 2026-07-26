import OpenAI from "openai";
import { ClassifierConfigurationError, getKeywordClassifierConfig } from "./classifier-config.mjs";
import { AD_ROLES, NEGATIVE_LEVELS, PRIMARY_CATEGORIES, PRODUCT_FITS, SUBCATEGORIES } from "./keyword-service.mjs";

const ROOT_KEYS = ["product", "object", "material", "color", "structure", "quantity", "size", "scenario", "audience", "function", "brand"];
const EXTERNAL_FIELDS = new Set(["keyword_id", "keyword", "primary_category", "subcategories", "relevance_level", "purchase_intent_level", "product_fit", "ad_role", "negative_level", "roots", "confidence", "review_required", "reason"]);

export class DeepSeekClassifierError extends Error {
  constructor(message, { code = "deepseek_request_failed", retryable = false, status = null } = {}) { super(message); this.name = "DeepSeekClassifierError"; this.code = code; this.retryable = retryable; this.status = status; }
}

function safeError(error) {
  if (error instanceof ClassifierConfigurationError) return error;
  const status = Number(error?.status || error?.statusCode || 0) || null;
  if (error?.name === "AbortError" || error?.code === "ETIMEDOUT") return new DeepSeekClassifierError("DeepSeek 请求超时。", { code: "deepseek_timeout", retryable: true });
  if (status === 401 || status === 403) return new DeepSeekClassifierError("DeepSeek 鉴权或权限配置无效。", { code: "deepseek_auth_failed", status });
  if (status === 429) return new DeepSeekClassifierError("DeepSeek 请求受限，请稍后重试。", { code: "deepseek_rate_limited", retryable: true, status });
  if (status >= 500 && status <= 599) return new DeepSeekClassifierError("DeepSeek 服务暂时不可用。", { code: "deepseek_service_unavailable", retryable: true, status });
  return error instanceof DeepSeekClassifierError ? error : new DeepSeekClassifierError("DeepSeek 分类请求失败。", { status });
}

function rootsAreValid(roots) { return roots && typeof roots === "object" && !Array.isArray(roots) && Object.keys(roots).length === ROOT_KEYS.length && ROOT_KEYS.every((key) => Array.isArray(roots[key]) && roots[key].length <= 20 && roots[key].every((value) => typeof value === "string" && value.trim() && value.length <= 80)); }

export function validateDeepSeekItem(raw, keyword) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new DeepSeekClassifierError("模型返回了无效分类项。", { code: "deepseek_output_invalid" });
  const keys = Object.keys(raw);
  if (keys.length !== EXTERNAL_FIELDS.size || keys.some((key) => !EXTERNAL_FIELDS.has(key))) throw new DeepSeekClassifierError("模型返回了未定义字段。", { code: "deepseek_output_invalid" });
  if (Number(raw.keyword_id) !== Number(keyword.id) || raw.keyword !== keyword.keyword) throw new DeepSeekClassifierError("模型返回的关键词与请求不一致。", { code: "deepseek_output_invalid" });
  if (!PRIMARY_CATEGORIES.has(raw.primary_category) || !Array.isArray(raw.subcategories) || raw.subcategories.some((item) => !SUBCATEGORIES.has(item))) throw new DeepSeekClassifierError("模型返回了无效分类枚举。", { code: "deepseek_output_invalid" });
  if (!Number.isInteger(raw.relevance_level) || raw.relevance_level < 0 || raw.relevance_level > 5 || !Number.isInteger(raw.purchase_intent_level) || raw.purchase_intent_level < 1 || raw.purchase_intent_level > 5) throw new DeepSeekClassifierError("模型返回的评分超出允许范围。", { code: "deepseek_output_invalid" });
  if (!PRODUCT_FITS.has(raw.product_fit) || !AD_ROLES.has(raw.ad_role) || !NEGATIVE_LEVELS.has(raw.negative_level) || !Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1 || typeof raw.review_required !== "boolean" || !rootsAreValid(raw.roots) || typeof raw.reason !== "string" || !raw.reason.trim() || raw.reason.length > 240) throw new DeepSeekClassifierError("模型返回字段不符合关键词分类规范。", { code: "deepseek_output_invalid" });
  return { keywordId: keyword.id, primaryCategory: raw.primary_category, subcategories: raw.subcategories, relevanceLevel: raw.relevance_level, purchaseIntentLevel: raw.purchase_intent_level, productFit: raw.product_fit, adRole: raw.ad_role, negativeLevel: raw.negative_level, roots: raw.roots, confidence: raw.confidence, reviewRequired: raw.review_required, reason: raw.reason.trim() };
}

function promptInput({ product, context, keywords }) { return { product: { id: product.id, name: product.name, category: product.category || "", positioning: product.positioning || "" }, keyword_context: { standard_name: context.standard_name || "", product_form: context.product_form || "", materials: context.materials || [], colors: context.colors || [], compatible_objects: context.compatible_objects || [], compatible_specs: context.compatible_specs || [], use_scenarios: context.use_scenarios || [], core_functions: context.core_functions || [], unsupported_functions: context.unsupported_functions || [], irrelevant_objects: context.irrelevant_objects || [], conditional_objects: context.conditional_objects || [] }, keywords: keywords.map((item) => ({ keyword_id: item.id, keyword: item.keyword, search_volume: item.search_volume ?? null, search_volume_tier: item.search_volume_tier || "unknown", competition: item.competition || "", suggested_cpc: item.suggested_cpc ?? null, ad_metrics: item.ad_metrics || {} })) }; }

function buildMessages(input) {
  const example = { items: [{ keyword_id: 1, keyword: "black acrylic card display stand", primary_category: "attribute_exact", subcategories: ["product", "display", "color", "material"], relevance_level: 5, purchase_intent_level: 5, product_fit: "exact", ad_role: "long_tail_conversion", negative_level: "none", roots: { product: ["card display stand"], object: ["card"], material: ["acrylic"], color: ["black"], structure: [], quantity: [], size: [], scenario: [], audience: [], function: ["display"], brand: [] }, confidence: 0.95, review_required: false, reason: "关键词直接描述卡牌展示架及材质颜色，购买目标清晰。" }] };
  const instructions = `你是亚马逊关键词语义分类器。只根据产品资料和关键词文本生成分类建议；不得直接修改广告、竞价、否定词或 Listing。搜索量、竞争度和 CPC 只能辅助解释广告价值，不能改变语义相关性。不得假设产品具备上下文未说明的功能；不确定时降低置信度并设置 review_required 为 true。R5 完全一致，R4 高度相关，R3 场景或需求相关，R2 邻近或部分适配，R1 表面重合，R0 无关。I5 具体产品属性购买，I4 类目购买，I3 场景需求，I2 配件替代，I1 知识灵感 DIY 教程。你必须只输出一个合法 JSON 对象。不要输出 Markdown、代码块、注释、前言、结语或 JSON 之外的任何文字。顶层格式必须严格为 {"items": [...]}。每一个输入关键词必须返回且只能返回一条结果。keyword_id 和 keyword 必须原样复制输入。不得新增关键词、不得省略字段、不得使用 null、不得创造枚举值或未定义字段。完整 JSON 示例：${JSON.stringify(example)}`;
  return [{ role: "system", content: instructions }, { role: "user", content: `请分类以下输入：${JSON.stringify(input)}` }];
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

export class DeepSeekKeywordClassifier {
  constructor({ config = getKeywordClassifierConfig(), client = null, clientFactory = null, sleepFn = sleep } = {}) { this.config = config; this.client = client; this.clientFactory = clientFactory || ((options) => new OpenAI(options)); this.sleepFn = sleepFn; }
  getClient() { if (!this.config.apiKey) throw new ClassifierConfigurationError(); if (!this.client) this.client = this.clientFactory({ apiKey: this.config.apiKey, baseURL: this.config.baseUrl, timeout: this.config.requestTimeoutMs, maxRetries: 0 }); return this.client; }
  async classifyKeywords({ product, context, keywords, signal }) {
    if (!keywords.length) return { items: [], invalid: [], usage: {}, requestId: "", attempts: 0 };
    const input = promptInput({ product, context, keywords }); const messages = buildMessages(input); let lastError;
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
      try {
        const payload = { model: this.config.model, messages, response_format: { type: "json_object" }, max_tokens: this.config.maxOutputTokens, stream: false, extra_body: { thinking: { type: this.config.thinkingEnabled ? "enabled" : "disabled" } } };
        if (this.config.thinkingEnabled) payload.reasoning_effort = this.config.reasoningEffort;
        const completion = await this.getClient().chat.completions.create(payload, { signal }); const choice = completion?.choices?.[0]; const content = choice?.message?.content;
        if (choice?.finish_reason === "length") throw new DeepSeekClassifierError("DeepSeek 输出被截断。", { code: "deepseek_output_truncated", retryable: true });
        if (typeof content !== "string" || !content.trim()) throw new DeepSeekClassifierError("DeepSeek 返回了空内容。", { code: "deepseek_empty_content", retryable: true });
        let parsed; try { parsed = JSON.parse(content); } catch { throw new DeepSeekClassifierError("DeepSeek 返回的 JSON 无法解析。", { code: "deepseek_json_invalid", retryable: true }); }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.items)) throw new DeepSeekClassifierError("DeepSeek JSON 缺少 items。", { code: "deepseek_items_missing", retryable: true });
        const byId = new Map(keywords.map((item) => [item.id, item])); const seen = new Set(); const items = []; const invalid = [];
        for (const raw of parsed.items) { const id = Number(raw?.keyword_id); const keyword = byId.get(id); if (!keyword || seen.has(id)) { invalid.push({ keywordId: Number.isInteger(id) ? id : null, reason: "模型返回了未知或重复关键词。" }); continue; } seen.add(id); try { items.push(validateDeepSeekItem(raw, keyword)); } catch { invalid.push({ keywordId: id, reason: "模型输出校验失败。" }); } }
        for (const keyword of keywords) if (!seen.has(keyword.id)) invalid.push({ keywordId: keyword.id, reason: "模型未返回该关键词结果。" });
        return { items, invalid, usage: { inputTokens: Number(completion?.usage?.prompt_tokens || 0), outputTokens: Number(completion?.usage?.completion_tokens || 0), totalTokens: Number(completion?.usage?.total_tokens || 0) }, requestId: String(completion?._request_id || completion?.request_id || "").slice(0, 200), attempts: attempt + 1 };
      } catch (error) { lastError = safeError(error); if (!lastError.retryable || attempt >= this.config.maxRetries) throw lastError; await this.sleepFn(Math.min(2000, 200 * (2 ** attempt) + Math.floor(Math.random() * 100))); }
    }
    throw lastError;
  }
}
