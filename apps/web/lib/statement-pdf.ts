// One PDF with the income and the expenses of a period, side by side in one
// document: totals and the net at the top, then every income, then every
// expense. For the owner of a car company the income includes the money
// received from car sales and booking fees. Same rules as the Income and Expenses pages: money received kept
// in Expenses counts as income, never as spending; amounts are in the
// business's currency, with what was paid in USD or CNY beside it.

import { expenseRequest } from "@/lib/expense-api";
import { getPrintShop, imageForPdf, pdfCompanyHeader, periodText } from "@/lib/print-shop";
import { pdfInLanguage, pt } from "@/lib/pdf-i18n";
import { stampPdf } from "@/lib/printed-doc";
import { originalAmount, type CurrencyInfo } from "@/lib/currency";
import { carMoney } from "@/lib/car-money";
import type { Scope } from "@/lib/income";

interface Row extends CurrencyInfo {
  id: string;
  title: string;
  amount: number;
  payment_method?: string | null;
  notes?: string | null;
  scope?: string | null;
}
interface IncomeRow extends Row { source: string; income_date: string; payer?: string | null; reference?: string | null }
interface ExpenseRow extends Row { category: string; expense_date: string; direction?: string; voucher_no?: string | null; supplier_name?: string | null }

const PAGE = 1000;

/** Every record of a list in the period, page after page. */
async function all<T>(path: string, q: URLSearchParams): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 50; page++) {
    q.set("page", String(page));
    q.set("limit", String(PAGE));
    const res = await expenseRequest(`${path}?${q}`);
    const items: T[] = res?.data?.items ?? [];
    out.push(...items);
    const total = Number(res?.data?.total ?? 0);
    if (items.length < PAGE || out.length >= total) break;
  }
  return out;
}

const day = (iso: string) => (iso || "").slice(0, 10);
const money = (n: number) => Math.round(Number(n) || 0).toLocaleString();
const short = (s?: string | null, n = 40) => (s ? (s.length > n ? s.slice(0, n - 2) + "…" : s) : "-");
const method = (m?: string | null) => (m === "mtn" ? "MTN MoMo" : m === "airtel" ? "Airtel Money" : m === "bank" ? pt("pdf.bank") : m === "cash" ? pt("pdf.cash") : "-");

