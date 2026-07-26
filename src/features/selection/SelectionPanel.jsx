import { Edit3, Plus } from "lucide-react";

export default function SelectionPanel({ projects = [], onCreate, onEdit }) {
  return (
    <section className="detail-page">
      <header className="detail-header"><div><p>机会、证据与验证边界</p><h2>选品 / 改品</h2><span>竞品与风险、改品机会都归档在具体项目内，避免跨产品形成独立噪声池。</span></div><button className="primary" onClick={onCreate}><Plus size={17}/>新建研究项目</button></header>
      <div className="selection-guides"><article><span>市场与竞品</span><strong>证据、竞品 ASIN</strong></article><article><span>痛点与机会</span><strong>用户痛点、产品机会</strong></article><article><span>方案与风险</span><strong>差异化、专利合规</strong></article><article><span>成本与验证</span><strong>成本上限、验证计划</strong></article></div>
      <div className="project-cards">{projects.length ? projects.map((project) => <article key={project.id}><span className="status-chip">{project.project_type}</span><b>{project.code} · {project.target_category || "待补充类目"}</b><small>{project.stage} · {project.owner} · {project.marketplace}</small><p>{project.product_opportunity || project.conclusion_reason || "尚未补充产品机会与判断依据。"}</p><div><span>{project.conclusion || "待定"} · 目标售价 {project.target_price || "—"} · 成本上限 {project.cost_ceiling || "—"}</span><button className="table-edit" onClick={() => onEdit(project)}><Edit3 size={14}/>编辑项目</button></div></article>) : <div className="data-empty">当前产品暂无选品或改品研究项目。</div>}</div>
    </section>
  );
}
