import { Copy, Edit3, ExternalLink, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { requestJson } from "../../lib/http";

export default function ListingAnalysisPanel({ product, onCreate, onEdit, notify }) {
  const [data, setData] = useState({ listings: [], checks: [] });
  const load = async () => {
    try { setData(await requestJson(`/api/products/${product.id}/listing-analysis`)); }
    catch (error) { notify(error.message); }
  };
  useEffect(() => { load(); }, [product.id]);
  const duplicate = (listing) => onCreate({ ...listing, id: undefined, copy_version: `${listing.copy_version || "V1"} Copy`, adoption_status: "draft", review_note: "" });
  return (
    <section className="detail-page">
      <header className="detail-header"><div><p>文案版本与本地规则检查</p><h2>Listing 分析</h2><span>本系统记录建议、版本与采用状态，不模拟 Seller Central 上线，也不维护真实售价。</span></div><button className="primary" onClick={() => onCreate()}><Plus size={17}/>新增版本</button></header>
      <div className="listing-check-grid"><article><span>版本数量</span><strong>{data.listings.length}</strong><small>来源与同步时间均保留</small></article><article><span>规则问题</span><strong>{data.checks.length}</strong><small>空字段、重复词、埋词与否定词</small></article><article><span>采用版本</span><strong>{data.listings.find((item) => item.adoption_status === "adopted")?.copy_version || "未确定"}</strong><small>采用状态仅代表内部决策</small></article></div>
      <section className="panel-card"><div className="panel-title"><div><h2>规则检查</h2><span>本地确定性检查，不调用 AI</span></div></div><div className="rule-check-list">{data.checks.length ? data.checks.map((issue) => <p key={issue.key} className={issue.level}><b>{issue.level === "high" ? "需处理" : "建议关注"}</b>{issue.message}</p>) : <p className="ok-message">当前版本未发现基础规则问题。</p>}</div></section>
      <div className="listing-version-list">{data.listings.map((listing) => <article key={listing.id}><header><div><span>{listing.copy_version || "未命名版本"}</span><b>{listing.adoption_status || "draft"}</b></div><small>{listing.source_system || "manual"} · {listing.synced_at || listing.created_at}</small></header><h3>{listing.title || "标题为空"}</h3><p>{listing.bullets || "五点描述为空"}</p><footer><span>标题 {String(listing.title || "").length} 字符 · 五点 {String(listing.bullets || "").length} 字符 · Search Terms {String(listing.search_terms || "").length} 字符</span><div>{listing.external_url && <a className="table-edit" href={listing.external_url} target="_blank" rel="noreferrer"><ExternalLink size={13}/>来源</a>}<button className="table-edit" onClick={() => duplicate(listing)}><Copy size={13}/>复制版本</button><button className="table-edit" onClick={() => onEdit(listing)}><Edit3 size={13}/>编辑</button></div></footer></article>)}</div>
    </section>
  );
}
