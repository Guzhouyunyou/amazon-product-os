import { listingRuleCheck, snapshotFreshness } from "../operations/operations-service.mjs";

const parseJson = (value, fallback = []) => { try { return JSON.parse(value); } catch { return fallback; } };
const today = () => new Date().toISOString().slice(0, 10);

function buildOverview(db, productId) {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(productId);
  if (!product) return null;
  const gates = db.prepare("SELECT * FROM product_stage_gates WHERE product_id = ? ORDER BY id").all(product.id);
  const tasks = db.prepare("SELECT * FROM tasks WHERE product_id = ? ORDER BY id DESC").all(product.id);
  const decisions = db.prepare("SELECT * FROM decisions WHERE product_id = ? ORDER BY id DESC").all(product.id);
  const selectionProjects = db.prepare("SELECT * FROM selection_projects WHERE product_id = ? ORDER BY id DESC").all(product.id);
  const listings = db.prepare("SELECT * FROM listings WHERE product_id = ? ORDER BY id DESC").all(product.id);
  const contextRow = db.prepare("SELECT * FROM product_keyword_contexts WHERE product_id = ?").get(product.id);
  const keywordContext = contextRow ? {
    ...contextRow,
    materials: parseJson(contextRow.materials_json),
    colors: parseJson(contextRow.colors_json),
    compatible_objects: parseJson(contextRow.compatible_objects_json),
    compatible_specs: parseJson(contextRow.compatible_specs_json),
    target_audiences: parseJson(contextRow.target_audiences_json),
    use_scenarios: parseJson(contextRow.use_scenarios_json),
    core_functions: parseJson(contextRow.core_functions_json),
    unsupported_functions: parseJson(contextRow.unsupported_functions_json),
    irrelevant_objects: parseJson(contextRow.irrelevant_objects_json),
    conditional_objects: parseJson(contextRow.conditional_objects_json),
  } : null;
  const classifications = db.prepare(`SELECT k.keyword, c.* FROM keyword_classifications c
    JOIN keywords k ON k.id = c.keyword_id WHERE k.product_id = ? AND c.is_current = 1`).all(product.id);
  const keywordCount = db.prepare("SELECT COUNT(*) AS count FROM keywords WHERE product_id = ?").get(product.id).count;
  const pendingKeywords = classifications.filter((item) => item.review_status === "pending_review").length;
  const lowConfidence = classifications.filter((item) => Number(item.ai_confidence) < 0.75).length;
  const strongNegative = classifications.filter((item) => item.ai_negative_level === "strong" && item.review_status === "pending_review").length;
  const listingChecks = listingRuleCheck(listings[0], keywordContext || {}, classifications);
  const operationsSnapshot = db.prepare("SELECT * FROM product_operations_snapshots WHERE product_id = ? ORDER BY period_end DESC, id DESC LIMIT 1").get(product.id) || null;
  const freshness = snapshotFreshness(operationsSnapshot);
  const overdueTasks = tasks.filter((task) => task.status !== "已完成" && task.status !== "已取消" && task.due_date && task.due_date < today());
  const dueReviews = decisions.filter((decision) => decision.review_date && decision.review_date <= today() && !decision.review_result);
  const missingGates = gates.filter((gate) => Number(gate.required) && gate.status !== "已完成" && gate.stage === product.stage);
  const riskSignals = [];
  if (freshness.status === "stale") riskSignals.push({ key: "operations_stale", level: "high", message: "领星经营快照已超过 14 天未更新。" });
  if (freshness.status === "missing") riskSignals.push({ key: "operations_missing", level: "medium", message: "尚未导入领星经营快照。" });
  if (pendingKeywords) riskSignals.push({ key: "keyword_pending", level: "medium", message: `${pendingKeywords} 个关键词待人工审核。` });
  if (lowConfidence) riskSignals.push({ key: "keyword_low_confidence", level: "medium", message: `${lowConfidence} 个关键词置信度偏低。` });
  if (strongNegative) riskSignals.push({ key: "keyword_negative", level: "high", message: `${strongNegative} 个强否定候选尚未处理。` });
  riskSignals.push(...listingChecks.map((issue) => ({ key: issue.key, level: issue.level, message: issue.message })));
  if (missingGates.length) riskSignals.push({ key: "gates_missing", level: "high", message: `当前阶段仍有 ${missingGates.length} 项必填关卡未完成。` });
  if (overdueTasks.some((task) => task.priority === "高")) riskSignals.push({ key: "tasks_overdue", level: "high", message: `${overdueTasks.filter((task) => task.priority === "高").length} 项高优先级任务已逾期。` });
  if (dueReviews.length) riskSignals.push({ key: "reviews_due", level: "medium", message: `${dueReviews.length} 项决策已到复盘日期但尚无结果。` });
  const nextActions = [
    ...missingGates.slice(0, 2).map((gate) => ({ type: "阶段关卡", title: gate.title })),
    ...overdueTasks.slice(0, 2).map((task) => ({ type: "逾期任务", title: task.title })),
    ...riskSignals.slice(0, 2).map((risk) => ({ type: "风险", title: risk.message })),
  ].slice(0, 5);
  return {
    product,
    gateSummary: { total: gates.length, completed: gates.filter((gate) => gate.status === "已完成").length, requiredMissing: missingGates.length, gates },
    taskSummary: { total: tasks.length, pending: tasks.filter((task) => !["已完成", "已取消"].includes(task.status)).length, overdue: overdueTasks.length, tasks },
    keywordSummary: { total: keywordCount, classified: classifications.length, pendingReview: pendingKeywords, lowConfidence, strongNegative },
    listingSummary: { total: listings.length, latest: listings[0] || null, checks: listingChecks, listings },
    operationsSnapshot: { latest: operationsSnapshot, freshness },
    riskSignals,
    nextActions,
    selectionProjects,
    decisions,
    keywordContext,
    history: db.prepare("SELECT * FROM product_edit_history WHERE product_id = ? ORDER BY id DESC LIMIT 100").all(product.id),
  };
}

export function installDecisionRoutes({ app, db }) {
  app.get("/api/products/:productId/decision-overview", (req, res) => {
    const overview = buildOverview(db, Number(req.params.productId));
    if (!overview) return res.status(404).json({ error: "未找到该产品。" });
    res.json(overview);
  });

  app.get("/api/analysis-center", (_req, res) => {
    const products = db.prepare("SELECT id FROM products ORDER BY id").all();
    res.json({ products: products.map((product) => {
      const overview = buildOverview(db, product.id);
      return {
        product: overview.product,
        keywordSummary: overview.keywordSummary,
        listingSummary: { total: overview.listingSummary.total, issueCount: overview.listingSummary.checks.length },
        operations: overview.operationsSnapshot,
        selectionCount: overview.selectionProjects.length,
        riskCount: overview.riskSignals.length,
        updatedAt: overview.product.external_sync_at || overview.product.updated_at || overview.product.created_at,
      };
    }) });
  });
}
