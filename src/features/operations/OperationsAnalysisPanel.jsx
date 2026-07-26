import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { requestJson } from "../../lib/http";
import DataTable from "../../components/DataTable";

const number = (value) => value === null || value === undefined ? "—" : Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 2 });

export default function OperationsAnalysisPanel({ product, notify }) {
  const [data, setData] = useState(null);
  const load = async () => {
    try { setData(await requestJson(`/api/products/${product.id}/operations-analysis?period=30d&limit=24`)); }
    catch (error) { notify(error.message); }
  };
  useEffect(() => { load(); }, [product.id]);
  if (!data) return <section className="detail-page"><p className="empty-copy">正在读取经营快照…</p></section>;
  if (!data.latest) return <section className="detail-page"><header className="detail-header"><div><p>领星只读快照</p><h2>经营分析</h2><span>销售、广告、利润与库存只通过外部快照进入本系统。</span></div><button className="secondary" onClick={load}><RefreshCw size={15}/>刷新</button></header><div className="operations-empty"><AlertTriangle size={22}/><b>尚未导入领星经营快照。导入后可查看销售、广告、利润和库存分析。</b><span>请前往“数据接入”导入领星经营报告 CSV。</span></div></section>;
  const latest = data.latest;
  const cards = [
    ["销量", number(latest.units), `${latest.period_start} 至 ${latest.period_end}`],
    ["销售额", `${latest.currency} ${number(latest.revenue)}`, `利润 ${latest.currency} ${number(latest.profit)}`],
    ["利润率", `${number(latest.profit_margin)}%`, `广告花费 ${latest.currency} ${number(latest.ad_spend)}`],
    ["ACoS / TACoS", `${number(latest.acos)}% / ${number(latest.tacos)}%`, `CVR ${number(latest.cvr)}%`],
    ["可售库存", number(latest.available_inventory), `覆盖 ${number(latest.stock_days)} 天`],
  ];
  return (
    <section className="detail-page">
      <header className="detail-header"><div><p>领星只读快照</p><h2>经营分析</h2><span>来源：领星 · 批次 #{latest.batch_id || "—"} · 同步 {latest.created_at} · 新鲜度 {data.freshness.status}</span></div><button className="secondary" onClick={load}><RefreshCw size={15}/>刷新</button></header>
      <div className="operations-card-grid">{cards.map(([label, value, note]) => <article key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>)}</div>
      {data.alerts.length > 0 && <div className="operations-alerts">{data.alerts.map((alert) => <p key={alert.key}><AlertTriangle size={14}/>{alert.message}</p>)}</div>}
      <section className="panel-card"><div className="panel-title"><div><h2>历史快照</h2><span>不同币种分行存储，不跨币种合并</span></div></div><DataTable rows={data.history} columns={["period_start", "period_end", "marketplace", "store", "currency", "units", "revenue", "profit", "profit_margin", "acos", "stock_days"]} labels={["开始", "结束", "站点", "店铺", "币种", "销量", "销售额", "利润", "利润率", "ACoS", "库存天数"]}/></section>
    </section>
  );
}
