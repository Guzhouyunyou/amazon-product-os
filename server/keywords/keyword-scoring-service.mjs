import { calculateVolumeTiers } from "./keyword-service.mjs";

export const KEYWORD_SCORE_VERSION = "kw-priority-v2";

const MARKET_METRICS = [
  ["monthly_search_volume", 25, "high", true],
  ["search_to_purchase_rate", 20, "high", true],
  ["demand_supply_ratio", 15, "high", true],
  ["market_ctr", 10, "high", false],
  ["title_density", 10, "low", false],
  ["product_count", 5, "low", true],
  ["advertising_competitor_count_7d", 5, "low", false],
  ["ppc_phrase_bid", 5, "low", true],
  ["top3_conversion_share", 5, "low", false],
];

function present(value) { return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)); }
function score(value) { return value === null || value === undefined ? null : Math.max(0, Math.min(100, Math.round(Number(value)))); }
function latestRows(db, table, productId, partition) {
  return db.prepare(`SELECT * FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY ${partition} ORDER BY period_end DESC, captured_at DESC, id DESC) AS row_number
    FROM ${table} WHERE product_id = ?
  ) WHERE row_number = 1`).all(productId);
}

function currentClassifications(db, keywordIds) {
  if (!keywordIds.length) return new Map();
  const placeholders = keywordIds.map(() => "?").join(",");
  return new Map(db.prepare(`SELECT * FROM keyword_classifications WHERE is_current = 1 AND keyword_id IN (${placeholders})`).all(...keywordIds).map((row) => [row.keyword_id, row]));
}

function effectiveSemantic(classification) {
  if (!classification) return null;
  const useFinal = ["accepted", "modified"].includes(classification.review_status) && classification.final_primary_category;
  const field = (name) => useFinal ? classification[`final_${name}`] : classification[`ai_${name}`];
  return {
    primaryCategory: field("primary_category"), relevanceLevel: Number(field("relevance_level")), purchaseIntentLevel: Number(field("purchase_intent_level")),
    productFit: field("product_fit"), negativeLevel: field("negative_level"), source: useFinal ? "manual_final" : "ai",
  };
}

export function calculateSemanticPriorityScore(semantic) {
  if (!semantic) return 0;
  if (semantic.primaryCategory === "irrelevant") return 0;
  const fit = { exact: 30, mostly: 24, conditional: 15, possible: 8, not_fit: 0 }[semantic.productFit] ?? 0;
  const category = { core_exact: 20, attribute_exact: 16, object_spec: 10, scenario_function_audience: 5, adjacent_category: -5, competitor_brand: -10, exploration: -15, irrelevant: -60 }[semantic.primaryCategory] ?? 0;
  const negative = { none: 0, watch: -5, candidate: -25, strong: -60 }[semantic.negativeLevel] ?? 0;
  const raw = Number(semantic.relevanceLevel || 0) * 6 + Math.max(0, Number(semantic.purchaseIntentLevel || 1) - 1) * 5 + fit + category + negative;
  let result = score(raw) ?? 0;
  if (semantic.relevanceLevel <= 0) result = Math.min(result, 5);
  else if (semantic.relevanceLevel <= 1) result = Math.min(result, 10);
  if (semantic.primaryCategory === "irrelevant" || semantic.productFit === "not_fit") result = Math.min(result, 10);
  if (semantic.negativeLevel === "strong") result = Math.min(result, 5);
  return result;
}

function percentile(value, values, direction) {
  if (!present(value)) return null;
  const usable = values.filter(present).map(Number);
  if (!usable.length) return null;
  const current = Number(value);
  const favorable = direction === "low" ? usable.filter((item) => item >= current).length : usable.filter((item) => item <= current).length;
  return (favorable / usable.length) * 100;
}

function marketScore(market, allMarkets) {
  if (!market) return { value: null, coverage: 0, coreAvailable: 0, explanation: { status: "missing", message: "缺少市场快照。" } };
  const scored = []; let coreAvailable = 0;
  for (const [field, weight, direction, core] of MARKET_METRICS) {
    if (!present(market[field])) continue;
    if (core) coreAvailable += 1;
    const value = percentile(market[field], allMarkets.map((item) => item[field]), direction);
    if (value !== null) scored.push({ field, weight, percentile: value });
  }
  const coverage = scored.length / MARKET_METRICS.length;
  if (coreAvailable < 3) return {
    value: null, coverage, coreAvailable,
    explanation: { status: "insufficient", message: "核心市场指标不足 3 项，未计算市场机会分。", availableMetrics: scored.map((item) => item.field) },
  };
  const denominator = scored.reduce((sum, item) => sum + item.weight, 0);
  return {
    value: score(scored.reduce((sum, item) => sum + item.weight * item.percentile, 0) / denominator), coverage, coreAvailable,
    explanation: { status: "available", availableMetrics: scored.map((item) => item.field), weightsUsed: denominator },
  };
}

