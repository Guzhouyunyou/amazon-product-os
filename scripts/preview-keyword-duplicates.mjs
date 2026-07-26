import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { getKeywordDuplicatePreview } from "../server/keywords/keyword-schema.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databasePath = process.env.AMAZON_PRODUCT_OS_DB_PATH || path.join(rootDir, "data", "amazon-product-os.sqlite");
const db = new DatabaseSync(databasePath);
const report = getKeywordDuplicatePreview(db);
db.close();
console.log(JSON.stringify({ duplicateGroupCount: report.length, groups: report }, null, 2));
