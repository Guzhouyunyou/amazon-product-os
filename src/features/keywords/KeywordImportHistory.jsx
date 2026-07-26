import { useEffect, useState } from "react";
import { FileText, X } from "lucide-react";
import { requestJson } from "../../lib/http";
import { dateTime, text } from "./keywordUtils";

function BatchSummary({ batch }) {
  return <dl className="keyword-definition-grid keyword-import-history-summary">
    <div><dt>文件名</dt><dd>{text(batch.original_filename)}</dd></div>
    <div><dt>来源 ASIN / 站点</dt><dd>{text(batch.source_asin)} / {text(batch.marketplace)}</dd></div>
    <div><dt>报告期间</dt><dd>{batch.period_start || "—"} 至 {batch.period_end || "—"}</dd></div>
    <div><dt>状态 / 时间</dt><dd>{text(batch.status)} · {dateTime(batch.completed_at || batch.created_at)}</dd></div>
    <div><dt>总行 / 有效</dt><dd>{batch.total_rows} / {batch.valid_rows}</dd></div>
    <div><dt>新增 / 更新 / 跳过 / 失败</dt><dd>{batch.created_keywords} / {batch.updated_keywords} / {batch.skipped_rows} / {batch.failed_rows}</dd></div>
    <div><dt>市场 / ASIN 快照</dt><dd>{batch.market_snapshots} / {batch.asin_snapshots}</dd></div>
    <div><dt>文件摘要</dt><dd title={batch.file_sha256}>{batch.file_sha256 ? `${batch.file_sha256.slice(0, 16)}…` : "—"}</dd></div>
  </dl>;
}

export default function KeywordImportHistory({ productId, onClose, notify }) {
  const [batches, setBatches] = useState([]); const [selected, setSelected] = useState(null); const [detail, setDetail] = useState(null); const [loading, setLoading] = useState(true);
  useEffect(() => { let alive = true; requestJson(`/api/products/${productId}/keyword-import-batches`).then((result) => { if (alive) { setBatches(result.batches || []); setSelected(result.batches?.[0] || null); } }).catch((error) => notify(error.message)).finally(() => alive && setLoading(false)); return () => { alive = false; }; }, [productId, notify]);
  useEffect(() => { if (!selected) return; let alive = true; setDetail(null); requestJson(`/api/products/${productId}/keyword-import-batches/${selected.id}`).then((result) => alive && setDetail(result)).catch((error) => notify(error.message)); return () => { alive = false; }; }, [productId, selected?.id, notify]);
  return <div className="keyword-overlay" onMouseDown={onClose}><section className="keyword-history-dialog keyword-import-history" onMouseDown={(event) => event.stopPropagation()}><header><div><p>卖家精灵数据审计</p><h2>Excel 导入历史</h2></div><button className="icon-button" onClick={onClose}><X size={18} /></button></header><div className="keyword-history-body"><div className="keyword-run-list">{loading ? <p className="keyword-empty-state">正在读取导入历史…</p> : batches.length ? batches.map((batch) => <button key={batch.id} className={selected?.id === batch.id ? "active" : ""} onClick={() => setSelected(batch)}><span><b>{batch.original_filename || `批次 #${batch.id}`}</b><small>{batch.source_asin || "未识别 ASIN"} · {batch.marketplace || "—"} · {batch.period_end || "—"}</small></span><strong>{batch.status}</strong><small>#{batch.id}</small></button>) : <p className="keyword-empty-state"><FileText size={24} />暂无卖家精灵导入记录。</p>}</div><div className="keyword-run-detail">{detail ? <><h3>批次 #{detail.batch.id}</h3><BatchSummary batch={detail.batch} />{detail.batch.error_message ? <p className="keyword-import-errors">批次错误：{detail.batch.error_message}</p> : null}<h4>错误与警告明细</h4>{detail.rows.filter((row) => row.error_message || row.warnings?.length).length ? <ul className="keyword-import-error-list">{detail.rows.filter((row) => row.error_message || row.warnings?.length).map((row) => <li key={row.row_number}>第 {row.row_number} 行 · {row.raw_keyword || "空关键词"}<br />{row.error_message || row.warnings.join("；")}</li>)}</ul> : <p>本批次没有行级错误或警告。</p>}</> : <p>选择一个导入批次查看详情。</p>}</div></div></section></div>;
}
