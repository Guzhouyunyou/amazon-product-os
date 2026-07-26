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
import { confidence, downloadCsv, number, text } from "./keywordUtils";
import KeywordAnalyzeDialog from "./KeywordAnalyzeDialog";
import KeywordContextPanel from "./KeywordContextPanel";
import KeywordImportModal from "./KeywordImportModal";
import KeywordImportSourceModal from "./KeywordImportSourceModal";
import KeywordReviewDrawer from "./KeywordReviewDrawer";
import KeywordRunHistory from "./KeywordRunHistory";
import SellerSpriteImportModal from "./SellerSpriteImportModal";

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
  volumeTier: "系统按当前产品关键词的搜索量相对分布划分：S 最高、A/B/C/D 依次降低；unknown 表示缺少搜索量。",
  competitionCpc: "竞争度为导入的竞争强弱；CPC 为建议单次点击出价，仅用于广告评估，不决定语义分类。",
  primaryCategory: "AI 基于原始英文关键词和产品上下文给出的语义归类，例如核心精准词、属性精准词、邻近类目或无关词。",
  relevanceIntent: "R 为相关性（0–5）：与当前产品的语义贴合度；I 为购买意图（1–5）：搜索者的购买明确程度。",
  negative: "AI 对该词的否定投放建议：无、观察、候选或强否定。它只提供建议，不会自动改变广告状态。",
  confidence: "模型对本次分类判断的可信程度（0%–100%），不是关键词质量、搜索量或销量预测。",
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
  const [analyzeRows, setAnalyzeRows] = useState(null);
  const [reviewRow, setReviewRow] = useState(null);
  const [deleteRow, setDeleteRow] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [activeHeaderHint, setActiveHeaderHint] = useState(null);
  const [batchValue, setBatchValue] = useState({
    ad: "",
    placement: "",
    primary: "",
  });
  const [busy, setBusy] = useState(false);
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
  const rows = workbench?.keywords || [];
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
              (filters.classified === "yes" ? Boolean(c) : !c))
          );
        })
        .sort((a, b) =>
          sort === "keyword"
            ? a.keyword.localeCompare(b.keyword)
            : sort === "volume"
              ? Number(b.search_volume || 0) - Number(a.search_volume || 0)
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
            {workbench.context.standard_name || "未填写产品标准名称"} ·{" "}
            {workbench.context.product_form || "未填写产品形态"}
          </small>
        </div>
        <button className="table-edit" onClick={() => setContextOpen(true)}>
          配置上下文
        </button>
      </section>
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
        <select value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="priority">按研究优先级</option>
          <option value="volume">按搜索量</option>
          <option value="confidence">按置信度</option>
          <option value="keyword">按关键词</option>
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
          <button className="secondary" disabled={busy} onClick={bulkAccept}>
            接受待审核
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
            className="secondary"
            disabled={!metrics.unclassified}
            onClick={() =>
              setAnalyzeRows(rows.filter((row) => !row.classification))
            }
          >
            分析全部未分类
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
              <th>关键词</th>
              <th>中文释义</th>
              <th><HeaderHint label="搜索量" onShow={showHeaderHint("搜索量", fieldHints.searchVolume)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="档位" onShow={showHeaderHint("档位", fieldHints.volumeTier)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="竞争 / CPC" onShow={showHeaderHint("竞争 / CPC", fieldHints.competitionCpc)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="AI 主分类" onShow={showHeaderHint("AI 主分类", fieldHints.primaryCategory)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="R / I" onShow={showHeaderHint("R / I", fieldHints.relevanceIntent)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="适配 / 角色" onShow={showHeaderHint("适配 / 角色", fitRoleHint)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="否定建议" onShow={showHeaderHint("否定建议", fieldHints.negative)} onHide={() => setActiveHeaderHint(null)} /></th>
              <th><HeaderHint label="置信度" onShow={showHeaderHint("置信度", fieldHints.confidence)} onHide={() => setActiveHeaderHint(null)} /></th>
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
                    <td title={row.keyword}>
                      <b>{row.keyword}</b>
                      <small>
                        优先级 {number(row.research_priority_score)}
                      </small>
                    </td>
                    <td>{c?.ai_translation_zh || "—"}</td>
                    <td>{number(row.search_volume)}</td>
                    <td>{text(row.search_volume_tier)}</td>
                    <td>
                      {text(row.competition)} /{" "}
                      {row.suggested_cpc
                        ? `$${number(row.suggested_cpc, 2)}`
                        : "—"}
                    </td>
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
                <td colSpan="14">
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
          context={workbench.context}
          notify={notify}
          onClose={() => setContextOpen(false)}
          onSaved={() => afterMutation()}
        />
      )}{" "}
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
