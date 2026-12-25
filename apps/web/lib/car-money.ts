// Car companies: the money received from car sales and booking fees, as rows
// of the Income page. Nothing is stored twice: sale-service works them out
// from the sales, the deposits on the cars, the debts paid and the refunds
// (GET /ledger/received). A booking fee and the rest of the price are counted
// once each, on the day they were paid. Home and Reports already add the
// sales to the profit, so these rows stay out of incomeTotals (lib/income.ts).

import { saleRequest } from "@/lib/sale-api";
import type { Income, IncomeMethod } from "@/lib/income";

/** Only the owner of a car company sees the business's money. */
export const seesCarMoney = (isCar: boolean, role?: string | null) => isCar && (role === "owner" || role === "admin");

interface Received {
  id: string; kind: "deposit" | "sale" | "payment" | "refund"; date: string; name: string; memo: string; num: string;
  method: IncomeMethod | null; amount: number; price: number; deposits_used: number; owed: number;
}
const money = (n: number) => Math.round(n || 0).toLocaleString();

/** The rows of a period, newest first. Throws when they can't all be read. */
export async function carMoney(p: { from?: string; to?: string; search?: string }, tr: (key: string) => string): Promise<Income[]> {
  const q = new URLSearchParams();
  if (p.from) q.set("from_date", p.from);
  if (p.to) q.set("to_date", p.to);
  const res = await saleRequest(`/ledger/received?${q}`);
  if (!res?.data?.items || res.data.warnings?.length) throw new Error("Sales and booking fees could not be read.");
  const find = (p.search ?? "").trim().toLowerCase();
  return (res.data.items as Received[]).map((r): Income => {
    const car = r.memo.replace(/^(Deposit on|Refund:)\s*/, "");
    const notes = r.kind !== "sale" || !(r.deposits_used || r.owed) ? null : [
      `${tr("income.car_price")} ${money(r.price)}`,
      r.deposits_used ? `${tr("income.car_booked")} ${money(r.deposits_used)}` : "",
      r.owed ? `${tr("income.car_owed")} ${money(r.owed)}` : "",
    ].filter(Boolean).join(" · ");
    return {
      id: r.id, automatic: true, source: r.kind === "deposit" ? "booking" : "sale", scope: "rwanda",
      title: r.kind === "refund" ? `${tr("income.car_refund")}: ${car}` : r.kind === "payment" ? tr("income.car_debt_paid") : car,
      amount: r.amount, income_date: r.date, payment_method: r.method, payer: r.name || null, reference: r.num || null, notes,
    };
  }).filter((i) => !find || [i.title, i.payer, i.reference, i.notes].some((x) => (x || "").toLowerCase().includes(find)));
}
