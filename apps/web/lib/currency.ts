// Expenses and income paid in another currency: Rwandan francs, US dollars
// or Chinese yuan. The amount counted everywhere stays in francs; a USD or
// CNY record also keeps what was paid and the rate (expense-service
// core/money.py).

export type PayCurrency = "RWF" | "USD" | "CNY";
export const PAY_CURRENCIES: PayCurrency[] = ["RWF", "USD", "CNY"];
export const isForeign = (c?: string | null): c is "USD" | "CNY" => c === "USD" || c === "CNY";

/** What a saved record carries. */
export interface CurrencyInfo {
  currency?: string | null;
  foreign_amount?: number | null;
  exchange_rate?: number | null;
}

/** "USD 1,200" for a record paid in dollars or yuan, else "". */
export function originalAmount(r: CurrencyInfo): string {
  if (!isForeign(r.currency) || r.foreign_amount == null) return "";
  return `${r.currency} ${Number(r.foreign_amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

/** Francs for an amount typed in `currency` at `rate` (francs for one unit). */
export function toFrancs(amount: string | number, currency: PayCurrency, rate: string | number): number {
  const a = Number(amount) || 0;
  if (!isForeign(currency)) return a;
  return Math.round(a * (Number(rate) || 0) * 100) / 100;
}

/** The body fields to send for an amount typed in `currency`. */
export function currencyPayload(amount: string | number, currency: PayCurrency, rate: string | number) {
  if (!isForeign(currency)) return { amount: Number(amount), currency: "RWF" as const, foreign_amount: null, exchange_rate: null };
  return { amount: toFrancs(amount, currency, rate), currency, foreign_amount: Number(amount), exchange_rate: Number(rate) };
}

/** The form values for editing a saved record: the amount as it was paid. */
export function currencyForm(r: CurrencyInfo & { amount: number }): { amount: string; currency: PayCurrency; rate: string } {
  if (isForeign(r.currency) && r.foreign_amount != null) {
    return { amount: String(r.foreign_amount), currency: r.currency, rate: String(r.exchange_rate ?? "") };
  }
  return { amount: String(r.amount), currency: "RWF", rate: "" };
}

const RATE_KEY = "hgv.rate.";
/** The last rate used for a currency on this device, to fill the box. */
export function lastRate(c: PayCurrency): string {
  try { return (isForeign(c) && localStorage.getItem(RATE_KEY + c)) || ""; } catch { return ""; }
}
export function rememberRate(c: PayCurrency, rate: string | number) {
  try { if (isForeign(c) && Number(rate) > 0) localStorage.setItem(RATE_KEY + c, String(rate)); } catch { /* private mode */ }
}
