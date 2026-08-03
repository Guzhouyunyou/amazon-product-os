import ExcelJS from "exceljs";
import { createHash } from "node:crypto";

export const SELLER_SPRITE_FILE_LIMIT_BYTES = 10 * 1024 * 1024;
export const SELLER_SPRITE_MAX_ROWS = 10_000;
export const SELLER_SPRITE_MAX_COLUMNS = 100;

const REQUIRED_HEADERS = ["关键词", "流量占比", "月搜索量", "自然排名", "广告排名"];
const MARKETPLACE_BY_CODE = { US: "美国站", CA: "加拿大站", UK: "英国站", DE: "德国站", JP: "日本站" };
const EMPTY_MARKERS = new Set(["", "-", "—", "–", "n/a", "na", "null", "无"]);

function textValue(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((item) => item.text || "").join("").trim();
    if (value.text !== undefined) return String(value.text).trim();
    if (value.result !== undefined) return textValue(value.result);
    if (value.hyperlink !== undefined) return String(value.text || value.hyperlink).trim();
  }
  return String(value).trim();
}

function normalizedHeader(value) {
  return textValue(value).replace(/\s+/g, "").replace(/[（）()]/g, "").toLowerCase();
}

function isEmpty(value) {
  return EMPTY_MARKERS.has(textValue(value).toLowerCase());
}

