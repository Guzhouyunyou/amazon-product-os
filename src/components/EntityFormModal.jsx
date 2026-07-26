import { useState } from "react";
import Modal from "./Modal";

const activeMemberOptions = (members, current) => [...new Set([...members.filter((item) => item.status === "启用").map((item) => item.name), current].filter(Boolean))];

export default function EntityFormModal({ title, record = {}, fields, members = [], submitText = "保存", onClose, onSubmit, onDelete }) {
  const [imageUrl, setImageUrl] = useState(record.image_url || "");
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.some((field) => field.name === "image_url")) body.image_url = imageUrl;
    try { await onSubmit(body); } finally { setBusy(false); }
  };
  const imageFile = (file) => {
    if (!file || !file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => setImageUrl(String(reader.result));
    reader.readAsDataURL(file);
  };
  return (
    <Modal title={title} onClose={onClose} wide={fields.length > 10}>
      <form className="form entity-form" onSubmit={submit}>
        <div className="entity-form-grid">{fields.map((field) => {
          const options = field.memberOptions ? activeMemberOptions(members, record[field.name]) : field.options;
          const defaultValue = record[field.name] ?? field.defaultValue ?? "";
          if (field.name === "image_url") return <div className="image-field" key={field.name}><label>产品图片 URL<input value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="/assets/... 或 https://..."/></label><label>从电脑选择图片<input type="file" accept="image/*" onChange={(event) => imageFile(event.target.files?.[0])}/></label>{imageUrl && <img src={imageUrl} alt="产品预览"/>}</div>;
          return <label key={field.name} className={field.wide || field.type === "textarea" ? "wide-field" : ""}>{field.label}
            {field.type === "textarea" ? <textarea name={field.name} defaultValue={defaultValue} required={field.required} placeholder={field.placeholder}/>
              : options ? <select name={field.name} defaultValue={defaultValue}>{field.allowBlank && <option value="">未设置</option>}{options.map((option) => typeof option === "object" ? <option key={option.value} value={option.value}>{option.label}</option> : <option key={option}>{option}</option>)}</select>
                : <input name={field.name} type={field.type || "text"} step={field.step} defaultValue={defaultValue} required={field.required} readOnly={field.readOnly} placeholder={field.placeholder}/>}
          </label>;
        })}</div>
        <div className="modal-form-actions">{onDelete && <button type="button" className="danger-link" onClick={onDelete}>删除记录</button>}<button type="button" className="secondary" onClick={onClose}>取消</button><button className="primary" disabled={busy}>{busy ? "保存中…" : submitText}</button></div>
      </form>
    </Modal>
  );
}
