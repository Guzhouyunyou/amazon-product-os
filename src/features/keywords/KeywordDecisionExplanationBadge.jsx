import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { humanizeDecisionText } from "./keywordUtils";

const typeLabel = (type) => ({ priority: "重点词", negative: "否定候选", conflict_review: "冲突待审" }[type] || "决策解释");
const negativeMatchLabel = (value) => ({ exact: "建议精准否定", phrase: "建议词组否定", observe: "建议观察", do_not_negative: "暂不否定" }[value] || "待人工确认");
const riskLabel = (value) => ({ low: "低", medium: "中", high: "高" }[value] || "—");

function valueOrDash(value) {
  return typeof value === "string" && value.trim() ? humanizeDecisionText(value.trim()) : "—";
}

function popoverTitle(row) {
  const explanation = row.decision_explanation;
  if (row.decision_explanation_type === "priority") {
    return `重点词 · 最终优先级 ${row.final_research_priority_score ?? row.research_priority_score ?? "—"}`;
  }
  if (row.decision_explanation_type === "negative") {
    return `否定候选 · ${negativeMatchLabel(explanation?.negative_match_recommendation)}`;
  }
  return "冲突待审 · 需要人工确认";
}

function ExplanationPopover({ row, anchorRect, onClose, onOpenDrawer, onKeepOpen, onRequestClose }) {
  const explanation = row.decision_explanation;
  const type = row.decision_explanation_type;
  if (!anchorRect) return null;
  const left = Math.min(Math.max(anchorRect.left, 12), window.innerWidth - 348);
  const top = Math.max(anchorRect.top - 8, 12);
  const sections = type === "negative"
    ? [
        ["否定原因", valueOrDash(explanation.semantic_reason || explanation.summary)],
        ["误伤风险", riskLabel(explanation.false_negative_risk)],
        ["注意事项", valueOrDash(explanation.risk_note)],
        ["推荐动作", valueOrDash(explanation.recommended_action)],
      ]
    : [
        ["决策摘要", valueOrDash(explanation.summary)],
        ["入选原因", valueOrDash(explanation.semantic_reason)],
        ["市场证据", valueOrDash([explanation.market_reason, explanation.competitor_reason].filter(Boolean).join(" "))],
        ["主要风险", valueOrDash(explanation.risk_note)],
        ["推荐动作", valueOrDash(explanation.recommended_action)],
      ];

  return createPortal(
    <section
      className="keyword-decision-popover"
      aria-label={`${typeLabel(type)}决策摘要`}
      style={{ left, top }}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onRequestClose}
    >
      <header>
        <b>{popoverTitle(row)}</b>
        {explanation.is_stale && <span>解释已过期</span>}
      </header>
      <dl>
        {sections.map(([label, content]) => <div key={label}><dt>{label}</dt><dd>{content}</dd></div>)}
      </dl>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
          onOpenDrawer();
        }}
      >
        查看完整分析
      </button>
    </section>,
    document.body,
  );
}

export default function KeywordDecisionExplanationBadge({ row, onOpenDrawer }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [anchorRect, setAnchorRect] = useState(null);
  const anchorRef = useRef(null);
  const closeTimer = useRef(null);
  const pinnedRef = useRef(false);
  const explanation = row.decision_explanation;
  const label = row.decision_explanation_type ? typeLabel(row.decision_explanation_type) : "无需解释";
  const close = () => { window.clearTimeout(closeTimer.current); pinnedRef.current = false; setPinned(false); setOpen(false); };
  const updateAnchor = () => {
    if (anchorRef.current) setAnchorRect(anchorRef.current.getBoundingClientRect());
  };
  const show = () => { window.clearTimeout(closeTimer.current); updateAnchor(); setOpen(true); };
  const scheduleClose = () => {
    if (pinnedRef.current) return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };

  useEffect(() => {
    const refresh = () => open && updateAnchor();
    window.addEventListener("resize", refresh);
    window.addEventListener("scroll", refresh, true);
    return () => {
      window.removeEventListener("resize", refresh);
      window.removeEventListener("scroll", refresh, true);
      window.clearTimeout(closeTimer.current);
    };
  }, [open]);

  if (!explanation) return <span className="keyword-decision-empty">{row.decision_explanation_type ? "待生成" : label}</span>;
  return (
    <span className="keyword-decision-badge-wrap" onMouseLeave={scheduleClose}>
      <button
        ref={anchorRef}
        type="button"
        className={`keyword-decision-badge ${row.decision_explanation_type}${explanation.is_stale ? " stale" : ""}`}
        onMouseEnter={() => { pinnedRef.current = false; setPinned(false); show(); }}
        onFocus={show}
        onBlur={scheduleClose}
        onClick={(event) => {
          event.stopPropagation();
          if (window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) {
            if (open && pinned) close();
            else { pinnedRef.current = true; setPinned(true); show(); }
          } else {
            onOpenDrawer();
          }
        }}
        aria-expanded={open}
        aria-label={`${label}，查看决策摘要`}
      >
        {explanation.is_stale ? "解释已过期" : label}
      </button>
      <small>{explanation.is_stale ? "建议更新" : "查看摘要"}</small>
      {open && <ExplanationPopover row={row} anchorRect={anchorRect} onClose={close} onOpenDrawer={onOpenDrawer} onKeepOpen={() => window.clearTimeout(closeTimer.current)} onRequestClose={scheduleClose} />}
    </span>
  );
}
