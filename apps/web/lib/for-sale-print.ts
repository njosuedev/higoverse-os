// The "FOR SALE" sign: the same landscape A4 sheet as the BOOKED sign
// (lib/booked-print), one page for each car, to put on the cars on sale. The
// dealer's name and phone are where BOOKED has the customer's. No price, as on
// BOOKED: the sign sits on the car where any visitor can read it.
//
// Pure: builds an HTML string.

import { SIGN_STYLE, dotDate, esc, field, signScript } from "./booked-print";
import type { PrintShop } from "./proforma-print";
import type { Attributes } from "./business-layout";

type T = (key: string) => string;

export interface ForSaleCar { name: string; attributes: Attributes }

export function forSaleSignsHtml(cars: ForSaleCar[], shop: PrintShop, date: string, t: T, opts: { autoPrint?: boolean } = {}): string {
  const cols = [t("proforma.booked_car"), t("proforma.booked_year"), t("proforma.colour"), t("vehicle.plate_no"), t("vehicle.chassis_no"), t("proforma.mileage")];
  const head = cols.map((c) => `<th>${esc(c)}</th>`).join("");
  const sheets = cars.map(({ name, attributes: a }) => `<div class="sheet">
  <div class="top">
    <div class="logo">${shop.logo_url ? `<img src="${esc(shop.logo_url)}" alt="">` : `<div class="n">${esc(shop.name)}</div>`}</div>
    <div class="fields">
      ${field(t("forsale.seller"), shop.name)}
      ${field(t("proforma.booked_number"), shop.phone)}
    </div>
  </div>
  <div class="word"><div class="b">${esc(t("forsale.word"))}</div></div>
  <table class="cars"><thead><tr>${head}</tr></thead><tbody><tr><td class="car">${esc(name)}</td><td>${esc(a.year)}</td><td>${esc(a.color)}</td><td><b>${esc(a.plate_no)}</b></td><td>${esc(a.chassis_no)}</td><td>${esc(a.mileage)}</td></tr></tbody></table>
  <div class="deal">
    ${field(t("vehicle.condition"), a.condition ? t(`proforma.condition_${a.condition}`) : "")}
    ${field(t("vehicle.battery_range"), a.battery_range)}
  </div>
  <div class="bottom">
    ${field(t("common.address"), shop.address)}
    ${field(t("proforma.booked_date"), dotDate(date))}
  </div>
</div>`).join("\n");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(t("forsale.word"))} · ${esc(date)}</title>
${SIGN_STYLE}</head><body>
${sheets}
${signScript(opts.autoPrint)}
</body></html>`;
}
