import { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { requestJson } from "../../lib/http";
import { dateTime, text } from "./keywordUtils";

export default function KeywordRunHistory({
  productId,
  runs,
  onClose,
  notify,
}) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setDetail(null);
  }, [runs]);
  const open = async (run) => {
    setLoading(true);
    try {
      setDetail(
        await requestJson(`/api/keyword-runs/${run.id}?productId=${productId}`),
      );
    } catch (error) {
      notify(error.message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="keyword-overlay" onMouseDown={onClose}>
      <section
        className="keyword-history-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <p>可追溯记录</p>
            <h2>关键词分析运行历史</h2>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="keyword-history-body">
          <section className="keyword-run-list">
            {runs.length ? (
              runs.map((run) => (
                <article key={run.id}>
                  <div>
                    <b>
                      #{run.id} · {text(run.status)}
                    </b>
                    <small>{dateTime(run.created_at)} · {run.provider || "mock"} · {run.model}</small>
                  </div>
                  <span>{run.total_count} 总数 / {run.success_count} 成功 / {run.failed_count} 失败 · {run.request_count || 0} 请求 / {run.total_tokens || 0} tokens</span>
                  <button className="table-edit" onClick={() => open(run)}>
                    查看详情
                  </button>
                </article>
              ))
            ) : (
              <div className="keyword-empty-state">
                <History size={25} />
                <p>尚无分析运行记录。</p>
              </div>
            )}
          </section>
          {detail && (
            <section className="keyword-run-detail">
              <h3>任务 #{detail.run.id} 详情</h3>
              <dl>
                <div>
                  <dt>状态</dt>
                  <dd>{detail.run.status}</dd>
                </div>
                <div>
                  <dt>分类 / Prompt</dt>
                  <dd>
                    {detail.run.taxonomy_version} · {detail.run.prompt_version}
                  </dd>
                </div>
                <div>
                  <dt>开始 / 完成</dt>
                  <dd>
                    {dateTime(detail.run.started_at)} /{" "}
                    {dateTime(detail.run.completed_at)}
                  </dd>
                </div>
                <div>
                  <dt>错误信息</dt>
                  <dd>{detail.run.error_message || "—"}</dd>
                </div>
                <div>
                  <dt>来源 / 用量</dt>
                  <dd>{detail.run.provider || "mock"} · {detail.run.model} · {detail.run.request_count || 0} 请求 / {detail.run.total_tokens || 0} tokens</dd>
                </div>
              </dl>
              <h4>输入范围</h4>
              <p>{detail.run.input_snapshot?.keywordIds?.join(", ") || "—"}</p>
              <h4>本次保存的建议</h4>
              <p>
                {loading
                  ? "加载中…"
                  : `${detail.classifications?.length || 0} 条`}
              </p>
            </section>
          )}
        </div>
      </section>
    </div>
  );
}
