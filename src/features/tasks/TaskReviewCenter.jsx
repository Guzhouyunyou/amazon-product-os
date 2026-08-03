import { Edit3, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const today = () => new Date().toISOString().slice(0, 10);

export default function TaskReviewCenter({ tasks, decisions, products, members, currentMember, productId, initialScope, onScopeChange, onCreateTask, onCreateDecision, onEditTask, onEditDecision }) {
  const [scope, setScope] = useState(productId ? "全部任务" : initialScope || "待我处理");
  const [query, setQuery] = useState("");
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState("");
  const [selectedProduct, setSelectedProduct] = useState(productId ? String(productId) : "");
  const currentMemberName = currentMember?.member?.name || "";
  useEffect(() => { if (initialScope) setScope(initialScope); }, [initialScope]);
  const selectScope = (nextScope) => { setScope(nextScope); onScopeChange?.(nextScope); };
  const visibleTasks = useMemo(() => tasks.filter((task) => {
    const overdue = task.due_date && task.due_date < today() && !["已完成", "已取消"].includes(task.status);
    return (!selectedProduct || String(task.product_id) === selectedProduct)
      && (!query || `${task.title}${task.detail}${task.task_type}`.toLowerCase().includes(query.toLowerCase()))
      && (!owner || task.assignee === owner) && (!status || task.status === status)
      && (scope !== "待我处理" || Boolean(currentMemberName) && task.assignee === currentMemberName)
      && (scope !== "已逾期" || overdue);
  }), [tasks, selectedProduct, query, owner, status, scope, currentMemberName]);
  const visibleDecisions = decisions.filter((decision) => (!selectedProduct || String(decision.product_id) === selectedProduct)
    && (scope !== "待复盘" || (decision.review_date && decision.review_date <= today() && !decision.review_result)));
  const productName = (id) => products.find((item) => item.id === id)?.name || `产品 #${id}`;
  return (
    <section className={productId ? "detail-page" : "module-page"}>
      <header className={productId ? "detail-header" : "module-header"}><div><p>责任、证据与结果</p><h1>{productId ? "任务与决策" : "任务与复盘"}</h1><span>将研究动作、阶段任务、决策证据和复盘结果留在产品上下文中。</span></div><div className="split-actions"><button className="secondary" onClick={onCreateDecision}>记录决策</button><button className="primary" onClick={onCreateTask}><Plus size={17}/>新建任务</button></div></header>
      <div className="module-tabs task-scope-tabs">{["待我处理", "待复盘", "已逾期", "全部任务"].map((item) => <button key={item} className={scope === item ? "active" : ""} onClick={() => selectScope(item)}>{item}</button>)}</div>
      <div className="task-filter-bar"><label><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索任务"/></label>{!productId && <select value={selectedProduct} onChange={(event) => setSelectedProduct(event.target.value)}><option value="">全部产品</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select>}<select value={owner} onChange={(event) => setOwner(event.target.value)}><option value="">全部负责人</option>{members.filter((item) => item.status === "启用").map((item) => <option key={item.id}>{item.name}</option>)}</select><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">全部状态</option>{["待处理", "进行中", "已完成", "已取消"].map((item) => <option key={item}>{item}</option>)}</select><span>{visibleTasks.length} 项任务</span></div>
      {scope === "待我处理" && !currentMemberName && <p className="empty-copy">请先在系统设置中选择“当前工作成员”，再查看待我处理。</p>}
      {scope !== "待复盘" && <div className="task-review-list">{visibleTasks.length ? visibleTasks.map((task) => <article key={task.id}><span className={`task-tag ${task.priority === "高" ? "high" : ""}`}>{task.status}</span><div><b>{task.title}</b><small>{productName(task.product_id)} · {task.task_type} · {task.assignee || "未分配"} · 截止 {task.due_date || "未设置"}</small><p>{task.detail || "暂无任务说明"}</p></div><button className="table-edit" onClick={() => onEditTask(task)}><Edit3 size={13}/>编辑</button></article>) : <p className="empty-copy">当前筛选下没有任务。</p>}</div>}
      {(scope === "待复盘" || scope === "全部任务") && <section className="decision-review-section"><div className="panel-title"><div><h2>决策与复盘</h2><span>{visibleDecisions.length} 条记录</span></div></div><div className="decision-list">{visibleDecisions.length ? visibleDecisions.map((decision) => <article key={decision.id}><span>{decision.decision_type || "经营"}</span><b>{decision.title}<small>{productName(decision.product_id)} · {decision.owner} · 复盘 {decision.review_date || "未设置"}</small></b><button className="table-edit" onClick={() => onEditDecision(decision)}><Edit3 size={13}/>编辑</button></article>) : <p className="empty-copy">暂无待复盘决策。</p>}</div></section>}
    </section>
  );
}
