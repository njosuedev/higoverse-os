"use client";

import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { isListedTax, TAX_TYPES, taxName } from "@/lib/admin-api";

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
