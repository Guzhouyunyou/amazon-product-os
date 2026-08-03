const text = (value) => String(value ?? "").trim();
const normalizeHeader = (value) => text(value).replace(/^\uFEFF/, "").toLowerCase().replace(/[\s_（）()/%￥¥$.-]/g, "");

export const OPERATION_FIELDS = {
  period_start: { required: true, aliases: ["period_start", "开始日期", "统计开始日期", "日期开始", "start date"] },
  period_end: { required: true, aliases: ["period_end", "结束日期", "统计结束日期", "日期结束", "end date", "日期"] },
  units: { required: true, number: true, aliases: ["units", "销量", "销售量", "订单量", "units ordered"] },
  revenue: { required: true, number: true, aliases: ["revenue", "销售额", "营业额", "sales", "ordered product sales"] },
  profit: { number: true, aliases: ["profit", "利润", "净利润"] },
  profit_margin: { number: true, percent: true, aliases: ["profit_margin", "利润率", "净利率", "毛利率"] },
  ad_spend: { number: true, aliases: ["ad_spend", "广告花费", "广告支出", "spend"] },
  acos: { number: true, percent: true, aliases: ["acos", "广告销售成本比"] },
  tacos: { number: true, percent: true, aliases: ["tacos", "总广告销售成本比"] },
  sessions: { number: true, aliases: ["sessions", "访客数", "会话数"] },
  cvr: { number: true, percent: true, aliases: ["cvr", "转化率", "unit session percentage"] },
  return_rate: { number: true, percent: true, aliases: ["return_rate", "退货率", "退款率"] },
  available_inventory: { number: true, aliases: ["available_inventory", "可售库存", "可用库存", "available"] },
  stock_days: { number: true, aliases: ["stock_days", "库存天数", "可售天数", "库存覆盖天数"] },
  expected_stockout_date: { aliases: ["expected_stockout_date", "预计断货日期", "预计售罄日期"] },
  currency: { aliases: ["currency", "币种", "货币"] },
  marketplace: { aliases: ["marketplace", "站点", "国家"] },
  store: { aliases: ["store", "店铺", "店铺名称"] },
  sku: { aliases: ["sku", "seller sku", "商家sku"] },
  asin: { aliases: ["asin", "父asin", "子asin"] },
};

