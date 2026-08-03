import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, Settings } from "lucide-react";
import { navigationItems } from "./app/navigation";
import ConfirmModal from "./components/ConfirmModal";
import EntityFormModal from "./components/EntityFormModal";
import AnalysisCenter from "./features/analysis/AnalysisCenter";
import DecisionDashboard from "./features/dashboard/DecisionDashboard";
import DataImportCenter from "./features/imports/DataImportCenter";
import ProductProjects from "./features/products/ProductProjects";
import ProductWorkspace from "./features/products/ProductWorkspace";
import SystemSettingsPanel from "./features/settings/SystemSettingsPanel";
import TaskReviewCenter from "./features/tasks/TaskReviewCenter";
import { requestJson } from "./lib/http";
import { useToast } from "./components/Toast";
import { useUrlState } from "./lib/urlState";

const emptyData = { products: [], tasks: [], decisions: [], selectionProjects: [], teamMembers: [], systemSettings: [], latestImportBatches: [], currentMember: null };
const stages = ["选品中", "已立项", "开发中", "待上架", "销售中"];
const numericFields = new Set(["target_price", "target_margin", "target_sales", "target_cost", "cost_ceiling", "due_days", "required", "search_volume", "suggested_cpc", "relevance", "organic_rank"]);

const fields = {
  product: [
    { name: "code", label: "产品编号", required: true }, { name: "name", label: "产品名称", required: true },
    { name: "brand", label: "品牌" }, { name: "category", label: "类目", required: true },
    { name: "marketplace", label: "主站点", defaultValue: "美国站" }, { name: "stage", label: "阶段", options: stages },
    { name: "owner", label: "负责人", memberOptions: true }, { name: "risk_status", label: "风险状态", options: ["正常", "需关注", "紧急"] },
    { name: "target_price", label: "目标售价", type: "number", step: "0.01" }, { name: "target_margin", label: "目标毛利率", type: "number", step: "0.01" },
    { name: "positioning", label: "产品定位", type: "textarea" }, { name: "source", label: "需求来源" },
    { name: "next_action", label: "下一步动作", type: "textarea" },
    { name: "lingxing_product_id", label: "领星产品 ID" }, { name: "lingxing_spu", label: "领星 SPU" },
    { name: "parent_asin", label: "父 ASIN" }, { name: "primary_sku", label: "主 SKU" },
    { name: "product_url", label: "外部产品链接", type: "url", wide: true }, { name: "image_url", label: "产品图片" },
  ],
  task: [
    { name: "title", label: "任务名称", required: true, wide: true }, { name: "task_type", label: "任务类型", options: ["研究", "阶段关卡", "关键词审核", "Listing", "经营分析", "复盘", "风险处理"] },
    { name: "assignee", label: "负责人", memberOptions: true }, { name: "collaborators", label: "协作人" },
    { name: "priority", label: "优先级", options: ["高", "中", "低"] }, { name: "status", label: "状态", options: ["待处理", "进行中", "已完成", "已取消"] },
    { name: "due_date", label: "截止日期", type: "date" }, { name: "detail", label: "任务说明", type: "textarea" },
    { name: "completion_note", label: "完成 / 复盘说明", type: "textarea" }, { name: "new_comment", label: "新增评论", type: "textarea", placeholder: "可选：保存任务时同时发布评论" },
  ],
  decision: [
    { name: "title", label: "决策内容", required: true, wide: true }, { name: "decision_type", label: "决策类型", options: ["经营", "选品", "关键词", "Listing", "阶段关卡"] },
    { name: "owner", label: "决策人", memberOptions: true }, { name: "impact", label: "预期影响" },
    { name: "background", label: "背景", type: "textarea" }, { name: "evidence", label: "证据 / 附件路径", type: "textarea" },
    { name: "conclusion", label: "结论", type: "textarea" }, { name: "effective_date", label: "生效日期", type: "date" },
    { name: "review_date", label: "复盘日期", type: "date" }, { name: "review_result", label: "复盘结果", type: "textarea" },
  ],
  selection: [
    { name: "code", label: "项目编号", required: true }, { name: "project_type", label: "项目类型", options: ["新品选品", "老品改良"] },
    { name: "marketplace", label: "站点", defaultValue: "美国站" }, { name: "target_category", label: "目标类目" },
    { name: "stage", label: "阶段", options: ["调研", "评审", "立项", "暂停"] }, { name: "owner", label: "负责人", memberOptions: true },
    { name: "market_evidence", label: "市场证据", type: "textarea" }, { name: "competitor_asins", label: "竞品 ASIN", type: "textarea" },
    { name: "customer_pain_points", label: "客户痛点", type: "textarea" }, { name: "product_opportunity", label: "产品机会", type: "textarea" },
    { name: "differentiation_plan", label: "差异化方案", type: "textarea" }, { name: "patent_compliance_risk", label: "专利 / 合规风险", type: "textarea" },
    { name: "target_price", label: "目标售价", type: "number", step: "0.01" }, { name: "target_margin", label: "目标毛利率", type: "number", step: "0.01" },
    { name: "target_cost", label: "目标成本", type: "number", step: "0.01" }, { name: "cost_ceiling", label: "成本上限", type: "number", step: "0.01" },
    { name: "validation_plan", label: "验证计划", type: "textarea" }, { name: "conclusion", label: "结论", options: ["待定", "继续", "观察", "终止"] },
    { name: "conclusion_reason", label: "结论依据", type: "textarea" }, { name: "lingxing_reference", label: "领星参考", type: "textarea" },
  ],
  listing: [
    { name: "copy_version", label: "文案版本", required: true }, { name: "marketplace", label: "站点" },
    { name: "source_system", label: "来源系统", options: ["manual", "lingxing", "seller_central_export"] },
    { name: "external_listing_id", label: "外部 Listing ID" }, { name: "external_url", label: "外部链接", type: "url", wide: true },
    { name: "synced_at", label: "同步时间" }, { name: "adoption_status", label: "采用状态", options: ["draft", "reviewing", "adopted", "rejected"] },
    { name: "title", label: "标题", type: "textarea" }, { name: "bullets", label: "五点描述", type: "textarea" },
    { name: "search_terms", label: "Search Terms", type: "textarea" }, { name: "review_note", label: "审核备注", type: "textarea" },
  ],
  gate: [
    { name: "title", label: "关卡任务", required: true }, { name: "owner", label: "负责人", memberOptions: true },
    { name: "task_detail", label: "执行内容", type: "textarea" }, { name: "pass_criteria", label: "通过标准", type: "textarea" },
    { name: "due_days", label: "默认时限（天）", type: "number" }, { name: "required", label: "是否必填", options: [{ value: 1, label: "必填" }, { value: 0, label: "可选" }] },
    { name: "status", label: "状态", options: ["待完成", "已完成", "不适用"] }, { name: "evidence_note", label: "凭证说明", type: "textarea" },
  ],
  gateCompletion: [{ name: "evidence_note", label: "凭证说明", type: "textarea", required: true, placeholder: "说明已完成的证据、链接或核验结论" }],
  keyword: [
    { name: "keyword", label: "英文关键词", required: true, wide: true }, { name: "marketplace", label: "站点" },
    { name: "search_volume", label: "搜索量", type: "number" }, { name: "competition", label: "竞争度" },
    { name: "suggested_cpc", label: "建议 CPC", type: "number", step: "0.01" }, { name: "ad_status", label: "投放状态", options: ["未投放", "测试中", "稳定投放", "暂停"] },
    { name: "listing_placement", label: "布局位置", options: ["未布局", "标题", "五点", "Search Terms", "A+"] },
  ],
  member: [
    { name: "name", label: "姓名", required: true }, { name: "role", label: "角色", required: true },
    { name: "email", label: "邮箱", type: "email" }, { name: "status", label: "状态", options: ["启用", "停用"] },
  ],
};

