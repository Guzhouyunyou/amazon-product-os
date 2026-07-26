import { normalizeKeyword, tokenCount } from "./keyword-service.mjs";
import { parseSellerSpriteWorkbook } from "./seller-sprite-parser.mjs";

export class DuplicateSellerSpriteImportError extends Error {
  constructor(batch) { super("该文件已导入过当前产品；如确认需要重新导入，请启用重新导入模式。"); this.name = "DuplicateSellerSpriteImportError"; this.statusCode = 409; this.batch = batch; }
}

function transaction(db, callback) {
  db.exec("BEGIN");
  try { const result = callback(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

function validAsin(value) { return /^[A-Z0-9]{10}$/.test(String(value || "").trim().toUpperCase()); }
function dateValue(value, fallback) { return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : fallback; }
function modeValue(value) { return value === "update" ? "update" : "add"; }
function nonEmpty(value) { return value !== null && value !== undefined && value !== ""; }
function hasMarketData(fields) {
  // A SellerSprite market snapshot is period-based search-demand data. Rows
  // without monthly search volume still retain their ASIN performance snapshot,
  // but must not create a partial market snapshot.
  return nonEmpty(fields.monthly_search_volume);
}

const MARKET_FIELDS = ["source_translation_zh", "aba_weekly_rank", "monthly_search_volume", "monthly_purchase_count", "search_to_purchase_rate", "monthly_impressions", "monthly_clicks", "market_ctr", "spr_8d", "title_density", "product_count", "demand_supply_ratio", "advertising_competitor_count_7d", "top3_click_share", "top3_conversion_share", "ppc_phrase_bid", "ppc_bid_min", "ppc_bid_max", "top10_asins_json", "data_coverage"];
const ASIN_FIELDS = ["asin_traffic_share", "asin_estimated_weekly_exposure", "asin_keyword_type", "asin_conversion_effect_raw", "asin_traffic_channels_json", "asin_organic_traffic_share", "asin_ad_traffic_share", "asin_organic_rank", "asin_organic_rank_status", "asin_organic_rank_page", "asin_organic_rank_updated_raw", "asin_ad_rank", "asin_ad_rank_status", "asin_ad_rank_page", "asin_ad_rank_updated_raw"];

export async function previewSellerSpriteImport({ db, product, buffer, fileName, now }) {
  const parsed = await parseSellerSpriteWorkbook({ buffer, fileName, now });
  const marketplace = parsed.detected.marketplace || product.marketplace || "美国站";
  const existing = new Set(db.prepare("SELECT marketplace, normalized_keyword, keyword FROM keywords WHERE product_id = ?").all(product.id).map((row) => `${row.marketplace}|${row.normalized_keyword || normalizeKeyword(row.keyword)}`));
  const seen = new Set(); let fileDuplicates = 0; let existingKeywords = 0;
  for (const row of parsed.rows.filter((item) => !item.errors.length)) {
    const key = `${marketplace}|${normalizeKeyword(row.keyword)}`;
    if (seen.has(key)) fileDuplicates += 1; else { seen.add(key); if (existing.has(key)) existingKeywords += 1; }
  }
  return {
    source: "seller_sprite", reportType: "reverse_asin", fileName: parsed.fileName, fileSha256: parsed.fileSha256, selectedSheet: parsed.selectedSheet,
    detected: { ...parsed.detected, marketplace }, totalRows: parsed.totalRows, validRows: parsed.validRows, warningRows: parsed.warningRows,
    failedRows: parsed.failedRows, fileDuplicates, existingKeywords, missingCounts: parsed.missingCounts,
    sampleRows: parsed.rows.slice(0, 8).map((row) => ({ rowNumber: row.rowNumber, keyword: row.keyword, sourceTranslationZh: row.fields.source_translation_zh, trafficShare: row.fields.asin_traffic_share, organicRank: row.fields.asin_organic_rank, organicRankStatus: row.fields.asin_organic_rank_status, adRank: row.fields.asin_ad_rank, adRankStatus: row.fields.asin_ad_rank_status, monthlySearchVolume: row.fields.monthly_search_volume, searchToPurchaseRate: row.fields.search_to_purchase_rate, demandSupplyRatio: row.fields.demand_supply_ratio, ppcPhraseBid: row.fields.ppc_phrase_bid, warnings: row.warnings, errors: row.errors })),
    warnings: [],
  };
}

export async function importSellerSpriteWorkbook({ db, product, buffer, fileName, input = {}, now }) {
  const parsed = await parseSellerSpriteWorkbook({ buffer, fileName, now });
  const marketplace = String(input.marketplace || parsed.detected.marketplace || product.marketplace || "").trim();
  const sourceAsin = String(input.sourceAsin || input.source_asin || parsed.detected.sourceAsin || "").trim().toUpperCase();
  if (!marketplace) throw new Error("请填写站点。");
  if (!validAsin(sourceAsin)) throw new Error("来源 ASIN 必须是 10 位字母或数字。");
  const periodType = String(input.periodType || input.period_type || parsed.detected.periodType || "rolling_30d").trim() || "rolling_30d";
  const periodEnd = dateValue(input.periodEnd || input.period_end, parsed.detected.periodEnd);
  const periodStart = dateValue(input.periodStart || input.period_start, parsed.detected.periodStart);
  const mode = modeValue(input.mode); const force = input.force === true || input.force === "true";
  const duplicate = db.prepare("SELECT id, created_at, status FROM keyword_import_batches WHERE product_id = ? AND file_sha256 = ? ORDER BY id DESC LIMIT 1").get(product.id, parsed.fileSha256);
  if (duplicate && !force) throw new DuplicateSellerSpriteImportError(duplicate);
  const fileKey = force ? `${parsed.fileSha256}:force:${Date.now()}` : parsed.fileSha256;
  const result = { batchId: null, status: "pending", totalRows: parsed.totalRows, validRows: parsed.validRows, createdKeywords: 0, updatedKeywords: 0, marketSnapshots: 0, asinSnapshots: 0, skippedRows: 0, failedRows: 0, warningCount: 0, details: [] };
  const existingRows = db.prepare("SELECT * FROM keywords WHERE product_id = ?").all(product.id);
  const existing = new Map(existingRows.map((row) => [`${row.marketplace}|${row.normalized_keyword || normalizeKeyword(row.keyword)}`, row]));
  const insertKeyword = db.prepare("INSERT INTO keywords (product_id, keyword, marketplace, normalized_keyword, token_count, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)");
  const insertImportRow = db.prepare("INSERT INTO keyword_import_rows (batch_id, product_id, row_number, keyword_id, raw_keyword, normalized_keyword, source_translation_zh, status, warning_json, error_message, raw_row_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const existingMarket = db.prepare("SELECT id FROM keyword_market_snapshots WHERE keyword_id = ? AND source = 'seller_sprite' AND marketplace = ? AND period_end = ?");
  const existingAsin = db.prepare("SELECT id FROM keyword_asin_snapshots WHERE keyword_id = ? AND source_asin = ? AND source = 'seller_sprite' AND period_end = ?");
  const snapshotUpdate = (fields, table) => fields.map((field) => {
    const meaningful = field.endsWith("_json")
      ? `excluded.${field} IS NOT NULL AND excluded.${field} != '' AND excluded.${field} != '[]'`
      : `excluded.${field} IS NOT NULL AND excluded.${field} != ''`;
    return `${field} = CASE WHEN ${meaningful} THEN excluded.${field} ELSE ${table}.${field} END`;
  }).join(", ");
  const marketUpdate = snapshotUpdate(MARKET_FIELDS, "keyword_market_snapshots");
  const asinUpdate = snapshotUpdate(ASIN_FIELDS, "keyword_asin_snapshots");
  const insertMarket = db.prepare(`INSERT INTO keyword_market_snapshots (keyword_id, product_id, batch_id, marketplace, source, period_type, period_start, period_end, ${MARKET_FIELDS.join(", ")}) VALUES (?, ?, ?, ?, 'seller_sprite', ?, ?, ?, ${MARKET_FIELDS.map(() => "?").join(", ")}) ON CONFLICT(keyword_id, source, marketplace, period_end) DO UPDATE SET batch_id = excluded.batch_id, period_type = excluded.period_type, period_start = excluded.period_start, captured_at = CURRENT_TIMESTAMP, ${marketUpdate}`);
  const insertAsin = db.prepare(`INSERT INTO keyword_asin_snapshots (keyword_id, product_id, batch_id, marketplace, source, source_asin, period_type, period_start, period_end, ${ASIN_FIELDS.join(", ")}) VALUES (?, ?, ?, ?, 'seller_sprite', ?, ?, ?, ?, ${ASIN_FIELDS.map(() => "?").join(", ")}) ON CONFLICT(keyword_id, source_asin, source, period_end) DO UPDATE SET batch_id = excluded.batch_id, marketplace = excluded.marketplace, period_type = excluded.period_type, period_start = excluded.period_start, captured_at = CURRENT_TIMESTAMP, ${asinUpdate}`);
  transaction(db, () => {
    const batchId = Number(db.prepare("INSERT INTO keyword_import_batches (product_id, source, report_type, marketplace, source_asin, period_type, period_start, period_end, original_filename, selected_sheet, file_sha256, file_key, import_mode, status, total_rows, valid_rows) VALUES (?, 'seller_sprite', 'reverse_asin', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?)").run(product.id, marketplace, sourceAsin, periodType, periodStart, periodEnd, parsed.fileName, parsed.selectedSheet, parsed.fileSha256, fileKey, mode, parsed.totalRows, parsed.validRows).lastInsertRowid);
    result.batchId = batchId;
    const seen = new Set();
    for (const row of parsed.rows) {
      const normalized = normalizeKeyword(row.keyword);
      if (row.errors.length) {
        result.failedRows += 1; result.details.push({ row: row.rowNumber, status: "failed", error: row.errors.join("；") });
        insertImportRow.run(batchId, product.id, row.rowNumber, null, row.rawKeyword, normalized, row.fields.source_translation_zh, "failed", JSON.stringify(row.warnings), row.errors.join("；"), JSON.stringify(row.rawRow));
        continue;
      }
      const key = `${marketplace}|${normalized}`;
      if (seen.has(key)) {
        result.skippedRows += 1; result.details.push({ row: row.rowNumber, status: "skipped", error: "文件内存在重复关键词。" });
        insertImportRow.run(batchId, product.id, row.rowNumber, null, row.rawKeyword, normalized, row.fields.source_translation_zh, "skipped", JSON.stringify(row.warnings), "文件内存在重复关键词。", JSON.stringify(row.rawRow));
        continue;
      }
      seen.add(key);
      let keyword = existing.get(key);
      let rowStatus = "updated";
      if (!keyword) {
        const insertResult = insertKeyword.run(product.id, row.keyword, marketplace, normalized, tokenCount(row.keyword));
        keyword = { id: Number(insertResult.lastInsertRowid), keyword: row.keyword, marketplace, normalized_keyword: normalized };
        existing.set(key, keyword); result.createdKeywords += 1; rowStatus = "created";
      } else result.updatedKeywords += 1;
      let marketAction = "";
      if (hasMarketData(row.fields)) {
        const wasPresent = Boolean(existingMarket.get(keyword.id, marketplace, periodEnd));
        if (mode === "add" && wasPresent) marketAction = "skipped";
        else { insertMarket.run(keyword.id, product.id, batchId, marketplace, periodType, periodStart, periodEnd, ...MARKET_FIELDS.map((field) => row.fields[field])); result.marketSnapshots += 1; marketAction = wasPresent ? "updated" : "created"; }
      }
      const asinWasPresent = Boolean(existingAsin.get(keyword.id, sourceAsin, periodEnd));
      let asinAction = "";
      if (mode === "add" && asinWasPresent) asinAction = "skipped";
      else { insertAsin.run(keyword.id, product.id, batchId, marketplace, sourceAsin, periodType, periodStart, periodEnd, ...ASIN_FIELDS.map((field) => row.fields[field])); result.asinSnapshots += 1; asinAction = asinWasPresent ? "updated" : "created"; }
      insertImportRow.run(batchId, product.id, row.rowNumber, keyword.id, row.rawKeyword, normalized, row.fields.source_translation_zh, rowStatus, JSON.stringify(row.warnings), "", JSON.stringify(row.rawRow));
      result.warningCount += row.warnings.length; result.details.push({ row: row.rowNumber, keywordId: keyword.id, status: rowStatus, market: marketAction, asin: asinAction, warnings: row.warnings });
    }
    result.status = result.failedRows ? "partial_completed" : "completed";
    db.prepare("UPDATE keyword_import_batches SET status = ?, created_keywords = ?, updated_keywords = ?, market_snapshots = ?, asin_snapshots = ?, skipped_rows = ?, failed_rows = ?, warning_count = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(result.status, result.createdKeywords, result.updatedKeywords, result.marketSnapshots, result.asinSnapshots, result.skippedRows, result.failedRows, result.warningCount, batchId);
  });
  return result;
}
