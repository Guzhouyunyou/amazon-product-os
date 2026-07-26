import { ChevronRight, Edit3, History, Settings2 } from "lucide-react";
import { useState } from "react";
import KeywordContextPanel from "../keywords/KeywordContextPanel";

const line = (value) => Array.isArray(value) && value.length ? value.join("、") : (value || "待补充");

export default function ProductContextPanel({ product, overview, onEditProduct, onRollbackHistory, notify, onRefresh }) {
  const [contextOpen, setContextOpen] = useState(false);
  const context = overview.keywordContext || {
    product_id: product.id, standard_name: "", product_form: "", notes: "", context_version: 0,
    materials: [], colors: [], compatible_objects: [], compatible_specs: [], target_audiences: [],
    use_scenarios: [], core_functions: [], unsupported_functions: [], irrelevant_objects: [], conditional_objects: [],
  };
  const groups = [
    ["基础信息", [["产品编号", product.code], ["产品名称", product.name], ["品牌", product.brand], ["类目", product.category], ["产品定位", product.positioning]]],
    ["研究上下文", [["标准名称", context.standard_name], ["产品形态", context.product_form], ["材质", line(context.materials)], ["颜色", line(context.colors)], ["适配对象 / 规格", `${line(context.compatible_objects)} / ${line(context.compatible_specs)}`]]],
    ["人群与场景", [["目标人群", line(context.target_audiences)], ["使用场景", line(context.use_scenarios)], ["核心功能", line(context.core_functions)], ["不支持功能", line(context.unsupported_functions)], ["风险边界", `${line(context.irrelevant_objects)} / ${line(context.conditional_objects)}`]]],
    ["项目目标", [["目标售价", product.target_price ? `${product.target_price}` : "待补充"], ["目标毛利率", product.target_margin ? `${product.target_margin}%` : "待补充"], ["负责人", product.owner], ["风险状态", product.risk_status], ["下一步动作", product.next_action]]],
    ["领星关联", [["领星产品 ID", product.lingxing_product_id || "未关联"], ["领星 SPU", product.lingxing_spu || "未关联"], ["父 ASIN", product.parent_asin || "未关联"], ["主 SKU", product.primary_sku || "未关联"], ["最近同步", product.external_sync_at || "尚未同步"]]],
  ];
  return (
    <section className="detail-page product-context-page">
      <header className="detail-header"><div><p>项目事实与分析边界</p><h2>产品上下文</h2><span>本页维护研究与决策上下文；SKU、库存、成本和订单等执行数据以领星为准。</span></div><div className="split-actions"><button className="secondary" onClick={() => setContextOpen(true)}><Settings2 size={16}/>关键词上下文</button><button className="primary" onClick={onEditProduct}><Edit3 size={16}/>编辑产品</button></div></header>
      <div className="context-group-grid">{groups.map(([title, items]) => <article className="profile-group" key={title}><h3>{title}</h3>{items.map(([label, value]) => <div key={label}><span>{label}</span><strong title={String(value || "")}>{value || "待补充"}</strong></div>)}</article>)}</div>
      <section className="history-panel"><div className="panel-title"><div><h2><History size={16}/> 编辑历史</h2><span>最近 {Math.min(overview.history?.length || 0, 20)} 条</span></div></div>
        <div className="history-list">{overview.history?.length ? overview.history.slice(0, 20).map((item) => <article key={item.id}><div className="history-mark"/><div><b>{item.field_group} · {item.field_label}</b><p><span>{item.before_value || "未设置"}</span><ChevronRight size={14}/><strong>{item.after_value || "已清空"}</strong></p></div><small>{item.editor} · {String(item.created_at).slice(0, 16)}</small>{item.field_key !== "profile" && <button className="detail rollback" onClick={() => onRollbackHistory(item.id)}>回滚</button>}</article>) : <p className="empty-copy">暂无编辑历史。</p>}</div>
      </section>
      {contextOpen && <KeywordContextPanel productId={product.id} context={context} onClose={() => setContextOpen(false)} onSaved={() => onRefresh()} notify={notify}/>}
    </section>
  );
}
