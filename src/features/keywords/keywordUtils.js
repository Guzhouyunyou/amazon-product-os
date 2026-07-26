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
export const normalizeKeyword = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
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

export function downloadCsv(rows) {
  const headers = ["keyword", "search_volume", "search_volume_tier", "competition", "suggested_cpc", "ai_primary_category", "ai_confidence", "review_status", "ad_status", "listing_placement"];
  const content = Papa.unparse(rows.map((row) => ({ ...row, ai_primary_category: row.classification?.ai_primary_category || "", ai_confidence: row.classification?.ai_confidence ?? "", review_status: row.classification?.review_status || "" })), { columns: headers });
  const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" })); link.download = "keyword-workbench.csv"; link.click(); URL.revokeObjectURL(link.href);
}
