import { Database, Edit3, Plus, ShieldCheck } from "lucide-react";
import { useMemo } from "react";

export default function SystemSettingsPanel({ settings, members, classifier, onSave, onCreateMember, onEditMember, onDeleteMember }) {
  const values = useMemo(() => Object.fromEntries(settings.map((item) => [item.setting_key, item.setting_value])), [settings]);
  return (
    <section className="module-page settings-panel">
      <header className="module-header"><div><p>Local Workspace</p><h1>系统设置</h1><span>仅保留工作区、分类器、领星映射、成员和本地数据安全配置。</span></div></header>
      <div className="settings-grid-new">
        <section className="panel-card"><div className="panel-title"><div><h2>工作区默认值</h2><span>用于新建项目与导入预填</span></div></div><form className="settings-form" onSubmit={(event) => { event.preventDefault(); onSave(Object.fromEntries(new FormData(event.currentTarget))); }}><label>工作区名称<input name="workspace_name" defaultValue={values.workspace_name || "Amazon Product OS"}/></label><label>默认站点<input name="default_marketplace" defaultValue={values.default_marketplace || "美国站"}/></label><label>默认币种<select name="default_currency" defaultValue={values.default_currency || "CNY"}>{["CNY", "USD", "EUR", "GBP", "JPY"].map((item) => <option key={item}>{item}</option>)}</select></label><label>低置信度阈值<input name="keyword_low_confidence_threshold" type="number" step="0.01" min="0" max="1" defaultValue={values.keyword_low_confidence_threshold || "0.75"}/></label><label>领星站点映射<textarea name="lingxing_marketplace_mapping" defaultValue={values.lingxing_marketplace_mapping || ""} placeholder="US=美国站"/></label><label>领星店铺映射<textarea name="lingxing_store_mapping" defaultValue={values.lingxing_store_mapping || ""} placeholder="领星店铺名=内部店铺名"/></label><button className="primary">保存设置</button></form></section>
        <section className="panel-card classifier-status"><div className="panel-title"><div><h2>关键词分类器</h2><span>API Key 仅从服务端环境变量读取</span></div></div><p><ShieldCheck size={17}/><span>Provider</span><b>{classifier?.provider || "未配置"}</b></p><p><span>模型</span><b>{classifier?.model || "—"}</b></p><p><span>Prompt</span><b>{classifier?.promptVersion || "—"}</b></p><p><span>Taxonomy</span><b>{classifier?.taxonomyVersion || "—"}</b></p><div className="security-note">页面不会读取、显示或回传 DeepSeek API Key。</div></section>
      </div>
      <section className="panel-card members-card"><div className="panel-title"><div><h2>团队成员</h2><span>负责人下拉框仅显示启用成员</span></div><button className="secondary" onClick={onCreateMember}><Plus size={15}/>新增成员</button></div><div className="member-list">{members.map((member) => <article key={member.id}><div><b>{member.name}</b><small>{member.role} · {member.email || "无邮箱"}</small></div><span>{member.status}</span><button className="table-edit" onClick={() => onEditMember(member)}><Edit3 size={13}/>编辑</button><button className="table-delete" onClick={() => onDeleteMember(member)}>删除</button></article>)}</div></section>
      <section className="panel-card local-data-card"><div className="panel-title"><div><h2>本地数据</h2><span>SQLite、本地备份与导出</span></div></div><p><Database size={18}/><b>数据库由本地 API 服务管理</b><span>具体路径不返回前端；备份文件保存在项目 data/backups。</span></p></section>
    </section>
  );
}
