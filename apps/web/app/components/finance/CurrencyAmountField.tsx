"use client";

// The amount of an expense or income, with the currency it was paid in
// (francs, US dollars or Chinese yuan). In USD or CNY it also asks the rate
// and shows what will be counted in francs (lib/currency.ts).

import AmountInput from "@/app/components/ui/AmountInput";
import { useLanguage } from "@/lib/language-context";
import { isForeign, lastRate, PAY_CURRENCIES, toFrancs, type PayCurrency } from "@/lib/currency";

interface Props {
  label: React.ReactNode;
  amount: string;
  currency: PayCurrency;
  rate: string;
  onChange: (p: { amount?: string; currency?: PayCurrency; rate?: string }) => void;
  inputClassName?: string;
  labelClassName?: string;
}

export default function CurrencyAmountField({ label, amount, currency, rate, onChange, inputClassName, labelClassName }: Props) {
  const { t } = useLanguage();
  const foreign = isForeign(currency);
  const francs = toFrancs(amount, currency, rate);
  const pick = (c: PayCurrency) => onChange({ currency: c, rate: isForeign(c) ? (c === currency ? rate : lastRate(c)) : "" });

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className={labelClassName ?? "block text-[11px] font-medium text-gray-500"}>{label}</label>
        <div className="inline-flex rounded-md border border-slate-200 overflow-hidden" role="radiogroup" aria-label={t("money.currency")}>
          {PAY_CURRENCIES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={currency === c} onClick={() => pick(c)}
              className={`px-1.5 py-0.5 text-[10px] font-semibold ${currency === c ? "bg-[#0a66c2] text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>
              {t(`money.cur.${c}`)}
            </button>
          ))}
        </div>
      </div>
      <AmountInput min="0" step="0.01" className={inputClassName} placeholder="0"
        value={amount} onChange={(e) => onChange({ amount: e.target.value })} />
      {foreign && (
        <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
          <span className="whitespace-nowrap">1 {currency} =</span>
          <AmountInput min="0" step="0.0001" className={`${inputClassName ?? ""} !w-28`} placeholder={t("money.rate")}
            value={rate} onChange={(e) => onChange({ rate: e.target.value })} />
          <span>RWF</span>
          {francs > 0 && <span className="ml-auto font-semibold text-slate-800 whitespace-nowrap">= RWF {Math.round(francs).toLocaleString()}</span>}
        </div>
      )}
    </div>
  );
}
