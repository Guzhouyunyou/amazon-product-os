import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  ChevronDown,
  Download,
  FileUp,
  FilterX,
  History,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { requestJson } from "../../lib/http";
import {
  AD_ROLE_LABELS,
  NEGATIVE_LABELS,
  PRIMARY_CATEGORY_LABELS,
  PRODUCT_FIT_LABELS,
  REVIEW_LABELS,
} from "./keywordConstants";
import { confidence, downloadCsv, number, percent, rank, rankSortValue, text } from "./keywordUtils";
import KeywordAnalyzeDialog from "./KeywordAnalyzeDialog";
import KeywordContextPanel from "./KeywordContextPanel";
import KeywordImportModal from "./KeywordImportModal";
import KeywordImportSourceModal from "./KeywordImportSourceModal";
import KeywordReviewDrawer from "./KeywordReviewDrawer";
import KeywordRunHistory from "./KeywordRunHistory";
import SellerSpriteImportModal from "./SellerSpriteImportModal";
import KeywordImportHistory from "./KeywordImportHistory";
import DecisionExplanationDialog from "./DecisionExplanationDialog";
import KeywordDecisionExplanationBadge from "./KeywordDecisionExplanationBadge";

const initialFilters = {
  query: "",
  primary: "",
  relevance: "",
  intent: "",
  fit: "",
  role: "",
  negative: "",
  review: "",
  confidence: "",
  tier: "",
  ad: "",
  placement: "",
  override: "",
  classified: "",
  marketData: "",
  competitorData: "",
  marketScore: "",
  purchaseRate: "",
  organicRank: "",
  adRank: "",
  freshness: "",
  priority: "",
  explanation: "",
};
const fitRoleHint = `适配度
完全适配：关键词直接描述本产品。
高度适配：核心用途一致，但有少量条件差异。
条件适配：需确认规格、材质、对象或功能后再投放。
可能适配：仅存在潜在需求关联。
不适配：产品无法满足该搜索意图。

广告角色
核心成交：最直接的产品词，优先精准投放。
长尾成交：带材质、颜色、规格等属性的高意图词。
引流拓量：相关但不够精准，适合低预算测试。
探索：用于发现需求，先观察数据。
场景扩展：围绕使用场景拓词。
竞品拦截：品牌或竞品相关词。
Listing 收录：主要用于自然收录，不据此直接加大广告。
否定候选：可能应排除的低相关或低价值词。`;
const fieldHints = {
  searchVolume: "关键词在目标站点的月度搜索次数；未导入时显示为 —。",
  purchaseRate: "搜索购买率 = 购买量 ÷ 搜索量，反映该搜索词的市场购买倾向；不是本产品 Listing 的转化率。",
  marketOpportunity: "由程序根据最新有效市场快照计算的 0–100 分机会值，综合搜索需求、购买倾向、竞争和供需等信号；不是 AI 主观打分。缺少关键市场数据时分数会受限或显示为 —。",
  competitorValidation: "由同一关键词关联的来源 ASIN 表现聚合得出，用于验证竞品是否实际获得流量与排名；“缺少验证数据”表示没有可用 ASIN 快照，不等于表现为 0。",
  ranks: "自然 / 广告排名分别来自最近有效竞品 ASIN 快照。#数字表示已排名；“前 3 页无排名”与“—（缺失）”不同，不能把它们当作排名 0。",
  ppc: "卖家精灵报告中的 PPC 建议竞价，用于评估广告点击成本和测试预算；不是实际广告花费，也不会自动修改广告活动。",
  demandSupply: "需供比反映搜索需求与可供商品量的相对关系，通常数值越高代表需求相对供给更强；应结合搜索量、竞争和产品适配度一起判断。",
  finalPriority: "研究优先级由程序组合语义优先分、市场机会分和竞品验证分计算。R0/R1、无关词、不适配词和强否定词会被硬性限分，不能因高搜索量自动升为高优先级。",
  volumeTier: "系统按当前产品关键词的搜索量相对分布划分：S 最高、A/B/C/D 依次降低；unknown 表示缺少搜索量。",
  competitionCpc: "竞争度为导入的竞争强弱；CPC 为建议单次点击出价，仅用于广告评估，不决定语义分类。",
  primaryCategory: "AI 基于原始英文关键词和产品上下文给出的语义归类，例如核心精准词、属性精准词、邻近类目或无关词。",
  relevanceIntent: "R 为相关性（0–5）：与当前产品的语义贴合度；I 为购买意图（1–5）：搜索者的购买明确程度。",
  negative: "AI 对该词的否定投放建议：无、观察、候选或强否定。它只提供建议，不会自动改变广告状态。",
  confidence: "模型对本次分类判断的可信程度（0%–100%），不是关键词质量、搜索量或销量预测。",
  explanation: "二次 AI 解释只面向程序选出的前 20% 重点词、否定候选与冲突词。它不会重新分类、重算评分，也不会自动创建否定词或修改广告、Listing。",
};
function HeaderHint({ label, onShow, onHide }) {
  return (
    <span
      className="keyword-header-hint"
      tabIndex="0"
      onMouseEnter={onShow}
      onMouseLeave={onHide}
      onFocus={onShow}
      onBlur={onHide}
    >
      {label}
    </span>
  );
}
const selectOptions = (items) =>
  Object.entries(items).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
const badge = (kind, value, labels) =>
  value ? (
    <span className={`keyword-status-badge ${kind} ${value}`}>
      {labels?.[value] || value}
    </span>
  ) : (
    <span className="keyword-dash">—</span>
  );

