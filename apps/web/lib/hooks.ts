import { useEffect, useRef, useState } from "react";
import { onDataChanged, type Area } from "@/lib/live";
import { POS_SOLD_EVENT } from "@/lib/pos";

export function useDebounce<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

// Returns a stable callback that fires at most once per `delay` ms.
export function useDebounceCallback(fn: () => void, delay = 350) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  return () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(fn, delay);
  };
}

/** Live reloads of one page are at least this far apart. */
const LIVE_GAP_MS = 2_000;

/** Keeps a page current: calls `refresh` as soon as anyone saves something
 *  (lib/live.ts; only for the given `areas`, everything when left out), every
 *  `intervalMs` in case the live connection is down, and when the user comes
 *  back to a tab whose data changed or went stale, or records a sale in the
 *  point of sale panel. Several changes in a row cause one reload. Nothing
 *  runs in a background tab, and nothing re-renders between refreshes. */
export function useAutoRefresh(refresh: () => void, intervalMs = 60_000, areas?: readonly Area[]) {
  const fn = useRef(refresh);
  useEffect(() => { fn.current = refresh; });
  const only = areas?.join(",") ?? "";

  useEffect(() => {
    let last = Date.now();
    let dirty = false;
    let soon: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      if (soon) { clearTimeout(soon); soon = null; }
      if (document.visibilityState !== "visible") return;
      last = Date.now();
      dirty = false;
      fn.current();
    };
    const onChange = (area: Area | null) => {
      if (area && only && !only.split(",").includes(area)) return;
      dirty = true;
      if (soon || document.visibilityState !== "visible") return;
      // Spread out a little, so a whole team's pages don't ask at once.
      soon = setTimeout(tick, Math.max(150, last + LIVE_GAP_MS - Date.now()) + Math.random() * 200);
    };
    const id = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible" && (dirty || Date.now() - last >= intervalMs)) tick();
    };
    const off = onDataChanged(onChange);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(POS_SOLD_EVENT, tick);
    return () => {
      off();
      if (soon) clearTimeout(soon);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(POS_SOLD_EVENT, tick);
    };
  }, [intervalMs, only]);
}
