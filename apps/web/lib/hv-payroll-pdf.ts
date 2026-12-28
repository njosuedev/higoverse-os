// The month's payroll list of Higoverse's own employees (A4): name,
// position, the month's salary, and an empty column where each one signs.
// Made in the browser from what the admin's Expenses tab already loaded.

import { imageForPdf } from "@/lib/print-shop";
import { pdfInLanguage, pdfLang, pt } from "@/lib/pdf-i18n";
import { monthLabel } from "@/lib/payroll-print";

export interface PayrollLine { name: string; position: string | null; amount: number }

const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");

export async function exportHvPayrollPdf(period: string, lines: PayrollLine[]) {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");
  const doc = await pdfInLanguage(new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" }));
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
    head: [["#", pt("sheet.name"), pt("hvx.position"), `${pt("sheet.gross")} (RWF)`, pt("sheet.signature")]],
    body: lines.map((l, i) => [i + 1, l.name, l.position || "", money(l.amount), ""]),
    foot: [[{ content: pt("sheet.total"), colSpan: 3 }, money(lines.reduce((s, l) => s + l.amount, 0)), ""]],
    showFoot: "lastPage",
    rowPageBreak: "avoid",
    styles: { font: doc.getFont().fontName, fontSize: 10, textColor: 30, lineColor: 170, lineWidth: 0.2, valign: "middle" },
    headStyles: { fillColor: 238, fontStyle: "bold" },
    bodyStyles: { minCellHeight: 13 },   // room to sign
    footStyles: { fillColor: 255, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 10 }, 2: { cellWidth: 38 }, 3: { cellWidth: 34, halign: "right" }, 4: { cellWidth: 50 } },
    didParseCell: (c) => { if (c.section !== "body" && c.column.index === 3) c.cell.styles.halign = "right"; },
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
