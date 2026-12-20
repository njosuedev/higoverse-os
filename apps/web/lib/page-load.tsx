"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

// One loader per page. A page and the boxes on it load at their own pace, but
// the person sees a single skeleton until all of them have their first data,
// then the whole page at once. Each part says it is still loading with
// usePageLoading; LoadGate keeps the skeleton up until nobody is. Once a page
// has been shown it stays: later refreshes happen in place.

const Gate = createContext<{ report: (id: string, loading: boolean) => void; closed: boolean } | null>(null);

/** A part that never answers can't hold the page back for longer than this. */
const MAX_WAIT = 10_000;

/** Says whether this part of the page still waits for its first data. A
 *  failure counts as loaded: the part then shows its own message. */
export function usePageLoading(loading: boolean) {
  const report = useContext(Gate)?.report;
  const id = useId();
  useLayoutEffect(() => {
    if (!report) return;
    report(id, loading);
    return () => report(id, false);
  }, [report, id, loading]);
}

/** Whether the page around is still behind its skeleton. */
export function useBehindSkeleton(): boolean {
  return useContext(Gate)?.closed ?? false;
}

function Hold({ loading }: { loading: boolean }) {
  usePageLoading(loading);
  return null;
}

/** `children` behind `skeleton` until every part of them has loaded. `id`: the
 *  page shown; another one starts again. `loading` holds it from outside. */
export function LoadGate({ id, skeleton, loading = false, children }: {
  id: string; skeleton: ReactNode; loading?: boolean; children: ReactNode;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  const pending = useRef(new Set<string>());
  const current = useRef(id);
  const open = opened === id;

  const report = useCallback((part: string, busy: boolean) => {
    if (busy) { pending.current.add(part); return; }
    if (!pending.current.delete(part)) return;
    // After this update is complete: a part that just mounted may be loading.
    queueMicrotask(() => {
      if (pending.current.size > 0) return;
      setOpened((was) => {
        if (was !== current.current) setFading(true);
        return current.current;
      });
    });
  }, []);

  // Runs after the parts' own effects: a page with nothing to wait for shows
  // at once, without its skeleton flashing first.
  useLayoutEffect(() => {
    current.current = id;
    if (pending.current.size === 0) setOpened(id);
  }, [id]);

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setOpened(id), MAX_WAIT);
    return () => clearTimeout(timer);
  }, [open, id]);

  const value = useMemo(() => ({ report, closed: !open }), [report, open]);
  return (
    <Gate.Provider value={value}>
      {!open && skeleton}
      <div className={open ? (fading ? "hgv-fade-in" : "") : "invisible h-0 overflow-hidden"} inert={!open} aria-hidden={!open}
        // The fade is taken off once done, so pop-ups stay above the top bar.
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) setFading(false); }}>
        <Hold loading={loading} />
        {children}
      </div>
    </Gate.Provider>
  );
}
