"use client";

// Tax declarations as slim rows, for the Declarations page and the cards of
// the accountant's Home, where they show in a centred grid with page numbers.

import { useState } from "react";
import { taxName, type TaxDates } from "@/lib/admin-api";
import { periodLabel, statusOf, today, type Declaration } from "@/lib/declarations";
import { useLanguage } from "@/lib/language-context";
import { useShopSettings } from "@/lib/shop-settings-context";

const BADGE = {
  current: "bg-ink-soft text-ink", late: "bg-warning-soft text-warning",
  unpaid: "bg-accent-soft text-accent-dark", paid: "bg-success-soft text-success",
};
const HEAD = "bg-slate-50 text-left text-[11px] uppercase tracking-wide text-text-faint";
const num = (n: number) => (n ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "-");
const leftOf = (d: Declaration) => Math.max(0, d.amount - d.paid);

export default function DeclarationsTable({ rows, actions }: { rows: Declaration[]; actions?: (d: Declaration) => React.ReactNode }) {
  const { t, lang } = useLanguage();
  const { currency } = useShopSettings();
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-xs">
        <thead className={HEAD}>
          <tr>
            <th data-primary className="px-3 py-2">{t("decl.tax")}</th><th className="px-3 py-2">{t("decl.period")}</th>
            <th className="px-3 py-2">{t("decl.status")}</th><th className="px-3 py-2">{t("decl.due")}</th>
            <th className="px-3 py-2">{t("decl.declared_on")}</th><th className="px-3 py-2 text-right">{t("decl.amount")} ({currency})</th>
            <th className="px-3 py-2 text-right">{t("decl.left")}</th><th className="px-3 py-2">{t("decl.reference")}</th>
            {actions && <th className="px-3 py-2"><span className="sr-only">{t("common.edit")}</span></th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((d) => {
            const s = statusOf(d);
            return (
              <tr key={d.id} className="hover:bg-paper-dim/50">
                <td className="px-3 py-2 font-semibold text-text" title={d.notes ?? undefined}>{taxName(d.tax_type, t)}</td>
                <td className="px-3 py-2 capitalize">{periodLabel(d.period, lang)}</td>
                <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${BADGE[s]}`}>{t(`decl.card_${s}`)}</span></td>
                <td className="px-3 py-2 tabular-nums">{d.due_date}</td>
                <td className="px-3 py-2 tabular-nums">{d.declared_on ?? "-"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{num(d.amount)}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{num(leftOf(d))}</td>
                <td className="px-3 py-2">{d.reference ?? "-"}</td>
                {actions && <td className="px-3 py-2">{actions(d)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Days as RRA writes them: 27/03/2026. */
const dmy = (d?: string | null) => (d ? d.split("-").reverse().join("/") : "");

const CELL = "border-border sm:border px-3 py-2 text-center compact:!py-1.5";
/** A grid with lines all around and everything centred, as on the RRA portal. */
function Grid({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse whitespace-nowrap text-xs text-text">
        <thead className="bg-slate-50 text-text-muted">
          <tr>{head.map((h, i) => <th key={h} {...(i === 0 ? { "data-primary": true } : {})} className={`${CELL} font-semibold`}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const PER_PAGE = 10;
/** The page numbers in the middle, the totals on the right. */
function Paged<R>({ rows, children }: { rows: R[]; children: (rows: R[]) => React.ReactNode }) {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const at = Math.min(page, pages);
  return (
    <>
      {children(rows.slice((at - 1) * PER_PAGE, at * PER_PAGE))}
      <div className="mt-2.5 grid items-center gap-2 sm:grid-cols-[1fr_auto_1fr]">
        <span className="max-sm:hidden" />
        <nav aria-label={t("decl.pages")} className="flex flex-wrap justify-center gap-1">
          {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" onClick={() => setPage(n)} aria-current={n === at ? "page" : undefined}
              className={`h-7 min-w-7 rounded px-2 text-xs font-semibold ${n === at ? "bg-ink text-white" : "border border-border text-text-muted hover:bg-paper-dim"}`}>{n}</button>
          ))}
        </nav>
        <p className="text-center text-[11px] text-text-faint sm:text-right">[ {t("decl.total").replace("{n}", String(rows.length)).replace("{p}", String(pages))} ]</p>
      </div>
    </>
  );
}

/** The taxes the company is registered for: since when, and whether still active. */
export function TaxTypesGrid({ taxes, registered, dates }: { taxes: string[]; registered: string[]; dates: TaxDates }) {
  const { t } = useLanguage();
  return (
    <Paged rows={taxes}>{(page) => (
      <Grid head={[t("decl.type"), t("decl.start"), t("decl.closing"), t("decl.status_types")]}>
        {page.map((tax) => {
          const d = dates[tax];
          // A tax only known from a declaration: the admin hasn't listed it.
          const status = !registered.includes(tax) ? "-" : d?.end && d.end < today() ? t("decl.inactive") : t("decl.active");
          return (
            <tr key={tax} className="hover:bg-paper-dim/50">
              <td className={CELL}>{taxName(tax, t)}</td><td className={`${CELL} tabular-nums`}>{dmy(d?.start)}</td>
              <td className={`${CELL} tabular-nums`}>{dmy(d?.end)}</td><td className={CELL}>{status}</td>
            </tr>
          );
        })}
      </Grid>
    )}</Paged>
  );
}

/** Declarations in the same grid, for the other cards. */
export function DeclarationsGrid({ rows, reference = false }: { rows: Declaration[]; reference?: boolean }) {
  const { t, lang } = useLanguage();
  const { currency } = useShopSettings();
  return (
    <Paged rows={rows}>{(page) => (
      <Grid head={[t("decl.type"), t("decl.period"), t("decl.due"), t("decl.declared_on"), `${t("decl.amount")} (${currency})`, t("decl.paid"), t("decl.left"), t("decl.status"), ...(reference ? [t("decl.reference")] : [])]}>
        {page.map((d) => (
          <tr key={d.id} className="hover:bg-paper-dim/50">
            <td className={CELL} title={d.notes ?? undefined}>{taxName(d.tax_type, t)}</td><td className={`${CELL} capitalize`}>{periodLabel(d.period, lang)}</td>
            <td className={`${CELL} tabular-nums`}>{dmy(d.due_date)}</td><td className={`${CELL} tabular-nums`}>{dmy(d.declared_on)}</td>
            <td className={`${CELL} tabular-nums`}>{num(d.amount)}</td><td className={`${CELL} tabular-nums`}>{num(d.paid)}</td>
            <td className={`${CELL} tabular-nums`}>{num(leftOf(d))}</td><td className={CELL}>{t(`decl.card_${statusOf(d)}`)}</td>
            {reference && <td className={CELL}>{d.reference ?? "-"}</td>}
          </tr>
        ))}
      </Grid>
    )}</Paged>
  );
}
