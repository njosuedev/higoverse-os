// The partial payment invoice of a booked car: one portrait A4 sheet laid out
// like the dealer's paper invoice. Company letterhead and INVOICE with its
// payment status, then the customer, the vehicle, what is charged, the
// payment summary (total, paid, balance, bank account) and the two signature
// lines (customer, authorised dealer representative).
//
// It is built from the car's proforma as it stands now (lib/vehicle-proforma.ts):
// the agreed price and every deposit paid so far.
//
// Pure: builds an HTML string.

import { refundKind, refundWord } from "./deposit-terms";
import type { Proforma } from "./proforma-api";
import type { PrintShop } from "./proforma-print";

type T = (key: string) => string;

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");
const longDate = (s: string) => {
  const d = new Date((s || "").slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

/** "Partially paid", "Paid" or "Unpaid", by what the deposits cover. */
export function invoiceStatus(total: number, paid: number, t: T): string {
  if (paid <= 0) return t("invoice.st_unpaid");
  return paid >= total ? t("invoice.st_paid") : t("invoice.st_partial");
}

/** The invoice number: the proforma's, as INV-…, so both papers match. */
export function invoiceNumber(p: Proforma): string {
  return p.invoice_no.replace(/^PRO/i, "INV");
}

export function partialInvoiceHtml(p: Proforma, shop: PrintShop, t: T, opts: { autoPrint?: boolean } = {}): string {
  const cur = p.currency || "RWF";
  const total = p.grand_total || 0;
  const paid = (p.deposits ?? []).reduce((x, d) => x + (d.amount || 0), 0);
  const balance = Math.max(0, total - paid);
  const status = invoiceStatus(total, paid, t);
  const line = p.lines[0];
  const methods = [...new Set((p.deposits ?? []).map((d) => t(`sales.pm_${d.method}`)))].join(", ");

  // A row of the form: two label/value pairs, or one pair across the row.
  const row = (k1: string, v1: unknown, k2?: string, v2?: unknown) => k2 === undefined
    ? `<tr><th>${esc(k1)}</th><td colspan="3">${esc(v1)}</td></tr>`
    : `<tr><th>${esc(k1)}</th><td>${esc(v1)}</td><th>${esc(k2)}</th><td>${esc(v2)}</td></tr>`;
  const section = (title: string, body: string) =>
    `<h2>${esc(title)}</h2><table class="form">${body}</table>`;

  const charges = p.lines.map((l) => {
    const what = [t("invoice.car_purchase"), [l.product_name, l.year].filter(Boolean).join(" ")].join(": ");
    return `<tr><td>${esc(what)}</td><td class="q">${esc(l.qty || 1)}</td><td class="a">${money((l.unit_price || 0) * (l.qty || 1))} ${esc(cur)}</td></tr>`;
  }).join("");

  const payments = (p.deposits ?? []).length > 1
    ? row(t("invoice.payments"), (p.deposits ?? []).map((d) => `${longDate(d.date)}: ${money(d.amount)} ${cur} (${[t(`sales.pm_${d.method}`), refundWord(d, t)].filter(Boolean).join(", ")})`).join(" · "))
    : "";
  // One answer for all of them; when they differ, each payment says its own.
  const kind = refundKind(p.deposits);
  const refund = kind === "yes" || kind === "no"
    ? row(t("proforma.deposit_mixed"), t(kind === "yes" ? "deposit.refundable" : "deposit.non_refundable"))
    : "";

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(t("invoice.title"))} · ${esc(invoiceNumber(p))} · ${esc(p.customer)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap">
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #e5e7eb; font-family: "Open Sans", "Segoe UI", Arial, sans-serif; color: #2f2f33; }
  .sheet { width: 210mm; min-height: 297mm; margin: 10px auto; background: #fff; padding: 16mm 15mm 12mm; display: flex; flex-direction: column; }
  .top { display: flex; align-items: flex-start; gap: 5mm; margin-bottom: 8mm; }
  .top img { max-height: 22mm; max-width: 38mm; object-fit: contain; }
  .co { flex: 1; font-size: 11px; line-height: 1.45; }
  .co .n { font-size: 15px; font-weight: 600; text-transform: uppercase; margin-bottom: 1mm; }
  .co b { font-weight: 700; }
  .doc { text-align: right; }
  .doc .w { font-size: 30px; font-weight: 600; letter-spacing: 1px; color: #3a3a40; }
  .doc .s { font-size: 11px; color: #777; }
  h2 { font-size: 12.5px; font-weight: 700; text-transform: uppercase; margin: 5mm 0 0; padding-bottom: 1.2mm; border-bottom: 1.5px solid #2f2f33; }
  table { width: 100%; border-collapse: collapse; }
  table.form th, table.form td { padding: 2.6mm 2mm; border-bottom: 1px solid #e3e3e6; font-size: 12px; text-align: left; vertical-align: top; }
  table.form th { font-weight: 400; color: #666; width: 19%; }
  table.form td { font-weight: 700; width: 31%; }
  table.form td[colspan] { width: auto; }
  table.lines th { font-size: 11.5px; font-weight: 600; color: #666; text-align: left; padding: 2.4mm 2mm; background: #f3f3f5; }
  table.lines td { font-size: 12px; font-weight: 700; padding: 3mm 2mm; border-bottom: 1px solid #e3e3e6; }
  table.lines .q { width: 12%; } table.lines .a { width: 26%; white-space: nowrap; }
  table.form td.bank { font-weight: 400; font-size: 11.5px; white-space: pre-line; }
  .signs { display: flex; gap: 14mm; margin-top: 5mm; }
  .signs > div { flex: 1; }
  .signs .who { font-size: 11.5px; font-weight: 700; text-transform: uppercase; margin-bottom: 15mm; }
  .signs .ln { border-bottom: 1px solid #2f2f33; font-size: 10.5px; color: #888; padding-bottom: 1mm; margin-bottom: 10mm; }
  .foot { margin-top: auto; padding-top: 6mm; display: flex; justify-content: space-between; font-size: 9.5px; color: #999; }
  @media print {
    html, body { background: #fff; }
    .sheet { margin: 0; min-height: 297mm; height: 297mm; overflow: hidden; }
  }
</style></head><body>
<div class="sheet">
  <div class="top">
    ${shop.logo_url ? `<img src="${esc(shop.logo_url)}" alt="">` : ""}
    <div class="co">
      <div class="n">${esc(shop.name)}</div>
      ${shop.tin ? `<div><b>TIN: ${esc(shop.tin)}</b></div>` : ""}
      ${shop.phone ? `<div><b>Tel: ${esc(shop.phone)}</b></div>` : ""}
      ${shop.email ? `<div><b>Email: ${esc(shop.email)}</b></div>` : ""}
      ${shop.address ? `<div><b>${esc(shop.address).toUpperCase()}</b></div>` : ""}
    </div>
    <div class="doc"><div class="w">${esc(t("invoice.title"))}</div><div class="s">${esc(status)}</div></div>
  </div>

  <table class="form">${row(t("invoice.no"), invoiceNumber(p), t("invoice.date_issued"), longDate(p.date))}</table>

  ${section(t("invoice.customer_info"),
    row(t("invoice.full_name"), p.customer, t("invoice.id_no"), p.customer_id_no) +
    row(t("invoice.phone"), p.customer_phone, t("invoice.country"), p.customer_country) +
    row(t("invoice.address"), p.customer_address))}

  ${section(t("invoice.vehicle_details"),
    row(t("invoice.brand_model"), line?.product_name, t("invoice.year"), line?.year) +
    row(t("invoice.chassis"), line?.chassis_no, t("invoice.plate"), line?.plate_no))}

  <h2>${esc(t("invoice.charges"))}</h2>
  <table class="lines">
    <thead><tr><th>${esc(t("invoice.description"))}</th><th class="q">${esc(t("invoice.qty"))}</th><th class="a">${esc(t("invoice.amount"))}</th></tr></thead>
    <tbody>${charges}</tbody>
  </table>

  ${section(t("invoice.summary"),
    row(t("invoice.total"), `${money(total)} ${cur}`, t("invoice.paid"), `${money(paid)} ${cur}`) +
    row(t("invoice.balance"), `${money(balance)} ${cur}`, t("invoice.status"), status) +
    row(t("invoice.method"), methods, t("invoice.currency"), cur) +
    payments + refund +
    (p.bank_details ? `<tr><th>${esc(t("invoice.bank"))}</th><td colspan="3" class="bank">${esc(p.bank_details)}</td></tr>` : ""))}

  <h2>${esc(t("invoice.signatures"))}</h2>
  <div class="signs">
    <div><div class="who">${esc(t("invoice.customer"))}</div>
      <div class="ln">${esc(t("invoice.signature"))}</div><div class="ln">${esc(t("invoice.name_date"))}</div></div>
    <div><div class="who">${esc(t("invoice.dealer"))}</div>
      <div class="ln">${esc(t("invoice.signature"))}</div><div class="ln">${esc(t("invoice.name_date"))}${p.salesperson ? ` &nbsp; <b style="color:#2f2f33">${esc(p.salesperson)}</b>` : ""}</div></div>
  </div>

  <div class="foot"><span>${esc(shop.name)} — ${esc(t("invoice.title"))} ${esc(invoiceNumber(p))}</span><span>Higoverse · higoverse.com</span></div>
</div>
<script>
  var ready = false;
  window.addEventListener("load", function () {
    if (ready) return;
    ready = true;
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    Promise.race([fonts, new Promise(function (r) { setTimeout(r, 1500); })]).then(function () {
      ${opts.autoPrint ? `setTimeout(function () { window.print(); }, 200);` : ""}
    });
  });
  ${opts.autoPrint ? `window.onafterprint = function () { window.close(); };` : ""}
</script>
</body></html>`;
}