function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function runOperationsMigrations(db) {
  [
    ["products", "lingxing_product_id", "TEXT DEFAULT ''"],
    ["products", "lingxing_spu", "TEXT DEFAULT ''"],
    ["products", "primary_sku", "TEXT DEFAULT ''"],
    ["products", "external_sync_at", "TEXT DEFAULT ''"],
    ["products", "external_sync_source", "TEXT DEFAULT ''"],
    ["selection_projects", "market_evidence", "TEXT DEFAULT ''"],
    ["selection_projects", "competitor_asins", "TEXT DEFAULT ''"],
    ["selection_projects", "customer_pain_points", "TEXT DEFAULT ''"],
    ["selection_projects", "product_opportunity", "TEXT DEFAULT ''"],
    ["selection_projects", "differentiation_plan", "TEXT DEFAULT ''"],
    ["selection_projects", "patent_compliance_risk", "TEXT DEFAULT ''"],
    ["selection_projects", "target_cost", "REAL DEFAULT 0"],
    ["selection_projects", "cost_ceiling", "REAL DEFAULT 0"],
    ["selection_projects", "validation_plan", "TEXT DEFAULT ''"],
    ["selection_projects", "lingxing_reference", "TEXT DEFAULT ''"],
    ["listings", "source_system", "TEXT DEFAULT 'manual'"],
    ["listings", "external_listing_id", "TEXT DEFAULT ''"],
    ["listings", "external_url", "TEXT DEFAULT ''"],
    ["listings", "synced_at", "TEXT DEFAULT ''"],
    ["listings", "adoption_status", "TEXT DEFAULT 'draft'"],
    ["listings", "review_note", "TEXT DEFAULT ''"],
    ["product_stage_gates", "evidence_note", "TEXT DEFAULT ''"],
    ["product_stage_gates", "confirmed_by", "TEXT DEFAULT ''"],
    ["product_stage_gates", "confirmed_at", "TEXT DEFAULT ''"],
  ].forEach(([table, column, definition]) => ensureColumn(db, table, column, definition));

  db.exec(`
    CREATE TABLE IF NOT EXISTS data_import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_system TEXT NOT NULL,
      report_type TEXT NOT NULL,
      product_id INTEGER,
      marketplace TEXT DEFAULT '',
      store TEXT DEFAULT '',
      period_start TEXT DEFAULT '',
      period_end TEXT DEFAULT '',
      file_name TEXT,
      file_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      total_rows INTEGER NOT NULL DEFAULT 0,
      created_rows INTEGER NOT NULL DEFAULT 0,
      updated_rows INTEGER NOT NULL DEFAULT 0,
      skipped_rows INTEGER NOT NULL DEFAULT 0,
      failed_rows INTEGER NOT NULL DEFAULT 0,
      mapping_json TEXT NOT NULL DEFAULT '{}',
      error_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT NOT NULL DEFAULT '',
      FOREIGN KEY(product_id) REFERENCES products(id),
      UNIQUE(source_system, report_type, file_hash)
    );
    CREATE TABLE IF NOT EXISTS product_operations_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      batch_id INTEGER,
      source_system TEXT NOT NULL DEFAULT 'lingxing',
      marketplace TEXT NOT NULL DEFAULT '',
      store TEXT NOT NULL DEFAULT '',
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      units REAL DEFAULT 0,
      revenue REAL DEFAULT 0,
      profit REAL DEFAULT 0,
      profit_margin REAL DEFAULT 0,
      ad_spend REAL DEFAULT 0,
      acos REAL DEFAULT 0,
      tacos REAL DEFAULT 0,
      sessions REAL DEFAULT 0,
      cvr REAL DEFAULT 0,
      return_rate REAL DEFAULT 0,
      available_inventory REAL DEFAULT 0,
      stock_days REAL DEFAULT 0,
      expected_stockout_date TEXT DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'CNY',
      raw_reference TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id),
      FOREIGN KEY(batch_id) REFERENCES data_import_batches(id),
      UNIQUE(product_id, source_system, marketplace, store, period_start, period_end, currency)
    );
    CREATE TABLE IF NOT EXISTS data_import_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      snapshot_id INTEGER NOT NULL,
      action TEXT NOT NULL,
      previous_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(batch_id) REFERENCES data_import_batches(id)
    );
  `);
  db.exec(`UPDATE products SET external_sync_at = '', external_sync_source = ''
    WHERE NOT EXISTS (SELECT 1 FROM product_operations_snapshots snapshot WHERE snapshot.product_id = products.id)`);
  db.prepare("UPDATE system_settings SET setting_value = '美国站', updated_at = CURRENT_TIMESTAMP WHERE setting_key = 'default_marketplace' AND setting_value = '???'").run();
}

export function proposeOperationsMapping(headers = []) {
  const normalizedHeaders = new Map(headers.map((header) => [normalizeHeader(header), header]));
  const mapping = {};
  for (const [field, config] of Object.entries(OPERATION_FIELDS)) {
    const candidates = [field, ...(config.aliases || [])].map(normalizeHeader);
    mapping[field] = candidates.map((candidate) => normalizedHeaders.get(candidate)).find(Boolean) || "";
  }
  return mapping;
}

function parseNumber(value, { percent = false } = {}) {
  const raw = text(value);
  if (!raw) return 0;
  const negative = /^\(.*\)$/.test(raw);
  const cleaned = raw.replace(/[,\s￥¥$€£%()]/g, "");
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) throw new Error(`无法解析数值“${raw}”`);
  const result = negative ? -parsed : parsed;
  return percent && raw.includes("%") ? result : result;
}

