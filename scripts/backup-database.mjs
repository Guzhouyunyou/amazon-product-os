import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = process.env.AMAZON_PRODUCT_OS_DB_PATH || path.join(rootDir, "data", "amazon-product-os.sqlite");
const backupsDir = path.join(rootDir, "data", "backups");
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
const targetPath = path.join(backupsDir, `amazon-product-os-before-keyword-phase2-${stamp}.sqlite`);

mkdirSync(backupsDir, { recursive: true });
const db = new DatabaseSync(sourcePath);
db.exec(`VACUUM INTO '${targetPath.replaceAll("'", "''")}'`);
db.close();
console.log(targetPath);
