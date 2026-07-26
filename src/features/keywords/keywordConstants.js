export const PRIMARY_CATEGORY_LABELS = { core_exact: "核心精准", attribute_exact: "属性精准", object_spec: "对象/规格", scenario_function_audience: "场景/功能/人群", adjacent_category: "邻近类目", competitor_brand: "竞品/品牌", exploration: "探索词", irrelevant: "无关词" };
export const PRODUCT_FIT_LABELS = { exact: "完全适配", mostly: "大部分适配", conditional: "条件适配", possible: "可能适配", not_fit: "不适配" };
export const AD_ROLE_LABELS = { core_conversion: "核心成交", long_tail_conversion: "长尾成交", traffic_acquisition: "流量获取", discovery: "探索拓词", scenario_expansion: "场景扩展", competitor_interception: "竞品截流", listing_indexing: "Listing 收录", negative_candidate: "否定候选" };
export const NEGATIVE_LABELS = { none: "无否定建议", watch: "观察", candidate: "否定候选", strong: "强否定建议" };
export const REVIEW_LABELS = { pending_review: "待审核", accepted: "已接受", modified: "人工修改", rejected: "已驳回" };
export const SUBCATEGORY_OPTIONS = ["product", "object", "material", "color", "structure", "capacity", "quantity", "size", "compatibility", "scenario", "audience", "function", "problem", "brand", "competitor", "gift", "storage", "display", "protection", "wall_mounted", "desktop", "informational", "diy"];
export const CSV_FIELDS = [
  ["keyword", "关键词", true], ["keyword_type", "旧词类型", false], ["intent", "旧意图", false], ["search_volume", "搜索量", false], ["trend", "趋势", false], ["competition", "竞争度", false], ["suggested_cpc", "建议 CPC", false], ["relevance", "旧相关度", false], ["organic_rank", "自然排名", false], ["ad_status", "广告状态", false], ["listing_placement", "Listing 布局", false], ["marketplace", "站点", false],
];
