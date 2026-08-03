import { FilterX, Search, SlidersHorizontal } from "lucide-react";
import { PRIMARY_CATEGORY_LABELS, REVIEW_LABELS } from "./keywordConstants";

const optionRows = (items) => Object.entries(items).map(([value, label]) => <option key={value} value={value}>{label}</option>);
const savedViews = [
  ["待审核", { review: "pending_review" }],
  ["重点词", { explanation: "priority" }],
  ["否定词", { negative: ["candidate", "strong"] }],
  ["高流量低相关", { tier: "S", primary: "irrelevant" }],
  ["无市场数据", { marketData: "no" }],
];

export default function KeywordFilterBar({ filters, sort, rows, total, filteredCount, initialFilters, onChange, onSortChange, onClear, onQuickSelection }) {
  const applyView = (label, changes) => {
    window.localStorage.setItem("keyword-workbench-view", label);
    onChange({ ...initialFilters, ...changes }, true);
  };
  const update = (key, value) => onChange({ ...filters, [key]: value }, true);
  const adOptions = [...new Set(rows.map((row) => row.ad_status).filter(Boolean))];
  return (
    <section className="keyword-filter-area">
      <div className="keyword-saved-views" aria-label="关键词本地视图">
        <span>本地视图</span>
        {savedViews.map(([label, changes]) => <button key={label} className="table-edit" onClick={() => applyView(label, changes)}>{label}</button>)}
      </div>
      <div className="keyword-filter-toolbar keyword-filter-core">
        <label><Search size={16} /><input value={filters.query} onChange={(event) => update("query", event.target.value)} placeholder="搜索关键词" /></label>
        <select value={filters.review} onChange={(event) => update("review", event.target.value)}><option value="">审核状态</option>{optionRows(REVIEW_LABELS)}</select>
        <select value={filters.primary} onChange={(event) => update("primary", event.target.value)}><option value="">主分类</option>{optionRows(PRIMARY_CATEGORY_LABELS)}</select>
        <select value={filters.priority} onChange={(event) => update("priority", event.target.value)}><option value="">最终优先级</option><option value="high">高（≥70）</option><option value="middle">中（40–69）</option><option value="low">低（&lt;40）</option></select>
        <select value={sort} onChange={(event) => onSortChange(event.target.value)}><option value="priority">按研究优先级</option><option value="volume">按搜索量</option><option value="purchase_rate">按搜索购买率</option><option value="market">按市场机会分</option><option value="organic_rank">按自然排名</option><option value="ad_rank">按广告排名</option><option value="confidence">按置信度</option><option value="keyword">按关键词</option></select>
        <details className="keyword-advanced-filter"><summary><SlidersHorizontal size={15} />高级筛选</summary><div>
          <select value={filters.relevance} onChange={(event) => update("relevance", event.target.value)}><option value="">相关性 R</option>{[0,1,2,3,4,5].map((item) => <option key={item} value={item}>R{item}</option>)}</select>
          <select value={filters.intent} onChange={(event) => update("intent", event.target.value)}><option value="">购买意图 I</option>{[1,2,3,4,5].map((item) => <option key={item} value={item}>I{item}</option>)}</select>
          <select value={filters.fit} onChange={(event) => update("fit", event.target.value)}><option value="">产品适配</option><option value="exact">完全适配</option><option value="mostly">大部分适配</option><option value="conditional">条件适配</option><option value="possible">可能适配</option><option value="not_fit">不适配</option></select>
          <select value={filters.role} onChange={(event) => update("role", event.target.value)}><option value="">广告角色</option><option value="core_conversion">核心成交</option><option value="long_tail_conversion">长尾成交</option><option value="traffic_acquisition">流量获取</option><option value="discovery">探索拓词</option><option value="negative_candidate">否定候选</option></select>
          <select value={Array.isArray(filters.negative) ? "" : filters.negative} onChange={(event) => update("negative", event.target.value)}><option value="">否定等级</option><option value="watch">观察</option><option value="candidate">否定候选</option><option value="strong">强否定建议</option></select>
          <select value={filters.tier} onChange={(event) => update("tier", event.target.value)}><option value="">搜索量档位</option>{["S", "A", "B", "C", "D", "unknown"].map((item) => <option key={item}>{item}</option>)}</select>
          <select value={filters.marketData} onChange={(event) => update("marketData", event.target.value)}><option value="">市场数据</option><option value="yes">有市场数据</option><option value="no">无市场数据</option></select>
          <select value={filters.competitorData} onChange={(event) => update("competitorData", event.target.value)}><option value="">竞品验证</option><option value="yes">有竞品数据</option><option value="no">无竞品数据</option></select>
          <select value={filters.ad} onChange={(event) => update("ad", event.target.value)}><option value="">广告状态</option>{adOptions.map((item) => <option key={item}>{item}</option>)}</select>
          <select value={filters.placement} onChange={(event) => update("placement", event.target.value)}><option value="">Listing 布局</option>{[...new Set(rows.map((row) => row.listing_placement).filter(Boolean))].map((item) => <option key={item}>{item}</option>)}</select>
          <select value={filters.confidence} onChange={(event) => update("confidence", event.target.value)}><option value="">AI 置信度</option><option value="high">高（≥90%）</option><option value="middle">中（75–89%）</option><option value="low">低（&lt;75%）</option></select>
          <select value={filters.classified} onChange={(event) => update("classified", event.target.value)}><option value="">分类状态</option><option value="yes">已有当前分类</option><option value="no">未分析</option></select>
          <select value={filters.marketScore} onChange={(event) => update("marketScore", event.target.value)}><option value="">市场机会分</option><option value="available">可计算</option><option value="missing">缺失 / 不足</option></select>
          <select value={filters.purchaseRate} onChange={(event) => update("purchaseRate", event.target.value)}><option value="">搜索购买率</option><option value="has">有购买率</option><option value="missing">缺失购买率</option></select>
          <select value={filters.organicRank} onChange={(event) => update("organicRank", event.target.value)}><option value="">自然排名</option><option value="ranked">已排名</option><option value="not_ranked_top_3_pages">前 3 页无排名</option><option value="missing">缺失</option></select>
          <select value={filters.adRank} onChange={(event) => update("adRank", event.target.value)}><option value="">广告排名</option><option value="ranked">已排名</option><option value="not_ranked_top_3_pages">前 3 页无排名</option><option value="missing">缺失</option></select>
          <select value={filters.explanation} onChange={(event) => update("explanation", event.target.value)}><option value="">决策解释</option><option value="priority">重点词</option><option value="negative">否定词</option><option value="conflict_review">冲突待审</option><option value="has">有二次解释</option><option value="missing">无二次解释</option><option value="stale">解释已过期</option><option value="low">低置信度解释</option></select>
          <select value={filters.freshness} onChange={(event) => update("freshness", event.target.value)}><option value="">数据更新时间</option><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option></select>
        </div></details>
        <select aria-label="关键词快速选择" defaultValue="" onChange={(event) => { onQuickSelection(event.target.value); event.target.value = ""; }}><option value="" disabled>快速选择</option><option value="page">选择当前页</option><option value="filtered">选择当前筛选结果</option><option value="unclassified">选择全部未分类</option><option value="pending">选择待审核</option><option value="low">选择低置信度</option><option value="clear">清除选择</option></select>
        <button className="secondary keyword-clear-filter" onClick={onClear}><FilterX size={15} />清空</button>
        <span>{filteredCount} / {total} 条</span>
      </div>
    </section>
  );
}
