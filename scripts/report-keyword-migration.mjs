import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { getKeywordDuplicatePreview } from "../server/keywords/keyword-schema.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databasePath = process.env.AMAZON_PRODUCT_OS_DB_PATH || path.join(rootDir, "data", "amazon-product-os.sqlite");
const db = new DatabaseSync(databasePath);
const tables = ["keywords", "product_keyword_contexts", "keyword_classification_runs", "keyword_classifications"];
const report = Object.fromEntries(tables.map((table) => [table, {
  columns: db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name),
  count: db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count,
}]));
report.duplicatePreview = getKeywordDuplicatePreview(db);
report.keywordRows = db.prepare("SELECT id, product_id, keyword, normalized_keyword, token_count, search_volume_tier, performance_status, created_at, updated_at FROM keywords ORDER BY id").all();
db.close();
console.log(JSON.stringify(report, null, 2));
