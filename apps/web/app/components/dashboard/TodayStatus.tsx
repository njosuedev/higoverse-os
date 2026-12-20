"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useReportReady } from "@/lib/home-ready";
import { Car, Sparkles, TriangleAlert, Clock } from "lucide-react";
import CarQuickView from "@/app/components/items/CarQuickView";
import { itemRequest } from "@/lib/product-api";
import { useLanguage } from "@/lib/language-context";
import { useAutoRefresh } from "@/lib/hooks";
import { parseAttributes } from "@/lib/business-layout";

interface CarRow { id: string; name: string; thumbnail?: string | null; attributes?: string | null; created_at?: string | null; selling_price?: number | null }
type Kind = "added" | "fines" | "pending";
/** `day` is the UTC calendar day; `at` the exact time when it's known. */
interface Entry { key: string; kind: Kind; car: CarRow; day: string; at?: string; detail?: string }

const DAYS = 3;

// Status dates are written as UTC calendar days (VehicleGrid `today()`), and
// created_at is a UTC timestamp — so compare everything on the UTC day.
const utcDayOffset = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - offset); return d.toISOString().slice(0, 10); };
/** A UTC timestamp as ISO (the API sends some without a zone). */
const toIso = (ts?: string | null) => {
  if (!ts) return "";
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`);
  return isNaN(d.getTime()) ? "" : d.toISOString();
};
const utcDay = (ts?: string | null) => toIso(ts).slice(0, 10);

async function loadEntries(): Promise<Entry[]> {
  const window = new Set(Array.from({ length: DAYS }, (_, i) => utcDayOffset(i)));
  const [latest, fines, pending] = await Promise.allSettled([
    itemRequest("/products?page=1&limit=100"), // newest first
    itemRequest("/products?page=1&limit=300&status=penalties"),
    itemRequest("/products?page=1&limit=300&status=pending"),
  ]);
  const list = (r: PromiseSettledResult<{ data?: { items?: CarRow[] } }>) => (r.status === "fulfilled" ? r.value?.data?.items ?? [] : []);
  const out: Entry[] = [];
  for (const c of list(latest)) {
    const day = utcDay(c.created_at);
    if (window.has(day)) out.push({ key: `a-${c.id}`, kind: "added", car: c, day, at: toIso(c.created_at) });
  }
  for (const c of list(fines)) {
    const a = parseAttributes(c.attributes);
    const n = Number(a.penalty_count || 0);
    if (n > 0 && a.penalty_checked && window.has(a.penalty_checked)) {
      // The exact time is only meaningful when it was saved on the check day.
      const at = utcDay(a.penalty_saved_at) === a.penalty_checked ? toIso(a.penalty_saved_at) : undefined;
      out.push({ key: `f-${c.id}`, kind: "fines", car: c, day: a.penalty_checked, at, detail: String(n) });
    }
  }
  for (const c of list(pending)) {
    const a = parseAttributes(c.attributes);
    if (a.pending_since && window.has(a.pending_since)) {
      const at = utcDay(a.pending_at) === a.pending_since ? toIso(a.pending_at) : undefined;
      out.push({ key: `p-${c.id}`, kind: "pending", car: c, day: a.pending_since, at, detail: a.buyer_name });
    }
  }
  // What needs action (fines, then pending) before new arrivals, so it never
  // hides behind "+N"; newest first within each.
  const rank: Record<Kind, number> = { fines: 0, pending: 1, added: 2 };
  return out.sort((x, y) => rank[x.kind] - rank[y.kind] || (y.at || y.day).localeCompare(x.at || x.day));
}

/** Car companies: what changed in the last three days — cars added, fines
 *  found, cars put on pending — as three counters, each naming its first
 *  cars (wide screens); a name opens the car's quick view. */
export default function TodayStatus({ leading }: {
  /** Shown first in the top band, at its own width (the stories tray); the
   *  "last 3 days" counters take whatever room is left, so the band is never
   *  half empty however many stories there are. */
  leading?: ReactNode;
}) {
  const { t } = useLanguage();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  useReportReady("today", entries !== null);
  // Sharp covers (the list only carries a small thumbnail).
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<CarRow | null>(null);
  useEffect(() => {
    let alive = true;
    loadEntries().then((e) => { if (alive) setEntries(e); }).catch(() => { if (alive) setEntries([]); });
    return () => { alive = false; };
  }, []);
  useAutoRefresh(useCallback(() => { loadEntries().then(setEntries).catch(() => {}); }, []));

  const kindLabel: Record<Kind, string> = {
    added: t("dash.recent_added"), fines: t("dash.recent_fines"), pending: t("dash.recent_pending"),
  };
  const count = (k: Kind) => entries?.filter((e) => e.kind === k).length ?? 0;
  // Sharp photos for the cards and the counters' little faces (max 30).
  const shownIds = [...new Set((entries ?? []).map((e) => e.car.id))].slice(0, 30).join(",");
  useEffect(() => {
    if (!shownIds) return;
    let alive = true;
    itemRequest(`/products/covers?ids=${shownIds}&size=640`)
      .then((r) => { if (alive && r?.data) setCovers((c) => ({ ...c, ...r.data })); })
      .catch(() => {});
    return () => { alive = false; };
  }, [shownIds]);

  const TILE: Record<Kind, { icon: typeof Car; tone: string }> = {
    added: { icon: Sparkles, tone: "bg-emerald-50 text-emerald-700" },
    fines: { icon: TriangleAlert, tone: "bg-red-50 text-red-700" },
    pending: { icon: Clock, tone: "bg-amber-50 text-amber-700" },
  };

  return (
    <div className="space-y-2">
      {/* ── Top band: stories at their own width, counters fill the rest ── */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
        {leading && <div className="min-w-0 max-w-full shrink-0 empty:hidden lg:max-w-[58%]">{leading}</div>}
        <section aria-label={t("dash.last_3_days")} className="flex min-w-0 flex-1 flex-col rounded-xl border border-border bg-white p-2">
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">{t("dash.last_3_days")}</h2>
          </div>
          <div className="grid flex-1 grid-cols-3 gap-2">
            {(["added", "pending", "fines"] as Kind[]).map((k) => {
              const n = count(k);
              const { icon: Icon, tone } = TILE[k];
              const ofKind = (entries ?? []).filter((e) => e.kind === k);
              const faces = ofKind.slice(0, 3);
              return (
                <div key={k} className="flex min-h-[72px] min-w-0 flex-col justify-start rounded-lg border border-border p-2 text-left">
                  <span className="flex items-start justify-between gap-2">
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full ${tone}`}><Icon size={12} /></span>
                    {/* Who it is: up to three photos of those cars */}
                    {faces.length > 0 && (
                      <span className="hidden -space-x-2 sm:flex">
                        {faces.map((e) => {
                          const src = covers[e.car.id] || e.car.thumbnail;
                          return src
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img key={e.key} src={src} alt="" className="h-6 w-6 rounded-full border-2 border-white object-cover" />
                            : <span key={e.key} className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-paper-dim"><Car size={12} className="text-text-faint" /></span>;
                        })}
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 block min-w-0">
                    <span className="hgv-figure block text-lg font-bold leading-none text-text">{entries ? n : "–"}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-text-muted">{kindLabel[k]}</span>
                    {/* Which cars, on wide screens: the tile's spare room put to use */}
                    {ofKind.length > 0 && (
                      <span className="mt-1 hidden border-t border-border pt-1 lg:block">
                        {ofKind.slice(0, 2).map((e) => {
                          const plate = parseAttributes(e.car.attributes).plate_no;
                          return (
                            <button key={e.key} type="button" onClick={() => setOpen(e.car)}
                              className="block w-full truncate text-left text-[11px] text-text-faint hover:text-ink hover:underline">{e.car.name}{plate ? ` · ${plate}` : ""}</button>
                          );
                        })}
                        {ofKind.length > 2 && <span className="block text-[11px] font-medium text-text-muted">{t("dash.n_more").replace("{n}", String(ofKind.length - 2))}</span>}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {open && <CarQuickView productId={open.id} cover={covers[open.id] || open.thumbnail} onClose={() => setOpen(null)} />}
    </div>
  );
}
