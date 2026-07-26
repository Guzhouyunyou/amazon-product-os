import { ArrowRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { requestJson } from "../../lib/http";

export default function AnalysisCenter({ onOpenProduct, notify }) {
  const [rows, setRows] = useState([]);
  const load = async () => {
    try { setRows((await requestJson("/api/analysis-center")).products); }
    catch (error) { notify(error.message); }
  };
  useEffect(() => { load(); }, []);
  return (
    <section className="module-page">
      <header className="module-header"><div><p>Cross-product Analysis</p><h1>分析中心</h1><span>按产品聚合关键词、Listing、经营快照和选品研究的最新状态。</span></div><button className="secondary" onClick={load}><RefreshCw size={16}/>刷新</button></header>
      <div className="analysis-grid">{rows.map((row) => <article key={row.product.id}><header><div><span>{row.product.stage}</span><h2>{row.product.name}</h2><small>{row.product.code} · {row.product.owner}</small></div><b className={row.riskCount ? "risk-count" : ""}>{row.riskCount} 项风险</b></header><div className="analysis-metrics"><p><span>关键词</span><strong>{row.keywordSummary.total}</strong><small>待审核 {row.keywordSummary.pendingReview}</small></p><p><span>Listing</span><strong>{row.listingSummary.total}</strong><small>问题 {row.listingSummary.issueCount}</small></p><p><span>经营快照</span><strong>{row.operations.freshness.status}</strong><small>{row.operations.latest?.period_end || "未导入"}</small></p><p><span>选品/改品</span><strong>{row.selectionCount}</strong><small>研究项目</small></p></div><footer><span>最近更新 {String(row.updatedAt || "未记录").slice(0, 16)}</span><button className="table-edit" onClick={() => onOpenProduct(row.product.id)}>进入分析 <ArrowRight size={13}/></button></footer></article>)}</div>
      {!rows.length && <p className="empty-copy">暂无可分析产品。</p>}
    </section>
  );
}