function normalizeBody(body) {
  const next = { ...body };
  for (const name of numericFields) if (next[name] !== undefined && next[name] !== "") next[name] = Number(next[name]);
  delete next.new_comment;
  return next;
}

export function App() {
  const { notify } = useToast();
  const [urlState, setUrlState] = useUrlState({ view: "home", product: "", tab: "", scope: "" });
  const [data, setData] = useState(emptyData);
  const [menu, setMenu] = useState("决策首页");
  const [collapsed, setCollapsed] = useState(false);
  const [activeProductId, setActiveProductId] = useState(null);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [tab, setTab] = useState("概览");
  const [overview, setOverview] = useState(null);
  const [classifier, setClassifier] = useState(null);
  const [modal, setModal] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const loadOverview = useCallback(async (productId) => {
    if (!productId) return setOverview(null);
    try { setOverview(await requestJson(`/api/products/${productId}/decision-overview`)); }
    catch (error) { notify(error.message, { type: "error" }); }
  }, []);
  const load = useCallback(async () => {
    try {
      const next = await requestJson("/api/bootstrap");
      setData(next);
      const urlProductId = Number(urlState.product);
      setActiveProductId((current) => current && next.products.some((product) => product.id === current) ? current : next.products.some((product) => product.id === urlProductId) ? urlProductId : next.activeProduct?.id || next.products[0]?.id || null);
    } catch (error) { notify(error.message, { type: "error" }); }
  }, [notify, urlState.product]);
  useEffect(() => { load(); requestJson("/api/keyword-classifier").then((result) => setClassifier(result.classifier)).catch(() => {}); }, [load]);
  useEffect(() => { if (activeProductId) loadOverview(activeProductId); }, [activeProductId, loadOverview]);

  useEffect(() => {
    const productId = Number(urlState.product);
    if (urlState.view === "product" && data.products.some((item) => item.id === productId)) {
      setActiveProductId(productId); setTab(urlState.tab || "概览"); setWorkspaceOpen(true);
    } else if (urlState.view === "tasks") { setWorkspaceOpen(false); setMenu("任务与复盘"); }
    else if (urlState.view === "imports") { setWorkspaceOpen(false); setMenu("数据接入"); }
  }, [data.products, urlState]);
  const product = useMemo(() => data.products.find((item) => item.id === activeProductId) || data.products[0], [data.products, activeProductId]);
  const refreshAll = async () => { await load(); if (activeProductId) await loadOverview(activeProductId); };
  const openProduct = (id, targetTab = "概览") => { setActiveProductId(id); setTab(targetTab); setWorkspaceOpen(true); setUrlState({ view: "product", product: id, tab: targetTab, scope: "" }, { pathname: `/products/${id}` }); };
  const openEntity = (kind, record = {}, defaults = {}) => setModal({ kind, record: { ...defaults, ...record } });
  const entityConfig = modal && fields[modal.kind];

  const submitEntity = async (rawBody) => {
    const body = normalizeBody(rawBody);
    const record = modal.record || {};
    const productId = overview?.product?.id || activeProductId;
    try {
      if (modal.kind === "gateCompletion") {
        await requestJson(`/api/records/stageGates/${record.id}`, { method: "PATCH", body: { status: "已完成", evidence_note: body.evidence_note } });
        setModal(null); notify("关卡已确认完成。", { type: "success" }); await loadOverview(activeProductId); return;
      } else if (modal.kind === "product") {
        if (record.id) await requestJson(`/api/products/${record.id}`, { method: "PATCH", body });
        else await requestJson("/api/products", { method: "POST", body });
      } else if (modal.kind === "task") {
        const payload = record.id ? body : { ...body, productId };
        const saved = await requestJson(record.id ? `/api/tasks/${record.id}` : "/api/tasks", { method: record.id ? "PATCH" : "POST", body: payload });
        if (rawBody.new_comment?.trim() && saved.id) await requestJson(`/api/tasks/${saved.id}/comments`, { method: "POST", body: { body: rawBody.new_comment.trim(), author: body.assignee || product?.owner || "未分配" } });
      } else if (modal.kind === "decision") {
        const payload = record.id ? body : { ...body, productId };
        await requestJson(record.id ? `/api/decisions/${record.id}` : "/api/decisions", { method: record.id ? "PATCH" : "POST", body: payload });
      } else {
        const resourceMap = { selection: "selectionProjects", listing: "listings", gate: "stageGates", keyword: "keywords", member: "teamMembers" };
        const resource = resourceMap[modal.kind];
        const payload = record.id ? body : {
          ...body,
          ...(modal.kind === "member" ? {} : { product_id: productId }),
          ...(modal.kind === "selection" ? { code: body.code || `SEL-${Date.now().toString().slice(-6)}` } : {}),
          ...(modal.kind === "listing" ? { status: "草稿", copy_version: body.copy_version || `V${Date.now().toString().slice(-3)}` } : {}),
        };
        await requestJson(record.id ? `/api/records/${resource}/${record.id}` : `/api/records/${resource}`, { method: record.id ? "PATCH" : "POST", body: payload });
      }
      setModal(null); notify("已保存到本地数据库。", { type: "success" }); await refreshAll();
    } catch (error) { notify(error.message, { type: "error" }); }
  };

  const deleteEntity = (kind, record) => setConfirm({
    title: "确认删除",
    message: `确认删除“${record.name || record.title || record.code || record.keyword || `#${record.id}`}”？此操作不可恢复。`,
    action: async () => {
      const paths = {
        product: `/api/products/${record.id}`, task: `/api/tasks/${record.id}`, decision: `/api/decisions/${record.id}`,
        selection: `/api/records/selectionProjects/${record.id}`, listing: `/api/records/listings/${record.id}`,
        keyword: `/api/records/keywords/${record.id}`, member: `/api/records/teamMembers/${record.id}`,
      };
      try {
        await requestJson(paths[kind], { method: "DELETE" });
        setModal(null);
        notify("记录已删除。");
        if (kind === "product") {
          const remaining = data.products.find((item) => item.id !== record.id);
          setWorkspaceOpen(false);
          setActiveProductId(remaining?.id || null);
          await load();
          if (remaining?.id) await loadOverview(remaining.id);
        } else {
          await refreshAll();
        }
      }
      catch (error) { notify(error.message, { type: "error" }); }
    },
  });
  const saveSettings = async (settings) => { try { await requestJson("/api/settings", { method: "PUT", body: { settings } }); notify("设置已保存。", { type: "success" }); await load(); } catch (error) { notify(error.message, { type: "error" }); } };
  const updateGate = async (gate, status) => { try { await requestJson(`/api/records/stageGates/${gate.id}`, { method: "PATCH", body: { status } }); notify(status === "已完成" ? "关卡已快速确认完成。" : "关卡已恢复为待完成。", { type: "success" }); await loadOverview(activeProductId); } catch (error) { notify(error.message, { type: "error" }); } };
  const completeGate = (gate) => Number(gate.required) === 1 ? setModal({ kind: "gateCompletion", record: { id: gate.id, evidence_note: gate.evidence_note || "" } }) : updateGate(gate, "已完成");
  const transition = async (stage) => { try { await requestJson(`/api/products/${activeProductId}/stage-transition`, { method: "POST", body: { stage } }); notify(`已进入“${stage}”。`, { type: "success" }); await refreshAll(); } catch (error) { notify(error.message, { type: "error" }); } };
  const rollbackStage = async (stage) => { try { await requestJson(`/api/products/${activeProductId}/stage-rollback`, { method: "POST", body: { stage, editor: product.owner } }); notify(`已回退至“${stage}”。`, { type: "success" }); await refreshAll(); } catch (error) { notify(error.message, { type: "error" }); } };
  const rollbackHistory = async (historyId) => { try { await requestJson(`/api/products/${activeProductId}/history/${historyId}/rollback`, { method: "POST", body: { editor: product.owner } }); notify("字段已回滚并写入审计历史。", { type: "success" }); await refreshAll(); } catch (error) { notify(error.message, { type: "error" }); } };
  const navigateFromDashboard = (target) => {
    if (["阶段关卡", "关键词", "Listing 分析"].includes(target)) openProduct(activeProductId, target);
    else if (target === "任务与复盘") { setWorkspaceOpen(false); setMenu("任务与复盘"); setUrlState({ view: "tasks", product: "", tab: "", scope: "" }, { pathname: "/tasks" }); }
  };

  let content;
  if (workspaceOpen && overview) content = <ProductWorkspace overview={overview} tab={tab} setTab={(nextTab) => { setTab(nextTab); setUrlState({ tab: nextTab }, { pathname: `/products/${activeProductId}` }); }} products={data.products} members={data.teamMembers} currentMember={data.currentMember} onBack={() => { setWorkspaceOpen(false); setMenu("产品项目"); setUrlState({ view: "home", product: "", tab: "" }, { pathname: "/" }); }} onEditProduct={() => openEntity("product", overview.product)} onRollbackHistory={rollbackHistory} onEditGate={(gate) => openEntity("gate", gate)} onCompleteGate={completeGate} onResetGate={(gate) => updateGate(gate, "待完成")} onTransition={transition} onRollbackStage={rollbackStage} onCreateSelection={() => openEntity("selection", {}, { marketplace: product.marketplace, owner: product.owner, stage: "调研", project_type: "新品选品", conclusion: "待定" })} onEditSelection={(record) => openEntity("selection", record)} onCreateListing={(record = {}) => openEntity("listing", record, { marketplace: product.marketplace, source_system: "manual", adoption_status: "draft" })} onEditListing={(record) => openEntity("listing", record)} onCreateTask={() => openEntity("task", {}, { assignee: product.owner, priority: "中", status: "待处理", task_type: "研究" })} onCreateDecision={() => openEntity("decision", {}, { owner: product.owner, decision_type: "经营" })} onEditTask={(record) => openEntity("task", record)} onEditDecision={(record) => openEntity("decision", record)} onCreateKeyword={() => openEntity("keyword", {}, { marketplace: product.marketplace, ad_status: "未投放", listing_placement: "未布局" })} notify={notify} onRefresh={refreshAll}/>;
  else if (menu === "决策首页") content = <DecisionDashboard products={data.products} overview={overview} onOpenProduct={openProduct} onGo={navigateFromDashboard}/>;
  else if (menu === "产品项目") content = <ProductProjects products={data.products} onOpen={openProduct} onCreate={() => openEntity("product", {}, { stage: "选品中", risk_status: "正常", owner: data.teamMembers.find((item) => item.status === "启用")?.name || "未分配" })} onDelete={(record) => deleteEntity("product", record)}/>;
  else if (menu === "分析中心") content = <AnalysisCenter onOpenProduct={openProduct} notify={notify}/>;
  else if (menu === "任务与复盘") content = <TaskReviewCenter tasks={data.tasks} decisions={data.decisions} products={data.products} members={data.teamMembers} currentMember={data.currentMember} initialScope={urlState.scope} onScopeChange={(scope) => setUrlState({ view: "tasks", scope }, { pathname: "/tasks" })} onCreateTask={() => openEntity("task", {}, { assignee: product?.owner, priority: "中", status: "待处理", task_type: "研究" })} onCreateDecision={() => openEntity("decision", {}, { owner: product?.owner, decision_type: "经营" })} onEditTask={(record) => openEntity("task", record)} onEditDecision={(record) => openEntity("decision", record)}/>;
  else if (menu === "数据接入") content = <DataImportCenter products={data.products} activeProductId={activeProductId} onRefresh={refreshAll} notify={notify} onConfirmRollback={(batch, action) => setConfirm({ title: `回滚导入批次 #${batch.id}`, message: "回滚会删除该批次新建的快照，并恢复被覆盖的旧版本。是否继续？", confirmText: "确认回滚", destructive: false, action })}/>;
  else content = <SystemSettingsPanel settings={data.systemSettings} members={data.teamMembers} currentMember={data.currentMember} classifier={classifier} onSave={saveSettings} onCreateMember={() => openEntity("member", {}, { status: "启用" })} onEditMember={(record) => openEntity("member", record)} onDeleteMember={(record) => deleteEntity("member", record)}/>;

  return (
    <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      <aside className="sidebar"><div className="brand-mark"><Boxes size={21}/></div><nav>{navigationItems.map(([label, Icon]) => <button key={label} className={`nav-item ${!workspaceOpen && menu === label ? "selected" : ""}`} onClick={() => { setWorkspaceOpen(false); setMenu(label); const path = label === "任务与复盘" ? "/tasks" : label === "数据接入" ? "/imports" : "/"; setUrlState({ view: label === "任务与复盘" ? "tasks" : label === "数据接入" ? "imports" : "home", product: "", tab: "", scope: "" }, { pathname: path }); }}><Icon size={20}/><span>{label}</span></button>)}</nav><button className={`nav-item settings ${!workspaceOpen && menu === "系统设置" ? "selected" : ""}`} onClick={() => { setWorkspaceOpen(false); setMenu("系统设置"); setUrlState({ view: "settings", product: "", tab: "", scope: "" }, { pathname: "/" }); }}><Settings size={20}/><span>系统设置</span></button><button className="collapse" onClick={() => setCollapsed((value) => !value)}>{collapsed ? "››" : "‹‹"}&nbsp;&nbsp;<span>{collapsed ? "展开" : "收起"}</span></button></aside>
      <main className="main-area">{content}</main>
      {modal && entityConfig && <EntityFormModal title={modal.kind === "gateCompletion" ? "确认完成必填关卡" : `${modal.record?.id ? "编辑" : "新建"}${({ product: "产品项目", task: "任务", decision: "决策", selection: "研究项目", listing: "Listing 版本", gate: "阶段关卡", keyword: "关键词", member: "成员" })[modal.kind]}`} record={modal.record} fields={entityConfig} members={data.teamMembers} onClose={() => setModal(null)} onSubmit={submitEntity} onDelete={modal.record?.id && modal.kind !== "gate" && modal.kind !== "gateCompletion" ? () => deleteEntity(modal.kind, modal.record) : undefined}/>}
      {confirm && <ConfirmModal title={confirm.title} message={confirm.message} confirmText={confirm.confirmText} destructive={confirm.destructive !== false} onClose={() => setConfirm(null)} onConfirm={async () => { const action = confirm.action; setConfirm(null); await action(); }}/>}
    </div>
  );
}
