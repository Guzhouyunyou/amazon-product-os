import { AlertTriangle, Trash2 } from "lucide-react";
import { useRef } from "react";
import Overlay from "./Overlay";

export default function ConfirmModal({ title = "确认删除", message, confirmText = "确认删除", onClose, onConfirm, destructive = true }) {
  const cancelRef = useRef(null);
  return (
    <Overlay className="modal-backdrop delete-backdrop" onClose={onClose} initialFocusRef={cancelRef}>
      <section className="delete-modal" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="delete-icon"><AlertTriangle size={21}/></div>
        <div><h2>{title}</h2><p>{message}</p></div>
        <div className="delete-actions">
          <button className="secondary" ref={cancelRef} onClick={onClose}>取消</button>
          <button className={destructive ? "danger-button" : "primary"} onClick={onConfirm}>
            {destructive && <Trash2 size={15}/>}
            {confirmText}
          </button>
        </div>
      </section>
    </Overlay>
  );
}
