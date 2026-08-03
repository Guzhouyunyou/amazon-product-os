export const PRIMARY_CATEGORIES = new Set([
  "core_exact", "attribute_exact", "object_spec", "scenario_function_audience",
  "adjacent_category", "competitor_brand", "exploration", "irrelevant",
]);
export const SUBCATEGORIES = new Set([
  "product", "object", "material", "color", "structure", "capacity", "quantity", "size",
  "compatibility", "scenario", "audience", "function", "problem", "brand", "competitor",
  "gift", "storage", "display", "protection", "wall_mounted", "desktop", "informational", "diy",
]);
export const PRODUCT_FITS = new Set(["exact", "mostly", "conditional", "possible", "not_fit"]);
export const AD_ROLES = new Set([
  "core_conversion", "long_tail_conversion", "traffic_acquisition", "discovery",
  "scenario_expansion", "competitor_interception", "listing_indexing", "negative_candidate",
]);
export const NEGATIVE_LEVELS = new Set(["none", "watch", "candidate", "strong"]);

export function normalizeKeyword(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function tokenCount(value) {
  const normalized = normalizeKeyword(value);
  return normalized ? normalized.split(" ").length : 0;
}

export function parseNullableNumber(value) {
  if (value === undefined || value === null || value === "") return null;
  const normalized = String(value).replace(/[$,￥¥\s]/g, "");
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function parseSafeJson(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

export function parseStringArray(value) {
  const parsed = Array.isArray(value) ? value : parseSafeJson(value, []);
  return Array.isArray(parsed) ? parsed.map((item) => String(item).trim()).filter(Boolean) : [];
}

export function stringifyStringArray(value) {
  return JSON.stringify(parseStringArray(value));
}

export function calculateVolumeTiers(keywords) {
  const values = keywords.map((item) => Number(item.search_volume)).filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => b - a);
  if (!values.length) return new Map(keywords.map((item) => [item.id, "unknown"]));
  const thresholds = [0.1, 0.3, 0.6, 0.85].map((fraction) => values[Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1)]);
  return new Map(keywords.map((item) => {
    const volume = Number(item.search_volume);
    if (!Number.isFinite(volume) || volume <= 0) return [item.id, "unknown"];
    if (volume >= thresholds[0]) return [item.id, "S"];
    if (volume >= thresholds[1]) return [item.id, "A"];
    if (volume >= thresholds[2]) return [item.id, "B"];
    if (volume >= thresholds[3]) return [item.id, "C"];
    return [item.id, "D"];
  }));
}

export function aggregateAdMetrics(keyword, adSearchTerms) {
  const normalized = normalizeKeyword(keyword.normalized_keyword || keyword.keyword);
  const rows = adSearchTerms.filter((item) => normalizeKeyword(item.term) === normalized);
  const clicks = rows.reduce((sum, item) => sum + Number(item.clicks || 0), 0);
  const spend = rows.reduce((sum, item) => sum + Number(item.spend || 0), 0);
  const sales = rows.reduce((sum, item) => sum + Number(item.sales || 0), 0);
  return { clicks, spend, sales, acos: sales > 0 ? Number(((spend / sales) * 100).toFixed(2)) : null };
}

export function calculateResearchPriorityScore({ primaryCategory, relevanceLevel, purchaseIntentLevel, productFit, searchVolumeTier, competition, negativeLevel }) {
  // Kept as a compatibility wrapper for older callers. Market fields are
  // intentionally ignored: semantic priority must only use semantic inputs.
  return calculateSemanticPriorityScore({ primaryCategory, relevanceLevel, purchaseIntentLevel, productFit, negativeLevel });
}

export function calculateSemanticPriorityScore({ primaryCategory, relevanceLevel, purchaseIntentLevel, productFit, negativeLevel }) {
  if (primaryCategory === "irrelevant") return 0;
  const fitScores = { exact: 30, mostly: 24, conditional: 15, possible: 8, not_fit: 0 };
  const categoryScores = { core_exact: 20, attribute_exact: 16, object_spec: 10, scenario_function_audience: 5, adjacent_category: -5, competitor_brand: -10, exploration: -15, irrelevant: -60 };
  const negativeScores = { none: 0, watch: -5, candidate: -25, strong: -60 };
  let result = Number(relevanceLevel || 0) * 6 + Math.max(0, Number(purchaseIntentLevel || 1) - 1) * 5 +
    (fitScores[productFit] ?? 0) + (categoryScores[primaryCategory] ?? 0) + (negativeScores[negativeLevel] ?? 0);
  if (Number(relevanceLevel) <= 0) result = Math.min(result, 5);
  else if (Number(relevanceLevel) <= 1) result = Math.min(result, 10);
  if (primaryCategory === "irrelevant" || productFit === "not_fit") result = Math.min(result, 10);
  if (negativeLevel === "strong") result = Math.min(result, 5);
  return Math.max(0, Math.min(100, Math.round(result)));
}

export function validateClassification(item) {
  if (!PRIMARY_CATEGORIES.has(item.primaryCategory)) throw new Error("Mock 分类返回了未知主分类。");
  if (!Array.isArray(item.subcategories) || item.subcategories.some((item) => !SUBCATEGORIES.has(item))) throw new Error("Mock 分类返回了未知子标签。");
  if (!Number.isInteger(item.relevanceLevel) || item.relevanceLevel < 0 || item.relevanceLevel > 5) throw new Error("相关性必须在 0 到 5 之间。");
  if (!Number.isInteger(item.purchaseIntentLevel) || item.purchaseIntentLevel < 1 || item.purchaseIntentLevel > 5) throw new Error("购买意图必须在 1 到 5 之间。");
  if (!PRODUCT_FITS.has(item.productFit) || !AD_ROLES.has(item.adRole) || !NEGATIVE_LEVELS.has(item.negativeLevel)) throw new Error("Mock 分类返回了未知枚举值。");
  if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) throw new Error("置信度必须在 0 到 1 之间。");
  return item;
}

export function toPublicClassification(row) {
  if (!row) return null;
  const { ai_subcategories_json, ai_roots_json, final_subcategories_json, input_snapshot_json, ...rest } = row;
  return {
    ...rest,
    ai_subcategories: parseStringArray(ai_subcategories_json),
    ai_roots: parseSafeJson(ai_roots_json, []),
    final_subcategories: parseStringArray(final_subcategories_json),
    input_snapshot: parseSafeJson(input_snapshot_json, {}),
  };
}

export function toPublicContext(row) {
  if (!row) return null;
  const jsonFields = ["materials", "colors", "structures", "compatible_objects", "compatible_specs", "target_audiences", "use_scenarios", "core_functions", "unsupported_functions", "irrelevant_objects", "conditional_objects"];
  const result = { ...row };
  for (const field of jsonFields) {
    result[field] = parseStringArray(row[`${field}_json`]);
    delete result[`${field}_json`];
  }
  return result;
}

export function toPublicRun(row) {
  if (!row) return null;
  const { input_snapshot_json, request_ids_json, ...rest } = row;
  return { ...rest, input_snapshot: parseSafeJson(input_snapshot_json, {}), request_ids: parseStringArray(request_ids_json) };
}

export function contextIsComplete(context) {
  return Boolean(context?.standard_name?.trim() && context?.product_form?.trim() && parseStringArray(context?.core_functions_json ?? context?.core_functions).length && parseStringArray(context?.unsupported_functions_json ?? context?.unsupported_functions).length);
}
