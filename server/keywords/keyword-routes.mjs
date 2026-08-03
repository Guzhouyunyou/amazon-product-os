import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { createKeywordClassifier } from "./classifier-provider.mjs";
import { getKeywordClassifierConfig, publicClassifierConfig, ClassifierConfigurationError } from "./classifier-config.mjs";
import { DuplicateSellerSpriteImportError, importSellerSpriteWorkbook, previewSellerSpriteImport } from "./seller-sprite-import-service.mjs";
import { SELLER_SPRITE_FILE_LIMIT_BYTES } from "./seller-sprite-parser.mjs";
import { buildAiMarketSummary, buildKeywordScoreSnapshot, recalculateKeywordScores } from "./keyword-scoring-service.mjs";
import { DECISION_BATCH_SIZE, DECISION_PROMPT_VERSION, buildExplanationTargets, decisionBatchSize, explanationInput, explainWithProvider, validateExplanation } from "./decision-explanation-service.mjs";
import {
  AD_ROLES, NEGATIVE_LEVELS, PRIMARY_CATEGORIES, PRODUCT_FITS, SUBCATEGORIES,
  aggregateAdMetrics, calculateResearchPriorityScore, calculateVolumeTiers, contextIsComplete,
  normalizeKeyword, parseNullableNumber, parseStringArray, tokenCount, toPublicClassification,
  toPublicContext, toPublicRun,
} from "./keyword-service.mjs";

const CONTEXT_TEXT_FIELDS = ["standard_name", "product_form", "notes"];
const CONTEXT_ARRAY_FIELDS = [
  "materials", "colors", "structures", "compatible_objects", "compatible_specs", "target_audiences",
  "use_scenarios", "core_functions", "unsupported_functions", "irrelevant_objects", "conditional_objects",
];
const MAX_BATCH_SIZE = 40;
const BULK_TASK_BATCH_SIZE = 40;
const MAX_KEYWORD_LENGTH = 200;
const MAX_BULK_UPDATE_SIZE = 500;
const DEEPSEEK_MODELS = new Set(["deepseek-v4-flash", "deepseek-v4-pro"]);
const KEYWORD_BATCH_FIELDS = new Map([
  ["ad_status", 100],
  ["listing_placement", 100],
  ["owner", 200],
]);
const envFilePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env");
const sellerSpriteUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: SELLER_SPRITE_FILE_LIMIT_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => callback(null, /\.(xlsx|xlsm)$/i.test(file.originalname || "")),
});

function uploadSellerSpriteFile(req, res, next) {
  sellerSpriteUpload.single("file")(req, res, (error) => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE" ? "Excel 文件不能超过 10 MB。" : "上传 Excel 文件失败，请确认文件格式。";
    return res.status(400).json({ error: message });
  });
}

function persistDeepSeekModel(model) {
  const current = existsSync(envFilePath) ? readFileSync(envFilePath, "utf8") : "";
  const line = `DEEPSEEK_MODEL=${model}`;
  const next = /^DEEPSEEK_MODEL=.*$/m.test(current)
    ? current.replace(/^DEEPSEEK_MODEL=.*$/m, line)
    : `${current.trimEnd()}${current.trimEnd() ? "\n" : ""}${line}\n`;
  writeFileSync(envFilePath, next, "utf8");
  process.env.DEEPSEEK_MODEL = model;
}

