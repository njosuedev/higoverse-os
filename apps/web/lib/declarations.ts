"use client";

// The company's tax declarations (expense-service /declarations): entered by
// the owner or the manager, read by the accountant. Where one stands is
// worked out here from its dates and amounts and today's date.

import { TAX_TYPES } from "@/lib/admin-api";
import { expenseRequest } from "@/lib/expense-api";
import { monthLabel } from "@/lib/payroll-print";

export interface Declaration {
  id: string; tax_type: string; period: string; due_date: string; declared_on: string | null;
  amount: number; paid: number; reference: string | null; notes: string | null; entered_by: string | null;
}
export type DeclarationInput = Omit<Declaration, "id" | "entered_by">;

/** Owner, admin and manager enter them; the accountant only reads. */
export const DECLARATION_WRITERS = new Set(["owner", "admin", "manager"]);

/** The cards of the accountant's Home, in order. */
export const CARDS = ["current", "late", "declared", "paid", "unpaid", "types"] as const;
export type CardKey = (typeof CARDS)[number];

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Where it stands now (declared = unpaid or paid). */
export function statusOf(d: Declaration): "current" | "late" | "unpaid" | "paid" {
  if (!d.declared_on) return d.due_date < today() ? "late" : "current";
  return d.paid < d.amount ? "unpaid" : "paid";
}

/** Whether a declaration is counted by this card ("types" counts them all). */
export function inCard(d: Declaration, card: CardKey): boolean {
  const s = statusOf(d);
  return card === "types" || (card === "declared" ? !!d.declared_on : s === card);
}

/** A year's declarations: for a period of that year, or due or declared in
 *  it. What is still to declare or to pay always shows, whatever its year. */
export function ofYear(rows: Declaration[], year: number): Declaration[] {
  const y = String(year);
  return rows.filter((d) => [d.period, d.due_date, d.declared_on ?? ""].some((x) => x.startsWith(y)) || statusOf(d) !== "paid");
}

/** The company's taxes: those the admin registered it for, then any other
 *  one it has a declaration for. */
export function taxesOf(rows: Declaration[], registered: string[]): string[] {
  const all = new Map<string, string>();
  for (const x of [...registered, ...rows.map((d) => d.tax_type)]) if (!all.has(x.toLowerCase())) all.set(x.toLowerCase(), x);
  return [...all.values()];
}

export function countOf(rows: Declaration[], card: CardKey, registered: string[] = []): number {
  return card === "types" ? taxesOf(rows, registered).length : rows.filter((d) => inCard(d, card)).length;
}

/** "2026-11" → November 2026; "2026-Q3" → Q3 2026; "2026". */
export function periodLabel(period: string, lang: Parameters<typeof monthLabel>[1]): string {
  const [y, part] = period.split("-");
  return !part ? y : part.startsWith("Q") ? `${part} ${y}` : monthLabel(period, lang);
}

const MONTHLY = new Set(["vat", "paye", "rssb", "wht", "excise"]);
/** The usual period of a tax: last month, or last year. */
export function usualPeriod(tax: string): string {
  const now = new Date();
  if (!MONTHLY.has(tax) && (TAX_TYPES as readonly string[]).includes(tax)) return String(now.getFullYear() - 1);
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** A first guess at the due date, to be corrected by hand: the 15th of the
 *  month after a month or quarter, 31 March after a year. */
export function usualDueDate(period: string): string {
  const [y, part] = period.split("-");
  if (!part) return `${Number(y) + 1}-03-31`;
  const last = part.startsWith("Q") ? Number(part[1]) * 3 : Number(part);
  return last === 12 ? `${Number(y) + 1}-01-15` : `${y}-${String(last + 1).padStart(2, "0")}-15`;
}

export async function getDeclarations(): Promise<Declaration[]> {
  const res = await expenseRequest("/declarations");
  // No answer is an error, never a 0 on screen.
  if (!Array.isArray(res?.data)) throw new Error("no data");
  return res.data;
}

export async function saveDeclaration(body: DeclarationInput, id?: string): Promise<void> {
  await expenseRequest(`/declarations${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body: JSON.stringify(body) });
}

export async function deleteDeclaration(id: string): Promise<void> {
  await expenseRequest(`/declarations/${id}`, { method: "DELETE" });
}
