import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, FileSearch, Tags } from "lucide-react";

export default function DecisionDashboard({ products, overview, onOpenProduct, onGo }) {
  const product = overview?.product;
  const metrics = [
    ["待审核关键词", overview?.keywordSummary?.pendingReview || 0, Tags, "关键词"],
    ["必填关卡未完成", overview?.gateSummary?.requiredMissing || 0, CheckCircle2, "阶段关卡"],
    ["逾期任务", overview?.taskSummary?.overdue || 0, Clock3, "任务与复盘"],
    ["Listing 检查项", overview?.listingSummary?.checks?.length || 0, FileSearch, "Listing 分析"],
  ];
  return (
    <section className="module-page decision-dashboard">
      <header className="module-header">
        <div><p>Amazon Product OS</p><h1>决策首页</h1><span>聚焦待判断、待推进和待复盘事项；经营执行数据以领星为准。</span></div>
        {product && <button className="primary" onClick={() => onOpenProduct(product.id)}>进入产品项目 <ArrowRight size={17}/></button>}
      </header>
      {product ? <>
        <div className="dashboard-product-context">
          <img src={product.image_url || "/assets/lumbar-support.png"} alt={product.name}/>
          <div><span>当前产品项目</span><strong>{product.name}</strong><small>{product.code} · {product.stage} · {product.owner}</small></div>
          <p>{product.next_action || "尚未设置下一步动作"}</p>
        </div>
        <div className="decision-metric-grid">
          {metrics.map(([label, count, Icon, target]) => <button key={label} onClick={() => onGo(target)}><Icon size={18}/><span>{label}</span><strong>{count}</strong><small>查看并处理 <ArrowRight size={12}/></small></button>)}
        </div>
        <div className="decision-columns">
          <section className="panel-card">
            <div className="panel-title"><div><h2>风险信号</h2><span>基于关卡、关键词、Listing、任务和领星快照</span></div></div>
            <div className="signal-list">{overview.riskSignals?.length ? overview.riskSignals.map((signal, index) => <article key={`${signal.key}-${index}`}><AlertTriangle size={15}/><div><b>{signal.message}</b><small>{signal.level === "high" ? "需优先处理" : "建议关注"}</small></div></article>) : <p className="empty-copy">当前没有需要处理的风险信号。</p>}</div>
          </section>
          <section className="panel-card">
            <div className="panel-title"><div><h2>下一步动作</h2><span>按风险与时限自动汇总</span></div></div>
            <div className="next-action-list">{overview.nextActions?.length ? overview.nextActions.map((action, index) => <button key={`${action.type}-${index}`} onClick={() => onGo(action.type === "阶段关卡" ? "阶段关卡" : "任务与复盘")}><span>{action.type}</span><b>{action.title}</b><ArrowRight size={14}/></button>) : <p className="empty-copy">暂无自动建议，请检查产品下一步动作。</p>}</div>
          </section>
        </div>
      </> : <div className="empty-page">尚无产品项目。请先在“产品项目”中创建产品。</div>}
      <section className="portfolio-strip"><span>产品项目</span><strong>{products.length}</strong><small>数据陈旧：{products.filter((item) => !item.external_sync_at).length} · 高风险：{products.filter((item) => item.risk_status === "紧急").length}</small></section>
    </section>
  );
}