function parseDate(value) {
  const raw = text(value).replace(/[年月.]/g, "-").replace(/日/g, "");
  if (!raw) return "";
  const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return "";
  const [, year, month, day] = match;
  const normalized = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const date = new Date(`${normalized}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? "" : normalized;
}

export function parseOperationsRows({ rows = [], mapping = {}, defaults = {} } = {}) {
  const validRows = [];
  const errors = [];
  rows.slice(0, 5000).forEach((sourceRow, index) => {
    const rowNumber = index + 2;
    try {
      const result = {};
      for (const [field, config] of Object.entries(OPERATION_FIELDS)) {
        const header = mapping[field];
        const raw = header ? sourceRow?.[header] : undefined;
        if (field === "period_start" || field === "period_end" || field === "expected_stockout_date") result[field] = parseDate(raw);
        else if (config.number) result[field] = parseNumber(raw, config);
        else result[field] = text(raw);
      }
      result.marketplace ||= text(defaults.marketplace);
      result.store ||= text(defaults.store);
      result.currency = (result.currency || text(defaults.currency) || "CNY").toUpperCase();
      if (!result.period_start && result.period_end) result.period_start = result.period_end;
      if (!result.period_end && result.period_start) result.period_end = result.period_start;
      for (const [field, config] of Object.entries(OPERATION_FIELDS)) {
        if (config.required && (result[field] === "" || result[field] === undefined)) throw new Error(`缺少必填字段 ${field}`);
      }
      if (result.period_start > result.period_end) throw new Error("开始日期不能晚于结束日期");
      if (!/^[A-Z]{3}$/.test(result.currency)) throw new Error("币种必须为三位代码");
      validRows.push({ ...result, raw_reference: [result.sku && `SKU:${result.sku}`, result.asin && `ASIN:${result.asin}`].filter(Boolean).join(" · ") });
    } catch (error) {
      errors.push({ row: rowNumber, message: String(error.message || "数据格式错误").slice(0, 200) });
    }
  });
  return { validRows, errors, totalRows: rows.length, failedRows: errors.length };
}

export function listingRuleCheck(listing, keywordContext = {}, classifications = []) {
  if (!listing) return [{ key: "missing_listing", level: "high", message: "尚未建立 Listing 版本。" }];
  const issues = [];
  const title = text(listing.title);
  const bullets = text(listing.bullets);
  const searchTerms = text(listing.search_terms);
  if (!title) issues.push({ key: "missing_title", level: "high", message: "标题为空。" });
  if (!bullets) issues.push({ key: "missing_bullets", level: "high", message: "五点描述为空。" });
  if (!searchTerms) issues.push({ key: "missing_search_terms", level: "medium", message: "Search Terms 为空。" });
  const titleWords = title.toLowerCase().match(/[a-z0-9]+/g) || [];
  const duplicates = [...new Set(titleWords.filter((word, index) => word.length > 3 && titleWords.indexOf(word) !== index))];
  if (duplicates.length) issues.push({ key: "duplicate_title_words", level: "medium", message: `标题存在重复词：${duplicates.join("、")}` });
  const combined = `${title} ${bullets} ${searchTerms}`.toLowerCase();
  const coreTerms = classifications.filter((item) => ["core_exact", "attribute_exact"].includes(item.ai_primary_category)).map((item) => text(item.keyword).toLowerCase()).filter(Boolean);
  if (coreTerms.length && !coreTerms.some((keyword) => combined.includes(keyword))) issues.push({ key: "core_keyword_missing", level: "medium", message: "文案未覆盖已确认的核心精准词。" });
  const forbidden = [
    ...(keywordContext.irrelevant_objects || []),
    ...classifications.filter((item) => item.ai_negative_level === "strong").map((item) => item.keyword),
  ].map((item) => text(item).toLowerCase()).filter(Boolean);
  const matchedForbidden = forbidden.filter((item) => combined.includes(item));
  if (matchedForbidden.length) issues.push({ key: "negative_keyword_used", level: "high", message: `文案包含无关或强否定词：${matchedForbidden.join("、")}` });
  return issues;
}

export function snapshotFreshness(snapshot, now = new Date()) {
  if (!snapshot) return { status: "missing", lastSyncedAt: "", ageDays: null };
  const sourceDate = new Date(`${snapshot.period_end || snapshot.created_at}`.replace(" ", "T"));
  const ageDays = Number.isNaN(sourceDate.getTime()) ? null : Math.max(0, Math.floor((now.getTime() - sourceDate.getTime()) / 86400000));
  return { status: ageDays === null || ageDays > 14 ? "stale" : "fresh", lastSyncedAt: snapshot.created_at || "", ageDays };
}
