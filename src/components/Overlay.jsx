import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/** Shared primitive for the app's modal and drawer surfaces. */
export default function Overlay({
  children,
  className = "modal-backdrop",
  onClose,
  closeOnBackdrop = true,
  closeOnEsc = true,
  dirty = false,
  onDirtyClose,
  initialFocusRef,
}) {
  const triggerRef = useRef(null);
  const requestClose = useCallback((reason) => {
    if (dirty) {
      onDirtyClose?.(reason);
      return;
    }
    onClose?.(reason);
  }, [dirty, onClose, onDirtyClose]);

  useEffect(() => {
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event) => {
      if (event.key === "Escape" && closeOnEsc) {
        event.preventDefault();
        requestClose("escape");
      }
    };
    document.addEventListener("keydown", onKeyDown);
    window.setTimeout(() => initialFocusRef?.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = originalOverflow;
      triggerRef.current?.focus?.();
    };
  }, [closeOnEsc, initialFocusRef, requestClose]);

  return createPortal(<div className={className} onMouseDown={(event) => {
    if (event.target === event.currentTarget && closeOnBackdrop) requestClose("backdrop");
  }}>{children}</div>, document.body);
}
