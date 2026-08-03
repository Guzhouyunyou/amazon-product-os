import { DatabaseSync } from "node:sqlite";
import express from "express";
import path from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runKeywordMigrations } from "./keywords/keyword-schema.mjs";
import { installKeywordRoutes } from "./keywords/keyword-routes.mjs";
import { installDecisionRoutes } from "./decision/decision-routes.mjs";
import { installOperationsRoutes } from "./operations/operations-routes.mjs";
import { runOperationsMigrations } from "./operations/operations-service.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, "../.env");
if (existsSync(envPath)) process.loadEnvFile(envPath);
const databasePath = process.env.AMAZON_PRODUCT_OS_DB_PATH || path.resolve(__dirname, "../data/amazon-product-os.sqlite");
const dataDir = path.dirname(databasePath);
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec("PRAGMA journal_mode = WAL;");

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    stage TEXT NOT NULL,
    owner TEXT NOT NULL,
    sales INTEGER NOT NULL DEFAULT 0,
    profit_rate REAL NOT NULL DEFAULT 0,
    stock_days INTEGER NOT NULL DEFAULT 0,
    available_stock INTEGER NOT NULL DEFAULT 0,
    supplier_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    detail TEXT,
    status TEXT NOT NULL DEFAULT '待处理',
    priority TEXT NOT NULL DEFAULT '中',
    due_date TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
  CREATE TABLE IF NOT EXISTS decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    owner TEXT NOT NULL,
    impact TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
  CREATE TABLE IF NOT EXISTS selection_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, project_type TEXT NOT NULL,
    product_id INTEGER, marketplace TEXT NOT NULL, target_category TEXT, source TEXT,
    target_price REAL, target_sales INTEGER, target_margin REAL, stage TEXT NOT NULL,
    owner TEXT NOT NULL, conclusion TEXT, conclusion_reason TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    specialty TEXT, supply_type TEXT NOT NULL DEFAULT '产品', level TEXT NOT NULL DEFAULT '观察', contact TEXT, location TEXT,
    payment_terms TEXT, moq INTEGER, lead_days INTEGER, quality_score REAL,
    delivery_score REAL, cooperation_score REAL, risk_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS supplier_quotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER NOT NULL, product_id INTEGER NOT NULL,
    version TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CNY', unit_price REAL, moq INTEGER,
    sample_fee REAL, tooling_fee REAL, packaging_fee REAL, lead_days INTEGER, valid_until TEXT,
    sample_status TEXT, selected INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, marketplace TEXT NOT NULL,
    store TEXT, parent_asin TEXT, child_asin TEXT, amazon_sku TEXT, status TEXT NOT NULL,
    price REAL, promo_price REAL, copy_version TEXT, image_version TEXT, owner TEXT, launch_date TEXT,
    title TEXT, bullets TEXT, search_terms TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS keywords (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, keyword TEXT NOT NULL,
    marketplace TEXT NOT NULL, keyword_type TEXT, intent TEXT, search_volume INTEGER, trend TEXT,
    competition TEXT, suggested_cpc REAL, relevance REAL, organic_rank INTEGER, ad_status TEXT,
    listing_placement TEXT, owner TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS ad_campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, platform TEXT NOT NULL,
    marketplace TEXT NOT NULL, campaign_id TEXT, name TEXT NOT NULL, ad_type TEXT, objective TEXT,
    daily_budget REAL, bid_strategy TEXT, status TEXT NOT NULL, owner TEXT, spend REAL DEFAULT 0,
    sales REAL DEFAULT 0, acos REAL DEFAULT 0, tacos REAL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sales_daily (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, sale_date TEXT NOT NULL,
    marketplace TEXT, store TEXT, asin TEXT, sku TEXT, units INTEGER DEFAULT 0, sales_amount REAL DEFAULT 0,
    returns_qty INTEGER DEFAULT 0, return_amount REAL DEFAULT 0, sessions INTEGER DEFAULT 0,
    cvr REAL DEFAULT 0, ad_spend REAL DEFAULT 0, acos REAL DEFAULT 0, tacos REAL DEFAULT 0,
    source TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS inventory_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, snapshot_date TEXT NOT NULL,
    available INTEGER DEFAULT 0, reserved INTEGER DEFAULT 0, inbound INTEGER DEFAULT 0, daily_sales REAL DEFAULT 0,
    safety_days INTEGER DEFAULT 30, expected_restock_date TEXT, expected_stockout_date TEXT,
    status TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, record_type TEXT NOT NULL, record_id INTEGER NOT NULL,
    author TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS product_edit_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, editor TEXT NOT NULL,
    field_group TEXT NOT NULL, field_key TEXT NOT NULL, field_label TEXT NOT NULL,
    before_value TEXT DEFAULT '', after_value TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
  CREATE TABLE IF NOT EXISTS quality_inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, supplier_id INTEGER, inspection_date TEXT NOT NULL,
    stage TEXT, result TEXT NOT NULL, defect_rate REAL DEFAULT 0, owner TEXT, note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS listing_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, listing_id INTEGER, asset_type TEXT NOT NULL,
    version TEXT, asset_path TEXT, status TEXT NOT NULL, owner TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS keyword_packs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, name TEXT NOT NULL, purpose TEXT,
    status TEXT NOT NULL, owner TEXT, keywords TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS ad_search_terms (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, campaign_id INTEGER, term TEXT NOT NULL,
    match_type TEXT, source TEXT, clicks INTEGER DEFAULT 0, spend REAL DEFAULT 0, sales REAL DEFAULT 0,
    acos REAL DEFAULT 0, action TEXT, status TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS restock_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, planned_date TEXT NOT NULL, quantity INTEGER DEFAULT 0,
    status TEXT NOT NULL, owner TEXT, note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS team_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, role TEXT NOT NULL, email TEXT, status TEXT NOT NULL DEFAULT '启用', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS field_definitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, module TEXT NOT NULL, label TEXT NOT NULL, field_key TEXT NOT NULL,
    field_type TEXT NOT NULL DEFAULT '文本', required INTEGER NOT NULL DEFAULT 0, options TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS system_settings (
    setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS product_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL,
    store TEXT DEFAULT '', marketplace TEXT DEFAULT '', spu TEXT DEFAULT '', parent_asin TEXT DEFAULT '', child_asin TEXT DEFAULT '',
    sku TEXT NOT NULL, variant_name TEXT DEFAULT '', variant_attributes TEXT DEFAULT '', status TEXT NOT NULL DEFAULT '启用',
    unit_cost REAL DEFAULT 0, packaging_cost REAL DEFAULT 0, freight_cost REAL DEFAULT 0, fba_fee REAL DEFAULT 0,
    referral_rate REAL DEFAULT 0.15, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
  CREATE TABLE IF NOT EXISTS product_stage_gates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, stage TEXT NOT NULL, gate_key TEXT NOT NULL,
    title TEXT NOT NULL, task_detail TEXT DEFAULT '', pass_criteria TEXT DEFAULT '', owner TEXT DEFAULT '', due_days INTEGER DEFAULT 3, required INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT '待完成', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT '',
    UNIQUE(product_id, stage, gate_key), FOREIGN KEY(product_id) REFERENCES products(id)
  );
  CREATE TABLE IF NOT EXISTS sku_profit_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, variant_id INTEGER NOT NULL, period TEXT NOT NULL,
    revenue REAL DEFAULT 0, units INTEGER DEFAULT 0, purchase_cost REAL DEFAULT 0, packaging_cost REAL DEFAULT 0,
    freight_cost REAL DEFAULT 0, fba_fee REAL DEFAULT 0, referral_fee REAL DEFAULT 0, ad_spend REAL DEFAULT 0,
    refund_amount REAL DEFAULT 0, net_profit REAL DEFAULT 0, profit_margin REAL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

[
  ["products", "brand", "TEXT NOT NULL DEFAULT '未设置'"], ["products", "marketplace", "TEXT NOT NULL DEFAULT '美国站'"],
  ["products", "target_price", "REAL DEFAULT 0"], ["products", "target_margin", "REAL DEFAULT 0"],
  ["products", "positioning", "TEXT DEFAULT ''"], ["products", "source", "TEXT DEFAULT ''"],
  ["products", "risk_status", "TEXT NOT NULL DEFAULT '正常'"], ["products", "next_action", "TEXT DEFAULT ''"], ["products", "supplier_id", "INTEGER"],
  ["products", "store", "TEXT DEFAULT ''"], ["products", "spu", "TEXT DEFAULT ''"],
  ["products", "parent_asin", "TEXT DEFAULT ''"], ["products", "child_asin", "TEXT DEFAULT ''"],
  ["products", "seller_sku", "TEXT DEFAULT ''"], ["products", "variant_attributes", "TEXT DEFAULT ''"],
  ["products", "image_url", "TEXT DEFAULT ''"], ["products", "product_url", "TEXT DEFAULT ''"],
  ["products", "updated_at", "TEXT NOT NULL DEFAULT ''"], ["tasks", "task_type", "TEXT DEFAULT '运营'"],
  ["tasks", "assignee", "TEXT DEFAULT ''"], ["tasks", "collaborators", "TEXT DEFAULT ''"], ["tasks", "completion_note", "TEXT DEFAULT ''"],
  ["team_members", "permission_scope", "TEXT DEFAULT '产品与任务'"],
  ["tasks", "updated_at", "TEXT NOT NULL DEFAULT ''"], ["decisions", "decision_type", "TEXT DEFAULT '经营'"],
  ["decisions", "background", "TEXT DEFAULT ''"], ["decisions", "evidence", "TEXT DEFAULT ''"], ["decisions", "conclusion", "TEXT DEFAULT ''"],
  ["decisions", "effective_date", "TEXT DEFAULT ''"], ["decisions", "review_date", "TEXT DEFAULT ''"], ["decisions", "review_result", "TEXT DEFAULT ''"],
  ["product_stage_gates", "task_detail", "TEXT DEFAULT ''"], ["product_stage_gates", "due_days", "INTEGER DEFAULT 3"], ["product_stage_gates", "manual_status", "INTEGER NOT NULL DEFAULT 0"], ["product_stage_gates", "evidence_note", "TEXT DEFAULT ''"], ["product_stage_gates", "confirmed_by", "TEXT DEFAULT ''"], ["product_stage_gates", "confirmed_at", "TEXT DEFAULT ''"], ["suppliers", "supply_type", "TEXT NOT NULL DEFAULT '产品'"],
].forEach(([table, column, definition]) => ensureColumn(table, column, definition));
runKeywordMigrations(db);
runOperationsMigrations(db);

function count(table) { return db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count; }
function runInTransaction(callback) {
  db.exec("BEGIN");
  try { const result = callback(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}
function insert(table, fields, payload) {
  const values = fields.map((field) => payload[field] ?? null);
  const placeholders = fields.map(() => "?").join(", ");
  const result = db.prepare(`INSERT INTO ${table} (${fields.join(", ")}) VALUES (${placeholders})`).run(...values);
  return Number(result.lastInsertRowid);
}

const isFreshDatabase = count("products") === 0;
if (isFreshDatabase) {
  insert("products", ["code", "name", "category", "stage", "owner", "sales", "profit_rate", "stock_days", "available_stock", "brand", "marketplace", "target_price", "target_margin", "positioning", "source", "risk_status", "next_action"], {
    code: "P-20260415-0017", name: "记忆棉腰靠｜办公室座椅护腰靠垫｜黑色", category: "Home & Kitchen / Furniture / Chair Accessories", stage: "销售中", owner: "张磊", sales: 1025340, profit_rate: 32.6, stock_days: 28, available_stock: 2186, brand: "ComfyBack", marketplace: "美国站", target_price: 29.99, target_margin: 35, positioning: "久坐办公人群的高支撑腰靠", source: "竞品延伸", risk_status: "需关注", next_action: "优化广告结构并执行第 2 批补货",
  });
  insert("products", ["code", "name", "category", "stage", "owner", "sales", "profit_rate", "stock_days", "available_stock", "brand", "marketplace", "target_price", "target_margin", "positioning", "source", "risk_status", "next_action"], {
    code: "P-20260420-0021", name: "可折叠收纳箱 66L｜灰色", category: "Home & Kitchen / Storage", stage: "待上架", owner: "李娜", sales: 0, profit_rate: 38.4, stock_days: 0, available_stock: 1200, brand: "NeatHouse", marketplace: "美国站", target_price: 36.99, target_margin: 38, positioning: "车库与衣柜大容量收纳", source: "客户需求", risk_status: "正常", next_action: "完成 Listing 终审",
  });
  insert("products", ["code", "name", "category", "stage", "owner", "sales", "profit_rate", "stock_days", "available_stock", "brand", "marketplace", "target_price", "target_margin", "positioning", "source", "risk_status", "next_action"], {
    code: "P-20260408-0011", name: "护眼 LED 台灯｜暖白光", category: "Home & Kitchen / Lighting", stage: "开发中", owner: "陈晨", sales: 0, profit_rate: 41.2, stock_days: 0, available_stock: 0, brand: "LumiNest", marketplace: "美国站", target_price: 45.99, target_margin: 40, positioning: "小型办公桌护眼照明", source: "自主开发", risk_status: "正常", next_action: "确认模具方案",
  });
}

const primaryProduct = db.prepare("SELECT * FROM products ORDER BY id LIMIT 1").get();
if (isFreshDatabase) db.prepare(`UPDATE products SET
  brand = CASE WHEN brand = '未设置' THEN 'ComfyBack' ELSE brand END,
  target_price = CASE WHEN target_price = 0 THEN 29.99 ELSE target_price END,
  target_margin = CASE WHEN target_margin = 0 THEN profit_rate ELSE target_margin END,
  positioning = CASE WHEN positioning = '' THEN '久坐办公人群的高支撑腰靠' ELSE positioning END,
  store = CASE WHEN store = '' THEN 'Store US-01' ELSE store END,
  spu = CASE WHEN spu = '' THEN 'SPU-LB-001' ELSE spu END,
  parent_asin = CASE WHEN parent_asin = '' THEN 'B0D1A2BC3D' ELSE parent_asin END,
  child_asin = CASE WHEN child_asin = '' THEN 'B0D1A2BC3D' ELSE child_asin END,
  seller_sku = CASE WHEN seller_sku = '' THEN 'LB-001-BK' ELSE seller_sku END,
  variant_attributes = CASE WHEN variant_attributes = '' THEN '颜色: 黑色' ELSE variant_attributes END,
  next_action = CASE WHEN next_action = '' THEN '优化广告结构并执行第 2 批补货' ELSE next_action END
  WHERE id = ?`).run(primaryProduct.id);
db.prepare("UPDATE products SET target_margin = profit_rate WHERE target_margin = 0 AND profit_rate > 0").run();
if (isFreshDatabase && count("tasks") === 0) {
  insert("tasks", ["product_id", "title", "detail", "status", "priority", "due_date", "task_type", "assignee"], { product_id: primaryProduct.id, title: "优化广告活动结构（SP）", detail: "ACoS 连续 3 天超过目标，建议拆分高转化词。", status: "待处理", priority: "高", due_date: "2026-07-24", task_type: "广告优化", assignee: "张磊" });
  insert("tasks", ["product_id", "title", "detail", "status", "priority", "due_date", "task_type", "assignee"], { product_id: primaryProduct.id, title: "补货计划（第 2 批）", detail: "下次补货日期为 2026-07-27，预计补入 3,000 件。", status: "进行中", priority: "中", due_date: "2026-07-27", task_type: "供应链", assignee: "李娜" });
}
if (isFreshDatabase && count("decisions") === 0) {
  insert("decisions", ["product_id", "title", "owner", "impact", "decision_type", "background", "evidence", "conclusion", "effective_date", "review_date"], { product_id: primaryProduct.id, title: "将自动广告预算从 ¥800 提升至 ¥1,200", owner: "张磊", impact: "预计销量 +6%", decision_type: "广告预算", background: "核心词点击稳定但预算提前耗尽", evidence: "近 7 日 CVR 13.8%，ACoS 29.8%", conclusion: "提高预算并观察 7 天", effective_date: "2026-07-21", review_date: "2026-07-28" });
}
if (isFreshDatabase && count("selection_projects") === 0) {
  insert("selection_projects", ["code", "project_type", "product_id", "marketplace", "target_category", "source", "target_price", "target_sales", "target_margin", "stage", "owner", "conclusion", "conclusion_reason"], { code: "SEL-2026-018", project_type: "老品改良", product_id: primaryProduct.id, marketplace: "美国站", target_category: "Chair Accessories", source: "竞品评论痛点", target_price: 34.99, target_sales: 1800, target_margin: 38, stage: "评审", owner: "张磊", conclusion: "继续", conclusion_reason: "竞品差评集中在支撑性与透气性" });
  insert("selection_projects", ["code", "project_type", "product_id", "marketplace", "target_category", "source", "target_price", "target_sales", "target_margin", "stage", "owner", "conclusion", "conclusion_reason"], { code: "SEL-2026-021", project_type: "新品选品", product_id: null, marketplace: "美国站", target_category: "Desk Organization", source: "关键词机会", target_price: 24.99, target_sales: 950, target_margin: 35, stage: "调研", owner: "李娜", conclusion: "观察", conclusion_reason: "需要补充专利筛查" });
}
if (isFreshDatabase && count("suppliers") === 0) {
  const supplierId = insert("suppliers", ["code", "name", "specialty", "level", "contact", "location", "payment_terms", "moq", "lead_days", "quality_score", "delivery_score", "cooperation_score", "risk_note"], { code: "SUP-001", name: "Shenzhen Comfort Tech Co., Ltd.", specialty: "记忆棉与办公配件", level: "战略", contact: "王琳 / 138-0000-0000", location: "深圳", payment_terms: "30% 定金，70% 验货后", moq: 500, lead_days: 25, quality_score: 4.6, delivery_score: 4.4, cooperation_score: 4.8, risk_note: "旺季需至少提前 35 天下单" });
  insert("supplier_quotes", ["supplier_id", "product_id", "version", "currency", "unit_price", "moq", "sample_fee", "tooling_fee", "packaging_fee", "lead_days", "valid_until", "sample_status", "selected"], { supplier_id: supplierId, product_id: primaryProduct.id, version: "V3", currency: "CNY", unit_price: 58.2, moq: 500, sample_fee: 350, tooling_fee: 0, packaging_fee: 1.6, lead_days: 25, valid_until: "2026-08-15", sample_status: "通过", selected: 1 });
}
if (isFreshDatabase && count("listings") === 0) {
  insert("listings", ["product_id", "marketplace", "store", "parent_asin", "child_asin", "amazon_sku", "status", "price", "promo_price", "copy_version", "image_version", "owner", "launch_date", "title", "bullets", "search_terms"], { product_id: primaryProduct.id, marketplace: "美国站", store: "Store US-01", parent_asin: "B0D1A2BC3D", child_asin: "B0D1A2BC3D", amazon_sku: "LB-001-BK", status: "已上线", price: 29.99, promo_price: 27.99, copy_version: "V3", image_version: "V2", owner: "张磊", launch_date: "2026-05-15", title: "Ergonomic Memory Foam Lumbar Support Pillow for Office Chair", bullets: "高支撑｜透气网布｜可调节绑带｜久坐缓压｜黑色", search_terms: "lumbar support pillow office chair back cushion" });
}
if (isFreshDatabase && count("keywords") === 0) {
  [
    ["lumbar support pillow", "核心词", "泛需求", 18600, "上升", "高", 1.28, 94, 12, "稳定投放", "标题", "张磊"],
    ["office chair back support", "长尾词", "功能", 12400, "平稳", "中", 1.05, 91, 18, "测试中", "五点", "张磊"],
    ["car seat lumbar cushion", "场景词", "场景", 9800, "上升", "中", 0.86, 72, 41, "未投放", "A+", "李娜"],
  ].forEach(([keyword, keyword_type, intent, search_volume, trend, competition, suggested_cpc, relevance, organic_rank, ad_status, listing_placement, owner]) => insert("keywords", ["product_id", "keyword", "marketplace", "keyword_type", "intent", "search_volume", "trend", "competition", "suggested_cpc", "relevance", "organic_rank", "ad_status", "listing_placement", "owner"], { product_id: primaryProduct.id, keyword, marketplace: "美国站", keyword_type, intent, search_volume, trend, competition, suggested_cpc, relevance, organic_rank, ad_status, listing_placement, owner }));
}
if (isFreshDatabase && count("ad_campaigns") === 0) {
  insert("ad_campaigns", ["product_id", "platform", "marketplace", "campaign_id", "name", "ad_type", "objective", "daily_budget", "bid_strategy", "status", "owner", "spend", "sales", "acos", "tacos"], { product_id: primaryProduct.id, platform: "Amazon Ads", marketplace: "美国站", campaign_id: "SP-001", name: "LB | SP | Auto | US", ad_type: "SP", objective: "拉排名", daily_budget: 1200, bid_strategy: "动态竞价 - 提高和降低", status: "投放中", owner: "张磊", spend: 305420, sales: 1025340, acos: 29.8, tacos: 12.6 });
}
if (isFreshDatabase && count("sales_daily") === 0) {
  insert("sales_daily", ["product_id", "sale_date", "marketplace", "store", "asin", "sku", "units", "sales_amount", "returns_qty", "return_amount", "sessions", "cvr", "ad_spend", "acos", "tacos", "source"], { product_id: primaryProduct.id, sale_date: "2026-07-22", marketplace: "美国站", store: "Store US-01", asin: "B0D1A2BC3D", sku: "LB-001-BK", units: 1742, sales_amount: 52140, returns_qty: 17, return_amount: 510, sessions: 12864, cvr: 13.5, ad_spend: 15540, acos: 29.8, tacos: 12.6, source: "CSV 导入" });
}
if (isFreshDatabase && count("inventory_snapshots") === 0) {
  insert("inventory_snapshots", ["product_id", "snapshot_date", "available", "reserved", "inbound", "daily_sales", "safety_days", "expected_restock_date", "expected_stockout_date", "status"], { product_id: primaryProduct.id, snapshot_date: "2026-07-22", available: 2186, reserved: 120, inbound: 3000, daily_sales: 78, safety_days: 30, expected_restock_date: "2026-07-27", expected_stockout_date: "2026-08-19", status: "需关注" });
}
if (isFreshDatabase && count("product_variants") === 0) {
  insert("product_variants", ["product_id", "store", "marketplace", "spu", "parent_asin", "child_asin", "sku", "variant_name", "variant_attributes", "status", "unit_cost", "packaging_cost", "freight_cost", "fba_fee", "referral_rate"], { product_id: primaryProduct.id, store: "Store US-01", marketplace: "美国站", spu: "SPU-LB-001", parent_asin: "B0D1A2BC3D", child_asin: "B0D1A2BC3D", sku: "LB-001-BK", variant_name: "黑色", variant_attributes: "颜色: 黑色", status: "启用", unit_cost: 58.2, packaging_cost: 1.6, freight_cost: 7.8, fba_fee: 24, referral_rate: 0.15 });
}
if (isFreshDatabase && count("product_edit_history") === 0) {
  insert("product_edit_history", ["product_id", "editor", "field_group", "field_key", "field_label", "before_value", "after_value"], { product_id: primaryProduct.id, editor: primaryProduct.owner, field_group: "系统记录", field_key: "profile", field_label: "产品档案", before_value: "", after_value: "已建立基础产品档案" });
}
if (isFreshDatabase && count("quality_inspections") === 0) insert("quality_inspections", ["product_id", "supplier_id", "inspection_date", "stage", "result", "defect_rate", "owner", "note"], { product_id: primaryProduct.id, supplier_id: 1, inspection_date: "2026-07-18", stage: "出货前", result: "通过", defect_rate: 0.8, owner: "李娜", note: "抽检 200 件，外观与支撑性合格" });
if (isFreshDatabase && count("listing_assets") === 0) insert("listing_assets", ["product_id", "listing_id", "asset_type", "version", "asset_path", "status", "owner"], { product_id: primaryProduct.id, listing_id: 1, asset_type: "主图", version: "V2", asset_path: "/assets/lumbar-support.png", status: "已采用", owner: "张磊" });
if (isFreshDatabase && count("keyword_packs") === 0) insert("keyword_packs", ["product_id", "name", "purpose", "status", "owner", "keywords"], { product_id: primaryProduct.id, name: "核心转化词包", purpose: "标题与 SP 精准投放", status: "使用中", owner: "张磊", keywords: "lumbar support pillow, office chair back support" });
if (isFreshDatabase && count("ad_search_terms") === 0) insert("ad_search_terms", ["product_id", "campaign_id", "term", "match_type", "source", "clicks", "spend", "sales", "acos", "action", "status"], { product_id: primaryProduct.id, campaign_id: 1, term: "lumbar support pillow", match_type: "精准", source: "SP 搜索词报告", clicks: 428, spend: 548, sales: 1820, acos: 30.1, action: "降低竞价 8%", status: "待执行" });
if (isFreshDatabase && count("restock_plans") === 0) insert("restock_plans", ["product_id", "planned_date", "quantity", "status", "owner", "note"], { product_id: primaryProduct.id, planned_date: "2026-07-27", quantity: 3000, status: "进行中", owner: "李娜", note: "第 2 批补货，预计 25 天到仓" });
if (isFreshDatabase && count("team_members") === 0) [ ["张磊", "运营负责人", "zhang@example.local", "产品、Listing、关键词、广告、任务"], ["李娜", "供应链负责人", "li@example.local", "供应商、采购、库存、补货、任务"], ["陈晨", "产品开发", "chen@example.local", "选品、改品、产品资料、任务"] ].forEach(([name, role, email, permission_scope]) => insert("team_members", ["name", "role", "email", "status", "permission_scope"], { name, role, email, status: "启用", permission_scope }));
if (isFreshDatabase && count("field_definitions") === 0) [ ["产品", "目标毛利率", "target_margin", "数值", 1], ["Listing", "文案版本", "copy_version", "文本", 0], ["广告", "ACoS", "acos", "数值", 0] ].forEach(([module, label, field_key, field_type, required]) => insert("field_definitions", ["module", "label", "field_key", "field_type", "required", "options"], { module, label, field_key, field_type, required, options: "" }));
if (isFreshDatabase && count("system_settings") === 0) [ ["workspace_name", "Amazon Product OS"], ["default_marketplace", "美国站"], ["default_currency", "CNY"], ["default_safety_days", "30"], ["current_member_id", ""] ].forEach(([setting_key, setting_value]) => insert("system_settings", ["setting_key", "setting_value"], { setting_key, setting_value }));
db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value) VALUES ('current_member_id', '')").run();

const stageOrder = ["选品中", "已立项", "开发中", "待上架", "销售中"];
const stageGateTemplates = {
  "选品中": [["market_opportunity", "市场机会已验证", "核心需求、竞品与关键词证据齐全", "定位目标人群，拆解前台竞品评论、价格与差异化卖点。", 3], ["risk_review", "竞品与风险已评估", "专利、合规、供应链与利润风险已记录", "完成专利/合规/供应链/利润风险清单，并给出规避方案。", 4], ["margin_target", "目标毛利已设定", "已设定目标售价与目标毛利率", "根据竞品价格、成本与预估 CPC 测算目标售价和毛利。", 5]],
  "已立项": [["owner_confirmed", "产品负责人与排期已确认", "负责人、下一步动作和首批上线节奏已明确", "明确产品、供应链、广告的协作人，并倒排发货、到仓与上线时间。", 2], ["supplier_shortlist", "供应商与交期已确认", "至少有一条可用供应商报价", "确认大货样、MOQ、交期、物流方式及 FBA 预计上架时间。", 5], ["variant_plan", "变体与评论启动方案已确认", "父子体关系、种子链接与 Vine 计划已明确", "确定是否同步上变体、老带新合并时点及 Vine 数量。", 6]],
  "开发中": [["sample_passed", "样品或质检已通过", "至少一条样品/质检结论为通过", "确认大货样、卖点、说明书；完成首件或出货前质检。", 3], ["cost_confirmed", "成本报价已确认", "已设为当前报价并确认交期", "确认采购、包装、头程、FBA 等成本与当前报价。", 4], ["keyword_research", "关键词库已建立", "已完成竞品反查、词根筛选与相关性验证", "反查对标竞品词频，整理 5–10 个词根并用 ABA/前台验证。", 6], ["creative_brief", "Listing 文案与视觉需求已下达", "标题、五点、A+、主图/副图/视频需求均已明确", "输出标题、五点、A+、Search Terms 及主图、场景图、对比图、视频脚本。", 8]],
  "待上架": [["listing_ready", "Listing 后台与素材已就绪", "标题、五点、A+、Search Terms 与图片/视频版本已完成", "完成后台属性、标题、五点、A+、Search Terms；确认主图、卖点图、场景图、对比图和视频版本。", 3], ["keyword_ready", "关键词布局与投放词包已完成", "核心词已布局到标题、五点或 Search Terms，并已形成广告词包", "按相关度与搜索量分层核心词、场景词、长尾词，完成 Listing 埋词和广告词包。", 3], ["first_inventory", "首批 FBA 库存与上架日期已确认", "可售或在途库存、安全库存天数、预计到仓/上架日期均已登记", "确认大货出货、物流时效、FBA 到仓和可售日期；登记首批库存及安全线。", 2], ["ads_ready", "首两周广告架构与预算已确认", "自动/手动广告、竞价策略、日预算和优化节奏已建档", "建立自动紧密、手动精准/词组（必要时广泛）广告；根据预期点击和转化配置首两周预算。", 3], ["launch_promo", "Vine、促销与 QA 方案已确认", "Vine 数量、Coupon/Promotion、QA 及费用口径已审批", "确定 Vine 送测数量、Coupon/Promotion 策略、QA 问题库和费用上限。", 4], ["tracking_ready", "上线数据跟踪表已建立", "广告、关键词排名、出单、竞品与质量反馈字段已明确", "建立每日固定时段的数据记录：广告、自然/广告排名、出单、竞品动作和买家反馈。", 4], ["launch_review", "上线前复核已通过", "所有必填任务完成，Listing 状态、库存、广告、促销和风险均已复核", "在预计上架日前完成一次上线演练，确认无缺图、缺词、缺库存或预算遗漏。", 5]],
  "销售中": [["launch_week1", "到货第 1–2 周启动动作已执行", "Vine、促销、自动/精准广告与每日数据跟踪已开始", "新品上线后优先获得评论、点击和首单；按固定时间记录广告、词排名、出单和竞品。", 7], ["listing_diagnosis", "第 2 周 Listing 与广告诊断已完成", "已按曝光、CTR、转化现象给出优化动作", "无曝光看词与竞价；有曝光无点击调主图/价格；有点击无转化查 Listing、评分与产品竞争力。", 14], ["scale_week3", "第 3 周放量与补货建议已完成", "已根据两周数据建立手动词组/精准，且输出补货建议", "从自动数据扩展广泛、词组、精准；评估商品投放，检查站内促销并给出空海运组合补货建议。", 21], ["efficiency_week4", "第 4 周效率优化已完成", "无效词已处理，高转化词已加码，促销与利润策略已复核", "否定高点击无转化词；高转化词进入精准组提价；逐步降低折扣并评估利润覆盖广告。", 28], ["sales_feed", "销售数据已导入", "至少存在一条 SKU 销售记录", "持续导入 SKU 级销售、退款与广告花费数据。", 7], ["inventory_feed", "库存快照已更新", "至少存在一条库存快照", "每周更新可售、在途、日销、安全天数与断货风险。", 7], ["weekly_review", "经营复盘已建立", "已完成本阶段经营复盘任务", "一个月后固化日常动作：每日广告/排名/竞品跟踪，周度复盘与库存预警。", 30]],
};
const daysFromNow = (days) => { const date = new Date(); date.setDate(date.getDate() + days); return date.toISOString().slice(0, 10); };
const gateTaskTitle = (stage, title) => `【阶段关卡】${stage}：${title}`;

function gateIsComplete(product, gate) {
  const productId = product.id;
  const exists = (table, where = "") => db.prepare(`SELECT 1 FROM ${table} WHERE product_id = ? ${where} LIMIT 1`).get(productId);
  const stageTask = db.prepare("SELECT status FROM tasks WHERE product_id = ? AND title = ? ORDER BY id DESC LIMIT 1").get(productId, gateTaskTitle(gate.stage, gate.title));
  if (stageTask?.status === "已完成") return true;
  if (gate.gate_key === "market_opportunity") return Boolean(exists("selection_projects", "AND stage IN ('评审', '立项')"));
  if (gate.gate_key === "risk_review") return Boolean(exists("selection_projects", "AND conclusion_reason <> ''"));
  if (gate.gate_key === "margin_target") return Number(product.target_price) > 0 && Number(product.target_margin || product.profit_rate) > 0;
  if (gate.gate_key === "owner_confirmed") return Boolean(product.owner && product.owner !== "未分配" && product.next_action);
  if (gate.gate_key === "supplier_shortlist") return Boolean(exists("supplier_quotes"));
  if (gate.gate_key === "sample_passed") return Boolean(exists("quality_inspections", "AND result IN ('通过', '有条件通过')"));
  if (gate.gate_key === "cost_confirmed") return Boolean(exists("supplier_quotes", "AND selected = 1"));
  if (gate.gate_key === "listing_ready") return Boolean(exists("listings", "AND status <> '草稿' AND title <> '' AND bullets <> ''"));
  if (gate.gate_key === "keyword_ready") return Boolean(exists("keywords", "AND listing_placement IN ('标题', '五点', 'Search Terms')"));
  if (gate.gate_key === "first_inventory") return Boolean(exists("inventory_snapshots", "AND (available > 0 OR inbound > 0)"));
  if (gate.gate_key === "ads_ready") return Boolean(exists("ad_campaigns", "AND status <> '已结束'"));
  if (gate.gate_key === "sales_feed") return Boolean(exists("sales_daily"));
  if (gate.gate_key === "inventory_feed") return Boolean(exists("inventory_snapshots"));
  return false;
}

function syncStageGates(productId, stage) {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(productId);
  if (!product) return [];
  const targetStage = stage || product.stage;
  for (const [gateKey, title, criteria, detail = "", dueDays = 3] of stageGateTemplates[targetStage] || []) {
    db.prepare("INSERT OR IGNORE INTO product_stage_gates (product_id, stage, gate_key, title, task_detail, pass_criteria, owner, due_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(product.id, targetStage, gateKey, title, detail, criteria, product.owner || "未分配", dueDays);
    db.prepare("UPDATE product_stage_gates SET task_detail = ?, pass_criteria = ?, due_days = ? WHERE product_id = ? AND stage = ? AND gate_key = ? AND task_detail = ''").run(detail, criteria, dueDays, product.id, targetStage, gateKey);
  }
  const gates = db.prepare("SELECT * FROM product_stage_gates WHERE product_id = ? AND stage = ? ORDER BY id").all(product.id, targetStage);
  for (const gate of gates) {
    const status = Number(gate.manual_status) ? gate.status : (gateIsComplete(product, gate) ? "已完成" : gate.status);
    if (status !== gate.status) db.prepare("UPDATE product_stage_gates SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(status, gate.id);
    const title = gateTaskTitle(targetStage, gate.title);
    if (status === "不适用") {
      db.prepare("UPDATE tasks SET status = '已取消', updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND title = ? AND status NOT IN ('已完成', '已取消')").run(product.id, title);
    } else if (status !== "已完成") {
      const active = db.prepare("SELECT id FROM tasks WHERE product_id = ? AND title = ? AND status NOT IN ('已完成', '已取消') LIMIT 1").get(product.id, title);
      const detail = `执行内容：${gate.task_detail || "请按关卡要求完成相关动作。"}\n通过标准：${gate.pass_criteria}。\n完成后请补充执行说明。`;
      if (!active) insert("tasks", ["product_id", "title", "detail", "status", "priority", "due_date", "task_type", "assignee"], { product_id: product.id, title, detail, status: "待处理", priority: gate.required ? "高" : "中", due_date: daysFromNow(Number(gate.due_days) || 3), task_type: "阶段关卡", assignee: gate.owner || product.owner || "未分配" });
      else db.prepare("UPDATE tasks SET detail = ?, priority = ?, task_type = ?, assignee = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(detail, gate.required ? "高" : "中", "阶段关卡", gate.owner || product.owner || "未分配", active.id);
    }
  }
  return db.prepare("SELECT * FROM product_stage_gates WHERE product_id = ? AND stage = ? ORDER BY id").all(product.id, targetStage);
}

function buildOperationsSummary(productId) {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(productId);
  if (!product) return null;
  const variants = db.prepare("SELECT * FROM product_variants WHERE product_id = ? ORDER BY id").all(productId);
  const quote = db.prepare("SELECT * FROM supplier_quotes WHERE product_id = ? ORDER BY selected DESC, id DESC LIMIT 1").get(productId);
  const inventory = db.prepare("SELECT * FROM inventory_snapshots WHERE product_id = ? ORDER BY snapshot_date DESC, id DESC LIMIT 1").get(productId);
  const salesRows = db.prepare("SELECT * FROM sales_daily WHERE product_id = ?").all(productId);
  const profitRows = variants.map((variant) => {
    const rows = salesRows.filter((row) => row.sku === variant.sku || (!row.sku && variants.length === 1));
    const revenue = rows.reduce((sum, row) => sum + Number(row.sales_amount || 0), 0);
    const units = rows.reduce((sum, row) => sum + Number(row.units || 0), 0);
    const adSpend = rows.reduce((sum, row) => sum + Number(row.ad_spend || 0), 0);
    const refundAmount = rows.reduce((sum, row) => sum + Number(row.return_amount || 0), 0);
    const purchaseUnit = Number(variant.unit_cost || quote?.unit_price || 0);
    const packagingUnit = Number(variant.packaging_cost || quote?.packaging_fee || 0);
    const purchaseCost = purchaseUnit * units;
    const packagingCost = packagingUnit * units;
    const freightCost = Number(variant.freight_cost || 0) * units;
    const fbaFee = Number(variant.fba_fee || 0) * units;
    const referralFee = revenue * Number(variant.referral_rate || 0);
    const netProfit = revenue - purchaseCost - packagingCost - freightCost - fbaFee - referralFee - adSpend - refundAmount;
    return { ...variant, revenue, units, purchase_cost: purchaseCost, packaging_cost: packagingCost, freight_cost: freightCost, fba_fee: fbaFee, referral_fee: referralFee, ad_spend: adSpend, refund_amount: refundAmount, net_profit: netProfit, profit_margin: revenue ? netProfit / revenue * 100 : 0 };
  });
  const dailySales = Number(inventory?.daily_sales || 0) || salesRows.reduce((sum, row) => sum + Number(row.units || 0), 0) / Math.max(salesRows.length || 1, 30);
  const usable = Math.max(0, Number(inventory?.available || 0) + Number(inventory?.inbound || 0) - Number(inventory?.reserved || 0));
  const safetyDays = Number(inventory?.safety_days || 30);
  const leadDays = Number(quote?.lead_days || 30);
  const stockDays = dailySales ? usable / dailySales : null;
  const reorderPoint = Math.ceil((leadDays + safetyDays) * dailySales);
  const shortage = Math.max(0, reorderPoint - usable);
  const recommendedQuantity = shortage > 0 ? Math.max(shortage, Number(quote?.moq || 0)) : 0;
  return { product, variants, profitRows, restock: { daily_sales: dailySales, usable, stock_days: stockDays, safety_days: safetyDays, lead_days: leadDays, moq: Number(quote?.moq || 0), reorder_point: reorderPoint, recommended_quantity: recommendedQuantity, order_action: !dailySales ? "等待销售数据" : stockDays <= leadDays ? "立即下单" : stockDays <= leadDays + safetyDays ? "本周确认补货" : "持续观察" } };
}

function collectRiskSignals(productId) {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(productId);
  if (!product) return [];
  const summary = buildOperationsSummary(productId);
  const signals = [];
  const highAcos = db.prepare("SELECT * FROM ad_campaigns WHERE product_id = ? AND status = '投放中' AND acos > 25 ORDER BY acos DESC LIMIT 1").get(productId);
  if (highAcos) signals.push({ key: "广告异常", title: "广告 ACoS 高于目标", detail: `${highAcos.name} 当前 ACoS ${highAcos.acos}%，请确认预算、搜索词和竞价动作。` });
  if (summary?.restock?.stock_days !== null && summary.restock.stock_days < summary.restock.safety_days) signals.push({ key: "库存风险", title: "库存低于安全库存", detail: `可用库存覆盖 ${summary.restock.stock_days.toFixed(1)} 天，安全线 ${summary.restock.safety_days} 天；建议 ${summary.restock.order_action}。` });
  const flaggedInventory = db.prepare("SELECT * FROM inventory_snapshots WHERE product_id = ? AND status IN ('需关注', '紧急') ORDER BY snapshot_date DESC, id DESC LIMIT 1").get(productId);
  if (flaggedInventory && !signals.some((signal) => signal.key === "库存风险")) signals.push({ key: "库存风险", title: "库存快照存在风险标记", detail: `库存快照标记为“${flaggedInventory.status}”，请核实可售、预留、在途和补货到货日期。` });
  const onlineListing = db.prepare("SELECT 1 FROM listings WHERE product_id = ? AND status = '已上线' LIMIT 1").get(productId);
  if (["待上架", "销售中"].includes(product.stage) && !onlineListing) signals.push({ key: "Listing未上线", title: "Listing 尚未上线", detail: `当前阶段为${product.stage}，请完成上线状态流转并补充版本信息。` });
  const reviewProject = db.prepare("SELECT * FROM selection_projects WHERE product_id = ? AND stage = '评审' ORDER BY id DESC LIMIT 1").get(productId);
  if (reviewProject) signals.push({ key: "项目评审到期", title: "选品/改品项目待评审", detail: `${reviewProject.code} 仍处于评审阶段，请补充结论与风险依据。` });
  return signals;
}

function createRiskTasks(productId) {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(productId);
  const signals = collectRiskSignals(productId);
  let created = 0;
  for (const signal of signals) {
    const title = `【风险】${signal.title}`;
    const active = db.prepare("SELECT id FROM tasks WHERE product_id = ? AND title = ? AND status NOT IN ('已完成', '已取消') LIMIT 1").get(productId, title);
    if (!active) { insert("tasks", ["product_id", "title", "detail", "status", "priority", "due_date", "task_type", "assignee"], { product_id: productId, title, detail: `${signal.detail}\n复盘要求：完成后补充根因、采取动作、结果与下一次检查日期。`, status: "待处理", priority: "高", due_date: daysFromNow(2), task_type: "风险处理", assignee: product?.owner || "未分配" }); created += 1; }
  }
  return { signals, created };
}

db.prepare("SELECT id, stage FROM products").all().forEach((product) => syncStageGates(product.id, product.stage));

const resourceConfigs = {
  selectionProjects: { table: "selection_projects", fields: ["code", "project_type", "product_id", "marketplace", "target_category", "source", "target_price", "target_sales", "target_margin", "stage", "owner", "conclusion", "conclusion_reason", "market_evidence", "competitor_asins", "customer_pain_points", "product_opportunity", "differentiation_plan", "patent_compliance_risk", "target_cost", "cost_ceiling", "validation_plan", "lingxing_reference"] },
  suppliers: { table: "suppliers", fields: ["code", "name", "specialty", "supply_type", "level", "contact", "location", "payment_terms", "moq", "lead_days", "quality_score", "delivery_score", "cooperation_score", "risk_note"] },
  supplierQuotes: { table: "supplier_quotes", fields: ["supplier_id", "product_id", "version", "currency", "unit_price", "moq", "sample_fee", "tooling_fee", "packaging_fee", "lead_days", "valid_until", "sample_status", "selected"] },
  listings: { table: "listings", fields: ["product_id", "marketplace", "store", "parent_asin", "child_asin", "amazon_sku", "status", "price", "promo_price", "copy_version", "image_version", "owner", "launch_date", "title", "bullets", "search_terms", "source_system", "external_listing_id", "external_url", "synced_at", "adoption_status", "review_note"] },
  keywords: { table: "keywords", fields: ["product_id", "keyword", "marketplace", "keyword_type", "intent", "search_volume", "trend", "competition", "suggested_cpc", "relevance", "organic_rank", "ad_status", "listing_placement", "owner"] },
  adCampaigns: { table: "ad_campaigns", fields: ["product_id", "platform", "marketplace", "campaign_id", "name", "ad_type", "objective", "daily_budget", "bid_strategy", "status", "owner", "spend", "sales", "acos", "tacos"] },
  inventory: { table: "inventory_snapshots", fields: ["product_id", "snapshot_date", "available", "reserved", "inbound", "daily_sales", "safety_days", "expected_restock_date", "expected_stockout_date", "status"] },
  inspections: { table: "quality_inspections", fields: ["product_id", "supplier_id", "inspection_date", "stage", "result", "defect_rate", "owner", "note"] },
  listingAssets: { table: "listing_assets", fields: ["product_id", "listing_id", "asset_type", "version", "asset_path", "status", "owner"] },
  keywordPacks: { table: "keyword_packs", fields: ["product_id", "name", "purpose", "status", "owner", "keywords"] },
  adSearchTerms: { table: "ad_search_terms", fields: ["product_id", "campaign_id", "term", "match_type", "source", "clicks", "spend", "sales", "acos", "action", "status"] },
  restockPlans: { table: "restock_plans", fields: ["product_id", "planned_date", "quantity", "status", "owner", "note"] },
  productVariants: { table: "product_variants", fields: ["product_id", "store", "marketplace", "spu", "parent_asin", "child_asin", "sku", "variant_name", "variant_attributes", "status", "unit_cost", "packaging_cost", "freight_cost", "fba_fee", "referral_rate"] },
  stageGates: { table: "product_stage_gates", fields: ["product_id", "stage", "gate_key", "title", "task_detail", "pass_criteria", "owner", "due_days", "required", "status", "evidence_note", "confirmed_by", "confirmed_at"] },
  skuProfitSnapshots: { table: "sku_profit_snapshots", fields: ["product_id", "variant_id", "period", "revenue", "units", "purchase_cost", "packaging_cost", "freight_cost", "fba_fee", "referral_fee", "ad_spend", "refund_amount", "net_profit", "profit_margin"] },
  teamMembers: { table: "team_members", fields: ["name", "role", "email", "status", "permission_scope"] },
  fieldDefinitions: { table: "field_definitions", fields: ["module", "label", "field_key", "field_type", "required", "options"] },
};
const productHistoryFields = [
  ["基础信息", "code", "产品编号"], ["基础信息", "name", "产品名称"], ["基础信息", "brand", "品牌"], ["基础信息", "category", "产品类目"], ["基础信息", "marketplace", "主站点"],
  ["主数据", "store", "店铺"], ["主数据", "spu", "SPU"], ["主数据", "parent_asin", "父 ASIN"], ["主数据", "child_asin", "子 ASIN"], ["主数据", "seller_sku", "Seller SKU"], ["主数据", "variant_attributes", "变体属性"], ["供应链", "supplier_id", "当前供应商"], ["主数据", "product_url", "产品链接"],
  ["领星关联", "lingxing_product_id", "领星产品 ID"], ["领星关联", "lingxing_spu", "领星 SPU"], ["领星关联", "primary_sku", "主 SKU"],
  ["经营目标", "stage", "当前阶段"], ["经营目标", "owner", "负责人"], ["经营目标", "target_price", "目标售价"], ["经营目标", "target_margin", "目标毛利率"],
  ["规划与风险", "positioning", "产品定位"], ["规划与风险", "source", "需求来源"], ["规划与风险", "risk_status", "风险状态"], ["规划与风险", "next_action", "下一步动作"],
];

const app = express();
app.use(express.json({ limit: "5mb" }));
const queryAll = (table) => db.prepare(`SELECT * FROM ${table} ORDER BY ${table === "system_settings" ? "setting_key" : "id"} DESC`).all();
function currentMemberContext() {
  const setting = db.prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'current_member_id'").get();
  const memberId = Number(setting?.setting_value || 0);
  const member = Number.isInteger(memberId) && memberId > 0
    ? db.prepare("SELECT * FROM team_members WHERE id = ? AND status = '启用'").get(memberId)
    : null;
  return {
    member: member || null,
    configured: Boolean(member),
    message: member ? "" : "尚未设置当前工作成员，请前往系统设置选择一名启用成员。",
  };
}
installKeywordRoutes({ app, db });
installOperationsRoutes({ app, db });
installDecisionRoutes({ app, db });

app.get("/api/bootstrap", (_req, res) => {
  const products = db.prepare("SELECT * FROM products ORDER BY id").all();
  const activeProduct = products[0];
  res.json({
    products,
    activeProduct,
    tasks: queryAll("tasks"),
    decisions: queryAll("decisions"),
    selectionProjects: queryAll("selection_projects"),
    teamMembers: queryAll("team_members"),
    systemSettings: queryAll("system_settings"),
    currentMember: currentMemberContext(),
    latestImportBatches: db.prepare("SELECT * FROM data_import_batches ORDER BY id DESC LIMIT 10").all(),
  });
});

app.get("/api/current-member/work", (_req, res) => {
  const currentMember = currentMemberContext();
  if (!currentMember.member) return res.status(409).json({ ...currentMember, products: [], tasks: [], reviews: [] });
  const { name } = currentMember.member;
  res.json({
    ...currentMember,
    products: db.prepare("SELECT * FROM products WHERE owner = ? ORDER BY id DESC").all(name),
    tasks: db.prepare("SELECT * FROM tasks WHERE assignee = ? ORDER BY id DESC").all(name),
    reviews: db.prepare("SELECT * FROM decisions WHERE owner = ? ORDER BY review_date ASC, id DESC").all(name),
  });
});

app.post("/api/products", (req, res) => {
  const { code, name, category, stage = "选品中", owner = "未分配" } = req.body;
  if (!code || !name || !category) return res.status(400).json({ error: "请填写产品编号、名称和类目。" });
  try {
    const id = insert("products", ["code", "name", "category", "stage", "owner", "brand", "marketplace", "store", "spu", "parent_asin", "child_asin", "seller_sku", "variant_attributes", "image_url", "product_url", "target_price", "target_margin", "positioning", "source", "risk_status", "next_action", "lingxing_product_id", "lingxing_spu", "primary_sku"], { brand: "未设置", marketplace: "美国站", store: "", spu: "", parent_asin: "", child_asin: "", seller_sku: "", variant_attributes: "", image_url: "", product_url: "", target_price: 0, target_margin: 0, positioning: "", source: "", risk_status: "正常", next_action: "", lingxing_product_id: "", lingxing_spu: "", primary_sku: "", ...req.body, stage, owner });
    syncStageGates(id, stage);
    res.status(201).json(db.prepare("SELECT * FROM products WHERE id = ?").get(id));
  } catch { res.status(400).json({ error: "产品编号已存在，请更换一个编号。" }); }
});

app.patch("/api/products/:id", (req, res) => {
  const current = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "未找到该产品。" });
  if (req.body.stage && req.body.stage !== current.stage) return res.status(400).json({ error: "产品阶段请通过“阶段关卡”完成校验后再切换。" });
  const next = { ...current, ...req.body };
  if (!next.code || !next.name || !next.category) return res.status(400).json({ error: "请填写产品编号、名称和类目。" });
  try {
    const changed = productHistoryFields.filter(([, key]) => String(current[key] ?? "") !== String(next[key] ?? ""));
    db.prepare(`UPDATE products SET code = ?, name = ?, category = ?, stage = ?, owner = ?, supplier_id = ?, brand = ?, marketplace = ?, store = ?, spu = ?, parent_asin = ?, child_asin = ?, seller_sku = ?, variant_attributes = ?, image_url = ?, product_url = ?,
      target_price = ?, target_margin = ?, positioning = ?, source = ?, risk_status = ?, next_action = ?,
      lingxing_product_id = ?, lingxing_spu = ?, primary_sku = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`).run(next.code, next.name, next.category, next.stage, next.owner, next.supplier_id ? Number(next.supplier_id) : null, next.brand, next.marketplace, next.store || "", next.spu || "", next.parent_asin || "", next.child_asin || "", next.seller_sku || "", next.variant_attributes || "", next.image_url || "", next.product_url || "",
      Number(next.target_price || 0), Number(next.target_margin || 0), next.positioning || "", next.source || "", next.risk_status || "正常", next.next_action || "",
      next.lingxing_product_id || "", next.lingxing_spu || "", next.primary_sku || "", req.params.id);
    for (const [fieldGroup, fieldKey, fieldLabel] of changed) insert("product_edit_history", ["product_id", "editor", "field_group", "field_key", "field_label", "before_value", "after_value"], { product_id: Number(req.params.id), editor: req.body.editor || current.owner || "系统", field_group: fieldGroup, field_key: fieldKey, field_label: fieldLabel, before_value: String(current[fieldKey] ?? ""), after_value: String(next[fieldKey] ?? "") });
    syncStageGates(Number(req.params.id), next.stage);
    createRiskTasks(Number(req.params.id));
    res.json(db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id));
  } catch { res.status(400).json({ error: "保存失败，产品编号可能已存在。" }); }
});

app.delete("/api/products/:id", (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!product) return res.status(404).json({ error: "未找到该产品。" });
  if (count("products") <= 1) return res.status(400).json({ error: "至少保留一个产品，不能删除最后一个产品。" });
  try {
    db.exec("BEGIN");
    const taskIds = db.prepare("SELECT id FROM tasks WHERE product_id = ?").all(product.id).map((item) => item.id);
    if (taskIds.length) db.prepare(`DELETE FROM comments WHERE record_type = 'task' AND record_id IN (${taskIds.map(() => "?").join(",")})`).run(...taskIds);
    const batchIds = db.prepare("SELECT id FROM data_import_batches WHERE product_id = ?").all(product.id).map((item) => item.id);
    if (batchIds.length) db.prepare(`DELETE FROM data_import_changes WHERE batch_id IN (${batchIds.map(() => "?").join(",")})`).run(...batchIds);
    ["keyword_classifications", "keyword_classification_runs", "product_keyword_contexts", "keyword_import_rows", "keyword_market_snapshots", "keyword_asin_snapshots", "tasks", "decisions", "selection_projects", "supplier_quotes", "listings", "keywords", "ad_campaigns", "sales_daily", "inventory_snapshots", "product_edit_history", "quality_inspections", "listing_assets", "keyword_packs", "ad_search_terms", "restock_plans", "product_variants", "product_stage_gates", "sku_profit_snapshots", "product_operations_snapshots", "data_import_batches", "keyword_import_batches"].forEach((table) => db.prepare(`DELETE FROM ${table} WHERE product_id = ?`).run(product.id));
    db.prepare("DELETE FROM products WHERE id = ?").run(product.id);
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    return res.status(500).json({ error: "删除产品时发生错误，未完成删除。" });
  }
  res.json({ deletedId: product.id, code: product.code, name: product.name });
});

app.post("/api/products/:id/history/:historyId/rollback", (req, res) => {
  const current = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  const history = db.prepare("SELECT * FROM product_edit_history WHERE id = ? AND product_id = ?").get(req.params.historyId, req.params.id);
  if (!current || !history) return res.status(404).json({ error: "未找到产品或历史记录。" });
  const definition = productHistoryFields.find(([, key]) => key === history.field_key);
  if (!definition) return res.status(400).json({ error: "这条系统初始化记录不能回滚。" });
  const [, fieldKey] = definition;
  const numeric = ["target_price", "target_margin"].includes(fieldKey);
  const before = String(current[fieldKey] ?? "");
  const rollbackValue = numeric ? Number(history.before_value || 0) : history.before_value;
  db.prepare(`UPDATE products SET ${fieldKey} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(rollbackValue, req.params.id);
  insert("product_edit_history", ["product_id", "editor", "field_group", "field_key", "field_label", "before_value", "after_value"], { product_id: Number(req.params.id), editor: req.body.editor || current.owner || "系统", field_group: history.field_group, field_key: history.field_key, field_label: history.field_label, before_value: before, after_value: String(history.before_value ?? "") });
  res.json({ product: db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id), rolledBackHistoryId: Number(req.params.historyId) });
});

app.get("/api/products/:id/operations-summary", (req, res) => {
  const summary = buildOperationsSummary(Number(req.params.id));
  if (!summary) return res.status(404).json({ error: "未找到该产品。" });
  const gates = syncStageGates(summary.product.id, summary.product.stage);
  res.json({ ...summary, gates, riskSignals: collectRiskSignals(summary.product.id) });
});

app.post("/api/products/:id/gates/sync", (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!product) return res.status(404).json({ error: "未找到该产品。" });
  res.json({ gates: syncStageGates(product.id, product.stage) });
});

app.post("/api/products/:id/stage-transition", (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!product) return res.status(404).json({ error: "未找到该产品。" });
  const currentIndex = stageOrder.indexOf(product.stage);
  const nextStage = req.body.stage || stageOrder[currentIndex + 1];
  if (!nextStage || !stageOrder.includes(nextStage) || stageOrder.indexOf(nextStage) <= currentIndex) return res.status(400).json({ error: "请选择当前阶段之后的有效产品阶段。" });
  const gates = syncStageGates(product.id, product.stage);
  const missing = gates.filter((gate) => Number(gate.required) && gate.status !== "已完成");
  if (missing.length) return res.status(400).json({ error: `当前阶段仍有 ${missing.length} 项必填关卡未通过：${missing.map((gate) => gate.title).join("、")}`, gates });
  db.prepare("UPDATE products SET stage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(nextStage, product.id);
  const nextGates = syncStageGates(product.id, nextStage);
  createRiskTasks(product.id);
  res.json({ product: db.prepare("SELECT * FROM products WHERE id = ?").get(product.id), gates: nextGates });
});

app.post("/api/products/:id/stage-rollback", (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!product) return res.status(404).json({ error: "未找到该产品。" });
  const currentIndex = stageOrder.indexOf(product.stage);
  const targetStage = req.body.stage;
  const targetIndex = stageOrder.indexOf(targetStage);
  if (!targetStage || targetIndex < 0 || targetIndex >= currentIndex) return res.status(400).json({ error: "请选择当前阶段之前的有效产品阶段。" });
  try {
    db.exec("BEGIN");
    db.prepare("UPDATE products SET stage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(targetStage, product.id);
    insert("product_edit_history", ["product_id", "editor", "field_group", "field_key", "field_label", "before_value", "after_value"], { product_id: product.id, editor: req.body.editor || product.owner || "系统", field_group: "经营目标", field_key: "stage", field_label: "当前阶段", before_value: product.stage, after_value: targetStage });
    const gates = syncStageGates(product.id, targetStage);
    createRiskTasks(product.id);
    db.exec("COMMIT");
    res.json({ product: db.prepare("SELECT * FROM products WHERE id = ?").get(product.id), gates });
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    res.status(500).json({ error: "阶段回退失败，未更改产品状态。" });
  }
});

app.post("/api/products/:id/risk-scan", (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!product) return res.status(404).json({ error: "未找到该产品。" });
  res.json(createRiskTasks(product.id));
});

app.post("/api/products/:id/profit-snapshot", (req, res) => {
  const summary = buildOperationsSummary(Number(req.params.id));
  if (!summary) return res.status(404).json({ error: "未找到该产品。" });
  const period = req.body.period || new Date().toISOString().slice(0, 7);
  const created = summary.profitRows.map((row) => insert("sku_profit_snapshots", ["product_id", "variant_id", "period", "revenue", "units", "purchase_cost", "packaging_cost", "freight_cost", "fba_fee", "referral_fee", "ad_spend", "refund_amount", "net_profit", "profit_margin"], { product_id: summary.product.id, variant_id: row.id, period, ...row }));
  res.status(201).json({ created: created.length, summary });
});

app.post("/api/records/:resource", (req, res) => {
  const config = resourceConfigs[req.params.resource];
  if (!config) return res.status(404).json({ error: "未知记录类型。" });
  try {
    const payload = { ...req.body };
    if (req.params.resource === "stageGates" && payload.status === "已完成") {
      const evidenceNote = String(payload.evidence_note ?? "").trim();
      const currentMember = currentMemberContext();
      if (Number(payload.required ?? 1) && !evidenceNote) return res.status(400).json({ error: "必填关卡完成前请填写凭证说明。" });
      if (Number(payload.required ?? 1) && !currentMember.member) return res.status(400).json({ error: currentMember.message });
      payload.evidence_note = evidenceNote;
      payload.confirmed_by = currentMember.member?.name || "";
      payload.confirmed_at = new Date().toISOString();
    }
    const id = insert(config.table, config.fields, payload);
    const record = db.prepare(`SELECT * FROM ${config.table} WHERE id = ?`).get(id);
    if (["selectionProjects", "supplierQuotes", "listings", "keywords", "adCampaigns", "inventory", "inspections", "productVariants", "stageGates"].includes(req.params.resource) && record.product_id) {
      syncStageGates(record.product_id);
      createRiskTasks(record.product_id);
    }
    res.status(201).json(record);
  } catch (error) { res.status(400).json({ error: "保存失败，请检查必填字段与编号是否重复。" }); }
});

app.post("/api/import/:resource", (req, res) => {
  const config = resourceConfigs[req.params.resource];
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!config || !rows.length) return res.status(400).json({ error: "未找到可导入记录或 CSV 内容为空。" });
  try {
    const productId = Number(req.body.productId) || primaryProduct.id;
    const created = runInTransaction(() => rows.reduce((count, row) => {
      const payload = { ...row, product_id: row.product_id || productId };
      insert(config.table, config.fields, payload);
      return count + 1;
    }, 0));
    res.status(201).json({ created });
  } catch (error) { res.status(400).json({ error: "导入失败，请检查 CSV 表头与必填字段。" }); }
});

app.patch("/api/records/:resource/:id", (req, res) => {
  const config = resourceConfigs[req.params.resource];
  if (!config) return res.status(404).json({ error: "未知记录类型。" });
  const current = db.prepare(`SELECT * FROM ${config.table} WHERE id = ?`).get(req.params.id);
  if (!current) return res.status(404).json({ error: "未找到该记录。" });
  const next = { ...current, ...req.body };
  if (req.params.resource === "stageGates") {
    // Completion evidence is server-authored so a client cannot impersonate another member.
    next.confirmed_by = current.confirmed_by || "";
    next.confirmed_at = current.confirmed_at || "";
    if (req.body.status === "已完成") {
      const evidenceNote = String(req.body.evidence_note ?? current.evidence_note ?? "").trim();
      const currentMember = currentMemberContext();
      if (Number(current.required) && !evidenceNote) return res.status(400).json({ error: "必填关卡完成前请填写凭证说明。" });
      if (Number(current.required) && !currentMember.member) return res.status(400).json({ error: currentMember.message });
      next.evidence_note = evidenceNote;
      next.confirmed_by = currentMember.member?.name || "";
      next.confirmed_at = new Date().toISOString();
    } else if (["待完成", "不适用"].includes(req.body.status)) {
      next.evidence_note = "";
      next.confirmed_by = "";
      next.confirmed_at = "";
    }
  }
  const assignments = config.fields.map((field) => `${field} = ?`).join(", ");
  if (req.params.resource === "supplierQuotes" && Number(next.selected)) db.prepare("UPDATE supplier_quotes SET selected = 0 WHERE product_id = ?").run(current.product_id);
  db.prepare(`UPDATE ${config.table} SET ${assignments} WHERE id = ?`).run(...config.fields.map((field) => next[field] ?? null), req.params.id);
  if (req.params.resource === "teamMembers" && next.status !== "启用") {
    db.prepare("UPDATE system_settings SET setting_value = '', updated_at = CURRENT_TIMESTAMP WHERE setting_key = 'current_member_id' AND setting_value = ?").run(String(current.id));
  }
  if (req.params.resource === "stageGates" && req.body.status !== undefined) {
    const taskTitle = gateTaskTitle(current.stage, current.title);
    if (["待完成", "不适用", "已完成"].includes(req.body.status)) {
      db.prepare("UPDATE product_stage_gates SET manual_status = 1 WHERE id = ?").run(req.params.id);
      if (req.body.status === "待完成") db.prepare("UPDATE tasks SET status = '待处理', completion_note = '', updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND title = ? AND status IN ('已完成', '已取消')").run(current.product_id, taskTitle);
      else if (req.body.status === "不适用") db.prepare("UPDATE tasks SET status = '已取消', updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND title = ? AND status NOT IN ('已完成', '已取消')").run(current.product_id, taskTitle);
    }
  }
  const record = db.prepare(`SELECT * FROM ${config.table} WHERE id = ?`).get(req.params.id);
  if (req.params.resource === "stageGates" && record.status === "已完成") db.prepare("UPDATE tasks SET status = '已完成', updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND title = ? AND status NOT IN ('已完成', '已取消')").run(record.product_id, gateTaskTitle(record.stage, record.title));
  if (["selectionProjects", "supplierQuotes", "listings", "keywords", "adCampaigns", "inventory", "inspections", "productVariants", "stageGates"].includes(req.params.resource) && record.product_id) {
    syncStageGates(record.product_id);
    createRiskTasks(record.product_id);
  }
  res.json(record);
});

app.delete("/api/records/:resource/:id", (req, res) => {
  const config = resourceConfigs[req.params.resource];
  const protectedResources = ["skuProfitSnapshots"];
  if (!config || protectedResources.includes(req.params.resource)) return res.status(404).json({ error: "该记录由系统维护，暂不支持删除。" });
  const current = db.prepare(`SELECT * FROM ${config.table} WHERE id = ?`).get(req.params.id);
  if (!current) return res.status(404).json({ error: "未找到该记录。" });
  if (req.params.resource === "stageGates" && !String(current.gate_key).startsWith("custom_")) return res.status(400).json({ error: "系统预置关卡不可删除；可编辑其内容、标准和负责人。" });
  if (req.params.resource === "suppliers") {
    const references = db.prepare("SELECT (SELECT COUNT(*) FROM supplier_quotes WHERE supplier_id = ?) + (SELECT COUNT(*) FROM quality_inspections WHERE supplier_id = ?) + (SELECT COUNT(*) FROM products WHERE supplier_id = ?) AS count").get(req.params.id, req.params.id, req.params.id);
    if (Number(references.count)) return res.status(400).json({ error: "该供应商已有报价或质检记录，请先处理关联记录后再删除。" });
  }
  if (req.params.resource === "teamMembers") {
    db.prepare("UPDATE system_settings SET setting_value = '', updated_at = CURRENT_TIMESTAMP WHERE setting_key = 'current_member_id' AND setting_value = ?").run(String(current.id));
  }
  if (req.params.resource === "stageGates") db.prepare("DELETE FROM tasks WHERE product_id = ? AND title = ? AND task_type = '阶段关卡'").run(current.product_id, gateTaskTitle(current.stage, current.title));
  if (req.params.resource === "listings") db.prepare("UPDATE listing_assets SET listing_id = NULL WHERE listing_id = ?").run(req.params.id);
  if (req.params.resource === "adCampaigns") db.prepare("UPDATE ad_search_terms SET campaign_id = NULL WHERE campaign_id = ?").run(req.params.id);
  if (req.params.resource === "productVariants") db.prepare("DELETE FROM sku_profit_snapshots WHERE variant_id = ?").run(req.params.id);
  if (req.params.resource === "keywords") {
    db.prepare("DELETE FROM keyword_classifications WHERE keyword_id = ?").run(req.params.id);
    db.prepare("DELETE FROM keyword_decision_explanations WHERE keyword_id = ?").run(req.params.id);
    db.prepare("DELETE FROM keyword_market_snapshots WHERE keyword_id = ?").run(req.params.id);
    db.prepare("DELETE FROM keyword_asin_snapshots WHERE keyword_id = ?").run(req.params.id);
    db.prepare("UPDATE keyword_import_rows SET keyword_id = NULL WHERE keyword_id = ?").run(req.params.id);
  }
  db.prepare(`DELETE FROM ${config.table} WHERE id = ?`).run(req.params.id);
  if (current.product_id && ["selectionProjects", "supplierQuotes", "listings", "keywords", "adCampaigns", "inventory", "inspections", "productVariants", "stageGates"].includes(req.params.resource)) {
    syncStageGates(current.product_id);
    createRiskTasks(current.product_id);
  }
  res.json({ deletedId: Number(req.params.id), record: current });
});

app.put("/api/settings", (req, res) => {
  const allowed = ["workspace_name", "default_marketplace", "default_currency", "keyword_low_confidence_threshold", "lingxing_marketplace_mapping", "lingxing_store_mapping", "current_member_id"];
  const settings = req.body?.settings || {};
  if (settings.current_member_id !== undefined && String(settings.current_member_id ?? "").trim() !== "") {
    const memberId = Number(settings.current_member_id);
    const member = Number.isInteger(memberId) && memberId > 0
      ? db.prepare("SELECT id FROM team_members WHERE id = ? AND status = '启用'").get(memberId)
      : null;
    if (!member) return res.status(400).json({ error: "当前工作成员必须是一名启用的系统成员。" });
  }
  for (const key of allowed) if (settings[key] !== undefined) db.prepare("INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP").run(key, String(settings[key] ?? ""));
  res.json(queryAll("system_settings"));
});

app.post("/api/supplier-quotes/:id/select", (req, res) => {
  const quote = db.prepare("SELECT * FROM supplier_quotes WHERE id = ?").get(req.params.id);
  if (!quote) return res.status(404).json({ error: "未找到报价。" });
  db.prepare("UPDATE supplier_quotes SET selected = 0 WHERE product_id = ?").run(quote.product_id);
  db.prepare("UPDATE supplier_quotes SET selected = 1 WHERE id = ?").run(req.params.id);
  res.json(db.prepare("SELECT * FROM supplier_quotes WHERE id = ?").get(req.params.id));
});

app.post("/api/tasks", (req, res) => {
  const { productId = primaryProduct.id, title, detail = "", priority = "中", dueDate = req.body.due_date ?? null, taskType = req.body.task_type ?? "运营", assignee = "" } = req.body;
  if (!title) return res.status(400).json({ error: "请填写任务名称。" });
  const id = insert("tasks", ["product_id", "title", "detail", "priority", "due_date", "task_type", "assignee"], { product_id: productId, title, detail, priority, due_date: dueDate, task_type: taskType, assignee });
  res.status(201).json(db.prepare("SELECT * FROM tasks WHERE id = ?").get(id));
});

app.patch("/api/tasks/:id", (req, res) => {
  const current = db.prepare("SELECT * FROM tasks WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "未找到该任务。" });
  const next = { ...current, ...req.body, due_date: req.body.dueDate ?? req.body.due_date ?? current.due_date, completion_note: req.body.completionNote ?? req.body.completion_note ?? current.completion_note };
  db.prepare("UPDATE tasks SET title = ?, detail = ?, status = ?, priority = ?, due_date = ?, task_type = ?, assignee = ?, collaborators = ?, completion_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(next.title, next.detail || "", next.status || "待处理", next.priority || "中", next.due_date, next.taskType ?? next.task_type ?? "运营", next.assignee || "", next.collaborators || "", next.completion_note || "", req.params.id);
  res.json(db.prepare("SELECT * FROM tasks WHERE id = ?").get(req.params.id));
});

app.delete("/api/tasks/:id", (req, res) => {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(req.params.id);
  if (!task) return res.status(404).json({ error: "未找到该任务。" });
  db.prepare("DELETE FROM comments WHERE record_type = 'task' AND record_id = ?").run(task.id);
  db.prepare("DELETE FROM tasks WHERE id = ?").run(task.id);
  res.json({ deletedId: task.id });
});

app.post("/api/tasks/:id/comments", (req, res) => {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(req.params.id);
  if (!task || !req.body.body) return res.status(400).json({ error: "请填写评论内容。" });
  const id = insert("comments", ["record_type", "record_id", "author", "body"], { record_type: "task", record_id: task.id, author: req.body.author || task.assignee || "未分配", body: req.body.body });
  res.status(201).json(db.prepare("SELECT * FROM comments WHERE id = ?").get(id));
});

app.get("/api/tasks/:id/comments", (req, res) => {
  const task = db.prepare("SELECT id FROM tasks WHERE id = ?").get(req.params.id);
  if (!task) return res.status(404).json({ error: "未找到该任务。" });
  res.json({ comments: db.prepare("SELECT * FROM comments WHERE record_type = 'task' AND record_id = ? ORDER BY id").all(task.id) });
});

app.post("/api/decisions", (req, res) => {
  const { productId = primaryProduct.id, title, owner = "张磊", impact = "待观察" } = req.body;
  if (!title) return res.status(400).json({ error: "请填写决策内容。" });
  const id = insert("decisions", ["product_id", "title", "owner", "impact", "decision_type", "background", "evidence", "conclusion", "effective_date", "review_date", "review_result"], { product_id: productId, title, owner, impact, decision_type: req.body.decisionType ?? req.body.decision_type ?? "经营", background: req.body.background ?? "", evidence: req.body.evidence ?? "", conclusion: req.body.conclusion ?? title, effective_date: req.body.effectiveDate ?? req.body.effective_date ?? "", review_date: req.body.reviewDate ?? req.body.review_date ?? "", review_result: req.body.reviewResult ?? req.body.review_result ?? "" });
  res.status(201).json(db.prepare("SELECT * FROM decisions WHERE id = ?").get(id));
});

app.patch("/api/decisions/:id", (req, res) => {
  const current = db.prepare("SELECT * FROM decisions WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "未找到该决策。" });
  const next = { ...current, ...req.body, decision_type: req.body.decisionType ?? req.body.decision_type ?? current.decision_type, effective_date: req.body.effectiveDate ?? req.body.effective_date ?? current.effective_date, review_date: req.body.reviewDate ?? req.body.review_date ?? current.review_date, review_result: req.body.reviewResult ?? req.body.review_result ?? current.review_result };
  db.prepare("UPDATE decisions SET title = ?, owner = ?, impact = ?, decision_type = ?, background = ?, evidence = ?, conclusion = ?, effective_date = ?, review_date = ?, review_result = ? WHERE id = ?").run(next.title, next.owner, next.impact || "待观察", next.decision_type || "经营", next.background || "", next.evidence || "", next.conclusion || "", next.effective_date || "", next.review_date || "", next.review_result || "", req.params.id);
  res.json(db.prepare("SELECT * FROM decisions WHERE id = ?").get(req.params.id));
});

app.delete("/api/decisions/:id", (req, res) => {
  const decision = db.prepare("SELECT * FROM decisions WHERE id = ?").get(req.params.id);
  if (!decision) return res.status(404).json({ error: "未找到该决策。" });
  db.prepare("DELETE FROM decisions WHERE id = ?").run(decision.id);
  res.json({ deletedId: decision.id });
});

app.post("/api/import/sales", (req, res) => {
  const { productId = primaryProduct.id, rows = [] } = req.body;
  if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: "请提供至少一行 CSV 数据。" });
  const fields = ["product_id", "sale_date", "marketplace", "store", "asin", "sku", "units", "sales_amount", "returns_qty", "return_amount", "sessions", "cvr", "ad_spend", "acos", "tacos", "source"];
  let created = 0;
  for (const row of rows.slice(0, 500)) {
    if (!row.sale_date) continue;
    insert("sales_daily", fields, { product_id: productId, marketplace: "美国站", store: "Store US-01", source: "CSV 导入", ...row });
    created += 1;
  }
  syncStageGates(Number(productId));
  createRiskTasks(Number(productId));
  res.status(201).json({ created });
});

const port = Number(process.env.PORT || 8789);
app.listen(port, "127.0.0.1", () => console.log(`Amazon Product OS API listening at http://127.0.0.1:${port}`));