function rankStrength(row, field, statusField) {
  if (present(row[field])) return 100 / Math.max(1, Number(row[field]));
  if (row[statusField] === "not_ranked_top_3_pages") return 0;
  return null;
}

function weightedAverage(items, field, values, direction) {
  const eligible = items.filter((item) => present(item[field]));
  if (!eligible.length) return null;
  return eligible.reduce((sum, item) => sum + percentile(item[field], values, direction), 0) / eligible.length;
}

function competitorScore(competitors, allCompetitors) {
  if (!competitors.length) return { value: null, count: 0, explanation: { status: "missing", message: "缺少竞品验证数据。" } };
  const top = [...competitors].sort((left, right) => Number(right.asin_traffic_share ?? -1) - Number(left.asin_traffic_share ?? -1)).slice(0, 3);
  const metrics = [];
  const traffic = weightedAverage(top, "asin_traffic_share", allCompetitors.map((item) => item.asin_traffic_share), "high");
  if (traffic !== null) metrics.push({ field: "traffic_share", weight: 30, value: traffic });
  const organic = top.map((item) => rankStrength(item, "asin_organic_rank", "asin_organic_rank_status")).filter((item) => item !== null);
  if (organic.length) metrics.push({ field: "organic_rank", weight: 25, value: organic.reduce((sum, item) => sum + item, 0) / organic.length });
  const ad = top.map((item) => rankStrength(item, "asin_ad_rank", "asin_ad_rank_status")).filter((item) => item !== null);
  if (ad.length) metrics.push({ field: "ad_rank", weight: 15, value: ad.reduce((sum, item) => sum + item, 0) / ad.length });
  const exposure = weightedAverage(top, "asin_estimated_weekly_exposure", allCompetitors.map((item) => item.asin_estimated_weekly_exposure), "high");
  if (exposure !== null) metrics.push({ field: "weekly_exposure", weight: 15, value: exposure });
  metrics.push({ field: "competitor_count", weight: 15, value: Math.min(100, (competitors.length / 3) * 100) });
  const denominator = metrics.reduce((sum, item) => sum + item.weight, 0);
  return { value: score(metrics.reduce((sum, item) => sum + item.weight * item.value, 0) / denominator), count: competitors.length, explanation: { status: "available", asinsUsed: top.map((item) => item.source_asin), metricsUsed: metrics.map((item) => item.field) } };
}

function applyFinalCaps(value, semantic) {
  let result = score(value) ?? 0; const reasons = [];
  if (semantic?.relevanceLevel <= 0) { result = Math.min(result, 5); reasons.push("R0 上限 5"); }
  else if (semantic?.relevanceLevel <= 1) { result = Math.min(result, 10); reasons.push("R1 上限 10"); }
  if (semantic?.primaryCategory === "irrelevant" || semantic?.productFit === "not_fit") { result = Math.min(result, 10); reasons.push("无关或不适配上限 10"); }
  if (semantic?.negativeLevel === "strong") { result = Math.min(result, 5); reasons.push("强否定上限 5"); }
  return { value: result, reasons };
}

function finalScore(semantic, market, competitor) {
  if (market === null) return { raw: semantic, formula: "semantic" };
  if (competitor === null) return { raw: semantic * 0.65 + market * 0.35, formula: "semantic*0.65 + market*0.35" };
  return { raw: semantic * 0.55 + market * 0.30 + competitor * 0.15, formula: "semantic*0.55 + market*0.30 + competitor*0.15" };
}

function preferredSourceAsin(db, productId) {
  return db.prepare("SELECT source_asin FROM keyword_import_batches WHERE product_id = ? AND source = 'seller_sprite' AND status IN ('completed', 'partial_completed') AND source_asin != '' ORDER BY period_end DESC, created_at DESC, id DESC LIMIT 1").get(productId)?.source_asin || "";
}

