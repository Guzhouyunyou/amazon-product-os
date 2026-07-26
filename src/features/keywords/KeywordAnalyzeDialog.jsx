import { useEffect, useRef, useState } from "react";
import { Bot, X } from "lucide-react";
import { requestJson } from "../../lib/http";

export default function KeywordAnalyzeDialog({
  productId,
  rows,
  contextComplete,
  classifier,
  onClose,
  onFinished,
  notify,
}) {
  const [overwriteReviewed, setOverwriteReviewed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const timer = useRef(null);
  const classifierName = classifier?.provider === "deepseek" ? "DeepSeek" : "Mock";
  const modelName = classifier?.model || "mock-keyword-classifier-v1";
  const reviewed = rows.filter((row) =>
    ["accepted", "modified"].includes(row.classification?.review_status),
  ).length;
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );
  const poll = (runId) => {
    let tries = 0;
    timer.current = setInterval(async () => {
      tries += 1;
      try {
        const run = await requestJson(
          `/api/keyword-runs/${runId}?productId=${productId}`,
        );
        setResult((current) => ({
          ...current,
          status: run.run.status,
          successCount: run.run.success_count,
          failedCount: run.run.failed_count,
          error: run.run.error_message,
        }));
        if (
          ["completed", "partial_failed", "failed"].includes(run.run.status) ||
          tries >= 20
        ) {
          clearInterval(timer.current);
          timer.current = null;
          await onFinished();
        }
      } catch (error) {
        clearInterval(timer.current);
        timer.current = null;
        notify(error.message);
      }
    }, 700);
  };
  const submit = async () => {
    setSubmitting(true);
    try {
      const next = await requestJson(
        `/api/products/${productId}/keywords/analyze`,
        {
          method: "POST",
          body: {
            keywordIds: rows.map((row) => row.id),
            overwriteReviewed,
          },
        },
      );
      setResult(next);
      poll(next.runId);
    } catch (error) {
      notify(error.message);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <div className="keyword-overlay" onMouseDown={onClose}>
      <section
        className="keyword-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <p>{classifierName} 分类任务</p>
            <h2>分析 {rows.length} 个关键词</h2>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="keyword-dialog-body">
          <div
            className={`keyword-context-alert ${contextComplete ? "complete" : ""}`}
          >
            {classifier?.configured === false
              ? "DeepSeek 分类器未配置 API Key；请仅在服务器 .env 中配置后重试。"
              : contextComplete
              ? "产品上下文已完整，可直接发起分析。"
              : "产品上下文未完整。仍可分析，但结果会要求人工复核。"}
          </div>
          <dl className="keyword-analysis-summary">
            <div>
              <dt>本次范围</dt>
              <dd>{rows.length} 个关键词</dd>
            </div>
            <div>
              <dt>已人工确认/修改</dt>
              <dd>{reviewed} 个</dd>
            </div>
            <div>
              <dt>默认跳过</dt>
              <dd>
                {overwriteReviewed ? "0 个（允许覆盖）" : `${reviewed} 个`}
              </dd>
            </div>
            <div>
              <dt>版本</dt>
              <dd>{classifier?.taxonomyVersion || "kw-taxonomy-v1"} · {classifier?.promptVersion || "mock-classifier-v1"}</dd>
            </div>
            <div>
              <dt>分类器</dt>
              <dd>{classifierName} · {modelName} · 每批 {classifier?.batchSize || 20} 个</dd>
            </div>
          </dl>
          <label className="keyword-check">
            <input
              type="checkbox"
              checked={overwriteReviewed}
              onChange={(event) => setOverwriteReviewed(event.target.checked)}
            />
            允许重新分析已接受或人工修改的结果{" "}
            <small>
              开启后只生成新的待审核建议，旧人工结论仍保留在历史中。
            </small>
          </label>
          {result && (
            <div className={`keyword-run-result ${result.status}`}>
              <b>
                任务 #{result.runId} · {result.status}
              </b>
              <span>
                总数 {result.totalCount ?? rows.length} · 成功{" "}
                {result.successCount ?? 0} · 失败 {result.failedCount ?? 0}
              </span>
              {result.skippedReviewedIds?.length ? (
                <small>
                  默认跳过已审核关键词：{result.skippedReviewedIds.length} 个
                </small>
              ) : null}
              {result.error ? <small>{result.error}</small> : null}
            </div>
          )}
        </div>
        <footer>
          <button className="secondary" onClick={onClose}>
            关闭
          </button>
          <button
            className="primary"
            disabled={submitting || Boolean(result) || classifier?.configured === false}
            onClick={submit}
          >
            <Bot size={17} />
            {submitting ? "正在创建…" : `发起 ${classifierName} 分析`}
          </button>
        </footer>
      </section>
    </div>
  );
}
