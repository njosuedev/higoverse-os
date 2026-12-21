"use client";

// Gives a booked car to another person: one of the saved customers, or a new
// one added here (saved in Customers first). The agreed price and the deposits
// stay on the car. The server changes the car and the proforma it was booked
// with together (sale-service POST /proforma/booked-cars/{id}/buyer).

import { useEffect, useState } from "react";
import { useAutoRefresh } from "@/lib/hooks";
import Modal from "@/app/components/ui/Modal";
import CustomerPicker from "@/app/components/ui/CustomerPicker";
import CountryPicker from "@/app/components/ui/CountryPicker";
import Spinner from "@/app/components/ui/Spinner";
import { depositSummary, parseAttributes } from "@/lib/business-layout";
import { matchCountry } from "@/lib/countries";
import { notify } from "@/lib/dialogs";
import { useLanguage } from "@/lib/language-context";
import { saleRequest } from "@/lib/sale-api";
import { loadCustomers, partnerRequest, type Customer } from "@/lib/supplier-api";

interface BookedCar { id: string; name: string; selling_price: number; attributes?: string | null; }

const EMPTY = { name: "", phone: "", id_number: "", country: "Rwanda", address: "" };
const plain = (s?: string | null) => (s ?? "").replace(/\s/g, "").toLowerCase();
const labelCls = "mb-1 block text-sm font-medium text-text";
const inputCls = "w-full rounded-lg border bg-white px-3 py-2 text-sm text-text outline-none focus:border-ink focus:ring-2 focus:ring-ink/20";

/** The server's own sentence out of "Sale API error: 409 {"detail":"…"}". */
function reason(err: unknown): string {
  const m = /API error: \d+ ([\s\S]*)$/.exec(err instanceof Error ? err.message : "");
  try {
    const d = JSON.parse(m?.[1] ?? "")?.detail;
    return typeof d === "string" ? d : "";
  } catch { return ""; }
}