export function buildKeywordScoreSnapshot(db, productId) {
  const keywords = db.prepare("SELECT * FROM keywords WHERE product_id = ? ORDER BY id").all(productId);
  const classifications = currentClassifications(db, keywords.map((item) => item.id));
  const markets = latestRows(db, "keyword_market_snapshots", productId, "keyword_id");
  const marketByKeyword = new Map(markets.map((item) => [item.keyword_id, item]));
  const asins = latestRows(db, "keyword_asin_snapshots", productId, "keyword_id, source_asin");
  const competitorsByKeyword = new Map();
  for (const item of asins) competitorsByKeyword.set(item.keyword_id, [...(competitorsByKeyword.get(item.keyword_id) || []), item]);
  const preferredAsin = preferredSourceAsin(db, productId);
  const tierInputs = keywords.map((item) => ({ ...item, search_volume: marketByKeyword.get(item.id)?.monthly_search_volume ?? item.search_volume }));
  const tiers = calculateVolumeTiers(tierInputs);
  const rows = keywords.map((keyword) => {
    const classification = classifications.get(keyword.id) || null;
    const semantic = effectiveSemantic(classification);
    const market = marketByKeyword.get(keyword.id) || null;
    const competitors = competitorsByKeyword.get(keyword.id) || [];
    const marketResult = marketScore(market, markets);
    const competitorResult = competitorScore(competitors, asins);
    const semanticPriority = calculateSemanticPriorityScore(semantic);
    const combined = finalScore(semanticPriority, marketResult.value, competitorResult.value);
    const capped = applyFinalCaps(combined.raw, semantic);
    const primaryCompetitor = competitors.find((item) => item.source_asin === preferredAsin) || [...competitors].sort((left, right) => Number(right.asin_traffic_share ?? -1) - Number(left.asin_traffic_share ?? -1))[0] || null;
    return {
      keywordId: keyword.id, semantic_priority_score: semanticPriority, market_opportunity_score: marketResult.value,
      competitor_validation_score: competitorResult.value, final_research_priority_score: capped.value, market_data_coverage: Number(marketResult.coverage.toFixed(4)),
      latest_market_snapshot_id: market?.id || null, search_volume_tier: tiers.get(keyword.id) || "unknown", market, primaryCompetitor,
       competitorCount: competitorResult.count, competitors,
       data_quality: { market: marketResult.explanation.status, market_coverage: Number(marketResult.coverage.toFixed(4)), market_core_metrics: marketResult.coreAvailable, competitor: competitorResult.explanation.status },
      score_explanation: { version: KEYWORD_SCORE_VERSION, semantic: { score: semanticPriority, source: semantic?.source || "missing" }, market: { score: marketResult.value, ...marketResult.explanation }, competitor: { score: competitorResult.value, ...competitorResult.explanation }, final: { score: capped.value, formula: combined.formula, caps: capped.reasons } },
    };
  });
  return { keywords, rows, byKeyword: new Map(rows.map((item) => [item.keywordId, item])) };
}

export function recalculateKeywordScores(db, productId, { keywordIds = null } = {}) {
  const snapshot = buildKeywordScoreSnapshot(db, productId);
  const selectedIds = Array.isArray(keywordIds) && keywordIds.length ? new Set(keywordIds.map(Number)) : null;
  const update = db.prepare(`UPDATE keywords SET semantic_priority_score = ?, market_opportunity_score = ?, competitor_validation_score = ?, market_data_coverage = ?, latest_market_snapshot_id = ?, research_priority_score = ?, search_volume_tier = ?, score_version = ?, score_updated_at = CURRENT_TIMESTAMP WHERE id = ?`);
  db.exec("BEGIN");
  try {
    for (const row of snapshot.rows) {
      if (selectedIds && !selectedIds.has(row.keywordId)) continue;
      update.run(row.semantic_priority_score, row.market_opportunity_score, row.competitor_validation_score, row.market_data_coverage, row.latest_market_snapshot_id, row.final_research_priority_score, row.search_volume_tier, KEYWORD_SCORE_VERSION, row.keywordId);
    }
    db.exec("COMMIT");
  } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  const rows = selectedIds ? snapshot.rows.filter((row) => selectedIds.has(row.keywordId)) : snapshot.rows;
  return { productId, scoreVersion: KEYWORD_SCORE_VERSION, recalculatedCount: rows.length, rows };
}

export function buildAiMarketSummary(scoreRow) {
  const market = scoreRow.market;
  const primary = scoreRow.primaryCompetitor;
  const compactMarket = market ? Object.fromEntries([
    "monthly_search_volume", "monthly_purchase_count", "search_to_purchase_rate", "market_ctr", "title_density", "product_count", "demand_supply_ratio", "advertising_competitor_count_7d", "top3_click_share", "top3_conversion_share", "ppc_phrase_bid", "data_coverage",
  ].filter((field) => market[field] !== null && market[field] !== undefined).map((field) => [field, market[field]])) : null;
  const visibility = primary ? Object.fromEntries([
    ["source_asin", primary.source_asin], ["traffic_share", primary.asin_traffic_share], ["estimated_weekly_exposure", primary.asin_estimated_weekly_exposure], ["organic_rank", primary.asin_organic_rank], ["organic_rank_status", primary.asin_organic_rank_status], ["ad_rank", primary.asin_ad_rank], ["ad_rank_status", primary.asin_ad_rank_status], ["organic_traffic_share", primary.asin_organic_traffic_share], ["ad_traffic_share", primary.asin_ad_traffic_share],
  ].filter(([, value]) => value !== null && value !== undefined && value !== "")) : null;
  return {
    market_metrics: compactMarket ? { ...compactMarket, search_volume_tier: scoreRow.search_volume_tier } : null,
    competitor_visibility: visibility,
    deterministic_scores: { semantic_priority_score: scoreRow.semantic_priority_score || null, market_opportunity_score: scoreRow.market_opportunity_score, competitor_validation_score: scoreRow.competitor_validation_score },
    data_freshness: market ? { source: market.source, period_end: market.period_end } : null,
  };
}
