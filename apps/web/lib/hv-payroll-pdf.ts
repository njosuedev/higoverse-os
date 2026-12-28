// The month's payroll list of Higoverse's own employees (A4, landscape):
// date, name, nature of goods, ID, tel, amount and signature. The date is the
// day the salary was paid (empty until then). The ID (not kept in the app) and
// the signature are written by hand.
// As a PDF, or as an Excel file with the same columns. Made in the browser from what the admin's Expenses tab already loaded.

import { imageForPdf } from "@/lib/print-shop";
import { pdfInLanguage, pdfLang, pt } from "@/lib/pdf-i18n";
import { monthLabel } from "@/lib/payroll-print";

export interface PayrollLine { date: string | null; name: string; position: string | null; phone: string | null; amount: number }

const heads = () => [pt("pdf.date"), pt("pdf.name"), pt("pdf.goods"), pt("sheet.id"), pt("pdf.tel"), pt("pdf.amount", { cur: "RWF" }), pt("sheet.signature")];
/** What the money is for: the salary, and the job. */
const goods = (l: PayrollLine) => (l.position ? `${pt("sheet.gross")} - ${l.position}` : pt("sheet.gross"));
const dmy = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");

export async function exportHvPayrollPdf(period: string, lines: PayrollLine[]) {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");
  const doc = await pdfInLanguage(new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }));
  const right = doc.internal.pageSize.getWidth() - 14;
  const bottom = doc.internal.pageSize.getHeight() - 14;

  const logo = await imageForPdf("/higoverse-logo.png");
  if (logo) {
    const k = Math.min(40 / logo.w, 14 / logo.h);
    doc.addImage(logo.data, "PNG", right - logo.w * k, 11, logo.w * k, logo.h * k);
  }
  doc.setTextColor(30, 30, 30);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Higoverse", 14, 16);
  doc.setFontSize(15);
  doc.text(pt("sheet.title", { month: monthLabel(period, pdfLang()) }), 14, 24);

  autoTable(doc, {
    startY: 30,
    margin: { left: 14, right: 14 },
    theme: "grid",
    head: [heads()],
    body: lines.map((l) => [dmy(l.date), l.name, goods(l), "", l.phone || "", money(l.amount), ""]),
    foot: [[{ content: pt("sheet.total"), colSpan: 5 }, money(lines.reduce((s, l) => s + l.amount, 0)), ""]],
    showFoot: "lastPage",
    rowPageBreak: "avoid",
    styles: { font: doc.getFont().fontName, fontSize: 10, textColor: 30, lineColor: 170, lineWidth: 0.2, valign: "middle" },
    headStyles: { fillColor: 238, fontStyle: "bold" },
    bodyStyles: { minCellHeight: 13 },   // room to sign
    footStyles: { fillColor: 255, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 24 }, 2: { cellWidth: 45 }, 3: { cellWidth: 44 }, 4: { cellWidth: 32 }, 5: { cellWidth: 34, halign: "right" }, 6: { cellWidth: 44 } },
    didParseCell: (c) => { if (c.section !== "body" && c.column.index === 5) c.cell.styles.halign = "right"; },
  });

  // Who prepared and who approved it.
  let y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 30) + 24;
  if (y > bottom - 6) { doc.addPage(); y = 40; }
  doc.setDrawColor(90);
  doc.setLineWidth(0.3);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  ([["sheet.prepared", 14], ["sheet.approved", right - 70]] as const).forEach(([key, x]) => {
    doc.line(x, y, x + 70, y);
    doc.text(pt(key), x, y + 5);
  });

  doc.save(`higoverse-payroll-${period}.pdf`);
}

/** The same list in Excel: amounts are numbers and the total is a formula. Prints on A4. */
export async function exportHvPayrollExcel(period: string, lines: PayrollLine[]) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`Payroll ${period}`, {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "4:4" },
    views: [{ state: "frozen", ySplit: 4 }],
  });
  ws.columns = [{ width: 13 }, { width: 28 }, { width: 28 }, { width: 25 }, { width: 17 }, { width: 18 }, { width: 28 }];
  ws.getCell("A1").value = "Higoverse";
  ws.getCell("A1").font = { bold: true };
  ws.getCell("A2").value = pt("sheet.title", { month: monthLabel(period, pdfLang()) });
  ws.getCell("A2").font = { bold: true, size: 14 };

  const first = 5, last = first + lines.length - 1, total = last + 1;
  ws.getRow(4).values = heads();
  lines.forEach((l, i) => { ws.getRow(first + i).values = [dmy(l.date), l.name, goods(l), "", l.phone || "", l.amount, ""]; });
  ws.getCell(`A${total}`).value = pt("sheet.total");
  ws.getCell(`F${total}`).value = { formula: `SUM(F${first}:F${last})`, result: lines.reduce((s, l) => s + l.amount, 0) };

  const side = { style: "thin" as const, color: { argb: "FFAAAAAA" } };
  for (let r = 4; r <= total; r++) {
    const edge = r === 4 || r === total;
    ws.getRow(r).height = edge ? 20 : 34;   // room to sign
    for (let c = 1; c <= 7; c++) {
      const cell = ws.getCell(r, c);
      cell.border = { top: side, left: side, bottom: side, right: side };
      cell.alignment = { vertical: "middle", horizontal: c === 6 ? "right" : "left", wrapText: true };
      if (edge) cell.font = { bold: true };
      if (r === 4) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEEEEE" } };
      if (c === 6 && r > 4) cell.numFmt = "#,##0";
      if (c === 4 && !edge) cell.numFmt = "@";   // a 16-digit ID typed in stays whole
    }
  }
  ws.mergeCells(`A${total}:E${total}`);
  ws.getCell(`A${total + 3}`).value = `${pt("sheet.prepared")}: ____________________`;
  ws.getCell(`E${total + 3}`).value = `${pt("sheet.approved")}: ____________________`;

  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `higoverse-payroll-${period}.xlsx` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
