"use client";

// One car's FOR SALE sign as a downloaded PDF file. Same sheet as the printed
// one (lib/for-sale-print): change the two together. Millimetres, A4 landscape.

import { dotDate } from "./booked-print";
import type { ForSaleCar } from "./for-sale-print";
import { pdfInLanguage } from "./pdf-i18n";
import { getPrintShop, imageForPdf } from "./print-shop";
import { localDay } from "./rentals-now";

type T = (key: string) => string;

const LEFT = 16, RIGHT = 281, WIDTH = RIGHT - LEFT;

export async function downloadForSalePdf({ name, attributes: a }: ForSaleCar, t: T): Promise<void> {
  const [{ default: jsPDF }, shop] = await Promise.all([import("jspdf"), getPrintShop()]);
  const logo = await imageForPdf(shop.logo_url);
  const doc = await pdfInLanguage(new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }));
  doc.setTextColor(47, 47, 51);

  const font = (size: number, bold = false) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); };
  const rule = (x1: number, x2: number, y: number, grey = 47) => { doc.setDrawColor(grey, grey, grey); doc.setLineWidth(0.26); doc.line(x1, y, x2, y); };
  /** Text made smaller when it's wider than its room. */
  const fitted = (s: string, x: number, y: number, room: number, size: number) => {
    const w = doc.getTextWidth(s);
    if (w > room) doc.setFontSize((size * room) / w);
    doc.text(s, x, y);
  };
  const field = (label: string, value: string | undefined, x1: number, x2: number, y: number, size: number, bold = false) => {
    font(size);
    doc.text(label, x1, y);
    const x = x1 + doc.getTextWidth(label) + 3;
    rule(x, x2, y + 1.6);
    if (value) { font(size, bold); fitted(value, x + 2, y, x2 - x - 4, size); }
  };

  // Logo (or the name), seller and phone.
  if (logo) {
    const k = Math.min(60 / logo.w, 16 / logo.h);
    doc.addImage(logo.data, "PNG", LEFT, 14, logo.w * k, logo.h * k);
  } else { font(13.5, true); fitted(shop.name.toUpperCase(), LEFT, 19, 135, 13.5); }
  field(t("forsale.seller"), shop.name, 160, RIGHT, 20.5, 12.75);
  field(t("proforma.booked_number"), shop.phone, 160, RIGHT, 32, 12.75);

  // The big word, as wide as the sheet allows.
  const word = t("forsale.word");
  font(100, true);
  const size = (100 * WIDTH * 0.88) / doc.getTextWidth(word);
  doc.setFontSize(size);
  doc.text(word, 148.5, 97 + size * 0.127, { align: "center" }); // capitals centred on y = 97

  // The car: columns as wide as their text, the spare room shared out.
  const cells: [string, string, boolean][] = [
    [t("proforma.booked_car"), name, true], [t("proforma.booked_year"), a.year ?? "", false], [t("proforma.colour"), a.color ?? "", false],
    [t("vehicle.plate_no"), a.plate_no ?? "", true], [t("vehicle.chassis_no"), a.chassis_no ?? "", false], [t("proforma.mileage"), a.mileage ?? "", false],
  ];
  const natural = cells.map(([head, value, bold]) => {
    font(9, true); const h = doc.getTextWidth(head);
    font(10.5, bold); return Math.max(h, doc.getTextWidth(value)) + 4;
  });
  const stretch = WIDTH / natural.reduce((sum, w) => sum + w, 0);
  let x = LEFT;
  cells.forEach(([head, value, bold], i) => {
    const w = natural[i] * stretch;
    font(9, true); doc.setTextColor(85, 85, 85); fitted(head, x + 2, 160, w - 3, 9);
    font(10.5, bold); doc.setTextColor(47, 47, 51); fitted(value, x + 2, 167.6, w - 3, 10.5);
    x += w;
  });
  rule(LEFT, RIGHT, 162.3);
  rule(LEFT, RIGHT, 170.6, 204);

  field(t("vehicle.condition"), a.condition ? t(`proforma.condition_${a.condition}`) : "", LEFT, 145, 180, 11.25, true);
  field(t("vehicle.battery_range"), a.battery_range, 153, RIGHT, 180, 11.25, true);
  field(t("common.address"), shop.address, LEFT, 139, 193, 12.75);
  field(t("proforma.booked_date"), dotDate(localDay()), 150, 262, 193, 12.75);

  const id = (a.plate_no || a.chassis_no || name).trim().replace(/[^\p{L}\p{N}]+/gu, "-");
  doc.save(`for-sale_${id}.pdf`);
}
