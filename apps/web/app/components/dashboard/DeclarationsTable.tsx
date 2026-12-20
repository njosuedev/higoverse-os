"use client";

// Tax declarations as slim rows, for the Declarations page and the cards of
// the accountant's Home; and the same added up for each tax.

import type React from "react";
import { taxName } from "@/lib/admin-api";
import { periodLabel, statusOf, taxesOf, type Declaration } from "@/lib/declarations";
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

/** One row for each tax the company has: its declarations, what is due and what is left. */
export function TaxTypesTable({ rows, registered }: { rows: Declaration[]; registered: string[] }) {
  const { t } = useLanguage();
  const { currency } = useShopSettings();
  const taxes = taxesOf(rows, registered).map((tax) => ({ tax, list: rows.filter((d) => d.tax_type.toLowerCase() === tax.toLowerCase()) }));
  const sum = (list: Declaration[], f: (d: Declaration) => number) => list.reduce((n, d) => n + f(d), 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-xs">
        <thead className={HEAD}>
          <tr>
            <th data-primary className="px-3 py-2">{t("decl.tax")}</th><th className="px-3 py-2 text-right">{t("decl.menu")}</th>
            <th className="px-3 py-2 text-right">{t("decl.amount")} ({currency})</th><th className="px-3 py-2 text-right">{t("decl.paid")}</th>
            <th className="px-3 py-2 text-right">{t("decl.left")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {taxes.map(({ tax, list }) => (
            <tr key={tax} className="hover:bg-paper-dim/50">
              <td className="px-3 py-2 font-semibold text-text">{taxName(tax, t)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{list.length || "-"}</td>
              <td className="px-3 py-2 text-right tabular-nums">{num(sum(list, (d) => d.amount))}</td>
              <td className="px-3 py-2 text-right tabular-nums">{num(sum(list, (d) => d.paid))}</td>
              <td className="px-3 py-2 text-right font-semibold tabular-nums">{num(sum(list, leftOf))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