function numberFrom(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = textValue(value);
  if (isEmpty(text)) return null;
  const cleaned = text.replace(/[,$￥¥\s]/g, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function nonNegativeInteger(value, label, warnings) {
  const parsed = numberFrom(value);
  if (parsed === null) {
    if (!isEmpty(value)) warnings.push(`${label}无法解析，已保留为空。`);
    return null;
  }
  if (parsed < 0) { warnings.push(`${label}不能为负数，已保留为空。`); return null; }
  return Math.round(parsed);
}

function nonNegativeNumber(value, label, warnings) {
  const parsed = numberFrom(value);
  if (parsed === null) {
    if (!isEmpty(value)) warnings.push(`${label}无法解析，已保留为空。`);
    return null;
  }
  if (parsed < 0) { warnings.push(`${label}不能为负数，已保留为空。`); return null; }
  return parsed;
}

export function parseSellerSpritePercent(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1 ? value / 100 : value;
  const text = textValue(value);
  if (isEmpty(text)) return null;
  const parsed = numberFrom(text.replace(/%/g, ""));
  if (parsed === null) return null;
  return text.includes("%") || parsed > 1 ? parsed / 100 : parsed;
}

function percentage(value, label, warnings) {
  const parsed = parseSellerSpritePercent(value);
  if (parsed === null) {
    if (!isEmpty(value)) warnings.push(`${label}无法解析，已保留为空。`);
    return null;
  }
  if (parsed < 0 || parsed > 1) { warnings.push(`${label}不在 0–1 范围内，已保留为空。`); return null; }
  return parsed;
}

export function parseCurrencyNumber(value) {
  return numberFrom(value);
}

export function parseBidRange(value) {
  const text = textValue(value);
  if (isEmpty(text)) return { min: null, max: null };
  const numbers = text.match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
  if (!numbers.length || numbers.some((item) => !Number.isFinite(item))) return { min: null, max: null };
  if (numbers.length === 1) return { min: numbers[0], max: numbers[0] };
  return { min: Math.min(numbers[0], numbers[1]), max: Math.max(numbers[0], numbers[1]) };
}

export function parseSellerSpriteRank(value) {
  const text = textValue(value);
  if (isEmpty(text)) return { rank: null, status: "missing" };
  if (/无排名|前\s*3\s*页|>\s*3\s*页/i.test(text)) return { rank: null, status: "not_ranked_top_3_pages" };
  const parsed = numberFrom(value);
  if (parsed === null || parsed <= 0) return { rank: null, status: "missing" };
  return { rank: Math.round(parsed), status: "ranked" };
}

function parseTrafficChannels(value) {
  const raw = textValue(value);
  if (!raw) return [];
  const lookup = [
    [/自然搜索/, "organic_search"], [/品牌广告/, "brand_ad"], [/视频广告/, "video_ad"], [/SP广告|商品推广/, "sp_ad"], [/HR推荐|推荐/, "hr_recommendation"],
  ];
  return [...new Set(raw.split(/[\/、,，]/).map((part) => part.trim()).filter(Boolean).map((part) => lookup.find(([matcher]) => matcher.test(part))?.[1] || "other"))];
}

export function parseTopAsins(value, warnings = []) {
  const values = textValue(value).split(/[,，]/).map((item) => item.trim().toUpperCase()).filter(Boolean);
  const result = [];
  for (const item of values) {
    if (!/^[A-Z0-9]{10}$/.test(item)) { warnings.push(`Top10 ASIN“${item}”格式无效，已忽略。`); continue; }
    if (!result.includes(item)) result.push(item);
    if (result.length >= 20) break;
  }
  return result;
}

export function inferSellerSpriteFileContext(fileName, now = new Date()) {
  const match = String(fileName || "").match(/ReverseASIN-([A-Za-z]{2})-([A-Za-z0-9]{10})-Last-(\d+)-days/i);
  const code = match?.[1]?.toUpperCase() || "";
  const periodDays = Number(match?.[3] || 30);
  const end = new Date(now);
  const toDate = (date) => date.toISOString().slice(0, 10);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - Math.max(1, periodDays) + 1);
  return {
    marketplace: MARKETPLACE_BY_CODE[code] || "",
    sourceAsin: match?.[2]?.toUpperCase() || "",
    periodType: `rolling_${Math.max(1, periodDays)}d`,
    periodStart: toDate(start),
    periodEnd: toDate(end),
  };
}

function headerMap(worksheet, headerRowNumber) {
  const headers = [];
  const row = worksheet.getRow(headerRowNumber);
  for (let column = 1; column <= worksheet.columnCount; column += 1) {
    headers.push({ column, label: textValue(row.getCell(column).value), normalized: normalizedHeader(row.getCell(column).value) });
  }
  const find = (label, occurrence = 1) => headers.filter((header) => header.normalized === normalizedHeader(label))[occurrence - 1]?.column || null;
  return {
    headers,
    columns: {
      keyword: find("关键词"), sourceTranslationZh: find("关键词翻译"), asinTrafficShare: find("流量占比"), asinEstimatedWeeklyExposure: find("预估周曝光量"),
      asinKeywordType: find("关键词类型"), asinConversionEffectRaw: find("转化效果"), asinTrafficChannels: find("流量词类型"),
      asinOrganicTrafficShare: find("自然流量占比"), asinAdTrafficShare: find("广告流量占比"), asinOrganicRank: find("自然排名"), asinOrganicRankPage: find("自然排名页码"), asinOrganicRankUpdatedRaw: find("更新时间", 1),
      asinAdRank: find("广告排名"), asinAdRankPage: find("广告排名页码"), asinAdRankUpdatedRaw: find("更新时间", 2),
      abaWeeklyRank: find("ABA周排名"), monthlySearchVolume: find("月搜索量"), spr8d: find("SPR"), titleDensity: find("标题密度"), monthlyPurchaseCount: find("购买量"),
      searchToPurchaseRate: find("购买率"), monthlyImpressions: find("展示量"), monthlyClicks: find("点击量"), productCount: find("商品数"), demandSupplyRatio: find("需供比"),
      advertisingCompetitorCount7d: find("近7天广告竞品数"), top3ClickShare: find("点击总占比"), top3ConversionShare: find("转化总占比"), ppcPhraseBid: find("PPC价格"), ppcBidRange: find("建议竞价范围"), top10Asins: find("前十ASIN"),
    },
  };
}

function chooseWorksheet(workbook) {
  const candidates = [];
  for (const worksheet of workbook.worksheets) {
    if (worksheet.columnCount > SELLER_SPRITE_MAX_COLUMNS) continue;
    for (let rowNumber = 1; rowNumber <= Math.min(20, worksheet.rowCount); rowNumber += 1) {
      const { headers } = headerMap(worksheet, rowNumber);
      const normalized = new Set(headers.map((header) => header.normalized));
      if (REQUIRED_HEADERS.every((header) => normalized.has(normalizedHeader(header)))) candidates.push({ worksheet, headerRowNumber: rowNumber, dataRows: Math.max(0, worksheet.rowCount - rowNumber) });
    }
  }
  return candidates.sort((left, right) => right.dataRows - left.dataRows)[0] || null;
}

function rawRowFor(worksheet, rowNumber, headers) {
  const counts = new Map();
  return Object.fromEntries(headers.map(({ column, label }) => {
    const base = label || `列${column}`;
    const occurrence = (counts.get(base) || 0) + 1; counts.set(base, occurrence);
    return [occurrence === 1 ? base : `${base}#${occurrence}`, textValue(worksheet.getRow(rowNumber).getCell(column).value)];
  }));
}

function parseRow(worksheet, rowNumber, map) {
  const warnings = []; const errors = [];
  const read = (field) => map.columns[field] ? worksheet.getRow(rowNumber).getCell(map.columns[field]).value : null;
  const rawKeyword = textValue(read("keyword"));
  if (!rawKeyword) errors.push("缺少关键词。");
  if (rawKeyword.length > 200) errors.push("关键词超过 200 字符。");
  const organic = parseSellerSpriteRank(read("asinOrganicRank"));
  const ad = parseSellerSpriteRank(read("asinAdRank"));
  const bidRange = parseBidRange(read("ppcBidRange"));
  if (!isEmpty(read("ppcBidRange")) && bidRange.min === null) warnings.push("建议竞价范围无法解析，已保留为空。");
  const ppcPhraseBid = parseCurrencyNumber(read("ppcPhraseBid"));
  if (!isEmpty(read("ppcPhraseBid")) && ppcPhraseBid === null) warnings.push("PPC价格无法解析，已保留为空。");
  const monthlyImpressions = nonNegativeInteger(read("monthlyImpressions"), "展示量", warnings);
  const monthlyClicks = nonNegativeInteger(read("monthlyClicks"), "点击量", warnings);
  const fields = {
    source_translation_zh: textValue(read("sourceTranslationZh")),
    asin_traffic_share: percentage(read("asinTrafficShare"), "流量占比", warnings),
    asin_estimated_weekly_exposure: nonNegativeInteger(read("asinEstimatedWeeklyExposure"), "预估周曝光量", warnings),
    asin_keyword_type: textValue(read("asinKeywordType")),
    asin_conversion_effect_raw: textValue(read("asinConversionEffectRaw")),
    asin_traffic_channels_json: JSON.stringify(parseTrafficChannels(read("asinTrafficChannels"))),
    asin_organic_traffic_share: percentage(read("asinOrganicTrafficShare"), "自然流量占比", warnings),
    asin_ad_traffic_share: percentage(read("asinAdTrafficShare"), "广告流量占比", warnings),
    asin_organic_rank: organic.rank, asin_organic_rank_status: organic.status, asin_organic_rank_page: textValue(read("asinOrganicRankPage")), asin_organic_rank_updated_raw: textValue(read("asinOrganicRankUpdatedRaw")),
    asin_ad_rank: ad.rank, asin_ad_rank_status: ad.status, asin_ad_rank_page: textValue(read("asinAdRankPage")), asin_ad_rank_updated_raw: textValue(read("asinAdRankUpdatedRaw")),
    aba_weekly_rank: nonNegativeInteger(read("abaWeeklyRank"), "ABA周排名", warnings),
    monthly_search_volume: nonNegativeInteger(read("monthlySearchVolume"), "月搜索量", warnings),
    spr_8d: nonNegativeInteger(read("spr8d"), "SPR", warnings), title_density: nonNegativeInteger(read("titleDensity"), "标题密度", warnings),
    monthly_purchase_count: nonNegativeInteger(read("monthlyPurchaseCount"), "购买量", warnings), search_to_purchase_rate: percentage(read("searchToPurchaseRate"), "购买率", warnings),
    monthly_impressions: monthlyImpressions, monthly_clicks: monthlyClicks,
    market_ctr: monthlyImpressions && monthlyImpressions > 0 && monthlyClicks !== null ? Number((monthlyClicks / monthlyImpressions).toFixed(6)) : null,
    product_count: nonNegativeInteger(read("productCount"), "商品数", warnings), demand_supply_ratio: nonNegativeNumber(read("demandSupplyRatio"), "需供比", warnings),
    advertising_competitor_count_7d: nonNegativeInteger(read("advertisingCompetitorCount7d"), "近7天广告竞品数", warnings),
    top3_click_share: percentage(read("top3ClickShare"), "点击总占比", warnings), top3_conversion_share: percentage(read("top3ConversionShare"), "转化总占比", warnings),
    ppc_phrase_bid: ppcPhraseBid, ppc_bid_min: bidRange.min, ppc_bid_max: bidRange.max,
  };
  fields.top10_asins_json = JSON.stringify(parseTopAsins(read("top10Asins"), warnings));
  const coverageFields = [fields.monthly_search_volume, fields.monthly_purchase_count, fields.search_to_purchase_rate, fields.monthly_impressions, fields.monthly_clicks, fields.product_count, fields.demand_supply_ratio, fields.ppc_phrase_bid];
  fields.data_coverage = coverageFields.filter((value) => value !== null).length / coverageFields.length;
  return { rowNumber, rawKeyword, keyword: rawKeyword, fields, warnings, errors, rawRow: rawRowFor(worksheet, rowNumber, map.headers) };
}

export async function parseSellerSpriteWorkbook({ buffer, fileName = "", now = new Date() }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("未读取到 Excel 文件。");
  if (buffer.length > SELLER_SPRITE_FILE_LIMIT_BYTES) throw new Error("Excel 文件不能超过 10 MB。");
  if (!/\.(xlsx|xlsm)$/i.test(fileName)) throw new Error("仅支持 .xlsx 或 .xlsm 文件；.xls 请先转换为 .xlsx。");
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error("文件内容不是有效的 Excel 工作簿。");
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer); } catch { throw new Error("无法读取 Excel 工作簿，请确认文件未损坏且不是伪装文件。"); }
  const selected = chooseWorksheet(workbook);
  if (!selected) throw new Error("未找到同时包含关键词、流量占比、月搜索量、自然排名和广告排名的工作表。");
  if (selected.worksheet.columnCount > SELLER_SPRITE_MAX_COLUMNS) throw new Error("工作表列数超过 100 列限制。");
  if (selected.dataRows > SELLER_SPRITE_MAX_ROWS) throw new Error("工作表数据行超过 10,000 行限制。");
  const map = headerMap(selected.worksheet, selected.headerRowNumber);
  const rows = [];
  for (let rowNumber = selected.headerRowNumber + 1; rowNumber <= selected.worksheet.rowCount; rowNumber += 1) {
    const hasValue = map.headers.some(({ column }) => !isEmpty(selected.worksheet.getRow(rowNumber).getCell(column).value));
    if (hasValue) rows.push(parseRow(selected.worksheet, rowNumber, map));
  }
  const validRows = rows.filter((row) => !row.errors.length);
  const missingCounts = Object.fromEntries(["source_translation_zh", "monthly_search_volume", "search_to_purchase_rate", "asin_keyword_type", "asin_conversion_effect_raw", "asin_organic_rank_page", "asin_ad_rank_page", "top10_asins_json"].map((field) => [field, validRows.filter((row) => !row.fields[field] || row.fields[field] === "[]").length]));
  return {
    fileName: String(fileName), fileSha256: createHash("sha256").update(buffer).digest("hex"), selectedSheet: selected.worksheet.name,
    headers: map.headers.map(({ label }) => label), detected: inferSellerSpriteFileContext(fileName, now), rows,
    totalRows: rows.length, validRows: validRows.length, warningRows: rows.filter((row) => row.warnings.length).length, failedRows: rows.filter((row) => row.errors.length).length,
    missingCounts,
  };
}
