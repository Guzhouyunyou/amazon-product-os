import Papa from "papaparse";

const aliases = {
  keyword: ["keyword", "关键词", "search term", "搜索词"], keyword_type: ["keyword_type", "关键词类型", "词类型"], intent: ["intent", "意图"],
  search_volume: ["search_volume", "search volume", "搜索量", "月搜索量"], trend: ["trend", "趋势"], competition: ["competition", "竞争度", "竞争"],
  suggested_cpc: ["suggested_cpc", "suggested cpc", "cpc", "建议cpc", "建议 cpc"], relevance: ["relevance", "相关度"], organic_rank: ["organic_rank", "organic rank", "自然排名"], ad_status: ["ad_status", "广告状态", "投放状态"], listing_placement: ["listing_placement", "listing布局", "布局位置"], marketplace: ["marketplace", "站点", "market"],
};

export const text = (value, fallback = "—") => value === undefined || value === null || value === "" ? fallback : String(value);
export const number = (value, digits = 0) => Number.isFinite(Number(value)) ? Number(value).toLocaleString("zh-CN", { maximumFractionDigits: digits }) : "—";
export const dateTime = (value) => value ? String(value).replace("T", " ").slice(0, 16) : "—";
export const confidence = (value) => Number.isFinite(Number(value)) ? `${Math.round(Number(value) * 100)}%` : "—";
export const percent = (value, digits = 1) => Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(digits)}%` : "—";
export const rank = (value, status) => Number(value) > 0 ? `#${number(value)}` : status === "not_ranked_top_3_pages" ? "前 3 页无排名" : "—";
export const rankSortValue = (value, status) => Number(value) > 0 ? Number(value) : status === "not_ranked_top_3_pages" ? 1_000_000 : 2_000_000;
export const normalizeKeyword = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const decisionCodeLabels = {
  core_exact: "核心精准词", attribute_exact: "属性精准词", object_spec: "对象或规格词", scenario_function_audience: "场景、功能或人群词", adjacent_category: "邻近类目词", competitor_brand: "竞品或品牌词", exploration: "探索词", irrelevant: "无关词",
  exact: "完全适配", mostly: "大部分适配", conditional: "条件适配", possible: "可能适配", not_fit: "不适配",
  core_conversion: "核心成交", long_tail_conversion: "长尾成交", traffic_acquisition: "流量获取", discovery: "探索拓词", scenario_expansion: "场景扩展", competitor_interception: "竞品截流", listing_indexing: "Listing 收录", negative_candidate: "否定候选",
  wrong_object: "对象不匹配", wrong_product_form: "产品形态不匹配", wrong_function: "功能不匹配", wrong_scenario: "场景不匹配", wrong_audience: "人群不匹配", wrong_material: "材质不匹配", wrong_size_or_spec: "尺寸或规格不匹配", wrong_compatibility: "兼容性不匹配", competitor_brand: "竞品或品牌词", informational_only: "仅信息查询", ambiguous: "含义不明确",
  phrase: "词组否定", observe: "观察", do_not_negative: "暂不否定", listing_and_ads: "Listing 与广告测试", exact_ads: "精准广告", phrase_ads: "词组广告", search_terms: "Search Terms", bullet_points: "五点描述", title: "标题", exploration_only: "仅探索", do_not_use: "不建议使用",
};
export const humanizeDecisionText = (value) => String(value || "").replace(/\b[a-z]+(?:_[a-z]+)+\b|\b(?:exact|mostly|conditional|possible|phrase|observe|title|ambiguous)\b/g, (code) => decisionCodeLabels[code] || code);
const normalizeHeader = (value) => String(value || "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[\s_-]+/g, "");

export function defaultMapping(headers) {
  return Object.fromEntries(Object.entries(aliases).map(([field, values]) => [field, headers.find((header) => values.map(normalizeHeader).includes(normalizeHeader(header))) || ""]));
}

export function parseKeywordCsvText(input) {
  return new Promise((resolve, reject) => Papa.parse(input, { header: true, skipEmptyLines: "greedy", complete: (result) => {
    if (result.errors.some((item) => item.code !== "UndetectableDelimiter")) return reject(new Error(result.errors[0].message || "CSV 解析失败。"));
    const headers = result.meta.fields || [];
    if (!headers.length) return reject(new Error("未识别到 CSV 表头。"));
    resolve({ headers, records: result.data });
  }, error: () => reject(new Error("CSV 解析失败。")) }));
}

export function buildMappedRows(records, mapping) {
  const errors = []; const duplicates = []; const seen = new Set(); const rows = [];
  records.forEach((record, index) => {
    const row = Object.fromEntries(Object.entries(mapping).filter(([, header]) => header).map(([field, header]) => [field, String(record[header] ?? "").trim()]));
    if (!row.keyword) { errors.push({ row: index + 2, error: "缺少关键词" }); return; }
    const key = `${row.marketplace || ""}|${normalizeKeyword(row.keyword)}`;
    if (seen.has(key)) { duplicates.push({ row: index + 2, keyword: row.keyword }); return; }
    seen.add(key); rows.push(row);
  });
  return { rows, errors, duplicates };
}

export function keywordExportRows(rows) {
  return rows.map((row) => {
    const market = row.market || {}; const competitor = row.primaryCompetitor || {}; const classification = row.classification || {};
    return {
      keyword: row.keyword, ai_translation_zh: classification.ai_translation_zh || "", monthly_search_volume: market.monthly_search_volume ?? row.search_volume ?? "", search_to_purchase_rate: market.search_to_purchase_rate ?? "", market_opportunity_score: row.market_opportunity_score ?? "", competitor_validation_score: row.competitor_validation_score ?? "", organic_rank: competitor.asin_organic_rank ?? "", organic_rank_status: competitor.asin_organic_rank_status || "missing", ad_rank: competitor.asin_ad_rank ?? "", ad_rank_status: competitor.asin_ad_rank_status || "missing", ppc_phrase_bid: market.ppc_phrase_bid ?? row.suggested_cpc ?? "", demand_supply_ratio: market.demand_supply_ratio ?? "", semantic_priority_score: row.semantic_priority_score ?? "", final_research_priority_score: row.final_research_priority_score ?? row.research_priority_score ?? "", ai_primary_category: classification.ai_primary_category || "", ai_relevance_level: classification.ai_relevance_level ?? "", ai_purchase_intent_level: classification.ai_purchase_intent_level ?? "", ai_product_fit: classification.ai_product_fit || "", ai_ad_role: classification.ai_ad_role || "", ai_negative_level: classification.ai_negative_level || "", ai_confidence: classification.ai_confidence ?? "", review_status: classification.review_status || "", review_note: classification.review_note || "", decision_explanation_type: row.decision_explanation_type || "", decision_explanation_status: row.decision_explanation ? (row.decision_explanation.is_stale ? "stale" : "current") : "", decision_explanation_summary: row.decision_explanation?.summary || "", decision_explanation_confidence: row.decision_explanation?.confidence ?? "",
    };
  });
}

export function downloadCsv(rows) {
  const headers = ["keyword", "ai_translation_zh", "monthly_search_volume", "search_to_purchase_rate", "market_opportunity_score", "competitor_validation_score", "organic_rank", "organic_rank_status", "ad_rank", "ad_rank_status", "ppc_phrase_bid", "demand_supply_ratio", "semantic_priority_score", "final_research_priority_score", "ai_primary_category", "ai_relevance_level", "ai_purchase_intent_level", "ai_product_fit", "ai_ad_role", "ai_negative_level", "ai_confidence", "review_status", "review_note", "decision_explanation_type", "decision_explanation_status", "decision_explanation_summary", "decision_explanation_confidence"];
  const content = Papa.unparse(keywordExportRows(rows), { columns: headers });
  const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" })); link.download = "keyword-workbench.csv"; link.click(); URL.revokeObjectURL(link.href);
}
