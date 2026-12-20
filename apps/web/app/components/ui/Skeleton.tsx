"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useBehindSkeleton } from "@/lib/page-load";
import { useLanguage } from "@/lib/language-context";

type Rounded = "md" | "lg" | "xl" | "2xl" | "full";

const ROUNDED_MAP: Record<Rounded, string> = {
  md: "rounded-md",
  lg: "rounded-lg",
  xl: "rounded-xl",
  "2xl": "rounded-2xl",
  full: "rounded-full",
};

/** One shimmer block. Compose these to build page-specific skeletons. */
export default function Skeleton({ className = "h-4 w-full", rounded = "lg" }: { className?: string; rounded?: Rounded }) {
  return <div aria-hidden="true" className={`hgv-shimmer ${ROUNDED_MAP[rounded]} ${className}`} />;
}

/** One placeholder block (see .hgv-shimmer in globals.css). Size it with classes. */
export function Bone({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden="true" className={`hgv-shimmer block rounded-md ${className}`} style={style} />;
}

/**
 * Wraps a skeleton: screen readers hear "Loading" once (role=status,
 * aria-busy) and never the placeholders themselves.
 */
export function SkeletonRegion({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { t } = useLanguage();
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{t("common.loading")}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

// Widths vary from row to row, as real names and values do.
const NAME_W = [176, 232, 148, 204, 256, 164];
const SUB_W = [112, 144, 96, 160, 108, 128];

/** A list or table while it loads: rows as tall as the real ones, with a name,
 *  a line under it and the values on the right. `avatar` adds the round
 *  picture or icon; `slim` is the admin panel's one line per row; `announce`
 *  off inside another SkeletonRegion. */
export function SkeletonRows({ rows = 6, avatar = false, announce = true, slim = false }: { rows?: number; avatar?: boolean; announce?: boolean; slim?: boolean }) {
  const list = slim ? (
    <div className="divide-y divide-slate-100">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-7 items-center gap-2 px-3">
          {avatar && <Bone className="h-5 w-5 shrink-0 !rounded" />}
          <Bone className="h-2.5 max-w-[45%]" style={{ width: NAME_W[i % NAME_W.length] }} />
          <Bone className="mr-auto hidden h-2 sm:block" style={{ width: SUB_W[i % SUB_W.length] }} />
          <Bone className="h-2.5 w-20 shrink-0 max-sm:ml-auto" />
        </div>
      ))}
    </div>
  ) : (
    <div className="divide-y divide-border">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3 compact:px-3 compact:py-1.5">
          {avatar && <Bone className="h-8 w-8 shrink-0 !rounded-full compact:h-7 compact:w-7" />}
          <div className="min-w-0 flex-1 space-y-2 compact:space-y-1.5">
            <Bone className="h-3 max-w-full compact:h-2.5" style={{ width: NAME_W[i % NAME_W.length] }} />
            <Bone className="h-2.5 max-w-[70%] compact:h-2" style={{ width: SUB_W[i % SUB_W.length] }} />
          </div>
          <Bone className="hidden h-3 w-24 sm:block" />
          <Bone className="hidden h-3 w-20 md:block" />
          <Bone className="h-6 w-16 shrink-0 !rounded-full compact:h-5" />
        </div>
      ))}
    </div>
  );
  return announce ? <SkeletonRegion>{list}</SkeletonRegion> : list;
}

// Column widths follow `cols`; how much of it a value fills varies.
const FILL = [78, 62, 88, 54, 70, 82, 48, 66];

/** One of the admin panel's tables while it loads: column names and one slim
 *  line per row. `cols` are the columns' weights; the one at `main` is the
 *  name, with its round picture if `avatar`. Phones show a card per row. */
export function SlimTableSkeleton({ cols, main = 0, rows = 14, avatar = false }: { cols: number[]; main?: number; rows?: number; avatar?: boolean }) {
  const grid = { gridTemplateColumns: cols.map((c) => `minmax(0,${c}fr)`).join(" ") };
  return (
    <SkeletonRegion>
      <div className="hidden h-7 items-center gap-4 border-b border-slate-200 bg-slate-50 px-2 sm:grid" style={grid}>
        {cols.map((_, i) => <Bone key={i} className="h-2" style={{ width: `${Math.min(70, FILL[(i * 3) % 8])}%` }} />)}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className={`border-b border-slate-100 last:border-b-0 ${r > 4 ? "max-sm:hidden" : ""}`}>
          <div className="hidden h-7 items-center gap-4 px-2 sm:grid" style={grid}>
            {cols.map((_, i) => i === main ? (
              <div key={i} className="flex items-center gap-1.5">
                {avatar && <Bone className="h-5 w-5 shrink-0 !rounded-full" />}
                <Bone className="h-2.5" style={{ width: `${FILL[(r * 3 + 1) % 8]}%` }} />
              </div>
            ) : <Bone key={i} className="h-2" style={{ width: `${FILL[(r * 5 + i * 3) % 8]}%` }} />)}
          </div>
          <div className="space-y-2.5 px-3 py-3 sm:hidden">
            <Bone className="h-3" style={{ width: `${FILL[(r * 3 + 1) % 8]}%` }} />
            {[0, 1, 2].map((k) => (
              <div key={k} className="flex justify-between"><Bone className="h-2.5 w-16" /><Bone className="h-2.5" style={{ width: SUB_W[(r + k) % SUB_W.length] }} /></div>
            ))}
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** A figure card while it loads: its label, the number and the note under it.
 *  `slim` is the admin panel's size. */
export function StatSkeleton({ slim = false }: { slim?: boolean }) {
  return slim ? (
    <div aria-hidden="true" className="hgv-card-bone h-[68px] rounded-xl border border-border bg-white px-2.5 py-2">
      <Bone className="h-2 w-20" />
      <Bone className="mt-2.5 h-3 w-14" />
      <Bone className="mt-2.5 h-2 w-24 max-w-full" />
    </div>
  ) : (
    <div aria-hidden="true" className="rounded-xl border border-border bg-white p-3">
      <Bone className="h-2.5 w-20" />
      <Bone className="mt-2.5 h-5 w-24" />
      <Bone className="mt-2.5 h-2 w-16" />
    </div>
  );
}

// Percent of the chart's height.
const BARS = [45, 70, 55, 85, 60, 95, 50, 75, 65, 80, 40, 60];

/** A bar chart while it loads. Give it the real chart's height. */
export function ChartSkeleton({ className = "h-48" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`flex items-end gap-2 sm:gap-3 ${className}`}>
      {BARS.map((h, i) => <Bone key={i} className="flex-1 !rounded-b-none" style={{ height: `${h}%` }} />)}
    </div>
  );
}

/**
 * Whether to show a skeleton for something that is `loading`, following the
 * usual guidance for skeleton screens:
 * - not for the first `delay` ms: a fast answer never flashes a skeleton;
 * - once shown, at least `minShown` ms, so it never blinks.
 * While loading and this is false, show nothing (or what was there before).
 */
export function useSkeleton(loading: boolean, { delay = 180, minShown = 450 } = {}): boolean {
  const behind = useBehindSkeleton(); // the page's own skeleton is up
  const [show, setShow] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    if (behind) return;
    if (loading && !show) {
      const t = setTimeout(() => { shownAt.current = Date.now(); setShow(true); }, delay);
      return () => clearTimeout(t);
    }
    if (!loading && show) {
      const t = setTimeout(() => setShow(false), Math.max(0, minShown - (Date.now() - shownAt.current)));
      return () => clearTimeout(t);
    }
  }, [behind, loading, show, delay, minShown]);
  return show;
}
