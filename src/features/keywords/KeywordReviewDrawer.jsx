import { useEffect, useState } from "react";
import { Check, Pencil, RotateCcw, X } from "lucide-react";
import { requestJson } from "../../lib/http";
import {
  AD_ROLE_LABELS,
  NEGATIVE_LABELS,
  PRIMARY_CATEGORY_LABELS,
  PRODUCT_FIT_LABELS,
} from "./keywordConstants";
import { confidence, dateTime, humanizeDecisionText, number, percent, rank, text } from "./keywordUtils";

const options = (items) =>
  Object.entries(items).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
const initialDraft = (classification) => ({
  final_primary_category:
    classification?.final_primary_category ||
    classification?.ai_primary_category ||
    "exploration",
  final_subcategories: (
    classification?.final_subcategories ||
    classification?.ai_subcategories ||
    []
  ).join(", "),
  final_relevance_level:
    classification?.final_relevance_level ??
    classification?.ai_relevance_level ??
    3,
  final_purchase_intent_level:
    classification?.final_purchase_intent_level ??
    classification?.ai_purchase_intent_level ??
    3,
  final_product_fit:
    classification?.final_product_fit ||
    classification?.ai_product_fit ||
    "possible",
  final_ad_role:
    classification?.final_ad_role || classification?.ai_ad_role || "discovery",
  final_negative_level:
    classification?.final_negative_level ||
    classification?.ai_negative_level ||
    "watch",
  review_note: classification?.review_note || "",
});
const rootsText = (roots) => Array.isArray(roots) ? roots.join(" · ") : Object.values(roots || {}).flat().join(" · ");

