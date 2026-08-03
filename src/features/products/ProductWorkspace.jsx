import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, ClipboardCheck, Edit3, ExternalLink, Tags } from "lucide-react";
import { productTabs } from "../../app/navigation";
import KeywordWorkbench from "../keywords/KeywordWorkbench";
import ListingAnalysisPanel from "../listing/ListingAnalysisPanel";
import OperationsAnalysisPanel from "../operations/OperationsAnalysisPanel";
import SelectionPanel from "../selection/SelectionPanel";
import TaskReviewCenter from "../tasks/TaskReviewCenter";
import ProductContextPanel from "./ProductContextPanel";
import StageGatePanel from "./StageGatePanel";

function Overview({ overview, onTab }) {
  const metrics = [
    ["阶段完成", `${overview.gateSummary.completed}/${overview.gateSummary.total}`, CheckCircle2, "阶段关卡"],
    ["关键词待审", overview.keywordSummary.pendingReview, Tags, "关键词"],
    ["Listing 问题", overview.listingSummary.checks.length, AlertTriangle, "Listing 分析"],
    ["待办 / 逾期", `${overview.taskSummary.pending}/${overview.taskSummary.overdue}`, ClipboardCheck, "任务与决策"],
  ];
  return (
    <section className="workspace-overview">
      <div className="overview-metric-grid">{metrics.map(([label, value, Icon, tab]) => <button key={label} onClick={() => onTab(tab)}><Icon size={17}/><span>{label}</span><strong>{value}</strong><ArrowRight size={14}/></button>)}</div>
      <div className="decision-columns">
        <section className="panel-card"><div className="panel-title"><div><h2>决策风险</h2><span>当前产品的优先处理信号</span></div></div><div className="signal-list">{overview.riskSignals.length ? overview.riskSignals.map((signal, index) => <article key={`${signal.key}-${index}`}><AlertTriangle size={15}/><div><b>{signal.message}</b><small>{signal.level === "high" ? "高优先级" : "需关注"}</small></div></article>) : <p className="empty-copy">当前没有识别到风险信号。</p>}</div></section>
        <section className="panel-card"><div className="panel-title"><div><h2>下一步动作</h2><span>从关卡、逾期任务和风险生成</span></div></div><div className="next-action-list">{overview.nextActions.length ? overview.nextActions.map((action, index) => <button key={index} onClick={() => onTab(action.type === "阶段关卡" ? "阶段关卡" : "任务与决策")}><span>{action.type}</span><b>{action.title}</b><ArrowRight size={14}/></button>) : <p className="empty-copy">暂无自动动作。</p>}</div></section>
      </div>
      <section className="panel-card operations-status-card"><div className="panel-title"><div><h2>领星数据状态</h2><span>经营快照只读</span></div><button className="table-edit" onClick={() => onTab("经营分析")}>查看经营分析</button></div>{overview.operationsSnapshot.latest ? <div className="operations-status-row"><p><span>期间</span><b>{overview.operationsSnapshot.latest.period_start} 至 {overview.operationsSnapshot.latest.period_end}</b></p><p><span>来源</span><b>领星 · 批次 #{overview.operationsSnapshot.latest.batch_id}</b></p><p><span>币种</span><b>{overview.operationsSnapshot.latest.currency}</b></p><p><span>新鲜度</span><b>{overview.operationsSnapshot.freshness.status}</b></p></div> : <p className="empty-copy">尚未导入领星经营快照。导入后可查看销售、广告、利润和库存分析。</p>}</section>
    </section>
  );
}

export default function ProductWorkspace({
  overview, tab, setTab, products, members, currentMember, onBack, onEditProduct, onRollbackHistory,
  onEditGate, onCompleteGate, onResetGate, onTransition, onRollbackStage,
  onCreateSelection, onEditSelection, onCreateListing, onEditListing,
  onCreateTask, onCreateDecision, onEditTask, onEditDecision, onCreateKeyword,
  notify, onRefresh,
}) {
  const product = overview.product;
  return (
    <>
      <header className="product-header decision-product-header">
        <button className="back-button" onClick={onBack} title="返回产品项目"><ArrowLeft size={17}/></button>
        <div className="product-photo"><img src={product.image_url || "/assets/lumbar-support.png"} alt={product.name}/></div>
        <div className="product-title"><h1>{product.name}</h1><p>内部编码　{product.code}{product.product_url && <a className="copy" title="打开产品链接" href={product.product_url} target="_blank" rel="noreferrer"><ExternalLink size={13}/></a>}</p><span className="status-chip">{product.stage}</span><p className="category">{product.brand || "未设置品牌"}　{product.marketplace}　·　{product.category}</p></div>
        <div className="header-actions"><button className="secondary" onClick={onEditProduct}><Edit3 size={15}/>编辑产品</button><button className="primary" onClick={onCreateTask}>新建任务</button></div>
      </header>
      <section className="stats-strip decision-stats">
        <div className="stat"><span>产品负责人</span><strong>{product.owner || "未分配"}</strong></div>
        <div className="stat"><span>领星关联</span><strong>{product.lingxing_spu || product.primary_sku || "未关联"}</strong></div>
        <div className="stat"><span>目标售价</span><strong>{product.target_price || "待设置"}</strong></div>
        <div className="stat"><span>目标毛利率</span><strong>{product.target_margin ? `${product.target_margin}%` : "待设置"}</strong></div>
        <div className="stat"><span>经营快照</span><strong>{overview.operationsSnapshot.freshness.status}</strong></div>
        <div className="stat"><span>下一步动作</span><strong>{product.next_action || "待安排"}</strong></div>
      </section>
      <div className="tabs decision-tabs">{productTabs.map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</div>
      {tab === "概览" && <Overview overview={overview} onTab={setTab}/>}
      {tab === "产品上下文" && <ProductContextPanel product={product} overview={overview} onEditProduct={onEditProduct} onRollbackHistory={onRollbackHistory} notify={notify} onRefresh={onRefresh}/>}
      {tab === "阶段关卡" && <StageGatePanel product={product} gates={overview.gateSummary.gates} onEdit={onEditGate} onComplete={onCompleteGate} onReset={onResetGate} onTransition={onTransition} onRollback={onRollbackStage}/>}
      {tab === "选品/改品" && <SelectionPanel projects={overview.selectionProjects} onCreate={onCreateSelection} onEdit={onEditSelection}/>}
      {tab === "关键词" && <KeywordWorkbench product={product} onCreate={onCreateKeyword} onNotice={notify} onRefreshBootstrap={onRefresh}/>}
      {tab === "Listing 分析" && <ListingAnalysisPanel product={product} onCreate={onCreateListing} onEdit={onEditListing} notify={notify}/>}
      {tab === "经营分析" && <OperationsAnalysisPanel product={product} notify={notify}/>}
      {tab === "任务与决策" && <TaskReviewCenter tasks={overview.taskSummary.tasks} decisions={overview.decisions} products={products} members={members} currentMember={currentMember} productId={product.id} onCreateTask={onCreateTask} onCreateDecision={onCreateDecision} onEditTask={onEditTask} onEditDecision={onEditDecision}/>}
    </>
  );
}