export async function exportIncomeExpensePdf(p: { from: string; to: string; currency: string; isCar: boolean; scope?: Scope | ""; search?: string; carMoney?: boolean }) {
  const q = new URLSearchParams();
  const search = (p.search || "").trim();
  if (p.from) q.set("from_date", p.from);
  if (p.to) q.set("to_date", p.to);
  if (p.isCar && p.scope) q.set("scope", p.scope);
  // The page's search, run on the server: only the matching records, and
  // the totals are theirs.
  if (search) q.set("search", search);
  const [incomes, expenses, carRows] = await Promise.all([
    all<IncomeRow>("/incomes", new URLSearchParams(q)),
    all<ExpenseRow>("/expenses", new URLSearchParams(q)),
    p.carMoney && p.scope !== "abroad" ? carMoney({ from: p.from, to: p.to, search }, pt) : [],
  ]);
  const received = expenses.filter((e) => e.direction === "in");
  const spent = expenses.filter((e) => e.direction !== "in");

  type Line = { date: string; title: string; kind: string; where: string; paidIn: string; method: string; who: string; amount: number };
  const where = (s?: string | null) => pt(s === "abroad" ? "pdf.abroad" : "pdf.rwanda");
  const incomeLines: Line[] = [
    ...incomes.map((i) => ({
      date: day(i.income_date), title: i.title,
      kind: ["rental", "services", "commission", "transport", "interest", "other"].includes(i.source) ? pt(`pdf.src_${i.source}`) : i.source,
      where: where(i.scope), paidIn: originalAmount(i), method: method(i.payment_method), who: i.payer || "", amount: Number(i.amount),
    })),
    ...carRows.map((i) => ({
      date: day(i.income_date), title: i.title, kind: pt(`pdf.src_${i.source}`), where: where(i.scope), paidIn: "",
      method: method(i.payment_method), who: i.payer || "", amount: Number(i.amount),
    })),
    ...received.map((e) => ({
      date: day(e.expense_date), title: e.title, kind: pt("pdf.money_received"), where: where(e.scope),
      paidIn: originalAmount(e), method: method(e.payment_method), who: e.supplier_name || "", amount: Number(e.amount),
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const expenseLines = spent
    .map((e) => ({
      ref: e.voucher_no || "", date: day(e.expense_date), title: e.title, kind: pt(`expenses.cat.${e.category}`), where: where(e.scope),
      paidIn: originalAmount(e), method: method(e.payment_method), who: e.supplier_name || "", amount: Number(e.amount),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));

  const totalIn = incomeLines.reduce((s, l) => s + l.amount, 0);
  const totalOut = expenseLines.reduce((s, l) => s + l.amount, 0);
  const net = totalIn - totalOut;

  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");
  const doc = await pdfInLanguage(new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }));
  const PW = doc.internal.pageSize.getWidth();
  const shop = await getPrintShop();
  const scopeText = p.isCar && p.scope ? `  |  ${pt("pdf.where_is", { where: where(p.scope) })}` : "";
  const searchText = search ? `  |  "${search}"` : "";
  let y = pdfCompanyHeader(doc, shop, await imageForPdf(shop.logo_url), pt("pdf.statement"),
    `${periodText(p.from, p.to)}${scopeText}${searchText}  |  ${p.currency}`);

  // Three totals: income, expenses, net.
  const cards: [string, number, [number, number, number]][] = [
    [pt("pdf.total_income_caps"), totalIn, [5, 118, 66]],
    [pt("pdf.total_expenses_caps"), totalOut, [200, 60, 45]],
    [pt("pdf.net_caps"), net, net >= 0 ? [10, 102, 194] : [200, 60, 45]],
  ];
  const gap = 4, w = (PW - 28 - gap * 2) / 3;
  cards.forEach(([label, value, color], k) => {
    const x = 14 + k * (w + gap);
    doc.setDrawColor(...color);
    doc.setLineWidth(0.5);
    doc.roundedRect(x, y, w, 17, 1.5, 1.5, "S");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 98, 112);
    doc.text(label, x + 4, y + 6);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(...color);
    doc.text(`${value < 0 ? "-" : ""}${money(Math.abs(value))} ${p.currency}`, x + 4, y + 13.5);
  });
  y += 24;

  const lastY = () => (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y;
  const heading = (text: string, at: number, color: [number, number, number]) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...color);
    doc.text(text, 14, at);
  };
  const car = p.isCar;
  const style = (color: [number, number, number]) => ({
    styles: { fontSize: 7, cellPadding: 1.6 },
    headStyles: { fillColor: color, textColor: 255, fontStyle: "bold" as const },
    footStyles: { fillColor: color, textColor: 255, fontStyle: "bold" as const },
    columnStyles: { [car ? 6 : 5]: { halign: "right" as const } },
    margin: { left: 14, right: 14 },
  });

  // Income
  const green: [number, number, number] = [5, 118, 66];
  heading(`${pt("pdf.income_caps")}  (${incomeLines.length})`, y, green);
  autoTable(doc, {
    startY: y + 2,
    head: [[pt("pdf.date"), pt("pdf.title"), pt("pdf.source"), ...(car ? [pt("pdf.where")] : []), pt("pdf.paid_in"), pt("pdf.paid_by"), pt("pdf.amount", { cur: p.currency }), pt("pdf.payer")]],
    body: incomeLines.length
      ? incomeLines.map((l) => [l.date, short(l.title, 46), l.kind, ...(car ? [l.where] : []), l.paidIn || p.currency, l.method, money(l.amount), short(l.who, 28)])
      : [[{ content: pt("pdf.no_records"), colSpan: car ? 8 : 7, styles: { halign: "center" as const, textColor: 120 } }]],
    foot: [["", pt("pdf.total_caps"), "", ...(car ? [""] : []), "", "", { content: money(totalIn), styles: { halign: "right" as const } }, ""]],
    alternateRowStyles: { fillColor: [246, 250, 248] },
    ...style(green),
  });

  // Expenses
  const red: [number, number, number] = [180, 55, 40];
  let ey = lastY() + 10;
  if (ey > doc.internal.pageSize.getHeight() - 30) { doc.addPage(); ey = 18; }
  heading(`${pt("pdf.expenses_caps")}  (${expenseLines.length})`, ey, red);
  autoTable(doc, {
    startY: ey + 2,
    head: [[pt("pdf.date"), pt("pdf.title"), pt("pdf.category"), ...(car ? [pt("pdf.where")] : []), pt("pdf.paid_in"), pt("pdf.payment"), pt("pdf.amount", { cur: p.currency }), pt("pdf.ref")]],
    body: expenseLines.length
      ? expenseLines.map((l) => [l.date, short(l.title, 46), l.kind, ...(car ? [l.where] : []), l.paidIn || p.currency, l.method, money(l.amount), l.ref || "-"])
      : [[{ content: pt("pdf.no_records"), colSpan: car ? 8 : 7, styles: { halign: "center" as const, textColor: 120 } }]],
    foot: [["", pt("pdf.total_caps"), "", ...(car ? [""] : []), "", "", { content: money(totalOut), styles: { halign: "right" as const } }, ""]],
    alternateRowStyles: { fillColor: [252, 246, 245] },
    ...style(red),
  });

  // The net, once more under the tables.
  let ny = lastY() + 8;
  if (ny > doc.internal.pageSize.getHeight() - 20) { doc.addPage(); ny = 18; }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  if (net >= 0) doc.setTextColor(10, 102, 194); else doc.setTextColor(200, 60, 45);
  doc.text(`${pt("pdf.net_caps")}:  ${money(totalIn)} - ${money(totalOut)} = ${net < 0 ? "-" : ""}${money(Math.abs(net))} ${p.currency}`, PW - 14, ny, { align: "right" });

  await stampPdf(doc, {
    kind: "income_expenses", title: pt("pdf.statement"), period_from: p.from || null, period_to: p.to || null,
    records: incomeLines.length + expenseLines.length, total: net, currency: p.currency,
  });
  doc.save(`income_expenses_${p.from || "start"}_${p.to || new Date().toISOString().slice(0, 10)}.pdf`);
}
