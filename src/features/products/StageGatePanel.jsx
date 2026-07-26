import { Check, ChevronRight, Edit3, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";

const stages = ["选品中", "已立项", "开发中", "待上架", "销售中"];

export default function StageGatePanel({ product, gates, onEdit, onComplete, onReset, onTransition, onRollback }) {
  const [viewStage, setViewStage] = useState(product.stage);
  const visible = useMemo(() => gates.filter((gate) => gate.stage === viewStage), [gates, viewStage]);
  const completed = visible.filter((gate) => gate.status === "已完成").length;
  const currentIndex = stages.indexOf(product.stage);
  return (
    <section className="detail-page stage-gate-page">
      <header className="detail-header"><div><p>阶段准入与责任清单</p><h2>阶段关卡</h2><span>供应商、样品、成本、首批库存、广告和经营数据以领星为执行依据；本系统允许凭证说明后人工确认。</span></div><div className="split-actions"><select value={viewStage} onChange={(event) => setViewStage(event.target.value)} aria-label="查看阶段">{stages.map((stage) => <option key={stage}>{stage}{stage === product.stage ? "（当前）" : ""}</option>)}</select>{currentIndex > 0 && <button className="secondary" onClick={() => onRollback(stages[currentIndex - 1])}><RotateCcw size={15}/>回退至{stages[currentIndex - 1]}</button>}{currentIndex < stages.length - 1 && <button className="primary" onClick={() => onTransition(stages[currentIndex + 1])}>进入{stages[currentIndex + 1]} <ChevronRight size={15}/></button>}</div></header>
      <div className="gate-progress"><div><span>{viewStage} 完成进度</span><strong>{completed}/{visible.length}</strong></div><div><i style={{ width: `${visible.length ? completed / visible.length * 100 : 0}%` }}/></div><small>系统自动判断仅作兼容提示，人工确认状态优先保留。</small></div>
      <div className="gate-checklist">{visible.length ? visible.map((gate) => <article key={gate.id} className={gate.status === "已完成" ? "done" : ""}>
        <button className="gate-check" onClick={() => gate.status === "已完成" ? onReset(gate) : onComplete(gate)} title={gate.status === "已完成" ? "改为待完成" : "快速确认完成"}>{gate.status === "已完成" && <Check size={15}/>}</button>
        <div className="gate-copy"><div><b>{gate.title}</b><span>{gate.required ? "必填" : "可选"} · {gate.owner || "未分配"} · {gate.status}</span></div><p><strong>执行内容：</strong>{gate.task_detail || "待补充"}</p><p><strong>通过标准：</strong>{gate.pass_criteria || "待补充"}</p><p className="gate-evidence"><strong>凭证说明：</strong>{gate.evidence_note || "尚未记录；人工确认时建议补充领星批次、文件或复核结论。"}</p></div>
        <button className="table-edit" onClick={() => onEdit(gate)}><Edit3 size={14}/>编辑</button>
      </article>) : <p className="empty-copy">该阶段暂无关卡，点击同步或新增自定义关卡后查看。</p>}</div>
    </section>
  );
}
