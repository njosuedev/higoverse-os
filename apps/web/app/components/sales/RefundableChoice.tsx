"use client";

import { useLanguage } from "@/lib/language-context";

/** Is this deposit refundable? Nothing is picked until someone does. */
export default function RefundableChoice({ value, onChange, error = false }: {
  value: boolean | null | undefined;
  onChange: (v: boolean) => void;
  error?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div>
      <span className="block text-xs font-medium text-gray-500 mb-1">{t("deposit.refund_q")} *</span>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("deposit.refund_q")}>
        {([true, false] as const).map((v) => (
          <button key={String(v)} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${value === v ? "bg-slate-900 text-white border-slate-900" : `bg-white text-slate-600 hover:border-slate-400 ${error ? "border-red-400" : "border-slate-200"}`}`}>
            {t(v ? "deposit.refundable" : "deposit.non_refundable")}
          </button>
        ))}
      </div>
      {error && <p className="text-[11px] text-red-600 mt-1">{t("deposit.err_refund")}</p>}
    </div>
  );
}
