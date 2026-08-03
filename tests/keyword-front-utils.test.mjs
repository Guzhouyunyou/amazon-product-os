import assert from "node:assert/strict";
import test from "node:test";
import { buildMappedRows, defaultMapping, keywordExportRows, parseKeywordCsvText, percent, rank, rankSortValue } from "../src/features/keywords/keywordUtils.js";

test("keyword CSV parser supports quoted commas and keeps valid rows when one row is invalid", async () => {
  const parsed = await parseKeywordCsvText("\uFEFFKeyword,Search Volume,Suggested CPC\n\"black, acrylic card display stand\",\"1,234\",\"$0.86\"\n,100,0.70\ncard display stand,820,0.72");
  const mapping = defaultMapping(parsed.headers);
  const mapped = buildMappedRows(parsed.records, mapping);
  assert.equal(mapped.rows.length, 2);
  assert.equal(mapped.rows[0].keyword, "black, acrylic card display stand");
  assert.equal(mapped.rows[0].search_volume, "1,234");
  assert.equal(mapped.rows[0].suggested_cpc, "$0.86");
  assert.equal(mapped.errors.length, 1);
});

test("market display helpers distinguish ranked, top-three-pages missing and absent rank", () => {
  assert.equal(percent(0.006), "0.6%");
  assert.equal(rank(8, "ranked"), "#8");
  assert.equal(rank(null, "not_ranked_top_3_pages"), "前 3 页无排名");
  assert.equal(rank(null, "missing"), "—");
  assert.ok(rankSortValue(8, "ranked") < rankSortValue(null, "not_ranked_top_3_pages"));
  assert.ok(rankSortValue(null, "not_ranked_top_3_pages") < rankSortValue(null, "missing"));
});

test("keyword export keeps core market, score, AI and review fields without request secrets", () => {
  const [row] = keywordExportRows([{ keyword: "card display stand", market: { monthly_search_volume: 1200, search_to_purchase_rate: 0.08, ppc_phrase_bid: 0.7 }, primaryCompetitor: { asin_organic_rank: null, asin_organic_rank_status: "not_ranked_top_3_pages" }, semantic_priority_score: 90, market_opportunity_score: 70, competitor_validation_score: 55, final_research_priority_score: 78, classification: { ai_translation_zh: "卡牌展示架", ai_primary_category: "core_exact", review_status: "accepted", review_note: "人工确认" } }]);
  assert.equal(row.monthly_search_volume, 1200);
  assert.equal(row.organic_rank_status, "not_ranked_top_3_pages");
  assert.equal(row.final_research_priority_score, 78);
  assert.equal(row.review_status, "accepted");
  assert.equal("authorization" in row, false);
  assert.equal("api_key" in row, false);
});
