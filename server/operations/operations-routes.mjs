import {
  OPERATION_FIELDS,
  listingRuleCheck,
  parseOperationsRows,
  proposeOperationsMapping,
  snapshotFreshness,
} from "./operations-service.mjs";

const SNAPSHOT_FIELDS = [
  "product_id", "batch_id", "source_system", "marketplace", "store", "period_start", "period_end",
  "units", "revenue", "profit", "profit_margin", "ad_spend", "acos", "tacos", "sessions", "cvr",
  "return_rate", "available_inventory", "stock_days", "expected_stockout_date", "currency", "raw_reference",
];
const RESTORABLE_FIELDS = SNAPSHOT_FIELDS.filter((field) => field !== "product_id");
const numericId = (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const safeJson = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };

function transaction(db, callback) {
  db.exec("BEGIN");
  try { const result = callback(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

function productOrError(db, productId) {
  const id = numericId(productId);
  return id ? db.prepare("SELECT * FROM products WHERE id = ?").get(id) : null;
}

function snapshotKey(row, productId) {
  return [productId, "lingxing", row.marketplace || "", row.store || "", row.period_start, row.period_end, row.currency || "CNY"];
}

function previewPayload(db, body) {
  const product = productOrError(db, body.productId);
  if (!product) return { error: "未找到要关联的产品。" };
  const headers = Array.isArray(body.headers) ? body.headers.map((item) => String(item).replace(/^\uFEFF/, "").trim()) : [];
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!headers.length || !rows.length) return { error: "CSV 表头或数据为空。" };
  const autoMapping = proposeOperationsMapping(headers);
  const mapping = { ...autoMapping, ...(body.mapping || {}) };
  const unrecognizedHeaders = headers.filter((header) => !Object.values(mapping).includes(header));
  const requiredMissing = Object.entries(OPERATION_FIELDS).filter(([, config]) => config.required).map(([field]) => field).filter((field) => !mapping[field]);
  const parsed = parseOperationsRows({ rows, mapping, defaults: { marketplace: body.marketplace || product.marketplace, store: body.store || "", currency: body.currency || "CNY" } });
  const duplicateBatch = body.fileHash ? db.prepare("SELECT id, status FROM data_import_batches WHERE source_system = 'lingxing' AND report_type = 'operations' AND file_hash = ?").get(String(body.fileHash)) : null;
  let createCount = 0; let updateCount = 0;
  for (const row of parsed.validRows) {
    const existing = db.prepare("SELECT id FROM product_operations_snapshots WHERE product_id = ? AND source_system = ? AND marketplace = ? AND store = ? AND period_start = ? AND period_end = ? AND currency = ?").get(...snapshotKey(row, product.id));
    if (existing) updateCount += 1; else createCount += 1;
  }
  const errors = [
    ...requiredMissing.map((field) => ({ row: 1, message: `缺少必填字段映射 ${field}` })),
    ...parsed.errors,
  ];
  return {
    product,
    mapping,
    unrecognizedHeaders,
    requiredMissing,
    preview: parsed.validRows.slice(0, 20),
    duplicateBatch,
    counts: { total: rows.length, create: createCount, update: updateCount, skip: 0, failed: errors.length },
    errors,
    validRows: parsed.validRows,
  };
}

export function installOperationsRoutes({ app, db }) {
  app.post("/api/imports/lingxing/operations/preview", (req, res) => {
    const result = previewPayload(db, req.body || {});
    if (result.error) return res.status(400).json({ error: result.error });
    res.json({
      mapping: result.mapping,
      unrecognizedHeaders: result.unrecognizedHeaders,
      requiredMissing: result.requiredMissing,
      preview: result.preview,
      duplicate: Boolean(result.duplicateBatch),
      duplicateBatch: result.duplicateBatch,
      counts: result.counts,
      errors: result.errors,
    });
  });

  app.post("/api/imports/lingxing/operations/commit", (req, res) => {
    const body = req.body || {};
    const result = previewPayload(db, body);
    if (result.error) return res.status(400).json({ error: result.error });
    if (!body.fileHash || !body.fileName) return res.status(400).json({ error: "缺少文件名称或文件哈希，无法建立审计记录。" });
    if (result.duplicateBatch) return res.status(409).json({ error: `该文件已导入（批次 #${result.duplicateBatch.id}），请勿重复提交。`, batchId: result.duplicateBatch.id });
    if (result.requiredMissing.length) return res.status(400).json({ error: `缺少必填字段映射：${result.requiredMissing.join("、")}`, errors: result.errors });
    if (!result.validRows.length) return res.status(400).json({ error: "没有可导入的有效数据行。", errors: result.errors });
    if (result.counts.update && !body.overwriteExisting) return res.status(409).json({ error: `发现 ${result.counts.update} 条同期间快照。请先回滚原批次，或明确选择“覆盖并保留回滚版本”。`, counts: result.counts });
    try {
      const response = transaction(db, () => {
        const batchResult = db.prepare(`INSERT INTO data_import_batches
          (source_system, report_type, product_id, marketplace, store, period_start, period_end, file_name, file_hash, status, total_rows, mapping_json, error_json)
          VALUES ('lingxing', 'operations', ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
          .run(result.product.id, body.marketplace || result.product.marketplace || "", body.store || "", result.validRows[0]?.period_start || "", result.validRows.at(-1)?.period_end || "", String(body.fileName).slice(0, 255), String(body.fileHash).slice(0, 128), Number(result.counts.total), JSON.stringify(result.mapping), JSON.stringify(result.errors));
        const batchId = Number(batchResult.lastInsertRowid);
        let created = 0; let updated = 0;
        for (const row of result.validRows) {
          const key = snapshotKey(row, result.product.id);
          const existing = db.prepare("SELECT * FROM product_operations_snapshots WHERE product_id = ? AND source_system = ? AND marketplace = ? AND store = ? AND period_start = ? AND period_end = ? AND currency = ?").get(...key);
          const payload = {
            product_id: result.product.id, batch_id: batchId, source_system: "lingxing", marketplace: row.marketplace || "",
            store: row.store || "", period_start: row.period_start, period_end: row.period_end, units: row.units,
            revenue: row.revenue, profit: row.profit, profit_margin: row.profit_margin, ad_spend: row.ad_spend,
            acos: row.acos, tacos: row.tacos, sessions: row.sessions, cvr: row.cvr, return_rate: row.return_rate,
            available_inventory: row.available_inventory, stock_days: row.stock_days,
            expected_stockout_date: row.expected_stockout_date || "", currency: row.currency || "CNY",
            raw_reference: row.raw_reference || "",
          };
          if (existing) {
            db.prepare("INSERT INTO data_import_changes (batch_id, snapshot_id, action, previous_json) VALUES (?, ?, 'updated', ?)").run(batchId, existing.id, JSON.stringify(existing));
            const assignments = RESTORABLE_FIELDS.map((field) => `${field} = ?`).join(", ");
            db.prepare(`UPDATE product_operations_snapshots SET ${assignments}, created_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...RESTORABLE_FIELDS.map((field) => payload[field] ?? ""), existing.id);
            updated += 1;
          } else {
            const placeholders = SNAPSHOT_FIELDS.map(() => "?").join(", ");
            const inserted = db.prepare(`INSERT INTO product_operations_snapshots (${SNAPSHOT_FIELDS.join(", ")}) VALUES (${placeholders})`).run(...SNAPSHOT_FIELDS.map((field) => payload[field] ?? ""));
            db.prepare("INSERT INTO data_import_changes (batch_id, snapshot_id, action) VALUES (?, ?, 'created')").run(batchId, Number(inserted.lastInsertRowid));
            created += 1;
          }
        }
        const status = result.errors.length ? "partial_failed" : "completed";
        db.prepare("UPDATE data_import_batches SET status = ?, created_rows = ?, updated_rows = ?, failed_rows = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(status, created, updated, result.errors.length, batchId);
        db.prepare("UPDATE products SET external_sync_at = CURRENT_TIMESTAMP, external_sync_source = 'lingxing' WHERE id = ?").run(result.product.id);
        return { batchId, status, totalRows: result.counts.total, createdRows: created, updatedRows: updated, skippedRows: 0, failedRows: result.errors.length, errors: result.errors };
      });
      res.status(201).json(response);
    } catch {
      res.status(500).json({ error: "导入事务失败，未写入任何经营快照。" });
    }
  });

  app.get("/api/import-batches", (req, res) => {
    const productId = numericId(req.query.productId);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const rows = productId
      ? db.prepare("SELECT * FROM data_import_batches WHERE product_id = ? ORDER BY id DESC LIMIT ?").all(productId, limit)
      : db.prepare("SELECT * FROM data_import_batches ORDER BY id DESC LIMIT ?").all(limit);
    res.json({ batches: rows.map((row) => ({ ...row, mapping: safeJson(row.mapping_json, {}), errors: safeJson(row.error_json, []) })) });
  });

  app.get("/api/import-batches/:batchId", (req, res) => {
    const batch = db.prepare("SELECT * FROM data_import_batches WHERE id = ?").get(req.params.batchId);
    if (!batch) return res.status(404).json({ error: "未找到导入批次。" });
    const changes = db.prepare("SELECT id, snapshot_id, action, created_at FROM data_import_changes WHERE batch_id = ? ORDER BY id").all(batch.id);
    res.json({ batch: { ...batch, mapping: safeJson(batch.mapping_json, {}), errors: safeJson(batch.error_json, []) }, changes });
  });

  app.post("/api/import-batches/:batchId/rollback", (req, res) => {
    const batch = db.prepare("SELECT * FROM data_import_batches WHERE id = ?").get(req.params.batchId);
    if (!batch) return res.status(404).json({ error: "未找到导入批次。" });
    if (batch.status === "rolled_back") return res.json({ batchId: batch.id, status: "rolled_back", idempotent: true });
    try {
      const result = transaction(db, () => {
        const changes = db.prepare("SELECT * FROM data_import_changes WHERE batch_id = ? ORDER BY id DESC").all(batch.id);
        let deleted = 0; let restored = 0;
        for (const change of changes) {
          if (change.action === "created") {
            deleted += Number(db.prepare("DELETE FROM product_operations_snapshots WHERE id = ? AND batch_id = ?").run(change.snapshot_id, batch.id).changes);
          } else if (change.action === "updated") {
            const previous = safeJson(change.previous_json, null);
            if (!previous) throw new Error("缺少覆盖前快照，无法安全回滚。");
            const assignments = RESTORABLE_FIELDS.map((field) => `${field} = ?`).join(", ");
            db.prepare(`UPDATE product_operations_snapshots SET ${assignments}, created_at = ? WHERE id = ?`).run(...RESTORABLE_FIELDS.map((field) => previous[field] ?? ""), previous.created_at || "", change.snapshot_id);
            restored += 1;
          }
        }
        db.prepare("UPDATE data_import_batches SET status = 'rolled_back', completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(batch.id);
        const latest = db.prepare("SELECT created_at, source_system FROM product_operations_snapshots WHERE product_id = ? ORDER BY period_end DESC, id DESC LIMIT 1").get(batch.product_id);
        db.prepare("UPDATE products SET external_sync_at = ?, external_sync_source = ? WHERE id = ?").run(latest?.created_at || "", latest?.source_system || "", batch.product_id);
        return { batchId: batch.id, status: "rolled_back", deleted, restored };
      });
      res.json(result);
    } catch {
      res.status(500).json({ error: "回滚失败，事务已撤销，现有快照未改变。" });
    }
  });

  app.get("/api/products/:productId/operations-analysis", (req, res) => {
    const product = productOrError(db, req.params.productId);
    if (!product) return res.status(404).json({ error: "未找到该产品。" });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
    const history = db.prepare("SELECT * FROM product_operations_snapshots WHERE product_id = ? ORDER BY period_end DESC, id DESC LIMIT ?").all(product.id, limit);
    const latest = history[0] || null;
    const freshness = snapshotFreshness(latest);
    const alerts = [];
    if (freshness.status === "missing") alerts.push({ key: "operations_missing", level: "medium", message: "尚未导入领星经营快照。" });
    if (freshness.status === "stale") alerts.push({ key: "operations_stale", level: "high", message: `经营快照已超过 14 天未更新${freshness.ageDays === null ? "" : `（${freshness.ageDays} 天）`}。` });
    if (latest && Number(latest.stock_days) > 0 && Number(latest.stock_days) < 14) alerts.push({ key: "stock_risk", level: "high", message: `库存仅覆盖 ${latest.stock_days} 天。` });
    if (latest && Number(latest.acos) > 35) alerts.push({ key: "acos_risk", level: "medium", message: `最新 ACoS 为 ${latest.acos}%。` });
    res.json({ productId: product.id, latest, history, freshness, alerts });
  });

  app.get("/api/products/:productId/listing-analysis", (req, res) => {
    const product = productOrError(db, req.params.productId);
    if (!product) return res.status(404).json({ error: "未找到该产品。" });
    const listings = db.prepare("SELECT * FROM listings WHERE product_id = ? ORDER BY id DESC").all(product.id);
    const contextRow = db.prepare("SELECT * FROM product_keyword_contexts WHERE product_id = ?").get(product.id);
    const parseArray = (column) => safeJson(contextRow?.[column], []);
    const keywordContext = { irrelevant_objects: parseArray("irrelevant_objects_json") };
    const classifications = db.prepare(`SELECT k.keyword, c.ai_primary_category, c.ai_negative_level
      FROM keyword_classifications c JOIN keywords k ON k.id = c.keyword_id
      WHERE k.product_id = ? AND c.is_current = 1`).all(product.id);
    res.json({ listings, checks: listingRuleCheck(listings[0], keywordContext, classifications) });
  });
}
