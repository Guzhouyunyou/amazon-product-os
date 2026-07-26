import { ChevronRight, Plus, Search, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";

export default function ProductProjects({ products, onOpen, onCreate, onDelete }) {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("");
  const [owner, setOwner] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(true);
  const owners = [...new Set(products.map((product) => product.owner).filter(Boolean))];
  const stages = [...new Set(products.map((product) => product.stage).filter(Boolean))];
  const visible = useMemo(() => products.filter((product) =>
    (!query || `${product.name}${product.code}${product.brand}${product.category}${product.lingxing_spu}${product.primary_sku}`.toLowerCase().includes(query.toLowerCase()))
    && (!stage || product.stage === stage) && (!owner || product.owner === owner)
  ), [products, query, stage, owner]);
  return (
    <section className="module-page">
      <header className="module-header"><div><p>Research & Decision Portfolio</p><h1>产品项目</h1><span>按父体项目管理研究、关卡、分析与复盘；SKU 经营执行由领星维护。</span></div><button className="primary" onClick={onCreate}><Plus size={18}/>新建产品项目</button></header>
      <div className="module-tabs"><button className="active">全部项目</button><button onClick={() => setFiltersOpen((value) => !value)}><SlidersHorizontal size={15}/>{filtersOpen ? "收起筛选" : "筛选"}</button></div>
      {filtersOpen && <div className="product-filters"><label><Search size={16}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索产品、编号、SPU 或主 SKU"/></label><select value={stage} onChange={(event) => setStage(event.target.value)}><option value="">全部阶段</option>{stages.map((item) => <option key={item}>{item}</option>)}</select><select value={owner} onChange={(event) => setOwner(event.target.value)}><option value="">全部负责人</option>{owners.map((item) => <option key={item}>{item}</option>)}</select><span>共 {visible.length} 个项目</span></div>}
      <div className="product-table project-table">
        <div className="product-table-head"><span>产品项目</span><span>阶段 / 负责人</span><span>领星关联</span><span>风险</span><span>下一步动作</span><span>操作</span></div>
        {visible.map((product) => <div className="product-row" key={product.id}>
          <span className="product-cell"><img src={product.image_url || "/assets/lumbar-support.png"} alt={product.name}/><b>{product.name}<small>{product.code} · {product.brand || "未设置品牌"} · {product.category}</small></b></span>
          <span><em className="stage">{product.stage}</em><small>{product.owner || "未分配"}</small></span>
          <span><b>{product.lingxing_spu || product.primary_sku || "未关联"}</b><small>{product.external_sync_at ? `同步 ${String(product.external_sync_at).slice(0, 16)}` : "尚未同步"}</small></span>
          <span>{product.risk_status || "正常"}</span>
          <span className="next-action-cell">{product.next_action || "待安排"}</span>
          <span className="table-actions"><button onClick={() => onOpen(product.id)}>进入项目 <ChevronRight size={14}/></button><button className="table-delete" onClick={() => onDelete(product)}>删除</button></span>
        </div>)}
        {!visible.length && <div className="product-no-result">没有符合当前筛选条件的产品项目。</div>}
      </div>
    </section>
  );
}