export default function KeywordWorkbench({
  product,
  onNotice,
  onCreate,
  onRefreshBootstrap,
}) {
  const [workbench, setWorkbench] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState("priority");
  const [selected, setSelected] = useState(new Set());
  const [contextOpen, setContextOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [importHistoryOpen, setImportHistoryOpen] = useState(false);
  const [analyzeRows, setAnalyzeRows] = useState(null);
  const [reviewRow, setReviewRow] = useState(null);
  const [deleteRow, setDeleteRow] = useState(null);
  const [explanationOpen, setExplanationOpen] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [activeHeaderHint, setActiveHeaderHint] = useState(null);
  const [batchValue, setBatchValue] = useState({
    ad: "",
    placement: "",
    primary: "",
  });
  const [busy, setBusy] = useState(false);
  const [viewMode, setViewMode] = useState(() => localStorage.getItem("keyword-market-view-mode") || "compact");
  const notify = onNotice || (() => {});
  const showHeaderHint = (label, hint) => (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setActiveHeaderHint({ label, hint, left: rect.left + rect.width / 2, top: rect.top - 8 });
  };
  const changeClassifierModel = async (event) => {
    const model = event.target.value;
    setBusy(true);
    try {
      const result = await requestJson("/api/keyword-classifier/model", {
        method: "PUT",
        body: { model },
      });
      setWorkbench((current) =>
        current ? { ...current, classifier: result.classifier } : current,
      );
      notify(`已切换关键词分类模型：${model}`);
    } catch (requestError) {
      notify(requestError.message);
    } finally {
      setBusy(false);
    }
  };
  const changeViewMode = (event) => {
    const next = event.target.value;
    setViewMode(next);
    localStorage.setItem("keyword-market-view-mode", next);
  };
  const load = useCallback(
    async (signal) => {
      setLoading(true);
      setError("");
      try {
        const next = await requestJson(
          `/api/products/${product.id}/keyword-workbench`,
          { signal },
        );
        setWorkbench(next);
        setLastRefresh(new Date());
      } catch (requestError) {
        if (requestError.name !== "AbortError") {
          setError(requestError.message);
          notify(requestError.message);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [product.id, notify],
  );
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    const active = workbench?.activeClassificationRun || workbench?.activeExplanationRun;
    if (!active || !["pending", "running"].includes(active.status)) return undefined;
    const timer = setInterval(() => load(), 900);
    return () => clearInterval(timer);
  }, [
    workbench?.activeClassificationRun?.id,
    workbench?.activeClassificationRun?.status,
    workbench?.activeExplanationRun?.id,
    workbench?.activeExplanationRun?.status,
    load,
  ]);
  const rows = workbench?.keywords || [];
  const keywordContext = workbench?.context || {};
  const metrics = useMemo(
    () => ({
      total: rows.length,
      unclassified: rows.filter((row) => !row.classification).length,
      pending: rows.filter(
        (row) => row.classification?.review_status === "pending_review",
      ).length,
      accepted: rows.filter(
        (row) => row.classification?.review_status === "accepted",
      ).length,
      modified: rows.filter(
        (row) => row.classification?.review_status === "modified",
      ).length,
      rejected: rows.filter(
        (row) => row.classification?.review_status === "rejected",
      ).length,
      low: rows.filter(
        (row) =>
          row.classification && Number(row.classification.ai_confidence) < 0.75,
      ).length,
      negative: rows.filter((row) =>
        ["candidate", "strong"].includes(row.classification?.ai_negative_level),
      ).length,
    }),
    [rows],
  );
  const filtered = useMemo(
    () =>
      rows
        .filter((row) => {
          const c = row.classification;
          const query = filters.query.trim().toLowerCase();
          return (
            (!query || row.keyword.toLowerCase().includes(query)) &&
            (!filters.primary || c?.ai_primary_category === filters.primary) &&
            (!filters.relevance ||
              String(c?.ai_relevance_level) === filters.relevance) &&
            (!filters.intent ||
              String(c?.ai_purchase_intent_level) === filters.intent) &&
            (!filters.fit || c?.ai_product_fit === filters.fit) &&
            (!filters.role || c?.ai_ad_role === filters.role) &&
            (!filters.negative || c?.ai_negative_level === filters.negative) &&
            (!filters.review || c?.review_status === filters.review) &&
            (!filters.confidence ||
              (filters.confidence === "low"
                ? Number(c?.ai_confidence) < 0.75
                : filters.confidence === "high"
                  ? Number(c?.ai_confidence) >= 0.9
                  : Number(c?.ai_confidence) >= 0.75 &&
                    Number(c?.ai_confidence) < 0.9)) &&
            (!filters.tier || row.search_volume_tier === filters.tier) &&
            (!filters.ad || row.ad_status === filters.ad) &&
            (!filters.placement ||
              row.listing_placement === filters.placement) &&
            (!filters.override ||
              (filters.override === "yes"
                ? Number(c?.manual_override) === 1
                : Number(c?.manual_override) !== 1)) &&
            (!filters.classified ||
              (filters.classified === "yes" ? Boolean(c) : !c)) &&
            (!filters.marketData || (filters.marketData === "yes" ? Boolean(row.market) : !row.market)) &&
            (!filters.competitorData || (filters.competitorData === "yes" ? Number(row.competitorCount || 0) > 0 : Number(row.competitorCount || 0) === 0)) &&
            (!filters.marketScore || (filters.marketScore === "available" ? row.market_opportunity_score !== null && row.market_opportunity_score !== undefined : row.market_opportunity_score === null || row.market_opportunity_score === undefined)) &&
            (!filters.purchaseRate || (filters.purchaseRate === "has" ? row.market?.search_to_purchase_rate !== null && row.market?.search_to_purchase_rate !== undefined : row.market?.search_to_purchase_rate === null || row.market?.search_to_purchase_rate === undefined)) &&
            (!filters.organicRank || (filters.organicRank === "ranked" ? Number(row.primaryCompetitor?.asin_organic_rank) > 0 : row.primaryCompetitor?.asin_organic_rank_status === filters.organicRank)) &&
            (!filters.adRank || (filters.adRank === "ranked" ? Number(row.primaryCompetitor?.asin_ad_rank) > 0 : row.primaryCompetitor?.asin_ad_rank_status === filters.adRank)) &&
            (!filters.priority || (filters.priority === "high" ? Number(row.final_research_priority_score ?? row.research_priority_score) >= 70 : filters.priority === "middle" ? Number(row.final_research_priority_score ?? row.research_priority_score) >= 40 && Number(row.final_research_priority_score ?? row.research_priority_score) < 70 : Number(row.final_research_priority_score ?? row.research_priority_score) < 40)) &&
            (!filters.explanation || (filters.explanation === "priority" ? row.decision_explanation_type === "priority" : filters.explanation === "negative" ? row.decision_explanation_type === "negative" : filters.explanation === "conflict_review" ? row.decision_explanation_type === "conflict_review" : filters.explanation === "has" ? Boolean(row.decision_explanation) : filters.explanation === "missing" ? row.decision_explanation_type && !row.decision_explanation : filters.explanation === "stale" ? Boolean(row.decision_explanation?.is_stale) : Number(row.decision_explanation?.confidence || 1) < .75)) &&
            (!filters.freshness || (row.market?.period_end && Math.floor((Date.now() - new Date(row.market.period_end).getTime()) / 86400000) <= Number(filters.freshness)))
          );
        })
        .sort((a, b) =>
          sort === "keyword"
            ? a.keyword.localeCompare(b.keyword)
            : sort === "volume"
              ? Number(b.search_volume || 0) - Number(a.search_volume || 0)
              : sort === "purchase_rate"
                ? Number(b.market?.search_to_purchase_rate ?? -1) - Number(a.market?.search_to_purchase_rate ?? -1)
              : sort === "market"
                ? Number(b.market_opportunity_score ?? -1) - Number(a.market_opportunity_score ?? -1)
              : sort === "organic_rank"
                ? rankSortValue(a.primaryCompetitor?.asin_organic_rank, a.primaryCompetitor?.asin_organic_rank_status) - rankSortValue(b.primaryCompetitor?.asin_organic_rank, b.primaryCompetitor?.asin_organic_rank_status)
              : sort === "ad_rank"
                ? rankSortValue(a.primaryCompetitor?.asin_ad_rank, a.primaryCompetitor?.asin_ad_rank_status) - rankSortValue(b.primaryCompetitor?.asin_ad_rank, b.primaryCompetitor?.asin_ad_rank_status)
              : sort === "confidence"
                ? Number(b.classification?.ai_confidence || -1) -
                  Number(a.classification?.ai_confidence || -1)
                : Number(b.research_priority_score || 0) -
                  Number(a.research_priority_score || 0),
        ),
    [rows, filters, sort],
  );
  const visibleIds = new Set(filtered.map((row) => row.id));
  const selectedRows = filtered.filter((row) => selected.has(row.id));
  const unclassifiedRows = rows.filter((row) => !row.classification);
  const activeBulkRun = workbench?.activeClassificationRun;
  const latestBulkRun = workbench?.latestBulkClassificationRun;
  const activeExplanationRun = workbench?.activeExplanationRun;
  const retryExplanationRun = async () => {
    const run = workbench?.latestExplanationRun;
    if (!run?.id) return;
    setBusy(true);
    try {
      await requestJson(`/api/products/${product.id}/keywords/explanation-runs/${run.id}/retry-failed`, { method: "POST", body: {} });
      notify("已开始仅重试失败的二次解释。");
      await load();
    } catch (requestError) { notify(requestError.message); }
    finally { setBusy(false); }
  };
  const applyMetric = (key) => {
    const map = {
      total: {},
      unclassified: { classified: "no" },
      pending: { review: "pending_review" },
      accepted: { review: "accepted" },
      modified: { review: "modified" },
      rejected: { review: "rejected" },
      low: { confidence: "low" },
      negative: { negative: "candidate" },
    };
    setFilters({ ...initialFilters, ...(map[key] || {}) });
    setSelected(new Set());
  };
  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setSelected(new Set());
  };
  const toggle = (id) =>
    setSelected((current) => {
      const next = new Set(current);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const selectVisible = () =>
    setSelected(
      selectedRows.length === filtered.length
        ? new Set()
        : new Set(filtered.map((row) => row.id)),
    );
  const applyQuickSelection = (value) => {
    const choices = {
      page: filtered,
      filtered,
      unclassified: unclassifiedRows,
      pending: rows.filter((row) => row.classification?.review_status === "pending_review"),
      low: rows.filter((row) => row.classification && Number(row.classification.ai_confidence) < 0.75),
      clear: [],
    };
    setSelected(new Set((choices[value] || []).map((row) => row.id)));
  };
  const afterMutation = async () => {
    await load();
    await onRefreshBootstrap?.();
    setSelected(new Set());
    setReviewRow(null);
  };
  const batchPatch = async (field, value) => {
    if (!value || !selectedRows.length) return;
    setBusy(true);
    try {
      await Promise.all(
        selectedRows.map((row) =>
          requestJson(`/api/records/keywords/${row.id}`, {
            method: "PATCH",
            body: { ...row, [field]: value },
          }),
        ),
      );
      notify(
        `已更新 ${selectedRows.length} 条关键词的${field === "ad_status" ? "广告状态" : "Listing 布局"}。`,
      );
      await afterMutation();
    } catch (requestError) {
      notify(requestError.message);
    } finally {
      setBusy(false);
    }
  };
  const bulkPrimary = async () => {
    if (!batchValue.primary || !selectedRows.length) return;
    setBusy(true);
    try {
      await Promise.all(
        selectedRows
          .filter(
            (row) =>
              row.classification &&
              row.classification.review_status !== "rejected",
          )
          .map((row) =>
            requestJson(`/api/keywords/${row.id}/classification/review`, {
              method: "PATCH",
              body: {
                final_primary_category: batchValue.primary,
                review_note: "批量调整最终主分类",
              },
            }),
          ),
      );
      notify("已对可审核关键词保存最终主分类。");
      await afterMutation();
    } catch (requestError) {
      notify(requestError.message);
    } finally {
      setBusy(false);
    }
  };
  const bulkAccept = async () => {
    if (!selectedRows.length) return;
    setBusy(true);
    try {
      const result = await requestJson(
        `/api/products/${product.id}/keywords/classifications/bulk-accept`,
        {
          method: "POST",
          body: {
            keywordIds: selectedRows.map((row) => row.id),
            minConfidence: 0,
          },
        },
      );
      notify(`已接受 ${result.acceptedCount} 条待审核建议。`);
      await afterMutation();
    } catch (requestError) {
      notify(requestError.message);
    } finally {
      setBusy(false);
    }
  };
  const recalculateScores = async (targetRows) => {
    if (!targetRows.length || busy) return;
    setBusy(true);
    try {
      const result = await requestJson(`/api/products/${product.id}/keywords/recalculate-scores`, {
        method: "POST", body: { keywordIds: targetRows.map((row) => row.id) },
      });
      notify(`已重算 ${result.recalculatedCount} 条关键词评分；未调用 AI，人工审核未变更。`);
      await afterMutation();
    } catch (requestError) { notify(requestError.message); } finally { setBusy(false); }
  };
  const startAllUnclassified = async () => {
    if (busy || activeBulkRun || !unclassifiedRows.length) return;
    setBusy(true);
    try {
      const result = await requestJson(`/api/products/${product.id}/keywords/classify-all-unclassified`, { method: "POST", body: {} });
      notify(`已启动总分析任务：${result.run.total_count} 条关键词，按每批最多 ${result.batchSize} 条串行处理。`);
      await load();
    } catch (requestError) { notify(requestError.message); } finally { setBusy(false); }
  };
  const retryFailedRun = async () => {
    if (busy || !latestBulkRun?.id) return;
    setBusy(true);
    try {
      const result = await requestJson(`/api/products/${product.id}/keywords/classification-runs/${latestBulkRun.id}/retry-failed`, { method: "POST", body: {} });
      notify(`已启动失败项重试任务：${result.run.total_count} 条。`);
      await load();
    } catch (requestError) { notify(requestError.message); } finally { setBusy(false); }
  };
  const cancelBulkRun = async () => {
    if (busy || !activeBulkRun?.id) return;
    setBusy(true);
    try {
      await requestJson(`/api/products/${product.id}/keywords/classification-runs/${activeBulkRun.id}/cancel`, { method: "POST", body: {} });
      notify("已请求取消；当前批次完成后不会继续启动后续批次。");
      await load();
    } catch (requestError) { notify(requestError.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!deleteRow) return;
    setBusy(true);
    try {
      await requestJson(`/api/records/keywords/${deleteRow.id}`, {
        method: "DELETE",
        body: {},
      });
      notify("关键词及其分类记录已删除。");
      setDeleteRow(null);
      await afterMutation();
    } catch (requestError) {
      notify(requestError.message);
    } finally {
      setBusy(false);
    }
  };
  const mismatch =
    product.name.includes("卡牌") &&
    rows.some((row) => /lumbar|chair|car seat/i.test(row.keyword));
  if (loading && !workbench)
    return (
      <section className="keyword-workbench keyword-loading">
        正在读取关键词工作台…
      </section>
    );
  if (error && !workbench)
    return (
      <section className="keyword-workbench keyword-loading">
        <p>{error}</p>
        <button className="primary" onClick={() => load()}>
          重新连接
        </button>
      </section>
    );
  return (
    <section className="keyword-workbench">
      <header className="keyword-workbench-header">
        <div>
          <p>产品关联关键词</p>
          <h2>
            关键词分析工作台 <span>{metrics.total} 个关键词</span>
          </h2>
          <small>
            {lastRefresh
              ? `最后刷新 ${lastRefresh.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`
              : "正在准备数据"}
          </small>
        </div>
        <div className="keyword-header-actions">
          <select
            aria-label="关键词分类模型"
            value={workbench?.classifier?.model || "deepseek-v4-flash"}
            onChange={changeClassifierModel}
            disabled={busy || workbench?.classifier?.provider !== "deepseek"}
            title="切换后会保存到本地 .env，并立即用于后续分析"
          >
            <option value="deepseek-v4-flash">DeepSeek V4 Flash</option>
            <option value="deepseek-v4-pro">DeepSeek V4 Pro</option>
          </select>
          <button
            className="secondary"
            onClick={() => load()}
            disabled={loading}
          >
            <RefreshCw size={16} />
            刷新
          </button>
          <button className="secondary" onClick={() => setContextOpen(true)}>
            <Settings2 size={16} />
            分析上下文
          </button>
          <button className="secondary" onClick={() => { setImportSource(""); setImportOpen(true); }}>
            <FileUp size={16} />
            导入关键词数据
          </button>
          <button className="secondary" onClick={() => setImportHistoryOpen(true)}>
            <History size={16} />
            导入历史
          </button>
          <button className="secondary" onClick={() => setExplanationOpen(true)} disabled={busy || Boolean(activeExplanationRun)}>
            <Bot size={16} />
            {activeExplanationRun ? "正在生成解释" : "生成重点词与否定词解释"}
          </button>
          <select aria-label="关键词市场视图" value={viewMode} onChange={changeViewMode}>
            <option value="compact">简洁视图</option>
            <option value="complete">完整视图</option>
          </select>
          <button className="primary" onClick={() => onCreate?.("keyword")}>
            <Plus size={16} />
            新增关键词
          </button>
        </div>
      </header>
      {mismatch && (
        <div className="keyword-mismatch-alert">
          当前产品为卡牌展示架，检测到腰靠类历史词。它们仅标为疑似不匹配数据；可勾选后手动删除，系统不会自动清理。
        </div>
      )}
      <div className="keyword-summary-grid">
        {[
          ["total", "关键词总数"],
          ["unclassified", "未分析"],
          ["pending", "待审核"],
          ["accepted", "已接受"],
          ["modified", "人工修改"],
          ["rejected", "已驳回"],
          ["low", "低置信度"],
          ["negative", "否定候选"],
        ].map(([key, label]) => (
          <button
            key={key}
            className="keyword-summary-card"
            onClick={() => applyMetric(key)}
          >
            <span>{label}</span>
            <b>{metrics[key]}</b>
          </button>
        ))}
      </div>
      <section className="keyword-context-summary">
        <div>
          <b>产品关键词分析上下文</b>
          <span className={workbench.contextComplete ? "good" : "warn"}>
            {workbench.contextComplete ? "已完整" : "待完善"}
          </span>
          <small>
            {keywordContext.standard_name || "未填写产品标准名称"} ·{" "}
            {keywordContext.product_form || "未填写产品形态"}
          </small>
        </div>
        <button className="table-edit" onClick={() => setContextOpen(true)}>
          配置上下文
        </button>
      </section>
      {(activeBulkRun || ["partial_failed", "failed"].includes(latestBulkRun?.status)) && (
        <section className="keyword-context-summary">
          <div>
            <b>{activeBulkRun ? "批量分析正在执行" : "批量分析存在失败项"}</b>
            <small>
              {activeBulkRun
                ? `正在分析 ${activeBulkRun.processed_count || 0} / ${activeBulkRun.total_count} · 当前批次 ${activeBulkRun.current_batch || 1} / ${activeBulkRun.total_batches || 1} · 成功 ${activeBulkRun.success_count || 0} · 失败 ${activeBulkRun.failed_count || 0}`
                : `任务 #${latestBulkRun.id} · 成功 ${latestBulkRun.success_count || 0} · 失败 ${latestBulkRun.failed_count || 0}，可仅重试失败项。`}
            </small>
          </div>
          {activeBulkRun ? (
            <button className="table-edit" disabled={busy} onClick={cancelBulkRun}>取消后续批次</button>
          ) : (
            <button className="table-edit" disabled={busy || !latestBulkRun?.failed_count} onClick={retryFailedRun}>仅重试失败项</button>
          )}
        </section>
      )}
      {(activeExplanationRun || ["partial_failed", "failed"].includes(workbench?.latestExplanationRun?.status)) && <section className="keyword-context-summary"><div><b>{activeExplanationRun ? "二次解释正在生成" : "二次解释存在失败项"}</b><small>{activeExplanationRun ? `正在生成 ${activeExplanationRun.processed_count || 0} / ${activeExplanationRun.total_count} · 当前批次 ${activeExplanationRun.current_batch || 1} / ${activeExplanationRun.total_batches || 1} · 成功 ${activeExplanationRun.success_count || 0} · 失败 ${activeExplanationRun.failed_count || 0}` : `任务 #${workbench.latestExplanationRun.id} · 成功 ${workbench.latestExplanationRun.success_count || 0} · 失败 ${workbench.latestExplanationRun.failed_count || 0}`}</small></div><button className="table-edit" disabled={busy} onClick={activeExplanationRun ? () => setExplanationOpen(true) : retryExplanationRun}>{activeExplanationRun ? "查看进度" : "仅重试失败项"}</button></section>}
      <section className="keyword-filter-toolbar">
        <label>
          <Search size={16} />
          <input
            value={filters.query}
            onChange={(event) => updateFilter("query", event.target.value)}
            placeholder="搜索关键词"
          />
        </label>
        <select
          value={filters.primary}
          onChange={(event) => updateFilter("primary", event.target.value)}
        >
          <option value="">主分类</option>
          {selectOptions(PRIMARY_CATEGORY_LABELS)}
        </select>
        <select
          value={filters.review}
          onChange={(event) => updateFilter("review", event.target.value)}
        >
          <option value="">审核状态</option>
          {selectOptions(REVIEW_LABELS)}
        </select>
        <select
          value={filters.confidence}
          onChange={(event) => updateFilter("confidence", event.target.value)}
        >
          <option value="">AI 置信度</option>
          <option value="high">高（≥90%）</option>
          <option value="middle">中（75–89%）</option>
          <option value="low">低（&lt;75%）</option>
        </select>
        <select
          value={filters.tier}
          onChange={(event) => updateFilter("tier", event.target.value)}
        >
          <option value="">搜索量档位</option>
          {["S", "A", "B", "C", "D", "unknown"].map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <select
          value={filters.ad}
          onChange={(event) => updateFilter("ad", event.target.value)}
        >
          <option value="">广告状态</option>
          {[...new Set(rows.map((row) => row.ad_status).filter(Boolean))].map(
            (item) => (
              <option key={item}>{item}</option>
            ),
          )}
        </select>
        <select
          value={filters.classified}
          onChange={(event) => updateFilter("classified", event.target.value)}
        >
          <option value="">分类状态</option>
          <option value="yes">已有当前分类</option>
          <option value="no">未分析</option>
        </select>
        <select value={filters.marketData} onChange={(event) => updateFilter("marketData", event.target.value)}>
          <option value="">市场数据</option><option value="yes">有市场数据</option><option value="no">无市场数据</option>
        </select>
        <select value={filters.competitorData} onChange={(event) => updateFilter("competitorData", event.target.value)}>
          <option value="">竞品数据</option><option value="yes">有竞品数据</option><option value="no">无竞品数据</option>
        </select>
        <select value={filters.marketScore} onChange={(event) => updateFilter("marketScore", event.target.value)}>
          <option value="">市场机会分</option><option value="available">可计算</option><option value="missing">缺失 / 不足</option>
        </select>
        <select value={filters.purchaseRate} onChange={(event) => updateFilter("purchaseRate", event.target.value)}>
          <option value="">搜索购买率</option><option value="has">有购买率</option><option value="missing">缺失购买率</option>
        </select>
        <select value={filters.organicRank} onChange={(event) => updateFilter("organicRank", event.target.value)}>
          <option value="">自然排名</option><option value="ranked">已排名</option><option value="not_ranked_top_3_pages">前 3 页无排名</option><option value="missing">缺失</option>
        </select>
        <select value={filters.adRank} onChange={(event) => updateFilter("adRank", event.target.value)}>
          <option value="">广告排名</option><option value="ranked">已排名</option><option value="not_ranked_top_3_pages">前 3 页无排名</option><option value="missing">缺失</option>
        </select>
        <select value={filters.priority} onChange={(event) => updateFilter("priority", event.target.value)}>
          <option value="">最终优先级</option><option value="high">高（≥70）</option><option value="middle">中（40–69）</option><option value="low">低（&lt;40）</option>
        </select>
        <select value={filters.explanation} onChange={(event) => updateFilter("explanation", event.target.value)}><option value="">决策解释</option><option value="priority">重点词</option><option value="negative">否定词</option><option value="conflict_review">冲突待审</option><option value="has">有二次解释</option><option value="missing">无二次解释</option><option value="stale">解释已过期</option><option value="low">低置信度解释</option></select>
        <select value={filters.freshness} onChange={(event) => updateFilter("freshness", event.target.value)}>
          <option value="">数据更新时间</option><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option>
        </select>
        <select value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="priority">按研究优先级</option>
          <option value="volume">按搜索量</option>
          <option value="purchase_rate">按搜索购买率</option>
          <option value="market">按市场机会分</option>
          <option value="organic_rank">按自然排名</option>
          <option value="ad_rank">按广告排名</option>
          <option value="confidence">按置信度</option>
          <option value="keyword">按关键词</option>
        </select>
        <select aria-label="关键词快速选择" defaultValue="" onChange={(event) => { applyQuickSelection(event.target.value); event.target.value = ""; }}>
          <option value="" disabled>快速选择</option>
          <option value="page">选择当前页</option>
          <option value="filtered">选择当前筛选结果</option>
          <option value="unclassified">选择全部未分类</option>
          <option value="pending">选择待审核</option>
          <option value="low">选择低置信度</option>
          <option value="clear">清除选择</option>
        </select>
        <button
          className="secondary keyword-clear-filter"
          onClick={() => {
            setFilters(initialFilters);
            setSelected(new Set());
          }}
        >
          <FilterX size={15} />
          清空
        </button>
        <span>
          {filtered.length} / {rows.length} 条
        </span>
      </section>
      {selectedRows.length ? (
        <section className="keyword-bulk-actions">
          <b>已选择 {selectedRows.length} 条</b>
          <button
            className="primary"
            onClick={() => setAnalyzeRows(selectedRows)}
          >
            <Bot size={16} />
            分析所选
          </button>
          <button
            className="secondary"
            disabled={busy || Boolean(activeBulkRun) || !unclassifiedRows.length}
            onClick={startAllUnclassified}
          >
            分析全部未分类（{unclassifiedRows.length}）
          </button>
          <button className="secondary" disabled={busy} onClick={bulkAccept}>
            接受待审核
          </button>
          <button className="secondary" disabled={busy} onClick={() => recalculateScores(selectedRows, "所选")}>
            <RefreshCw size={16} />
            重算所选评分
          </button>
          <button className="secondary" disabled={busy} onClick={() => downloadCsv(selectedRows)}>
            <Download size={16} />
            导出所选
          </button>
          <select
            value={batchValue.primary}
            onChange={(event) =>
              setBatchValue({ ...batchValue, primary: event.target.value })
            }
          >
            <option value="">批量最终主分类</option>
            {selectOptions(PRIMARY_CATEGORY_LABELS)}
          </select>
          <button
            className="secondary"
            disabled={busy || !batchValue.primary}
            onClick={bulkPrimary}
          >
            保存分类
          </button>
          <select
            value={batchValue.ad}
            onChange={(event) =>
              setBatchValue({ ...batchValue, ad: event.target.value })
            }
          >
            <option value="">修改广告状态</option>
            {[...new Set(rows.map((row) => row.ad_status).filter(Boolean))].map(
              (item) => (
                <option key={item}>{item}</option>
              ),
            )}
          </select>
          <button
            className="secondary"
            disabled={busy || !batchValue.ad}
            onClick={() => batchPatch("ad_status", batchValue.ad)}
          >
            应用
          </button>
          <select
            value={batchValue.placement}
            onChange={(event) =>
              setBatchValue({ ...batchValue, placement: event.target.value })
            }
          >
            <option value="">修改 Listing 布局</option>
            {[
              ...new Set(
                rows.map((row) => row.listing_placement).filter(Boolean),
              ),
            ].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
          <button
            className="secondary"
            disabled={busy || !batchValue.placement}
            onClick={() =>
              batchPatch("listing_placement", batchValue.placement)
            }
          >
            应用
          </button>
          <button className="table-edit" onClick={() => setSelected(new Set())}>
            清除选择
          </button>
        </section>
      ) : (
        <section className="keyword-standalone-actions">
          <button
            className="secondary"
            disabled={!filtered.length}
            onClick={() => setAnalyzeRows(filtered)}
          >
            <Bot size={16} />
            分析当前筛选结果
          </button>
          <button
            className="primary"
            disabled={busy || Boolean(activeBulkRun) || !unclassifiedRows.length}
            onClick={startAllUnclassified}
          >
            <Bot size={16} />
            分析全部未分类（{unclassifiedRows.length}）
          </button>
          <button
            className="secondary"
            disabled={!metrics.low}
            onClick={() =>
              setAnalyzeRows(
                rows.filter(
                  (row) =>
                    row.classification &&
                    Number(row.classification.ai_confidence) < 0.75,
                ),
              )
            }
          >
            重新分析低置信度
          </button>
          <button className="secondary" onClick={() => setHistoryOpen(true)}>
            <History size={16} />
            运行历史
          </button>
          <button className="secondary" disabled={busy || !filtered.length} onClick={() => recalculateScores(filtered, "当前筛选")}>
            <RefreshCw size={16} />
            重算当前筛选评分
          </button>
          <button className="secondary" onClick={() => downloadCsv(filtered)}>
            <Download size={16} />
            导出当前结果
          </button>
        </section>
      )}
      <div className="keyword-table-shell">
        <table className="keyword-analysis-table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  checked={
                    filtered.length > 0 &&
                    selectedRows.length === filtered.length
                  }
                  onChange={selectVisible}
                />
              </th>
              <th className="keyword-sticky-keyword">英文关键词</th>
              <th className="keyword-sticky-translation">中文释义</th>
              <th><HeaderHint label="月搜索量" onShow={showHeaderHint("月搜索量", fieldHints.searchVolume)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="搜索购买率" onShow={showHeaderHint("搜索购买率", fieldHints.purchaseRate)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="市场机会分" onShow={showHeaderHint("市场机会分", fieldHints.marketOpportunity)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="竞品验证" onShow={showHeaderHint("竞品验证", fieldHints.competitorValidation)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="自然 / 广告排名" onShow={showHeaderHint("自然 / 广告排名", fieldHints.ranks)} onHide={() => setActiveHeaderHint(null)} /></th>
              {viewMode === "complete" && <><th><HeaderHint label="PPC" onShow={showHeaderHint("PPC", fieldHints.ppc)} onHide={() => setActiveHeaderHint(null)} /></th><th><HeaderHint label="需供比" onShow={showHeaderHint("需供比", fieldHints.demandSupply)} onHide={() => setActiveHeaderHint(null)} /></th></>}
              <th><HeaderHint label="最终优先级" onShow={showHeaderHint("最终优先级", fieldHints.finalPriority)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="AI 主分类" onShow={showHeaderHint("AI 主分类", fieldHints.primaryCategory)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="R / I" onShow={showHeaderHint("R / I", fieldHints.relevanceIntent)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="适配 / 角色" onShow={showHeaderHint("适配 / 角色", fitRoleHint)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="否定建议" onShow={showHeaderHint("否定建议", fieldHints.negative)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="置信度" onShow={showHeaderHint("置信度", fieldHints.confidence)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="决策解释" onShow={showHeaderHint("决策解释", fieldHints.explanation)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th>审核状态</th>
              <th>广告 / 布局</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length ? (
              filtered.map((row) => {
                const c = row.classification;
                return (
                  <tr key={row.id} onClick={() => setReviewRow(row)}>
                    <td onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selected.has(row.id)}
                        onChange={() => toggle(row.id)}
                      />
                    </td>
                    <td className="keyword-sticky-keyword" title={row.keyword}>
                      <b>{row.keyword}</b>
                      <small>
                        语义分 {number(row.semantic_priority_score)}
                      </small>
                    </td>
                    <td className="keyword-sticky-translation">{c?.ai_translation_zh || "—"}</td>
                    <td>{number(row.market?.monthly_search_volume ?? row.search_volume)}</td>
                    <td>{percent(row.market?.search_to_purchase_rate)}</td>
                    <td>{number(row.market_opportunity_score)}</td>
                    <td><b>{number(row.competitor_validation_score)}</b><small>{row.competitorCount ? `${row.competitorCount} 个 ASIN` : "缺少验证数据"}</small></td>
                    <td><span>{rank(row.primaryCompetitor?.asin_organic_rank, row.primaryCompetitor?.asin_organic_rank_status)}</span><small>{rank(row.primaryCompetitor?.asin_ad_rank, row.primaryCompetitor?.asin_ad_rank_status)}</small></td>
                    {viewMode === "complete" && <><td>{row.market?.ppc_phrase_bid === null || row.market?.ppc_phrase_bid === undefined ? "—" : `$${number(row.market.ppc_phrase_bid, 2)}`}</td><td>{number(row.market?.demand_supply_ratio, 2)}</td></>}
                    <td><b>{number(row.final_research_priority_score ?? row.research_priority_score)}</b><small>{text(row.score_explanation?.final?.formula)}</small></td>
                    <td>
                      {badge(
                        "category",
                        c?.ai_primary_category,
                        PRIMARY_CATEGORY_LABELS,
                      )}
                    </td>
                    <td>
                      {c
                        ? `R${c.ai_relevance_level} / I${c.ai_purchase_intent_level}`
                        : "—"}
                    </td>
                    <td>
                      {c ? (
                        <>
                          <span>
                            {PRODUCT_FIT_LABELS[c.ai_product_fit] ||
                              c.ai_product_fit}
                          </span>
                          <small>
                            {AD_ROLE_LABELS[c.ai_ad_role] || c.ai_ad_role}
                          </small>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {badge("negative", c?.ai_negative_level, NEGATIVE_LABELS)}
                    </td>
                    <td>{c ? confidence(c.ai_confidence) : "—"}</td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <KeywordDecisionExplanationBadge row={row} onOpenDrawer={() => setReviewRow(row)} />
                    </td>
                    <td>
                      {c ? (
                        <>
                          {badge("review", c.review_status, REVIEW_LABELS)}
                          {Number(c.manual_override) ? (
                            <small className="keyword-manual">人工覆盖</small>
                          ) : null}
                        </>
                      ) : (
                        <span className="keyword-status-badge unclassified">
                          未分析
                        </span>
                      )}
                    </td>
                    <td>
                      <span>{text(row.ad_status)}</span>
                      <small>{text(row.listing_placement)}</small>
                    </td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <button
                        className="table-edit"
                        onClick={() => setReviewRow(row)}
                      >
                        {c ? "审核" : "查看"}
                      </button>
                      <button
                        className="table-delete"
                        onClick={() => setDeleteRow(row)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={viewMode === "complete" ? "20" : "18"}>
                  <div className="keyword-empty-state">
                    <Search size={26} />
                    <p>没有符合当前筛选条件的关键词。</p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {activeHeaderHint && (
        <div
          className="keyword-header-tooltip"
          role="tooltip"
          style={{ left: activeHeaderHint.left, top: activeHeaderHint.top }}
        >
          <b>{activeHeaderHint.label}</b>
          <span>{activeHeaderHint.hint}</span>
        </div>
      )}
      {contextOpen && (
        <KeywordContextPanel
          productId={product.id}
          context={keywordContext}
          notify={notify}
          onClose={() => setContextOpen(false)}
          onSaved={() => afterMutation()}
        />
      )}{" "}
      {explanationOpen && <DecisionExplanationDialog productId={product.id} selectedIds={[...selected]} notify={notify} onClose={() => setExplanationOpen(false)} onStarted={() => load()} />} {" "}
      {importOpen && !importSource && (
        <KeywordImportSourceModal onClose={() => setImportOpen(false)} onChoose={setImportSource} />
      )}{" "}
      {importOpen && importSource === "csv" && (
        <KeywordImportModal
          productId={product.id}
          notify={notify}
          onClose={() => { setImportOpen(false); setImportSource(""); }}
          onImported={async () => { await afterMutation(); setImportOpen(false); setImportSource(""); }}
        />
      )}{" "}
      {importOpen && importSource === "seller_sprite" && (
        <SellerSpriteImportModal
          productId={product.id}
          notify={notify}
          onClose={() => { setImportOpen(false); setImportSource(""); }}
          onImported={afterMutation}
        />
      )}{" "}
      {historyOpen && (
        <KeywordRunHistory
          productId={product.id}
          runs={workbench.recentRuns}
          notify={notify}
          onClose={() => setHistoryOpen(false)}
        />
      )}{" "}
      {importHistoryOpen && (
        <KeywordImportHistory
          productId={product.id}
          notify={notify}
          onClose={() => setImportHistoryOpen(false)}
        />
      )}{" "}
      {analyzeRows && (
        <KeywordAnalyzeDialog
          productId={product.id}
          rows={analyzeRows}
          contextComplete={workbench.contextComplete}
          classifier={workbench.classifier}
          notify={notify}
          onClose={() => setAnalyzeRows(null)}
          onFinished={async () => {
            await afterMutation();
          }}
        />
      )}{" "}
      {reviewRow && (
        <KeywordReviewDrawer
          productId={product.id}
          row={reviewRow}
          notify={notify}
          onClose={() => setReviewRow(null)}
          onChanged={afterMutation}
          onAnalyze={(items) => {
            setReviewRow(null);
            setAnalyzeRows(items);
          }}
        />
      )}{" "}
      {deleteRow && (
        <div className="keyword-overlay" onMouseDown={() => setDeleteRow(null)}>
          <section
            className="keyword-confirm"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h3>删除关键词</h3>
            <p>确认删除“{deleteRow.keyword}”？关联分类记录也会被删除。</p>
            <footer>
              <button className="secondary" onClick={() => setDeleteRow(null)}>
                取消
              </button>
              <button
                className="danger-button"
                disabled={busy}
                onClick={remove}
              >
                确认删除
              </button>
            </footer>
          </section>
        </div>
      )}
    </section>
  );
}
