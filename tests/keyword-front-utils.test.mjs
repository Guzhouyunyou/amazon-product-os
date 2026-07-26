import assert from "node:assert/strict";
import test from "node:test";
import { buildMappedRows, defaultMapping, parseKeywordCsvText } from "../src/features/keywords/keywordUtils.js";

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
