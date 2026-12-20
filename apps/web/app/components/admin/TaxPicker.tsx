"use client";

import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { isListedTax, TAX_TYPES, taxName, type TaxDates } from "@/lib/admin-api";

const input = "w-full h-10 rounded-lg border border-slate-200 px-3 text-sm focus:outline-none focus:border-[#0a66c2]";

/** The taxes a company is registered for: tap to choose, or type another. */
export default function TaxPicker({ value, onChange, t, label }: {
  value: string[]; onChange: (v: string[]) => void; t: (k: string) => string; label?: string;
}) {
  const [other, setOther] = useState("");
  const toggle = (c: string) => onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
  const add = () => {
    const name = other.replace(/\s+/g, " ").trim();
    // A tax typed by its name on our list is that tax, not another one.
    const code = TAX_TYPES.find((c) => c === name.toLowerCase() || taxName(c, t).toLowerCase() === name.toLowerCase()) ?? name;
    if (code && !value.some((x) => x.toLowerCase() === code.toLowerCase())) onChange([...value, code]);
    setOther("");
  };
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-semibold text-slate-600">{label ?? t("clients.taxes")}</legend>
      <div className="flex flex-wrap gap-1.5">
        {[...TAX_TYPES, ...value.filter((x) => !isListedTax(x))].map((c) => {
          const on = value.includes(c);
          return (
            <button key={c} type="button" aria-pressed={on} onClick={() => toggle(c)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${on ? "border-ink bg-ink text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
              {on && <Check size={11} />} {taxName(c, t)}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2">
        <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={60} placeholder={t("clients.other_tax")} aria-label={t("clients.other_tax")}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} onBlur={add} className={input} />
        <button type="button" onClick={add} disabled={!other.trim()} aria-label={`${t("common.add")}: ${t("clients.other_tax")}`}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><Plus size={15} /></button>
      </div>
    </fieldset>
  );
}

/** A start and a closing day for each registered tax. Closed on a past day:
 *  the accountant sees it as inactive. */
export function TaxDatesEditor({ taxes, value, onChange, t }: {
  taxes: string[]; value: TaxDates; onChange: (v: TaxDates) => void; t: (k: string) => string;
}) {
  if (!taxes.length) return null;
  const day = "h-8 w-full min-w-0 rounded-lg border border-slate-200 px-2 text-xs focus:outline-none focus:border-[#0a66c2]";
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[1fr_1fr_1fr] gap-2 text-[11px] font-medium text-slate-600">
        <span>{t("decl.type")}</span><span>{t("decl.start")}</span><span>{t("decl.closing")}</span>
      </div>
      {taxes.map((c) => {
        const d = value[c] ?? { start: null, end: null };
        const set = (k: "start" | "end", v: string) => onChange({ ...value, [c]: { ...d, [k]: v || null } });
        return (
          <div key={c} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-2">
            <span className="truncate text-xs text-slate-800" title={taxName(c, t)}>{taxName(c, t)}</span>
            <input type="date" value={d.start ?? ""} onChange={(e) => set("start", e.target.value)} aria-label={`${taxName(c, t)}: ${t("decl.start")}`} className={day} />
            <input type="date" value={d.end ?? ""} min={d.start ?? undefined} onChange={(e) => set("end", e.target.value)} aria-label={`${taxName(c, t)}: ${t("decl.closing")}`}
              className={`${day} ${badDates(d) ? "!border-red-400" : ""}`} />
            {badDates(d) && <p className="col-span-3 text-[11px] text-red-600">{t("decl.err_dates")}</p>}
          </div>
        );
      })}
    </div>
  );
}

export const badDates = (d?: { start: string | null; end: string | null }) => !!d?.start && !!d.end && d.end < d.start;
