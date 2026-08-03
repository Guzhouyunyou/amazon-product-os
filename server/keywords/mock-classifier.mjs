import { normalizeKeyword, validateClassification } from "./keyword-service.mjs";

function result(overrides) {
  return validateClassification({
    primaryCategory: "exploration",
    subcategories: ["product"],
    relevanceLevel: 3,
    purchaseIntentLevel: 3,
    productFit: "possible",
    adRole: "discovery",
    negativeLevel: "watch",
    confidence: 0.62,
    reason: "该词具有潜在相关性，但需要结合产品实际规格进行人工复核。",
    reviewRequired: true,
    ...overrides,
  });
}

function translationFor(keyword) {
  const text = normalizeKeyword(keyword);
  if (text.includes("card display case")) return "卡牌展示盒／展示柜";
  if (text.includes("card storage box")) return "卡牌收纳盒";
  if (text.includes("business card holder")) return "商务名片夹";
  if (text.includes("card display ideas")) return "卡牌展示灵感";
  if (text.includes("psa card display stand")) return "PSA 卡牌展示架";
  if (text.includes("black acrylic card display stand")) return "黑色亚克力卡牌展示架";
  if (text.includes("acrylic card display stand")) return "亚克力卡牌展示架";
  if (text.includes("card display stand")) return "卡牌展示架";
  return "";
}

function marketNoteFor(keyword) {
  const market = keyword.market_metrics;
  const competitor = keyword.competitor_visibility;
  const notes = [];
  if (Number.isFinite(Number(market?.monthly_search_volume))) notes.push(`月搜索量为 ${Number(market.monthly_search_volume).toLocaleString("en-US")}`);
  if (Number.isFinite(Number(competitor?.organic_rank))) notes.push(`来源 ASIN 自然排名第 ${Number(competitor.organic_rank)}`);
  if (Number.isFinite(Number(competitor?.ad_rank))) notes.push(`广告排名第 ${Number(competitor.ad_rank)}`);
  return notes.length ? `${notes.join("，")}，仅供人工评估商业价值。` : "";
}

export function classifyKeywords({ context, keywords }) {
  const contextComplete = Boolean(context?.standard_name?.trim() && context?.product_form?.trim());
  return keywords.map((keyword) => {
    const text = normalizeKeyword(keyword.keyword);
    const roots = text ? text.split(" ") : [];
    const attributes = [];
    if (/\b(black|white)\b/.test(text)) attributes.push("color");
    if (/\bacrylic\b/.test(text)) attributes.push("material");
    let classification;
    if (text.includes("business card")) {
      classification = result({ primaryCategory: "irrelevant", subcategories: ["object"], relevanceLevel: 0, purchaseIntentLevel: 4, productFit: "not_fit", adRole: "negative_candidate", negativeLevel: "candidate", confidence: 0.96, reason: "搜索目标为商务名片用品，与收藏卡展示架不匹配。", reviewRequired: true });
    } else if (/\b(storage box|binder|display case)\b/.test(text)) {
      classification = result({ primaryCategory: "adjacent_category", subcategories: ["storage", "display"], relevanceLevel: 2, purchaseIntentLevel: 4, productFit: "conditional", adRole: "traffic_acquisition", negativeLevel: "watch", confidence: 0.84, reason: "该词属于卡片收纳或展示周边类目，可能存在邻近需求，但不是展示架的直接目标。", reviewRequired: true });
    } else if (/\b(ideas|diy|how to)\b/.test(text)) {
      classification = result({ primaryCategory: "exploration", subcategories: ["informational", ...(text.includes("diy") ? ["diy"] : [])], relevanceLevel: 2, purchaseIntentLevel: 1, productFit: "possible", adRole: "listing_indexing", negativeLevel: "watch", confidence: 0.9, reason: "该词偏灵感、DIY 或教程意图，购买意图较低。", reviewRequired: true });
    } else if (text.includes("card display stand")) {
      const hasAttributes = attributes.length > 0 || roots.length > 3;
      classification = result({ primaryCategory: hasAttributes ? "attribute_exact" : "core_exact", subcategories: ["product", "display", ...attributes], relevanceLevel: 5, purchaseIntentLevel: 5, productFit: "exact", adRole: hasAttributes ? "long_tail_conversion" : "core_conversion", negativeLevel: "none", confidence: hasAttributes ? 0.95 : 0.97, reason: "关键词直接描述卡牌展示架，并且购买目标清晰。", reviewRequired: !contextComplete });
    } else {
      classification = result({ reviewRequired: true });
    }
    return { keywordId: keyword.id, ...classification, roots, translationZh: translationFor(keyword.keyword), marketNote: marketNoteFor(keyword) };
  });
}
