import { X } from "lucide-react";
import { useRef } from "react";
import Overlay from "./Overlay";

export default function Modal({ title, onClose, children, wide = false, dirty = false, onDirtyClose, closeOnBackdrop = true }) {
  const closeRef = useRef(null);
  return (
    <Overlay onClose={onClose} dirty={dirty} onDirtyClose={onDirtyClose} closeOnBackdrop={closeOnBackdrop} initialFocusRef={closeRef}>
      <section className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="icon-button" ref={closeRef} onClick={() => dirty ? onDirtyClose?.("close_button") : onClose?.("close_button")} aria-label="关闭"><X size={18}/></button>
        </header>
        {children}
      </section>
    </Overlay>
  );
}
