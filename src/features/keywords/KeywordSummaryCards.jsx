const cards = [
  ["total", "关键词总数"], ["unclassified", "未分析"], ["pending", "待审核"], ["accepted", "已接受"],
  ["modified", "人工修改"], ["rejected", "已驳回"], ["low", "低置信度"], ["negative", "否定候选"],
];

export default function KeywordSummaryCards({ metrics, onSelect }) {
  return <div className="keyword-summary-grid">{cards.map(([key, label]) => <button key={key} className="keyword-summary-card" onClick={() => onSelect(key)}><span>{label}</span><b>{metrics[key]}</b></button>)}</div>;
}