export default function KeywordReviewDrawer({
  productId,
  row,
  onClose,
  onChanged,
  onAnalyze,
  notify,
}) {
  const classification = row?.classification;
  const [draft, setDraft] = useState(initialDraft(classification));
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  useEffect(() => {
    setDraft(initialDraft(row?.classification));
    setRejectReason("");
  }, [row?.id, row?.classification?.id]);
  if (!row) return null;
  const mutate = async (path, method, body, message) => {
    setBusy(true);
    try {
      await requestJson(path, { method, body });
      notify(message);
      await onChanged();
    } catch (error) {
      notify(error.message);
    } finally {
      setBusy(false);
    }
  };
  const saveReview = () =>
    mutate(
      `/api/keywords/${row.id}/classification/review`,
      "PATCH",
      {
        ...draft,
        final_subcategories: draft.final_subcategories
          .split(/[，,]/)
          .map((item) => item.trim())
          .filter(Boolean),
      },
      "人工最终分类已保存。",
    );
  const reject = () => {
    if (!rejectReason.trim()) return notify("请填写驳回原因。");
    mutate(
      `/api/keywords/${row.id}/classification/reject`,
      "POST",
      { reason: rejectReason },
      "已驳回该 AI 建议，关键词广告状态未改变。",
    );
  };
  const explanation = row.decision_explanation;
  return (
    <div
      className="keyword-overlay keyword-drawer-overlay"
      onMouseDown={onClose}
    >
      <aside
        className="keyword-review-drawer"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <p>关键词审核</p>
            <h2 title={row.keyword}>{row.keyword}</h2>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="keyword-review-scroll">
          <section className="keyword-review-section">
            <h3>原始关键词资料</h3>
            <dl className="keyword-definition-grid">
              <div>
                <dt>原始关键词</dt>
                <dd>{row.keyword}</dd>
              </div>
              <div>
                <dt>中文释义</dt>
                <dd>{classification?.ai_translation_zh || "未生成"}</dd>
              </div>
              <div>
                <dt>搜索量 / 档位</dt>
                <dd>
                  {number(row.search_volume)} / {text(row.search_volume_tier)}
                </dd>
              </div>
              <div>
                <dt>竞争度 / CPC</dt>
                <dd>
                  {text(row.competition)} /{" "}
                  {row.suggested_cpc ? `$${number(row.suggested_cpc, 2)}` : "—"}
                </dd>
              </div>
              <div>
                <dt>自然排名</dt>
                <dd>{text(row.organic_rank)}</dd>
              </div>
              <div>
                <dt>广告 / Listing</dt>
                <dd>
                  {text(row.ad_status)} / {text(row.listing_placement)}
                </dd>
              </div>
            </dl>
          </section>
          {explanation && (
            <section className="keyword-review-section">
              <h3>二次 AI 决策解释</h3>
              <p className="keyword-ai-reason">AI 解释仅供人工审核，不会自动创建否定词或修改广告。</p>
              <dl className="keyword-definition-grid">
                <div><dt>解释类型</dt><dd>{row.decision_explanation_type === "priority" ? "重点词" : row.decision_explanation_type === "negative" ? "否定词" : "冲突待审"}</dd></div>
                <div><dt>置信度 / 生成时间</dt><dd>{confidence(explanation.confidence)} / {dateTime(explanation.generated_at)}</dd></div>
                <div><dt>入选 / 否定总结</dt><dd>{humanizeDecisionText(explanation.summary)}</dd></div>
                <div><dt>语义理由</dt><dd>{humanizeDecisionText(explanation.semantic_reason)}</dd></div>
                <div><dt>市场理由</dt><dd>{humanizeDecisionText(explanation.market_reason) || "—"}</dd></div>
                <div><dt>竞品理由</dt><dd>{humanizeDecisionText(explanation.competitor_reason) || "—"}</dd></div>
                <div><dt>风险提示</dt><dd>{humanizeDecisionText(explanation.risk_note) || "—"}</dd></div>
                {row.decision_explanation_type !== "priority" && <>
                  <div><dt>不匹配类型</dt><dd>{humanizeDecisionText(explanation.mismatch_type) || "—"}</dd></div>
                  <div><dt>用户真实意图</dt><dd>{humanizeDecisionText(explanation.actual_search_intent) || "—"}</dd></div>
                  <div><dt>建议否定方式 / 误伤风险</dt><dd>{humanizeDecisionText(explanation.negative_match_recommendation) || "—"} / {humanizeDecisionText(explanation.false_negative_risk) || "—"}</dd></div>
                </>}
                <div><dt>推荐用途</dt><dd>{humanizeDecisionText(explanation.recommended_usage) || "—"}</dd></div>
                <div><dt>推荐动作</dt><dd>{humanizeDecisionText(explanation.recommended_action)}</dd></div>
              </dl>
              {explanation.is_stale && <p className="keyword-metadata">解释已过期，建议重新生成。</p>}
            </section>
          )}
          <section className="keyword-review-section">
            <h3>市场情报与评分</h3>
            <dl className="keyword-definition-grid">
              <div><dt>市场需求</dt><dd>月搜索量 {number(row.market?.monthly_search_volume)} · 购买率 {percent(row.market?.search_to_purchase_rate)}</dd></div>
              <div><dt>市场竞争</dt><dd>商品数 {number(row.market?.product_count)} · PPC {row.market?.ppc_phrase_bid === null || row.market?.ppc_phrase_bid === undefined ? "—" : `$${number(row.market.ppc_phrase_bid, 2)}`}</dd></div>
              <div><dt>市场集中度</dt><dd>Top3 点击 {percent(row.market?.top3_click_share)} · 转化 {percent(row.market?.top3_conversion_share)}</dd></div>
              <div><dt>数据质量 / 更新</dt><dd>{text(row.data_quality?.market)} / {row.market?.period_end || "—"}</dd></div>
              <div><dt>语义优先分</dt><dd>{number(row.semantic_priority_score)}</dd></div>
              <div><dt>市场机会分</dt><dd>{number(row.market_opportunity_score)}</dd></div>
              <div><dt>竞品验证分</dt><dd>{number(row.competitor_validation_score)}</dd></div>
              <div><dt>最终研究优先级</dt><dd>{number(row.final_research_priority_score ?? row.research_priority_score)}</dd></div>
            </dl>
            <p className="keyword-ai-reason">{row.score_explanation?.market?.message || "市场机会分基于最新有效市场快照计算。"}<br />{row.score_explanation?.competitor?.message || `竞品验证已汇总 ${row.competitorCount || 0} 个来源 ASIN。`}</p>
            <p className="keyword-ai-reason">市场说明：{classification?.ai_market_note || "—"}</p>
            <h4>多个竞品 ASIN 表现</h4>
            {row.competitors?.length ? <div className="keyword-competitor-list">{row.competitors.map((item) => <article key={`${item.source_asin}-${item.id}`}><b>{item.source_asin}</b><span>流量 {percent(item.asin_traffic_share)} · 自然 {rank(item.asin_organic_rank, item.asin_organic_rank_status)} · 广告 {rank(item.asin_ad_rank, item.asin_ad_rank_status)}</span></article>)}</div> : <p className="keyword-metadata">缺少竞品 ASIN 快照。</p>}
          </section>
          {classification ? (
            <>
              <section className="keyword-review-section">
                <h3>AI 原始建议</h3>
                <div className="keyword-ai-highlight">
                  <b>
                    {PRIMARY_CATEGORY_LABELS[
                      classification.ai_primary_category
                    ] || classification.ai_primary_category}
                  </b>
                  <span>
                    置信度 {confidence(classification.ai_confidence)} ·{" "}
                    {classification.ai_review_required
                      ? "需人工复核"
                      : "可直接审核"}
                  </span>
                </div>
                <dl className="keyword-definition-grid">
                  <div>
                    <dt>子分类</dt>
                    <dd>
                      {classification.ai_subcategories?.join("、") || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>相关性 / 意图</dt>
                    <dd>
                      R{classification.ai_relevance_level} / I
                      {classification.ai_purchase_intent_level}
                    </dd>
                  </div>
                  <div>
                    <dt>产品适配</dt>
                    <dd>
                      {PRODUCT_FIT_LABELS[classification.ai_product_fit] ||
                        classification.ai_product_fit}
                    </dd>
                  </div>
                  <div>
                    <dt>广告角色</dt>
                    <dd>
                      {AD_ROLE_LABELS[classification.ai_ad_role] ||
                        classification.ai_ad_role}
                    </dd>
                  </div>
                  <div>
                    <dt>否定建议</dt>
                    <dd>
                      {NEGATIVE_LABELS[classification.ai_negative_level] ||
                        classification.ai_negative_level}
                    </dd>
                  </div>
                  <div>
                    <dt>词根</dt>
                    <dd>{rootsText(classification.ai_roots) || "—"}</dd>
                  </div>
                </dl>
                <p className="keyword-ai-reason">
                  {classification.ai_reason || "未提供理由。"}
                </p>
                <small className="keyword-metadata">
                  {classification.taxonomy_version} ·{" "}
                  {classification.prompt_version} · {classification.model} ·{" "}
                  {dateTime(classification.created_at)}
                </small>
              </section>
              <section className="keyword-review-section">
                <h3>人工最终分类</h3>
                <div className="keyword-review-form">
                  <label>
                    最终主分类
                    <select
                      value={draft.final_primary_category}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          final_primary_category: event.target.value,
                        })
                      }
                    >
                      {options(PRIMARY_CATEGORY_LABELS)}
                    </select>
                  </label>
                  <label>
                    最终子分类（逗号分隔）
                    <input
                      value={draft.final_subcategories}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          final_subcategories: event.target.value,
                        })
                      }
                      placeholder="product, display"
                    />
                  </label>
                  <div className="keyword-form-grid">
                    <label>
                      最终相关性
                      <select
                        value={draft.final_relevance_level}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            final_relevance_level: Number(event.target.value),
                          })
                        }
                      >
                        {[0, 1, 2, 3, 4, 5].map((item) => (
                          <option key={item} value={item}>
                            R{item}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      最终购买意图
                      <select
                        value={draft.final_purchase_intent_level}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            final_purchase_intent_level: Number(
                              event.target.value,
                            ),
                          })
                        }
                      >
                        {[1, 2, 3, 4, 5].map((item) => (
                          <option key={item} value={item}>
                            I{item}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      最终适配度
                      <select
                        value={draft.final_product_fit}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            final_product_fit: event.target.value,
                          })
                        }
                      >
                        {options(PRODUCT_FIT_LABELS)}
                      </select>
                    </label>
                    <label>
                      最终广告角色
                      <select
                        value={draft.final_ad_role}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            final_ad_role: event.target.value,
                          })
                        }
                      >
                        {options(AD_ROLE_LABELS)}
                      </select>
                    </label>
                    <label>
                      最终否定建议
                      <select
                        value={draft.final_negative_level}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            final_negative_level: event.target.value,
                          })
                        }
                      >
                        {options(NEGATIVE_LABELS)}
                      </select>
                    </label>
                  </div>
                  <label>
                    审核备注
                    <textarea
                      value={draft.review_note}
                      onChange={(event) =>
                        setDraft({ ...draft, review_note: event.target.value })
                      }
                    />
                  </label>
                </div>
              </section>
              <section className="keyword-reject-section">
                <label>
                  驳回原因
                  <textarea
                    value={rejectReason}
                    onChange={(event) => setRejectReason(event.target.value)}
                    placeholder="例如：产品实际规格不满足该搜索意图"
                  />
                </label>
                <small>
                  驳回只拒绝模型建议，不会自动改为无关词、否定词或变更广告状态。
                </small>
              </section>
            </>
          ) : (
            <section className="keyword-review-section keyword-empty-review">
              <p>该关键词尚未产生分类建议。请先发起 Mock 分析。</p>
            </section>
          )}
        </div>
        <footer>
          {classification?.review_status === "pending_review" && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                mutate(
                  `/api/keywords/${row.id}/classification/accept`,
                  "POST",
                  {},
                  "已接受 AI 建议。",
                )
              }
            >
              <Check size={16} />
              接受建议
            </button>
          )}{" "}
          {classification && classification.review_status !== "rejected" && (
            <button className="secondary" disabled={busy} onClick={saveReview}>
              <Pencil size={16} />
              保存人工修改
            </button>
          )}{" "}
          {classification && classification.review_status !== "accepted" && (
            <button className="danger-button" disabled={busy} onClick={reject}>
              驳回建议
            </button>
          )}
          <button
            className="secondary"
            disabled={busy}
            onClick={() => onAnalyze([row])}
          >
            <RotateCcw size={16} />
            重新分析
          </button>
        </footer>
      </aside>
    </div>
  );
}
