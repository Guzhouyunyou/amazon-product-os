import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from "lucide-react";

const ToastContext = createContext(null);
const defaultDuration = { success: 4200, info: 4200, warning: 6200, error: 8200 };
const iconByType = { success: CheckCircle2, info: Info, warning: AlertTriangle, error: XCircle };

function normalizeToast(message, options = {}) {
  const type = ["success", "info", "warning", "error"].includes(options.type) ? options.type : "info";
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    message: typeof message === "string" ? message : "操作未完成，请稍后重试。",
    duration: Number.isFinite(options.duration) ? options.duration : defaultDuration[type],
  };
}

function ToastViewport({ toasts, dismiss }) {
  return <div className="toast-viewport" aria-live="polite" aria-relevant="additions">
    {toasts.map((toast) => {
      const Icon = iconByType[toast.type];
      return <article className={`toast toast-${toast.type}`} key={toast.id} role={toast.type === "error" ? "alert" : "status"}>
        <Icon size={16}/><span>{toast.message}</span><button type="button" onClick={() => dismiss(toast.id)} aria-label="关闭提示"><X size={15}/></button>
      </article>;
    })}
  </div>;
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((items) => items.filter((item) => item.id !== id)), []);
  const notify = useCallback((message, options = {}) => {
    const toast = normalizeToast(message, options);
    setToasts((items) => [...items, toast]);
    if (toast.duration > 0) window.setTimeout(() => dismiss(toast.id), toast.duration);
    return toast.id;
  }, [dismiss]);
  const value = useMemo(() => ({ notify, dismiss }), [dismiss, notify]);
  return <ToastContext.Provider value={value}>{children}<ToastViewport toasts={toasts} dismiss={dismiss}/></ToastContext.Provider>;
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}
