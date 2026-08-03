import { useCallback, useEffect, useState } from "react";

const hasWindow = () => typeof window !== "undefined";

export function readUrlState(defaults = {}) {
  if (!hasWindow()) return { ...defaults };
  const params = new URLSearchParams(window.location.search);
  const state = Object.fromEntries(Object.keys(defaults).map((key) => [key, params.get(key) ?? defaults[key]]));
  const [, area, id] = window.location.pathname.split("/");
  if (area === "products" && id) return { ...state, view: "product", product: id };
  if (area === "tasks") return { ...state, view: "tasks" };
  if (area === "imports") return { ...state, view: "imports" };
  return state;
}

export function writeUrlState(changes, { replace = false, pathname } = {}) {
  if (!hasWindow()) return;
  const url = new URL(window.location.href);
  Object.entries(changes).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  });
  window.history[replace ? "replaceState" : "pushState"]({}, "", `${pathname || url.pathname}${url.search}${url.hash}`);
}

/** Minimal History API state hook for existing screen-level state. */
export function useUrlState(defaults) {
  const [state, setState] = useState(() => readUrlState(defaults));
  useEffect(() => {
    const onPopState = () => setState(readUrlState(defaults));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [defaults]);
  const update = useCallback((changes, options) => {
    writeUrlState(changes, options);
    setState((current) => ({ ...current, ...Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value ?? defaults[key] ?? ""])) }));
  }, [defaults]);
  return [state, update];
}