function transaction(db, callback) {
  db.exec("BEGIN");
  try { const result = callback(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

function numericId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function productOr404(db, productId, res) {
  const id = numericId(productId);
  const product = id && db.prepare("SELECT * FROM products WHERE id = ?").get(id);
  if (!product) { res.status(404).json({ error: "未找到该产品。" }); return null; }
  return product;
}

function getContextRow(db, productId) {
  return db.prepare("SELECT * FROM product_keyword_contexts WHERE product_id = ?").get(productId) || null;
}

function publicContextOrDefault(db, productId) {
  return toPublicContext(getContextRow(db, productId)) || {
    product_id: productId, standard_name: "", product_form: "", notes: "", context_version: 0,
    ...Object.fromEntries(CONTEXT_ARRAY_FIELDS.map((field) => [field, []])),
  };
}

function buildContextPayload(body) {
  const payload = {};
  for (const field of CONTEXT_TEXT_FIELDS) {
    const value = String(body?.[field] ?? "").trim();
    if (value.length > 2000) throw new Error(`${field} 长度不能超过 2000 字符。`);
    payload[field] = value;
  }
  for (const field of CONTEXT_ARRAY_FIELDS) {
    const values = parseStringArray(body?.[field]);
    if (values.length > 100 || values.some((item) => item.length > 200)) throw new Error(`${field} 包含过多或过长条目。`);
    payload[`${field}_json`] = JSON.stringify(values);
  }
  return payload;
}

function classificationRecord(db, keywordId) {
  return db.prepare("SELECT * FROM keyword_classifications WHERE keyword_id = ? AND is_current = 1").get(keywordId) || null;
}

function validateFinalFields(body, current) {
  const next = {
    final_primary_category: body.final_primary_category ?? current.final_primary_category ?? current.ai_primary_category,
    final_subcategories: body.final_subcategories ?? parseStringArray(current.final_subcategories_json || current.ai_subcategories_json),
    final_relevance_level: body.final_relevance_level ?? current.final_relevance_level ?? current.ai_relevance_level,
    final_purchase_intent_level: body.final_purchase_intent_level ?? current.final_purchase_intent_level ?? current.ai_purchase_intent_level,
    final_product_fit: body.final_product_fit ?? current.final_product_fit ?? current.ai_product_fit,
    final_ad_role: body.final_ad_role ?? current.final_ad_role ?? current.ai_ad_role,
    final_negative_level: body.final_negative_level ?? current.final_negative_level ?? current.ai_negative_level,
  };
  if (!PRIMARY_CATEGORIES.has(next.final_primary_category)) throw new Error("正式主分类无效。");
  if (!Array.isArray(next.final_subcategories) || next.final_subcategories.some((item) => !SUBCATEGORIES.has(item))) throw new Error("正式子标签无效。");
  if (!Number.isInteger(Number(next.final_relevance_level)) || Number(next.final_relevance_level) < 0 || Number(next.final_relevance_level) > 5) throw new Error("正式相关性必须在 0 到 5 之间。");
  if (!Number.isInteger(Number(next.final_purchase_intent_level)) || Number(next.final_purchase_intent_level) < 1 || Number(next.final_purchase_intent_level) > 5) throw new Error("正式购买意图必须在 1 到 5 之间。");
  if (!PRODUCT_FITS.has(next.final_product_fit) || !AD_ROLES.has(next.final_ad_role) || !NEGATIVE_LEVELS.has(next.final_negative_level)) throw new Error("正式分类枚举无效。");
  return { ...next, final_subcategories_json: JSON.stringify(next.final_subcategories) };
}

function validateKeywordBatchUpdate(body) {
  if (!Array.isArray(body?.keywordIds) || !body.keywordIds.length) throw new Error("请至少选择一个关键词。");
  if (body.keywordIds.length > MAX_BULK_UPDATE_SIZE) throw new Error(`单次最多修改 ${MAX_BULK_UPDATE_SIZE} 个关键词。`);
  const parsedIds = body.keywordIds.map(numericId);
  if (parsedIds.some((id) => !id)) throw new Error("关键词 ID 无效。");
  const keywordIds = [...new Set(parsedIds)];
  const changes = body?.changes;
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new Error("请提供要批量修改的字段。");
  const entries = Object.entries(changes);
  if (!entries.length) throw new Error("请至少修改一个字段。");
  const unknown = entries.map(([field]) => field).filter((field) => !KEYWORD_BATCH_FIELDS.has(field));
  if (unknown.length) throw new Error(`不支持批量修改字段：${unknown.join("、")}。`);
  const normalizedChanges = {};
  for (const [field, value] of entries) {
    if (typeof value !== "string") throw new Error(`${field} 必须是文本。`);
    const normalized = value.trim();
    if (normalized.length > KEYWORD_BATCH_FIELDS.get(field)) throw new Error(`${field} 内容过长。`);
    normalizedChanges[field] = normalized;
  }
  return {
    keywordIds,
    duplicateCount: body.keywordIds.length - keywordIds.length,
    changes: normalizedChanges,
  };
}

function currentClassificationsForKeywords(db, keywordIds) {
  if (!keywordIds.length) return new Map();
  const placeholders = keywordIds.map(() => "?").join(",");
  return new Map(db.prepare(`SELECT * FROM keyword_classifications WHERE is_current = 1 AND keyword_id IN (${placeholders})`).all(...keywordIds).map((row) => [row.keyword_id, row]));
}

function productKeywordsWithDerivedTiers(db, productId) {
  const keywords = db.prepare("SELECT * FROM keywords WHERE product_id = ? ORDER BY id").all(productId);
  const tiers = calculateVolumeTiers(keywords);
  return { keywords: keywords.map((keyword) => ({ ...keyword, search_volume_tier: tiers.get(keyword.id) || "unknown" })), tiers };
}

function persistDerivedKeywordFields(db, productId) {
  const { keywords, tiers } = productKeywordsWithDerivedTiers(db, productId);
  const update = db.prepare("UPDATE keywords SET normalized_keyword = ?, token_count = ?, search_volume_tier = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
  transaction(db, () => keywords.forEach((keyword) => update.run(normalizeKeyword(keyword.keyword), normalizeKeyword(keyword.keyword) ? normalizeKeyword(keyword.keyword).split(" ").length : 0, tiers.get(keyword.id) || "unknown", keyword.id)));
  return db.prepare("SELECT * FROM keywords WHERE product_id = ? ORDER BY id").all(productId);
}

function updateRun(db, runId, { status, successCount, failedCount, errorMessage = "", requestCount = 0, inputTokens = 0, outputTokens = 0, totalTokens = 0, requestIds = [] }) {
  db.prepare("UPDATE keyword_classification_runs SET status = ?, success_count = ?, failed_count = ?, error_message = ?, request_count = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, request_ids_json = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(status, successCount, failedCount, errorMessage, requestCount, inputTokens, outputTokens, totalTokens, JSON.stringify(requestIds), runId);
}

async function classifyInBatches({ classifier, product, context, keywords }) {
  const items = []; const failures = []; const requestIds = []; let requestCount = 0; let inputTokens = 0; let outputTokens = 0; let totalTokens = 0;
  const batchSize = Math.max(1, Number(classifier.config.batchSize || 20));
  for (let index = 0; index < keywords.length; index += batchSize) {
    const batch = keywords.slice(index, index + batchSize);
    try {
      const result = await classifier.classifyKeywords({ product, context, keywords: batch });
      requestCount += Math.max(1, Number(result.attempts || 1)); inputTokens += Number(result.usage?.inputTokens || 0); outputTokens += Number(result.usage?.outputTokens || 0); totalTokens += Number(result.usage?.totalTokens || 0);
      if (result.requestId) requestIds.push(String(result.requestId).slice(0, 200));
      const audit = { requestId: result.requestId || "", inputTokens: Number(result.usage?.inputTokens || 0), outputTokens: Number(result.usage?.outputTokens || 0), totalTokens: Number(result.usage?.totalTokens || 0) };
      items.push(...(result.items || []).map((item) => ({ ...item, audit })));
      failures.push(...(result.invalid || []).map((item) => ({ count: 1, message: item.reason || "模型输出校验失败。" })));
    } catch (error) {
      const message = error instanceof ClassifierConfigurationError ? error.message : (error?.code === "deepseek_auth_failed" ? "DeepSeek 鉴权或权限配置无效。" : (error?.message || "分类请求失败。"));
      failures.push({ count: batch.length, message });
    }
  }
  return { items, failures, requestCount, inputTokens, outputTokens, totalTokens, requestIds };
}

function chunkIds(ids, size = BULK_TASK_BATCH_SIZE) {
  const batches = [];
  for (let index = 0; index < ids.length; index += size) batches.push(ids.slice(index, index + size));
  return batches;
}

function eligibleUnclassifiedKeywords(db, productId, ids = null) {
  const keywords = ids?.length
    ? db.prepare(`SELECT * FROM keywords WHERE product_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id`).all(productId, ...ids)
    : db.prepare("SELECT * FROM keywords WHERE product_id = ? ORDER BY id").all(productId);
  const current = currentClassificationsForKeywords(db, keywords.map((item) => item.id));
  return keywords.filter((keyword) => !current.get(keyword.id));
}

function publicTaskBatch(row) {
  if (!row) return null;
  const { keyword_ids_json, request_ids_json, ...rest } = row;
  return { ...rest, keyword_ids: parseStringArray(keyword_ids_json).map(Number).filter(Number.isInteger), request_ids: parseStringArray(request_ids_json) };
}

export function installKeywordRoutes({ app, db, classifier: suppliedClassifier } = {}) {
  let classifier = suppliedClassifier || createKeywordClassifier({ config: getKeywordClassifierConfig() });
  const activeBulkTasks = new Map();
  const activeExplanationTasks = new Map();
  const classifierPublicConfig = () => publicClassifierConfig(classifier.config);

  const decisionRows = (product) => {
    const context = publicContextOrDefault(db, product.id);
    const { keywords } = productKeywordsWithDerivedTiers(db, product.id);
    const classifications = currentClassificationsForKeywords(db, keywords.map((item) => item.id));
    const scoring = buildKeywordScoreSnapshot(db, product.id);
    return { context, rows: keywords.map((keyword) => {
      const scoreRow = scoring.byKeyword.get(keyword.id);
      return { ...keyword, classification: toPublicClassification(classifications.get(keyword.id)), semantic_priority_score: scoreRow.semantic_priority_score, market_opportunity_score: scoreRow.market_opportunity_score, competitor_validation_score: scoreRow.competitor_validation_score, final_research_priority_score: scoreRow.final_research_priority_score, research_priority_score: keyword.research_priority_score, market: scoreRow.market, competitors: scoreRow.competitors };
    }) };
  };
  const publicExplanation = (row, context) => {
    if (!row) return null;
    const { input_snapshot_json, ...publicRow } = row;
    const target = { ...row.__target, id: row.keyword_id, analysis_type: row.analysis_type };
    const current = target.keyword ? explanationInput(target, context, DECISION_PROMPT_VERSION).inputHash : row.input_hash;
    return { ...publicRow, is_stale: row.prompt_version !== DECISION_PROMPT_VERSION || current !== row.input_hash };
  };
  const runExplanation = async (runId) => {
    const run = db.prepare("SELECT * FROM keyword_explanation_runs WHERE id = ?").get(runId);
    if (!run || !["pending", "running"].includes(run.status)) return;
    const product = db.prepare("SELECT * FROM products WHERE id = ?").get(run.product_id); if (!product) return;
    db.prepare("UPDATE keyword_explanation_runs SET status = 'running', started_at = COALESCE(NULLIF(started_at, ''), CURRENT_TIMESTAMP) WHERE id = ?").run(runId);
    const batches = db.prepare("SELECT * FROM keyword_explanation_run_batches WHERE run_id = ? AND status = 'pending' ORDER BY batch_index").all(runId);
    for (const batch of batches) {
      db.prepare("UPDATE keyword_explanation_runs SET current_batch = ? WHERE id = ?").run(batch.batch_index, runId);
      db.prepare("UPDATE keyword_explanation_run_batches SET status = 'running', started_at = CURRENT_TIMESTAMP WHERE id = ?").run(batch.id);
      const { context, rows } = decisionRows(product); const ids = parseStringArray(batch.keyword_ids_json).map(Number); const source = new Map(rows.map((row) => [row.id, row]));
      const targets = ids.map((id) => { const meta = JSON.parse(batch.target_types_json || "{}")[id]; const row = source.get(id); return row && meta ? { ...row, analysis_type: meta } : null; }).filter(Boolean).map((row) => ({ ...row, input: explanationInput(row, context, run.prompt_version) }));
      let result; let failed = []; let requestCount = 0;
      try {
        for (let attempt = 0; ; attempt += 1) { try { result = await explainWithProvider({ config: { ...classifier.config, promptVersion: run.prompt_version }, targets }); requestCount = attempt + 1; break; } catch (error) { if (error?.status === 401 || error?.code === "classifier_not_configured" || attempt >= Math.min(2, Number(classifier.config.maxRetries || 0))) throw error; } }
        const byId = new Map((result.items || []).map((item) => [Number(item.keyword_id), item]));
        const saved = []; const validationMessages = [];
        transaction(db, () => {
          const supersede = db.prepare("UPDATE keyword_decision_explanations SET status = 'superseded', updated_at = CURRENT_TIMESTAMP WHERE keyword_id = ? AND analysis_type = ? AND status = 'current'");
          const insert = db.prepare(`INSERT INTO keyword_decision_explanations (product_id, keyword_id, analysis_type, summary, semantic_reason, market_reason, competitor_reason, risk_note, mismatch_type, actual_search_intent, negative_match_recommendation, false_negative_risk, recommended_usage, recommended_action, confidence, model, provider, prompt_version, input_hash, input_snapshot_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'current')`);
          for (const target of targets) { try { const item = validateExplanation(byId.get(target.id), target); supersede.run(target.id, target.analysis_type); insert.run(product.id, target.id, item.analysisType, item.summary, item.semanticReason, item.marketReason, item.competitorReason, item.riskNote, item.mismatchType, item.actualSearchIntent, item.negativeMatchRecommendation, item.falseNegativeRisk, item.recommendedUsage, item.recommendedAction, item.confidence, classifier.config.model, classifier.config.provider, run.prompt_version, target.input.inputHash, JSON.stringify(target.input.payload)); saved.push(target.id); } catch (error) { failed.push(target.id); validationMessages.push(error?.message || "模型输出校验失败。"); } }
        });
        db.prepare("UPDATE keyword_explanation_run_batches SET status = ?, processed_count = ?, success_count = ?, failed_count = ?, request_count = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, request_ids_json = ?, failed_keyword_ids_json = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(failed.length ? (saved.length ? "partial_failed" : "failed") : "completed", targets.length, saved.length, failed.length, requestCount, result.usage?.inputTokens || 0, result.usage?.outputTokens || 0, result.usage?.totalTokens || 0, JSON.stringify(result.requestId ? [result.requestId] : []), JSON.stringify(failed), [...new Set(validationMessages)].join("；").slice(0,1000), batch.id);
      } catch (error) {
        failed = targets.map((item) => item.id);
        db.prepare("UPDATE keyword_explanation_run_batches SET status = 'failed', processed_count = ?, failed_count = ?, request_count = ?, failed_keyword_ids_json = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(targets.length, failed.length, requestCount, JSON.stringify(failed), String(error?.message || "解释请求失败。").slice(0,1000), batch.id);
      }
      const totals = db.prepare(`SELECT COUNT(*) total_batches, SUM(CASE WHEN status NOT IN ('pending','running') THEN 1 ELSE 0 END) completed_batches, SUM(processed_count) processed_count, SUM(success_count) success_count, SUM(failed_count) failed_count, SUM(request_count) request_count, SUM(input_tokens) input_tokens, SUM(output_tokens) output_tokens, SUM(total_tokens) total_tokens FROM keyword_explanation_run_batches WHERE run_id = ?`).get(runId);
      const complete = Number(totals.completed_batches) === Number(totals.total_batches); const status = complete ? (Number(totals.failed_count) ? (Number(totals.success_count) ? "partial_failed" : "failed") : "completed") : "running";
      const errors = db.prepare("SELECT error_message FROM keyword_explanation_run_batches WHERE run_id = ? AND error_message <> ''").all(runId).map((item) => item.error_message);
      db.prepare("UPDATE keyword_explanation_runs SET status=?, processed_count=?, success_count=?, failed_count=?, total_batches=?, completed_batches=?, request_count=?, input_tokens=?, output_tokens=?, total_tokens=?, error_message=?, completed_at=CASE WHEN ? IN ('completed','partial_failed','failed') THEN CURRENT_TIMESTAMP ELSE '' END WHERE id=?").run(status, totals.processed_count || 0, totals.success_count || 0, totals.failed_count || 0, totals.total_batches || 0, totals.completed_batches || 0, totals.request_count || 0, totals.input_tokens || 0, totals.output_tokens || 0, totals.total_tokens || 0, [...new Set(errors)].join("；").slice(0,1000), status, runId);
    }
  };
  const scheduleExplanation = (runId) => { if (activeExplanationTasks.has(runId)) return; const task = Promise.resolve().then(() => runExplanation(runId)).finally(() => activeExplanationTasks.delete(runId)); activeExplanationTasks.set(runId, task); };

  const summarizeBulkRun = (runId) => {
    const run = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(runId);
    if (!run) return null;
    const totals = db.prepare(`SELECT
      COUNT(*) AS total_batches,
      SUM(CASE WHEN status NOT IN ('pending', 'running') THEN 1 ELSE 0 END) AS completed_batches,
      SUM(processed_count) AS processed_count, SUM(success_count) AS success_count,
      SUM(failed_count) AS failed_count, SUM(skipped_count) AS skipped_count,
      SUM(request_count) AS request_count, SUM(input_tokens) AS input_tokens,
      SUM(output_tokens) AS output_tokens, SUM(total_tokens) AS total_tokens
      FROM keyword_classification_run_batches WHERE run_id = ?`).get(runId);
    const batches = db.prepare("SELECT * FROM keyword_classification_run_batches WHERE run_id = ? ORDER BY batch_index").all(runId);
    const requestIds = [...new Set(batches.flatMap((batch) => parseStringArray(batch.request_ids_json)))];
    const terminal = Number(totals.completed_batches || 0) >= Number(totals.total_batches || 0);
    let status = run.status;
    if (Number(run.cancel_requested) === 1) status = "cancelled";
    else if (terminal) status = Number(totals.failed_count || 0) ? (Number(totals.success_count || 0) ? "partial_failed" : "failed") : "completed";
    db.prepare(`UPDATE keyword_classification_runs SET status = ?, processed_count = ?, success_count = ?, failed_count = ?, skipped_count = ?,
      total_batches = ?, completed_batches = ?, request_count = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, request_ids_json = ?,
      completed_at = CASE WHEN ? IN ('completed', 'partial_failed', 'failed', 'cancelled') THEN COALESCE(NULLIF(completed_at, ''), CURRENT_TIMESTAMP) ELSE '' END
      WHERE id = ?`).run(
      status, Number(totals.processed_count || 0), Number(totals.success_count || 0), Number(totals.failed_count || 0), Number(totals.skipped_count || 0),
      Number(totals.total_batches || 0), Number(totals.completed_batches || 0), Number(totals.request_count || 0), Number(totals.input_tokens || 0), Number(totals.output_tokens || 0), Number(totals.total_tokens || 0), JSON.stringify(requestIds), status, runId,
    );
    return db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(runId);
  };

  const saveTaskSuggestions = ({ product, context, run, scoreSnapshot, suggestions }) => {
    const allProductKeywords = persistDerivedKeywordFields(db, product.id);
    const keywordById = new Map(allProductKeywords.map((item) => [item.id, item]));
    let saved = 0; const skippedIds = [];
    transaction(db, () => {
      const clearCurrent = db.prepare("UPDATE keyword_classifications SET is_current = 0, updated_at = CURRENT_TIMESTAMP WHERE keyword_id = ? AND is_current = 1");
      const insert = db.prepare(`INSERT INTO keyword_classifications (
        product_id, keyword_id, run_id, taxonomy_version, prompt_version, model, provider, request_id, input_tokens, output_tokens, total_tokens, context_version,
        ai_primary_category, ai_subcategories_json, ai_relevance_level, ai_purchase_intent_level, ai_product_fit, ai_ad_role, ai_negative_level, ai_roots_json,
        ai_confidence, ai_reason, ai_translation_zh, ai_market_note, ai_review_required, input_snapshot_json, is_current
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`);
      const updateKeyword = db.prepare("UPDATE keywords SET last_classified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
      for (const suggestion of suggestions) {
        const keyword = keywordById.get(suggestion.keywordId);
        if (!keyword || classificationRecord(db, suggestion.keywordId)) { skippedIds.push(suggestion.keywordId); continue; }
        const marketSummary = buildAiMarketSummary(scoreSnapshot.byKeyword.get(keyword.id));
        clearCurrent.run(keyword.id);
        insert.run(product.id, keyword.id, run.id, run.taxonomy_version, run.prompt_version, classifier.config.model, classifier.config.provider,
          suggestion.audit?.requestId || "", suggestion.audit?.inputTokens || 0, suggestion.audit?.outputTokens || 0, suggestion.audit?.totalTokens || 0,
          Number(context.context_version || 0), suggestion.primaryCategory, JSON.stringify(suggestion.subcategories), suggestion.relevanceLevel,
          suggestion.purchaseIntentLevel, suggestion.productFit, suggestion.adRole, suggestion.negativeLevel, JSON.stringify(suggestion.roots),
          suggestion.confidence, suggestion.reason, suggestion.translationZh || "", suggestion.marketNote || "", suggestion.reviewRequired ? 1 : 0,
          JSON.stringify({ product: { id: product.id, code: product.code, name: product.name, category: product.category, marketplace: product.marketplace }, context, keyword: { id: keyword.id, keyword: keyword.keyword, normalized_keyword: keyword.normalized_keyword }, market: marketSummary }));
        updateKeyword.run(keyword.id); saved += 1;
      }
    });
    return { saved, skippedIds };
  };

  const executeBulkRun = async (runId) => {
    const run = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(runId);
    if (!run || !["pending", "running"].includes(run.status)) return;
    const product = db.prepare("SELECT * FROM products WHERE id = ?").get(run.product_id);
    if (!product) return;
    const context = publicContextOrDefault(db, product.id);
    db.prepare("UPDATE keyword_classification_runs SET status = 'running', started_at = COALESCE(NULLIF(started_at, ''), CURRENT_TIMESTAMP) WHERE id = ?").run(runId);
    const batches = db.prepare("SELECT * FROM keyword_classification_run_batches WHERE run_id = ? AND status = 'pending' ORDER BY batch_index").all(runId);
    for (const batch of batches) {
      const latestRun = db.prepare("SELECT cancel_requested FROM keyword_classification_runs WHERE id = ?").get(runId);
      if (Number(latestRun?.cancel_requested) === 1) {
        db.prepare("UPDATE keyword_classification_run_batches SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP WHERE run_id = ? AND status = 'pending'").run(runId);
        summarizeBulkRun(runId); return;
      }
      db.prepare("UPDATE keyword_classification_runs SET current_batch = ? WHERE id = ?").run(batch.batch_index, runId);
      db.prepare("UPDATE keyword_classification_run_batches SET status = 'running', started_at = CURRENT_TIMESTAMP WHERE id = ?").run(batch.id);
      const requestedIds = parseStringArray(batch.keyword_ids_json).map(Number).filter(Number.isInteger);
      const keywords = eligibleUnclassifiedKeywords(db, product.id, requestedIds);
      const skippedIds = requestedIds.filter((id) => !keywords.some((keyword) => keyword.id === id));
      let suggestions = []; let failedIds = []; let savedCount = 0; let requestCount = 0; let inputTokens = 0; let outputTokens = 0; let totalTokens = 0; let requestIds = []; let errorMessage = "";
      if (keywords.length) {
        try {
          const scoreSnapshot = buildKeywordScoreSnapshot(db, product.id);
          const adTerms = db.prepare("SELECT * FROM ad_search_terms WHERE product_id = ?").all(product.id);
          const enriched = keywords.map((keyword) => ({ ...keyword, ad_metrics: aggregateAdMetrics(keyword, adTerms), ...buildAiMarketSummary(scoreSnapshot.byKeyword.get(keyword.id)) }));
          const result = await classifier.classifyKeywords({ product, context, keywords: enriched });
          requestCount = Math.max(1, Number(result.attempts || 1)); inputTokens = Number(result.usage?.inputTokens || 0); outputTokens = Number(result.usage?.outputTokens || 0); totalTokens = Number(result.usage?.totalTokens || 0);
          requestIds = result.requestId ? [String(result.requestId).slice(0, 200)] : [];
          suggestions = (result.items || []).map((item) => ({ ...item, audit: { requestId: result.requestId || "", inputTokens, outputTokens, totalTokens } }));
          const suggestedIds = new Set(suggestions.map((item) => item.keywordId));
          failedIds = [...new Set([...(result.invalid || []).map((item) => Number(item.keywordId)).filter(Number.isInteger), ...keywords.filter((keyword) => !suggestedIds.has(keyword.id)).map((keyword) => keyword.id)])];
          const saved = saveTaskSuggestions({ product, context, run: db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(runId), scoreSnapshot, suggestions });
          savedCount = saved.saved;
          skippedIds.push(...saved.skippedIds);
        } catch (error) {
          failedIds = keywords.map((keyword) => keyword.id);
          errorMessage = error instanceof ClassifierConfigurationError ? error.message : (error?.code === "deepseek_auth_failed" ? "DeepSeek 鉴权或权限配置无效。" : (error?.message || "分类请求失败。"));
        }
      }
      const successCount = Math.max(0, savedCount);
      const failedCount = failedIds.length;
      const status = failedCount ? (successCount || skippedIds.length ? "partial_failed" : "failed") : "completed";
      db.prepare(`UPDATE keyword_classification_run_batches SET status = ?, processed_count = ?, success_count = ?, failed_count = ?, skipped_count = ?,
        request_count = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, request_ids_json = ?, failed_keyword_ids_json = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?`).run(
        status, requestedIds.length, successCount, failedCount, skippedIds.length, requestCount, inputTokens, outputTokens, totalTokens,
        JSON.stringify(requestIds), JSON.stringify(failedIds), errorMessage, batch.id,
      );
      summarizeBulkRun(runId);
    }
    recalculateKeywordScores(db, run.product_id);
    summarizeBulkRun(runId);
  };

  const scheduleBulkRun = (runId) => {
    if (activeBulkTasks.has(runId)) return;
    const task = Promise.resolve().then(() => executeBulkRun(runId)).catch(() => {
      db.prepare("UPDATE keyword_classification_runs SET status = 'failed', error_message = '关键词批量分类任务失败。', completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(runId);
    }).finally(() => activeBulkTasks.delete(runId));
    activeBulkTasks.set(runId, task);
  };
  app.get("/api/keyword-classifier", (_req, res) => res.json({ classifier: classifierPublicConfig() }));
  app.put("/api/keyword-classifier/model", (req, res) => {
    const model = String(req.body?.model || "").trim();
    if (!DEEPSEEK_MODELS.has(model)) return res.status(400).json({ error: "仅支持切换至 deepseek-v4-flash 或 deepseek-v4-pro。" });
    const config = getKeywordClassifierConfig();
    if (config.provider !== "deepseek") return res.status(400).json({ error: "请先将 KEYWORD_CLASSIFIER_PROVIDER 配置为 deepseek。" });
    try {
      persistDeepSeekModel(model);
      classifier = createKeywordClassifier({ config: getKeywordClassifierConfig() });
      res.json({ classifier: classifierPublicConfig() });
    } catch {
      res.status(500).json({ error: "模型配置保存失败，请检查本地 .env 文件权限。" });
    }
  });
  app.get("/api/products/:productId/keyword-context", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    res.json({ productId: product.id, context: publicContextOrDefault(db, product.id) });
  });

  app.put("/api/products/:productId/keyword-context", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    try {
      const payload = buildContextPayload(req.body);
      const fields = ["standard_name", "product_form", "materials_json", "colors_json", "structures_json", "compatible_objects_json", "compatible_specs_json", "target_audiences_json", "use_scenarios_json", "core_functions_json", "unsupported_functions_json", "irrelevant_objects_json", "conditional_objects_json", "notes"];
      db.prepare(`INSERT INTO product_keyword_contexts (product_id, ${fields.join(", ")}, context_version, updated_at)
        VALUES (?, ${fields.map(() => "?").join(", ")}, 1, CURRENT_TIMESTAMP)
        ON CONFLICT(product_id) DO UPDATE SET ${fields.map((field) => `${field} = excluded.${field}`).join(", ")}, context_version = product_keyword_contexts.context_version + 1, updated_at = CURRENT_TIMESTAMP`).run(product.id, ...fields.map((field) => payload[field]));
      res.json({ productId: product.id, context: publicContextOrDefault(db, product.id) });
    } catch (error) { res.status(400).json({ error: error.message || "关键词上下文保存失败。" }); }
  });

  app.post("/api/products/:productId/keywords/import", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : [];
    const mode = req.body?.mode === "update" ? "update" : "add";
    if (!rows.length) return res.status(400).json({ error: "请提供至少一行关键词数据。" });
    const fields = ["keyword", "marketplace", "keyword_type", "intent", "search_volume", "trend", "competition", "suggested_cpc", "relevance", "organic_rank", "ad_status", "listing_placement", "owner"];
    const numericFields = new Set(["search_volume", "suggested_cpc", "relevance", "organic_rank"]);
    const existingRows = db.prepare("SELECT * FROM keywords WHERE product_id = ?").all(product.id);
    const existing = new Map(existingRows.map((row) => [`${row.marketplace}|${normalizeKeyword(row.keyword)}`, row]));
    const seen = new Set();
    const inserted = db.prepare(`INSERT INTO keywords (product_id, ${fields.join(", ")}, normalized_keyword, token_count, updated_at) VALUES (?, ${fields.map(() => "?").join(", ")}, ?, ?, CURRENT_TIMESTAMP)`);
    const update = db.prepare(`UPDATE keywords SET ${fields.map((field) => `${field} = ?`).join(", ")}, normalized_keyword = ?, token_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`);
    const result = { created: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
    transaction(db, () => rows.forEach((incoming, index) => {
      const keyword = String(incoming?.keyword ?? "").trim();
      const marketplace = String(incoming?.marketplace ?? product.marketplace ?? "美国站").trim() || product.marketplace || "美国站";
      if (!keyword) { result.failed += 1; result.errors.push({ row: index + 1, error: "缺少关键词。" }); return; }
      if (keyword.length > MAX_KEYWORD_LENGTH) { result.failed += 1; result.errors.push({ row: index + 1, error: `关键词不能超过 ${MAX_KEYWORD_LENGTH} 字符。` }); return; }
      const normalized = normalizeKeyword(keyword);
      const key = `${marketplace}|${normalized}`;
      if (seen.has(key)) { result.skipped += 1; result.errors.push({ row: index + 1, error: "文件内存在重复关键词。" }); return; }
      seen.add(key);
      const payload = Object.fromEntries(fields.map((field) => {
        if (field === "keyword") return [field, keyword];
        if (field === "marketplace") return [field, marketplace];
        const value = incoming?.[field];
        return [field, numericFields.has(field) ? parseNullableNumber(value) : (value === undefined || value === null ? "" : String(value).trim())];
      }));
      const current = existing.get(key);
      if (!current) {
        inserted.run(product.id, ...fields.map((field) => payload[field]), normalized, tokenCount(keyword));
        existing.set(key, { ...payload, id: Number(db.prepare("SELECT last_insert_rowid() AS id").get().id) });
        result.created += 1;
      } else if (mode === "update") {
        const next = { ...current, ...Object.fromEntries(fields.filter((field) => field !== "keyword" && field !== "marketplace").map((field) => [field, payload[field] === "" || payload[field] === null ? current[field] : payload[field]])), keyword: current.keyword, marketplace: current.marketplace };
        update.run(...fields.map((field) => next[field]), normalized, tokenCount(current.keyword), current.id);
        existing.set(key, next);
        result.updated += 1;
      } else result.skipped += 1;
    }));
    recalculateKeywordScores(db, product.id);
    res.status(201).json(result);
  });

  app.post("/api/products/:productId/keywords/import/seller-sprite/preview", uploadSellerSpriteFile, async (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    if (!req.file?.buffer) return res.status(400).json({ error: "请选择卖家精灵 Reverse ASIN Excel 文件。" });
    try {
      const preview = await previewSellerSpriteImport({ db, product, buffer: req.file.buffer, fileName: req.file.originalname });
      res.json(preview);
    } catch (error) { res.status(400).json({ error: error.message || "卖家精灵文件预览失败。" }); }
  });

  app.post("/api/products/:productId/keywords/import/seller-sprite", uploadSellerSpriteFile, async (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    if (!req.file?.buffer) return res.status(400).json({ error: "请选择卖家精灵 Reverse ASIN Excel 文件。" });
    try {
      const result = await importSellerSpriteWorkbook({ db, product, buffer: req.file.buffer, fileName: req.file.originalname, input: req.body || {} });
      recalculateKeywordScores(db, product.id);
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof DuplicateSellerSpriteImportError) return res.status(409).json({ error: error.message, existingBatch: { id: error.batch.id, createdAt: error.batch.created_at, status: error.batch.status } });
      return res.status(400).json({ error: error.message || "卖家精灵文件导入失败。" });
    }
  });

  app.get("/api/products/:productId/keyword-import-batches", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const batches = db.prepare(`SELECT id, source, report_type, marketplace, source_asin, period_type, period_start, period_end,
      captured_at, original_filename, selected_sheet, file_sha256, import_mode, status, total_rows, valid_rows,
      created_keywords, updated_keywords, market_snapshots, asin_snapshots, skipped_rows, failed_rows, warning_count,
      error_message, created_at, completed_at
      FROM keyword_import_batches WHERE product_id = ? ORDER BY id DESC LIMIT 100`).all(product.id);
    res.json({ productId: product.id, batches });
  });

  app.get("/api/products/:productId/keyword-import-batches/:batchId", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const batch = db.prepare(`SELECT id, source, report_type, marketplace, source_asin, period_type, period_start, period_end,
      captured_at, original_filename, selected_sheet, file_sha256, import_mode, status, total_rows, valid_rows,
      created_keywords, updated_keywords, market_snapshots, asin_snapshots, skipped_rows, failed_rows, warning_count,
      error_message, created_at, completed_at
      FROM keyword_import_batches WHERE id = ? AND product_id = ?`).get(numericId(req.params.batchId), product.id);
    if (!batch) return res.status(404).json({ error: "未找到该卖家精灵导入批次。" });
    const rows = db.prepare(`SELECT row_number, raw_keyword, normalized_keyword, source_translation_zh, status,
      warning_json, error_message FROM keyword_import_rows WHERE batch_id = ? ORDER BY row_number`).all(batch.id)
      .map((item) => ({ ...item, warnings: JSON.parse(item.warning_json || "[]") }));
    res.json({ batch, rows });
  });

  const startExplanationRun = (product, { scope = "priority_and_negative", selectedIds = [], force = false } = {}) => {
    const active = db.prepare("SELECT id FROM keyword_explanation_runs WHERE product_id = ? AND status IN ('pending','running') ORDER BY id DESC LIMIT 1").get(product.id);
    if (active) return { error: "当前产品已有二次解释任务正在运行。", status: 409, runId: active.id };
    const { context, rows } = decisionRows(product); const picked = buildExplanationTargets(rows, scope, selectedIds);
    const current = new Map(db.prepare("SELECT keyword_id, analysis_type, input_hash FROM keyword_decision_explanations WHERE product_id = ? AND status = 'current'").all(product.id).map((item) => [`${item.keyword_id}:${item.analysis_type}`, item.input_hash]));
    const targets = picked.targets.map((target) => ({ ...target, input: explanationInput(target, context, DECISION_PROMPT_VERSION) })).filter((target) => force || current.get(`${target.id}:${target.analysis_type}`) !== target.input.inputHash);
    if (!targets.length) return { cached: true };
    const batchSize = decisionBatchSize(classifier.config); const groups = []; for (let i = 0; i < targets.length; i += batchSize) groups.push(targets.slice(i, i + batchSize));
    const runId = transaction(db, () => { const created = db.prepare("INSERT INTO keyword_explanation_runs (product_id, status, total_count, total_batches, priority_count, negative_count, conflict_count, provider, model, prompt_version) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)").run(product.id, targets.length, groups.length, picked.priorityCount, picked.negativeCount, picked.conflictCount, classifier.config.provider, classifier.config.model, DECISION_PROMPT_VERSION); const id = Number(created.lastInsertRowid); const insert = db.prepare("INSERT INTO keyword_explanation_run_batches (run_id, batch_index, keyword_ids_json, target_types_json, total_count) VALUES (?, ?, ?, ?, ?)"); groups.forEach((group, index) => insert.run(id, index + 1, JSON.stringify(group.map((item) => item.id)), JSON.stringify(Object.fromEntries(group.map((item) => [item.id, item.analysis_type]))), group.length)); return id; });
    scheduleExplanation(runId); return { runId, run: db.prepare("SELECT * FROM keyword_explanation_runs WHERE id = ?").get(runId), batchSize };
  };

  app.get("/api/products/:productId/keywords/explanation-preview", (req, res) => {
    const product = productOr404(db, req.params.productId, res); if (!product) return;
    const scope = ["priority_and_negative", "priority_only", "negative_only", "selected"].includes(req.query.scope) ? req.query.scope : "priority_and_negative";
    const selectedIds = String(req.query.keywordIds || "").split(",").map(numericId).filter(Boolean);
    const { context, rows } = decisionRows(product); const picked = buildExplanationTargets(rows, scope, selectedIds);
    let cached = 0; const targets = picked.targets.map((target) => ({ ...target, input: explanationInput(target, context, DECISION_PROMPT_VERSION) }));
    const current = db.prepare("SELECT keyword_id, analysis_type, input_hash FROM keyword_decision_explanations WHERE product_id = ? AND status = 'current'").all(product.id);
    const hashes = new Map(current.map((item) => [`${item.keyword_id}:${item.analysis_type}`, item.input_hash]));
    targets.forEach((item) => { if (hashes.get(`${item.id}:${item.analysis_type}`) === item.input.inputHash) cached += 1; });
    const batchSize = decisionBatchSize(classifier.config);
    res.json({ total_keywords: rows.length, priority_threshold_percent: 20, priority_count: picked.priorityCount, negative_count: picked.negativeCount, conflict_count: picked.conflictCount, cached_count: cached, needs_generation_count: targets.length - cached, estimated_batches: Math.ceil(Math.max(0, targets.length - cached) / batchSize), batch_size: batchSize, targets: targets.map((item) => ({ keyword_id: item.id, keyword: item.keyword, analysis_type: item.analysis_type, cached: hashes.get(`${item.id}:${item.analysis_type}`) === item.input.inputHash })) });
  });

  app.post("/api/products/:productId/keywords/generate-explanations", (req, res) => {
    const product = productOr404(db, req.params.productId, res); if (!product) return;
    const scope = ["priority_and_negative", "priority_only", "negative_only", "selected"].includes(req.body?.scope) ? req.body.scope : "priority_and_negative";
    const selectedIds = Array.isArray(req.body?.keywordIds) ? req.body.keywordIds.map(numericId).filter(Boolean) : [];
    const result = startExplanationRun(product, { scope, selectedIds, force: req.body?.force === true });
    if (result.error) return res.status(result.status).json(result); res.status(result.cached ? 200 : 202).json(result.cached ? { ...result, message: "所有目标词均已有有效解释。" } : result);
  });

  app.get("/api/products/:productId/keywords/explanation-runs/:runId", (req, res) => {
    const product = productOr404(db, req.params.productId, res); if (!product) return;
    const run = db.prepare("SELECT * FROM keyword_explanation_runs WHERE id = ? AND product_id = ?").get(numericId(req.params.runId), product.id); if (!run) return res.status(404).json({ error: "未找到二次解释任务。" });
    const batches = db.prepare("SELECT * FROM keyword_explanation_run_batches WHERE run_id = ? ORDER BY batch_index").all(run.id).map((item) => ({ ...item, keyword_ids: parseStringArray(item.keyword_ids_json), failed_keyword_ids: parseStringArray(item.failed_keyword_ids_json) })); res.json({ run, batches });
  });

  app.post("/api/products/:productId/keywords/explanation-runs/:runId/retry-failed", (req, res) => {
    const product = productOr404(db, req.params.productId, res); if (!product) return;
    const source = db.prepare("SELECT * FROM keyword_explanation_runs WHERE id = ? AND product_id = ?").get(numericId(req.params.runId), product.id);
    if (!source || !["partial_failed", "failed"].includes(source.status)) return res.status(400).json({ error: "仅失败任务可重试。" });
    const failedIds = [...new Set(db.prepare("SELECT failed_keyword_ids_json FROM keyword_explanation_run_batches WHERE run_id = ?").all(source.id).flatMap((item) => parseStringArray(item.failed_keyword_ids_json).map(Number)))];
    const result = startExplanationRun(product, { scope: "selected", selectedIds: failedIds, force: true }); if (result.error) return res.status(result.status).json(result); res.status(result.cached ? 200 : 202).json(result);
  });

  app.post("/api/products/:productId/keywords/:keywordId/regenerate-explanation", (req, res) => {
    const result = startExplanationRun(product, { scope: "selected", selectedIds: [numericId(req.params.keywordId)].filter(Boolean), force: true }); if (result.error) return res.status(result.status).json(result); res.status(result.cached ? 200 : 202).json(result);
  });

  app.get("/api/products/:productId/keyword-workbench", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const context = publicContextOrDefault(db, product.id);
    const { keywords } = productKeywordsWithDerivedTiers(db, product.id);
    const adTerms = db.prepare("SELECT * FROM ad_search_terms WHERE product_id = ?").all(product.id);
    const classifications = currentClassificationsForKeywords(db, keywords.map((item) => item.id));
    const scoring = buildKeywordScoreSnapshot(db, product.id);
    const rows = keywords.map((keyword) => {
      const classification = classifications.get(keyword.id);
      const scoreRow = scoring.byKeyword.get(keyword.id);
      return {
        ...keyword, classification: toPublicClassification(classification), ad_metrics: aggregateAdMetrics(keyword, adTerms),
        semantic_priority_score: scoreRow.semantic_priority_score, market_opportunity_score: scoreRow.market_opportunity_score,
        competitor_validation_score: scoreRow.competitor_validation_score, final_research_priority_score: scoreRow.final_research_priority_score,
        search_volume_tier: scoreRow.search_volume_tier,
        score_explanation: scoreRow.score_explanation, data_quality: scoreRow.data_quality, market: scoreRow.market,
        primaryCompetitor: scoreRow.primaryCompetitor, competitorCount: scoreRow.competitorCount,
        competitors: scoreRow.competitors,
      };
    });
    const decisionTargets = new Map(buildExplanationTargets(rows).targets.map((item) => [item.id, item]));
    const decisionRows = db.prepare("SELECT * FROM keyword_decision_explanations WHERE product_id = ? AND status = 'current'").all(product.id);
    const explanationByKey = new Map(decisionRows.map((item) => [`${item.keyword_id}:${item.analysis_type}`, item]));
    rows.forEach((row) => {
      const target = decisionTargets.get(row.id);
      if (!target) return;
      const explanation = explanationByKey.get(`${row.id}:${target.analysis_type}`);
      row.decision_explanation = explanation ? { ...explanation, input_snapshot_json: undefined, is_stale: explanation.prompt_version !== DECISION_PROMPT_VERSION || explanation.input_hash !== explanationInput(target, context, DECISION_PROMPT_VERSION).inputHash } : null;
      row.decision_explanation_type = target.analysis_type;
    });
    const stats = {
      total: rows.length,
      unclassified: rows.filter((item) => !item.classification).length,
      pendingReview: rows.filter((item) => item.classification?.review_status === "pending_review").length,
      accepted: rows.filter((item) => item.classification?.review_status === "accepted").length,
      modified: rows.filter((item) => item.classification?.review_status === "modified").length,
      rejected: rows.filter((item) => item.classification?.review_status === "rejected").length,
    };
    const recentRuns = db.prepare("SELECT * FROM keyword_classification_runs WHERE product_id = ? ORDER BY id DESC LIMIT 20").all(product.id).map(toPublicRun);
    const activeClassificationRun = db.prepare("SELECT * FROM keyword_classification_runs WHERE product_id = ? AND task_type = 'bulk_unclassified' AND status IN ('pending', 'running') ORDER BY id DESC LIMIT 1").get(product.id);
    const latestBulkClassificationRun = db.prepare("SELECT * FROM keyword_classification_runs WHERE product_id = ? AND task_type = 'bulk_unclassified' ORDER BY id DESC LIMIT 1").get(product.id);
    const activeExplanationRun = db.prepare("SELECT * FROM keyword_explanation_runs WHERE product_id = ? AND status IN ('pending','running') ORDER BY id DESC LIMIT 1").get(product.id);
    const latestExplanationRun = db.prepare("SELECT * FROM keyword_explanation_runs WHERE product_id = ? ORDER BY id DESC LIMIT 1").get(product.id);
    res.json({ product, context, contextComplete: contextIsComplete(context), keywords: rows, stats, recentRuns, activeClassificationRun: toPublicRun(activeClassificationRun), latestBulkClassificationRun: toPublicRun(latestBulkClassificationRun), activeExplanationRun, latestExplanationRun, classifier: classifierPublicConfig(), adAggregation: { available: true, source: "ad_search_terms" } });
  });

  app.patch("/api/products/:productId/keywords/batch", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    try {
      const { keywordIds, duplicateCount, changes } = validateKeywordBatchUpdate(req.body);
      const placeholders = keywordIds.map(() => "?").join(",");
      const existingIds = new Set(db.prepare(`SELECT id FROM keywords WHERE product_id = ? AND id IN (${placeholders})`).all(product.id, ...keywordIds).map((row) => row.id));
      const updatedIds = keywordIds.filter((id) => existingIds.has(id));
      const failedKeywordIds = keywordIds.filter((id) => !existingIds.has(id));
      const fields = Object.keys(changes);
      const assignments = fields.map((field) => `${field} = ?`).join(", ");
      const update = db.prepare(`UPDATE keywords SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND id = ?`);
      transaction(db, () => {
        for (const keywordId of updatedIds) {
          const result = update.run(...fields.map((field) => changes[field]), product.id, keywordId);
          if (Number(result.changes) !== 1) throw new Error("关键词批量修改未完整保存。");
        }
      });
      // Deliberately updates only keyword execution fields. Classification and
      // human-review columns remain untouched by this endpoint.
      res.json({
        productId: product.id,
        updatedCount: updatedIds.length,
        failedCount: failedKeywordIds.length,
        skippedCount: duplicateCount,
        failedKeywordIds,
      });
    } catch (error) {
      res.status(400).json({ error: error?.message || "关键词批量修改失败。" });
    }
  });

  app.post("/api/products/:productId/keywords/recalculate-scores", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    try {
      const keywordIds = Array.isArray(req.body?.keywordIds)
        ? [...new Set(req.body.keywordIds.map(numericId).filter(Boolean))]
        : [];
      if (keywordIds.length) {
        const placeholders = keywordIds.map(() => "?").join(",");
        const existing = db.prepare(`SELECT id FROM keywords WHERE product_id = ? AND id IN (${placeholders})`).all(product.id, ...keywordIds);
        if (existing.length !== keywordIds.length) return res.status(400).json({ error: "所选关键词不存在，或不属于当前产品。" });
      }
      const result = recalculateKeywordScores(db, product.id, { keywordIds });
      res.json({ productId: product.id, scoreVersion: result.scoreVersion, recalculatedCount: result.recalculatedCount });
    } catch { res.status(500).json({ error: "关键词评分重算失败。" }); }
  });

  app.post("/api/products/:productId/keywords/analyze", async (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const requestedIds = Array.isArray(req.body?.keywordIds) ? [...new Set(req.body.keywordIds.map(numericId).filter(Boolean))] : [];
    if (!requestedIds.length) return res.status(400).json({ error: "请至少选择一个关键词。" });
    if (requestedIds.length > MAX_BATCH_SIZE) return res.status(400).json({ error: `单次最多分析 ${MAX_BATCH_SIZE} 个关键词。` });
    const placeholders = requestedIds.map(() => "?").join(",");
    const keywords = db.prepare(`SELECT * FROM keywords WHERE product_id = ? AND id IN (${placeholders}) ORDER BY id`).all(product.id, ...requestedIds);
    if (keywords.length !== requestedIds.length) return res.status(400).json({ error: "所选关键词不存在，或不属于当前产品。" });
    if (keywords.some((keyword) => String(keyword.keyword || "").length > MAX_KEYWORD_LENGTH)) return res.status(400).json({ error: `关键词长度不能超过 ${MAX_KEYWORD_LENGTH} 字符。` });

    const taxonomyVersion = String(req.body?.taxonomyVersion || classifier.config.taxonomyVersion || "kw-taxonomy-v1").slice(0, 80);
    const promptVersion = String(req.body?.promptVersion || classifier.config.promptVersion || "mock-classifier-v1").slice(0, 80);
    const overwriteReviewed = req.body?.overwriteReviewed === true;
    const current = currentClassificationsForKeywords(db, requestedIds);
    const skippedReviewedIds = keywords.filter((keyword) => !overwriteReviewed && ["accepted", "modified", "rejected"].includes(current.get(keyword.id)?.review_status)).map((keyword) => keyword.id);
    const toAnalyze = keywords.filter((keyword) => !skippedReviewedIds.includes(keyword.id));
    const context = publicContextOrDefault(db, product.id);
    const snapshot = { product: { id: product.id, code: product.code, name: product.name, category: product.category, marketplace: product.marketplace }, context, keywordIds: requestedIds, overwriteReviewed };
    const runResult = db.prepare("INSERT INTO keyword_classification_runs (product_id, taxonomy_version, prompt_version, model, provider, status, total_count, input_snapshot_json) VALUES (?, ?, ?, ?, ?, 'running', ?, ?)").run(product.id, taxonomyVersion, promptVersion, classifier.config.model, classifier.config.provider, requestedIds.length, JSON.stringify(snapshot));
    const runId = Number(runResult.lastInsertRowid);
    let successCount = 0;
    const failures = [];
    try {
      const scoreSnapshot = buildKeywordScoreSnapshot(db, product.id);
      const adTerms = db.prepare("SELECT * FROM ad_search_terms WHERE product_id = ?").all(product.id);
      const enrichedKeywords = toAnalyze.map((keyword) => ({ ...keyword, ad_metrics: aggregateAdMetrics(keyword, adTerms), ...buildAiMarketSummary(scoreSnapshot.byKeyword.get(keyword.id)) }));
      const classified = await classifyInBatches({ classifier, product, context, keywords: enrichedKeywords });
      const suggestions = classified.items;
      failures.push(...classified.failures);
      const allProductKeywords = persistDerivedKeywordFields(db, product.id);
      const tiers = calculateVolumeTiers(allProductKeywords);
      const keywordById = new Map(allProductKeywords.map((item) => [item.id, item]));
      const saveChunk = (chunk) => transaction(db, () => {
        const clearCurrent = db.prepare("UPDATE keyword_classifications SET is_current = 0, updated_at = CURRENT_TIMESTAMP WHERE keyword_id = ? AND is_current = 1");
        const insert = db.prepare(`INSERT INTO keyword_classifications (
          product_id, keyword_id, run_id, taxonomy_version, prompt_version, model, provider, request_id, input_tokens, output_tokens, total_tokens, context_version,
          ai_primary_category, ai_subcategories_json, ai_relevance_level, ai_purchase_intent_level,
          ai_product_fit, ai_ad_role, ai_negative_level, ai_roots_json, ai_confidence, ai_reason,
          ai_translation_zh, ai_market_note, ai_review_required, input_snapshot_json, is_current
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`);
        const updateKeyword = db.prepare("UPDATE keywords SET last_classified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
        for (const suggestion of chunk) {
          const keyword = keywordById.get(suggestion.keywordId);
          clearCurrent.run(keyword.id);
          const marketSummary = buildAiMarketSummary(scoreSnapshot.byKeyword.get(keyword.id));
          insert.run(product.id, keyword.id, runId, taxonomyVersion, promptVersion, classifier.config.model, classifier.config.provider, suggestion.audit?.requestId || "", suggestion.audit?.inputTokens || 0, suggestion.audit?.outputTokens || 0, suggestion.audit?.totalTokens || 0, Number(context.context_version || 0), suggestion.primaryCategory, JSON.stringify(suggestion.subcategories), suggestion.relevanceLevel, suggestion.purchaseIntentLevel, suggestion.productFit, suggestion.adRole, suggestion.negativeLevel, JSON.stringify(suggestion.roots), suggestion.confidence, suggestion.reason, suggestion.translationZh || "", suggestion.marketNote || "", suggestion.reviewRequired ? 1 : 0, JSON.stringify({ product: snapshot.product, context, keyword: { id: keyword.id, keyword: keyword.keyword, normalized_keyword: keyword.normalized_keyword }, market: marketSummary }));
          updateKeyword.run(keyword.id);
        }
      });
      for (let index = 0; index < suggestions.length; index += 20) {
        const chunk = suggestions.slice(index, index + 20);
        try { saveChunk(chunk); successCount += chunk.length; } catch (error) { failures.push(error.message || "保存分类建议失败。"); }
      }
      recalculateKeywordScores(db, product.id);
      const failedCount = failures.reduce((sum, item) => sum + Number(item.count || 1), 0);
      const status = failures.length ? (successCount ? "partial_failed" : "failed") : "completed";
      const errorMessage = [...new Set(failures.map((item) => item.message))].join("；").slice(0, 1000);
      updateRun(db, runId, { status, successCount, failedCount, errorMessage, requestCount: classified.requestCount, inputTokens: classified.inputTokens, outputTokens: classified.outputTokens, totalTokens: classified.totalTokens, requestIds: classified.requestIds });
      res.status(status === "failed" ? 400 : 201).json({ runId, status, totalCount: requestedIds.length, successCount, failedCount, skippedReviewedIds, ...(status === "failed" ? { error: errorMessage } : {}) });
    } catch (error) {
      updateRun(db, runId, { status: "failed", successCount, failedCount: Math.max(1, failures.length), errorMessage: "关键词分类任务失败。" });
      res.status(500).json({ error: "关键词分类任务失败。", runId });
    }
  });

  app.post("/api/products/:productId/keywords/classify-all-unclassified", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const active = db.prepare("SELECT id FROM keyword_classification_runs WHERE product_id = ? AND task_type = 'bulk_unclassified' AND status IN ('pending', 'running') ORDER BY id DESC LIMIT 1").get(product.id);
    if (active) return res.status(409).json({ error: "当前产品已有关键词批量分析任务正在运行。", runId: active.id });
    const keywords = eligibleUnclassifiedKeywords(db, product.id);
    if (!keywords.length) return res.status(400).json({ error: "没有可分析的未分类关键词。" });
    const context = publicContextOrDefault(db, product.id);
    const snapshot = { taskType: "bulk_unclassified", product: { id: product.id, code: product.code, name: product.name, category: product.category, marketplace: product.marketplace }, context, keywordIds: keywords.map((keyword) => keyword.id), batchSize: BULK_TASK_BATCH_SIZE };
    const batches = chunkIds(keywords.map((keyword) => keyword.id));
    const result = transaction(db, () => {
      const created = db.prepare(`INSERT INTO keyword_classification_runs (product_id, taxonomy_version, prompt_version, model, provider, status, total_count, total_batches, task_type, input_snapshot_json)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 'bulk_unclassified', ?)`)
        .run(product.id, String(classifier.config.taxonomyVersion || "kw-taxonomy-v1").slice(0, 80), String(classifier.config.promptVersion || "mock-classifier-v1").slice(0, 80), classifier.config.model, classifier.config.provider, keywords.length, batches.length, JSON.stringify(snapshot));
      const runId = Number(created.lastInsertRowid);
      const insertBatch = db.prepare("INSERT INTO keyword_classification_run_batches (run_id, batch_index, keyword_ids_json, total_count) VALUES (?, ?, ?, ?)");
      batches.forEach((ids, index) => insertBatch.run(runId, index + 1, JSON.stringify(ids), ids.length));
      return runId;
    });
    scheduleBulkRun(result);
    const run = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(result);
    res.status(202).json({ run: toPublicRun(run), runId: result, batchSize: BULK_TASK_BATCH_SIZE });
  });

  app.get("/api/products/:productId/keywords/classification-runs/:runId", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const run = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ? AND product_id = ?").get(numericId(req.params.runId), product.id);
    if (!run) return res.status(404).json({ error: "未找到该产品的分析任务。" });
    const batches = db.prepare("SELECT * FROM keyword_classification_run_batches WHERE run_id = ? ORDER BY batch_index").all(run.id).map(publicTaskBatch);
    res.json({ run: toPublicRun(run), batches });
  });

  // A stable, purpose-named alias for clients that poll long-running analysis.
  // It intentionally returns the same persisted counters as the detail endpoint,
  // so a page refresh can continue observing the existing task without creating one.
  app.get("/api/products/:productId/keywords/classification-runs/:runId/status", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const run = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ? AND product_id = ?").get(numericId(req.params.runId), product.id);
    if (!run) return res.status(404).json({ error: "未找到该产品的分析任务。" });
    const batches = db.prepare("SELECT * FROM keyword_classification_run_batches WHERE run_id = ? ORDER BY batch_index").all(run.id).map(publicTaskBatch);
    res.json({ run: toPublicRun(run), batches });
  });

  app.post("/api/products/:productId/keywords/classification-runs/:runId/retry-failed", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const sourceRun = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ? AND product_id = ?").get(numericId(req.params.runId), product.id);
    if (!sourceRun || !["partial_failed", "failed"].includes(sourceRun.status)) return res.status(400).json({ error: "仅部分失败或失败任务可以重试失败项。" });
    const active = db.prepare("SELECT id FROM keyword_classification_runs WHERE product_id = ? AND task_type = 'bulk_unclassified' AND status IN ('pending', 'running') LIMIT 1").get(product.id);
    if (active) return res.status(409).json({ error: "当前产品已有关键词批量分析任务正在运行。", runId: active.id });
    const failedIds = [...new Set(db.prepare("SELECT failed_keyword_ids_json FROM keyword_classification_run_batches WHERE run_id = ?").all(sourceRun.id).flatMap((batch) => parseStringArray(batch.failed_keyword_ids_json).map(Number).filter(Number.isInteger)))];
    const keywords = eligibleUnclassifiedKeywords(db, product.id, failedIds);
    if (!keywords.length) return res.status(400).json({ error: "没有仍可重试的失败关键词。" });
    const batches = chunkIds(keywords.map((keyword) => keyword.id));
    const snapshot = { taskType: "bulk_unclassified_retry", retryOfRunId: sourceRun.id, keywordIds: keywords.map((keyword) => keyword.id), batchSize: BULK_TASK_BATCH_SIZE };
    const result = transaction(db, () => {
      const created = db.prepare(`INSERT INTO keyword_classification_runs (product_id, taxonomy_version, prompt_version, model, provider, status, total_count, total_batches, task_type, input_snapshot_json)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 'bulk_unclassified', ?)`)
        .run(product.id, sourceRun.taxonomy_version, sourceRun.prompt_version, classifier.config.model, classifier.config.provider, keywords.length, batches.length, JSON.stringify(snapshot));
      const runId = Number(created.lastInsertRowid); const insertBatch = db.prepare("INSERT INTO keyword_classification_run_batches (run_id, batch_index, keyword_ids_json, total_count) VALUES (?, ?, ?, ?)");
      batches.forEach((ids, index) => insertBatch.run(runId, index + 1, JSON.stringify(ids), ids.length)); return runId;
    });
    scheduleBulkRun(result);
    res.status(202).json({ runId: result, run: toPublicRun(db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(result)) });
  });

  app.post("/api/products/:productId/keywords/classification-runs/:runId/cancel", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const run = db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ? AND product_id = ? AND task_type = 'bulk_unclassified'").get(numericId(req.params.runId), product.id);
    if (!run) return res.status(404).json({ error: "未找到该批量分析任务。" });
    if (!["pending", "running"].includes(run.status)) return res.status(409).json({ error: "该任务已结束，不能取消。" });
    db.prepare("UPDATE keyword_classification_runs SET cancel_requested = 1 WHERE id = ?").run(run.id);
    res.json({ run: toPublicRun(db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(run.id)) });
  });

  app.get("/api/products/:productId/keyword-runs", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const runs = db.prepare("SELECT * FROM keyword_classification_runs WHERE product_id = ? ORDER BY id DESC").all(product.id).map(toPublicRun);
    res.json({ productId: product.id, runs });
  });

  app.get("/api/keyword-runs/:runId", (req, res) => {
    const runId = numericId(req.params.runId);
    const run = runId && db.prepare("SELECT * FROM keyword_classification_runs WHERE id = ?").get(runId);
    if (!run) return res.status(404).json({ error: "未找到该分析任务。" });
    const queryProductId = req.query.productId === undefined ? null : numericId(req.query.productId);
    if (req.query.productId !== undefined && queryProductId !== run.product_id) return res.status(404).json({ error: "未找到该产品的分析任务。" });
    const classifications = db.prepare("SELECT * FROM keyword_classifications WHERE run_id = ? ORDER BY id").all(run.id).map(toPublicClassification);
    res.json({ run: toPublicRun(run), classifications });
  });

  app.post("/api/keywords/:keywordId/classification/accept", (req, res) => {
    const keywordId = numericId(req.params.keywordId);
    const current = keywordId && classificationRecord(db, keywordId);
    if (!current) return res.status(404).json({ error: "未找到待审核的关键词分类。" });
    if (current.review_status === "accepted") return res.json({ classification: toPublicClassification(current), idempotent: true });
    if (current.review_status !== "pending_review") return res.status(409).json({ error: "当前分类不是待审核状态，请重新分析后再接受。" });
    db.prepare(`UPDATE keyword_classifications SET
      final_primary_category = ai_primary_category, final_subcategories_json = ai_subcategories_json,
      final_relevance_level = ai_relevance_level, final_purchase_intent_level = ai_purchase_intent_level,
      final_product_fit = ai_product_fit, final_ad_role = ai_ad_role, final_negative_level = ai_negative_level,
      review_status = 'accepted', manual_override = 0, reviewer = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`).run(String(req.body?.reviewer || ""), current.id);
    recalculateKeywordScores(db, current.product_id);
    res.json({ classification: toPublicClassification(classificationRecord(db, keywordId)) });
  });

  app.patch("/api/keywords/:keywordId/classification/review", (req, res) => {
    const keywordId = numericId(req.params.keywordId);
    const current = keywordId && classificationRecord(db, keywordId);
    if (!current) return res.status(404).json({ error: "未找到待审核的关键词分类。" });
    if (current.review_status === "rejected") return res.status(409).json({ error: "已驳回的建议请重新分析后再修改。" });
    try {
      const final = validateFinalFields(req.body || {}, current);
      const reviewNote = String(req.body?.review_note ?? req.body?.reviewNote ?? "").trim();
      if (reviewNote.length > 2000) throw new Error("审核备注不能超过 2000 字符。");
      db.prepare(`UPDATE keyword_classifications SET final_primary_category = ?, final_subcategories_json = ?, final_relevance_level = ?,
        final_purchase_intent_level = ?, final_product_fit = ?, final_ad_role = ?, final_negative_level = ?,
        review_status = 'modified', manual_override = 1, reviewer = ?, review_note = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(
        final.final_primary_category, final.final_subcategories_json, Number(final.final_relevance_level), Number(final.final_purchase_intent_level), final.final_product_fit, final.final_ad_role, final.final_negative_level,
        String(req.body?.reviewer || ""), reviewNote, current.id,
      );
      recalculateKeywordScores(db, current.product_id);
      res.json({ classification: toPublicClassification(classificationRecord(db, keywordId)) });
    } catch (error) { res.status(400).json({ error: error.message || "人工审核保存失败。" }); }
  });

  app.post("/api/keywords/:keywordId/classification/reject", (req, res) => {
    const keywordId = numericId(req.params.keywordId);
    const current = keywordId && classificationRecord(db, keywordId);
    if (!current) return res.status(404).json({ error: "未找到待审核的关键词分类。" });
    const reason = String(req.body?.reason ?? req.body?.review_note ?? "").trim();
    if (!reason) return res.status(400).json({ error: "请填写驳回原因。" });
    if (reason.length > 2000) return res.status(400).json({ error: "驳回原因不能超过 2000 字符。" });
    db.prepare("UPDATE keyword_classifications SET review_status = 'rejected', manual_override = 1, reviewer = ?, review_note = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(String(req.body?.reviewer || ""), reason, current.id);
    recalculateKeywordScores(db, current.product_id);
    res.json({ classification: toPublicClassification(classificationRecord(db, keywordId)) });
  });

  app.post("/api/products/:productId/keywords/classifications/bulk-accept", (req, res) => {
    const product = productOr404(db, req.params.productId, res);
    if (!product) return;
    const keywordIds = Array.isArray(req.body?.keywordIds) ? [...new Set(req.body.keywordIds.map(numericId).filter(Boolean))] : [];
    const minConfidence = Number(req.body?.minConfidence ?? 0);
    if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) return res.status(400).json({ error: "最低置信度必须在 0 到 1 之间。" });
    if (keywordIds.length) {
      const placeholders = keywordIds.map(() => "?").join(",");
      const count = db.prepare(`SELECT COUNT(*) AS count FROM keywords WHERE product_id = ? AND id IN (${placeholders})`).get(product.id, ...keywordIds).count;
      if (Number(count) !== keywordIds.length) return res.status(400).json({ error: "所选关键词不存在，或不属于当前产品。" });
    }
    const conditions = ["c.product_id = ?", "c.is_current = 1", "c.review_status = 'pending_review'", "c.ai_confidence >= ?"];
    const values = [product.id, minConfidence];
    if (keywordIds.length) { conditions.push(`c.keyword_id IN (${keywordIds.map(() => "?").join(",")})`); values.push(...keywordIds); }
    const rows = db.prepare(`SELECT c.* FROM keyword_classifications c WHERE ${conditions.join(" AND ")}`).all(...values);
    const accept = db.prepare(`UPDATE keyword_classifications SET final_primary_category = ai_primary_category, final_subcategories_json = ai_subcategories_json,
      final_relevance_level = ai_relevance_level, final_purchase_intent_level = ai_purchase_intent_level, final_product_fit = ai_product_fit,
      final_ad_role = ai_ad_role, final_negative_level = ai_negative_level, review_status = 'accepted', manual_override = 0,
      reviewer = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`);
    transaction(db, () => rows.forEach((row) => accept.run(String(req.body?.reviewer || ""), row.id)));
    recalculateKeywordScores(db, product.id);
    res.json({ productId: product.id, acceptedCount: rows.length, keywordIds: rows.map((row) => row.keyword_id) });
  });
}
