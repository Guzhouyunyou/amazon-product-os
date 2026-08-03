import { useState } from "react";
import { FileSpreadsheet, Upload, X } from "lucide-react";
import { requestFormData } from "../../lib/http";

function shortHash(value) { return value ? `${value.slice(0, 12)}…` : "—"; }
function percent(value) { return value === null || value === undefined ? "—" : `${(Number(value) * 100).toFixed(2)}%`; }

export default function SellerSpriteImportModal({ productId, onClose, onImported, notify }) {
  const [file, setFile] = useState(null); const [preview, setPreview] = useState(null); const [context, setContext] = useState(null); const [mode, setMode] = useState("update"); const [force, setForce] = useState(false); const [loading, setLoading] = useState(false); const [result, setResult] = useState(null); const [duplicate, setDuplicate] = useState(null);
  const selectFile = async (nextFile) => {
    if (!nextFile) return;
    setLoading(true); setFile(nextFile); setPreview(null); setResult(null); setDuplicate(null);
    try {
      const form = new FormData(); form.set("file", nextFile);
      const next = await requestFormData(`/api/products/${productId}/keywords/import/seller-sprite/preview`, { body: form });
      setPreview(next); setContext({ marketplace: next.detected.marketplace || "", sourceAsin: next.detected.sourceAsin || "", periodType: next.detected.periodType || "rolling_30d", periodStart: next.detected.periodStart || "", periodEnd: next.detected.periodEnd || "" });
    } catch (error) { notify(error.message); setFile(null); } finally { setLoading(false); }
  };
  const submit = async () => {
    if (!file || !context) return;
    setLoading(true);
    try {
      const form = new FormData(); form.set("file", file);
      Object.entries({ ...context, mode, force }).forEach(([key, value]) => form.set(key, String(value)));
      const next = await requestFormData(`/api/products/${productId}/keywords/import/seller-sprite`, { body: form });
      setResult(next); await onImported();
    } catch (error) { if (error.details?.existingBatch) { setDuplicate(error.details.existingBatch); setForce(true); } notify(error.message); } finally { setLoading(false); }
  };
  return <div className="keyword-overlay" onMouseDown={onClose}><section className="keyword-import-modal" onMouseDown={(event) => event.stopPropagation()}><header><div><p>卖家精灵 Reverse ASIN</p><h2>导入关键词市场与竞品数据</h2></div><button className="icon-button" onClick={onClose}><X size={18} /></button></header><div className="keyword-import-body"><label className="keyword-file-picker"><FileSpreadsheet size={24} /><b>{file ? "重新选择 Excel 文件" : "选择 Reverse ASIN Excel 文件"}</b><small>支持 .xlsx / .xlsm，最大 10 MB；不会执行宏或公式。</small><input type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => selectFile(event.target.files?.[0])} /></label>{preview && context ? <><section className="keyword-import-summary"><span>来源 卖家精灵</span><span>工作表 {preview.selectedSheet}</span><span>SHA {shortHash(preview.fileSha256)}</span><span>总行数 {preview.totalRows}</span><span>有效 {preview.validRows}</span><span>错误 {preview.failedRows}</span><span>文件内重复 {preview.fileDuplicates}</span><span>已存在词 {preview.existingKeywords}</span></section>{duplicate && <p className="keyword-import-errors">检测到重复文件：批次 #{duplicate.id}（{duplicate.createdAt || "—"}）。已自动勾选“允许重新导入”，请确认后继续。</p>}<section className="keyword-mapping-grid"><h3>报告上下文</h3><label>来源 ASIN<input value={context.sourceAsin} onChange={(event) => setContext({ ...context, sourceAsin: event.target.value.toUpperCase() })} /></label><label>站点<input value={context.marketplace} onChange={(event) => setContext({ ...context, marketplace: event.target.value })} /></label><label>报告类型<input value={context.periodType} onChange={(event) => setContext({ ...context, periodType: event.target.value })} /></label><label>开始日期<input type="date" value={context.periodStart} onChange={(event) => setContext({ ...context, periodStart: event.target.value })} /></label><label>结束日期<input type="date" value={context.periodEnd} onChange={(event) => setContext({ ...context, periodEnd: event.target.value })} /></label></section><section className="keyword-import-preview"><div><h3>解析预览</h3><select value={mode} onChange={(event) => setMode(event.target.value)}><option value="update">同期间以非空数据更新快照</option><option value="add">同期间快照跳过</option></select></div><table><thead><tr><th>关键词</th><th>源翻译</th><th>流量占比</th><th>自然 / 广告排名</th><th>月搜索量</th><th>购买率</th><th>PPC</th></tr></thead><tbody>{preview.sampleRows.map((row) => <tr key={row.rowNumber}><td>{row.keyword || "—"}</td><td>{row.sourceTranslationZh || "—"}</td><td>{percent(row.trafficShare)}</td><td>{row.organicRank ?? (row.organicRankStatus === "not_ranked_top_3_pages" ? ">3页" : "—")} / {row.adRank ?? (row.adRankStatus === "not_ranked_top_3_pages" ? ">3页" : "—")}</td><td>{row.monthlySearchVolume ?? "—"}</td><td>{percent(row.searchToPurchaseRate)}</td><td>{row.ppcPhraseBid === null || row.ppcPhraseBid === undefined ? "—" : `$${Number(row.ppcPhraseBid).toFixed(2)}`}</td></tr>)}</tbody></table><label><input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />允许重新导入相同文件（保留新的批次审计）</label><small>市场和 ASIN 快照可更新；既有关键词的人工审核结论与 AI 中文释义不会被覆盖。</small></section></> : null}</div><footer><button className="secondary" onClick={onClose}>关闭</button><button className="primary" disabled={!preview || loading} onClick={submit}><Upload size={16} />{loading ? "处理中…" : "确认导入"}</button></footer>{result && <div className="keyword-import-result">批次 #{result.batchId} · 新增关键词 {result.createdKeywords} · 已有关键词 {result.updatedKeywords} · 市场快照 {result.marketSnapshots} · ASIN快照 {result.asinSnapshots} · 跳过 {result.skippedRows} · 失败 {result.failedRows}</div>}</section></div>;
}