export default function ChangeBuyerForm({ car, currency, onClose, onSaved }: {
  car: BookedCar; currency: string; onClose: () => void;
  /** The car with its new buyer, e.g. to go on to its deposits and proforma. */
  onSaved: (car: BookedCar) => void;
}) {
  const { t } = useLanguage();
  const a = parseAttributes(car.attributes);
  const { paid } = depositSummary(a, car.selling_price);
  const [mode, setMode] = useState<"saved" | "new">("saved");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = () => loadCustomers().then(setCustomers).catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  useAutoRefresh(() => { loadCustomers().then(setCustomers).catch(() => {}); }, 10 * 60_000, ["supplier"]);

  // Not offered: the buyer as the car has them. Their record may have been
  // changed since (renamed, say); then they can be picked, to bring the car
  // up to date.
  const isHolder = (c: Customer) => c.id === a.buyer_customer_id
    && ([[c.name, a.buyer_name], [c.phone, a.buyer_phone], [c.id_number, a.buyer_id_no]] as const).every(([x, y]) => (x ?? "").trim() === (y ?? "").trim());

  const picked = customers.find((c) => c.id === customerId);
  const incomplete = !!picked && ![picked.name, picked.phone, picked.id_number].every((x) => x?.trim());
  // Someone already saved with this phone or ID is picked, not added twice.
  const known = customers.find((c) =>
    (plain(form.phone) && plain(c.phone) === plain(form.phone)) || (plain(form.id_number) && plain(c.id_number) === plain(form.id_number)));
  const errors: Partial<Record<keyof typeof EMPTY, string>> = {};
  for (const k of ["name", "phone", "id_number", "country", "address"] as const) if (!form[k].trim()) errors[k] = t("common.required");
  if (form.phone.trim() && !/^\d{10}$/.test(plain(form.phone))) errors.phone = t("partners.err_phone_digits");
  if (form.country.trim() && !matchCountry(form.country)) errors.country = t("country.pick_from_list");

  async function save() {
    setTried(true);
    if (mode === "saved") {
      if (!picked) { notify(t("buyer.pick_required")); return; }
      if (incomplete) { notify(t("buyer.incomplete")); return; }
    } else if (known || Object.keys(errors).length) return;
    setSaving(true);
    try {
      let id = customerId;
      if (mode === "new") {
        const res = await partnerRequest("/suppliers", {
          method: "POST",
          body: JSON.stringify({
            name: form.name.trim(), phone: plain(form.phone), id_number: form.id_number.trim(),
            country: matchCountry(form.country), address: form.address.trim(),
          }),
        });
        id = res?.data?.id ?? "";
        if (!id) throw new Error("customer not saved");
        // If the next step fails, they are a saved customer now: picked for another try.
        setCustomers((list) => [res.data as Customer, ...list]);
        setCustomerId(id);
        setMode("saved");
      }
      const res = await saleRequest(`/proforma/booked-cars/${car.id}/buyer`, {
        method: "POST", body: JSON.stringify({ customer_id: id, from_customer_id: a.buyer_customer_id ?? "" }),
      });
      notify(t("vehicle.buyer_changed"), "success");
      onSaved({ ...car, attributes: res?.data?.attributes ?? car.attributes });
    } catch (err) { notify(reason(err) || t("items.update_failed")); }
    finally { setSaving(false); }
  }

  const field = (k: "name" | "phone" | "id_number" | "address", label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className={k === "name" || k === "address" ? "sm:col-span-2" : ""}>
      <label className={labelCls} htmlFor={`cb-${k}`}>{label} <span className="text-accent">*</span></label>
      <input id={`cb-${k}`} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })}
        aria-invalid={tried && !!errors[k]} className={`${inputCls} ${tried && errors[k] ? "border-accent" : "border-border-strong"}`} {...more} />
      {tried && errors[k] && <p className="mt-1 text-xs font-semibold text-accent">{errors[k]}</p>}
    </div>
  );

  return (
    <Modal open onClose={onClose} title={t("vehicle.change_buyer")} footer={<>
      <button type="button" onClick={onClose} className="h-10 rounded-full border border-border-strong px-5 text-sm font-semibold text-text hover:bg-paper-dim">{t("common.cancel")}</button>
      <button type="button" onClick={save} disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-white hover:bg-ink-dark disabled:opacity-50">
        {saving && <Spinner size={14} />} {t("vehicle.change_buyer")}
      </button>
    </>}>
      <div className="min-h-[17rem] space-y-4">
        <div className="rounded-lg bg-paper-dim px-3 py-2 text-sm text-text">
          <p className="font-semibold">{[car.name, a.plate_no].filter(Boolean).join(" · ")}</p>
          <p className="text-text-muted">{t("vehicle.buyer_now")}: {[a.buyer_name, a.buyer_phone].filter(Boolean).join(" · ") || "-"}</p>
        </div>
        <div role="tablist" className="flex gap-1 rounded-xl border border-border p-1">
          {([["saved", t("vehicle.buyer_saved")], ["new", t("vehicle.buyer_new")]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => { setMode(k); setTried(false); }}
              className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold ${mode === k ? "bg-ink text-white" : "text-text hover:bg-paper-dim"}`}>{label}</button>
          ))}
        </div>
        {mode === "saved" ? (
          <div>
            <span className={labelCls}>{t("buyer.customer")} <span className="text-accent">*</span></span>
            <CustomerPicker inline customers={customers.filter((c) => !isHolder(c))} value={customerId} onChange={setCustomerId}
              placeholder={t(customers.length ? "buyer.pick_placeholder" : "buyer.none")} invalid={tried && (!picked || incomplete)} />
            {incomplete && <p className="mt-1 text-xs font-semibold text-accent">{t("buyer.incomplete")}</p>}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {field("name", t("common.name"), { autoFocus: true })}
            {field("phone", t("common.phone"), { type: "tel", inputMode: "numeric", placeholder: "07XXXXXXXX", maxLength: 10 })}
            {field("id_number", t("partners.id_number"))}
            <div className="sm:col-span-2">
              <span className={labelCls}>{t("proforma.country")} <span className="text-accent">*</span></span>
              <CountryPicker value={form.country} onChange={(country) => setForm((f) => ({ ...f, country }))} placeholder={t("country.search")} invalid={tried && !!errors.country} />
              {tried && errors.country && <p className="mt-1 text-xs font-semibold text-accent">{errors.country}</p>}
            </div>
            {field("address", t("common.address"), { placeholder: "Kigali, Gasabo, Kimironko" })}
            {known && (
              <p className="text-sm text-accent sm:col-span-2">
                {t("vehicle.buyer_known")} <b>{known.name}</b>.{" "}
                {!isHolder(known) && (
                  <button type="button" onClick={() => { setCustomerId(known.id); setMode("saved"); }} className="font-semibold text-ink underline">{t("vehicle.buyer_use")}</button>
                )}
              </p>
            )}
          </div>
        )}
        {paid > 0 && (
          <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-text">
            {t("vehicle.buyer_deposits_move").replace("{amount}", `${paid.toLocaleString()} ${currency}`)}
          </p>
        )}
      </div>
    </Modal>
  );
}
