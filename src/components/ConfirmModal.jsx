import { AlertTriangle, Trash2 } from "lucide-react";

export default function ConfirmModal({ title = "确认删除", message, confirmText = "确认删除", onClose, onConfirm, destructive = true }) {
  return (
    <div className="modal-backdrop delete-backdrop" onMouseDown={onClose}>
      <section className="delete-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="delete-icon"><AlertTriangle size={21}/></div>
        <div><h2>{title}</h2><p>{message}</p></div>
        <div className="delete-actions">
          <button className="secondary" onClick={onClose}>取消</button>
          <button className={destructive ? "danger-button" : "primary"} onClick={onConfirm}>
            {destructive && <Trash2 size={15}/>}
            {confirmText}
          </button>
        </div>
      </section>
    </div>
  );
}
