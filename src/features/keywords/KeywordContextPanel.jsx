import { useEffect, useMemo, useState } from "react";
import { Save, X } from "lucide-react";
import { requestJson } from "../../lib/http";

const arrayFields = [
  ["materials", "材质"], ["colors", "颜色"], ["compatible_objects", "兼容对象"], ["compatible_specs", "兼容规格"], ["target_audiences", "目标人群"], ["use_scenarios", "使用场景"], ["core_functions", "核心功能"], ["unsupported_functions", "不支持功能"], ["irrelevant_objects", "明确无关对象"], ["conditional_objects", "条件判断对象"],
];
const toLines = (items) => Array.isArray(items) ? items.join("\n") : String(items || "");
const fromLines = (value) => String(value || "").split(/[\n,，]/).map((item) => item.trim()).filter(Boolean);

export default function KeywordContextPanel({ productId, context, onClose, onSaved, notify }) {
  const [draft, setDraft] = useState(context); const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(context), [context]);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(context), [draft, context]);
  const save = async () => {
    setSaving(true);
    try {
      const payload = { standard_name: draft.standard_name || "", product_form: draft.product_form || "", notes: draft.notes || "" };
      arrayFields.forEach(([field]) => { payload[field] = fromLines(draft[field]); });
      const result = await requestJson(`/api/products/${productId}/keyword-context`, { method: "PUT", body: payload });
      notify("关键词分析上下文已保存。"); onSaved(result.context); onClose();
    } catch (error) { notify(error.message); } finally { setSaving(false); }
  };
  return <div className="keyword-overlay" onMouseDown={onClose}><aside className="keyword-context-drawer" onMouseDown={(event) => event.stopPropagation()}><header><div><p>产品级配置</p><h2>关键词分析上下文</h2></div><button className="icon-button" onClick={onClose}><X size={18}/></button></header><div className="keyword-context-form"><div className="keyword-context-tip">该信息会写入本地数据库，并作为后续 Mock / AI 分类的产品判断依据。</div><div className="keyword-form-grid"><label>产品标准名称<input value={draft.standard_name || ""} onChange={(event) => setDraft({ ...draft, standard_name: event.target.value })} placeholder="例如 Trading card display stand"/></label><label>产品形态<input value={draft.product_form || ""} onChange={(event) => setDraft({ ...draft, product_form: event.target.value })} placeholder="例如 Desktop acrylic stand"/></label></div>{arrayFields.map(([field, label]) => <label key={field} className="keyword-context-field">{label}<textarea value={toLines(draft[field])} onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} placeholder="每行一个，也可用逗号分隔"/></label>)}<label className="keyword-context-field">补充说明<textarea value={draft.notes || ""} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder="补充规格、边界或判断依据"/></label></div><footer><span>{dirty ? "存在未保存修改" : `上下文版本 ${draft.context_version || 0}`}</span><button className="secondary" onClick={onClose}>取消</button><button className="primary" disabled={saving || !dirty} onClick={save}><Save size={16}/>{saving ? "保存中…" : "保存上下文"}</button></footer></aside></div>;
}
