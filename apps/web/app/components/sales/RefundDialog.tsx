"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus, Undo2 } from "lucide-react";
import Spinner from "@/app/components/ui/Spinner";
import { apiReason } from "@/lib/checkout";
import { notify } from "@/lib/dialogs";
import { useLanguage } from "@/lib/language-context";
import {
  leftToRefund, makeRefund, previewRefund, REFUND_REASONS, type RefundableSale, type RefundPreview, type RefundReason, type RefundResult,
} from "@/lib/refund";

const METHODS = ["cash", "mtn", "airtel", "bank", "card"];
const field = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-[#0a66c2]";
const step = "flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40";

/** Refunds a sale (all of it, or part of the quantity): the server says what
 *  to give back before it is confirmed. Used by the Sales page and its phone
 *  version; mount it with the sale, unmount it to close. */
export default function RefundDialog({ sale, currency, onClose, onDone }: {
  sale: RefundableSale; currency: string; onClose: () => void; onDone: (r: RefundResult) => void;
}) {
  const { t } = useLanguage();
  const left = leftToRefund(sale);
  const [qty, setQty] = useState(left);
  const [reason, setReason] = useState<RefundReason>("returned");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState(METHODS.includes(sale.payment_method ?? "") ? sale.payment_method! : "cash");
  // What the server answered, and for which quantity: an older answer isn't shown.
  const [answer, setAnswer] = useState<{ qty: number; plan?: RefundPreview; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const money = (n: number) => `${n.toLocaleString()} ${currency}`;

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      previewRefund(sale.id, qty)
        .then((plan) => { if (alive) setAnswer({ qty, plan }); })
        .catch((e) => { if (alive) setAnswer({ qty, error: apiReason(e) || t("common.error") }); });
    }, 150);
    return () => { alive = false; clearTimeout(timer); };
  }, [sale.id, qty, t]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [busy, onClose]);

  const now = answer?.qty === qty ? answer : null;
  const plan = now?.plan;

  async function confirm() {
    if (!plan || busy) return;
    setBusy(true);
    try {
      const r = await makeRefund(sale.id, {
        quantity: qty, reason, note: note.trim() || undefined, payment_method: plan.money_back > 0 ? method : undefined,
      });
      const lines = [r.money_back > 0 ? t("refund.done_money").replace("{amount}", money(r.money_back)) : t("refund.done")];
      if (!r.restocked) lines.push(t("refund.no_stock"));
      if (r.debt_unknown) lines.push(t("refund.debt_unknown"));
      notify(lines.join("\n"), lines.length > 1 ? "warning" : "success");
      onDone(r);
    } catch (e) {
      notify(apiReason(e) || t("common.error"));
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t("refund.title")} onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-t-2xl bg-white p-5 pb-[calc(20px+env(safe-area-inset-bottom))] shadow-xl sm:rounded-xl sm:pb-5">
        <h3 className="text-sm font-semibold text-slate-800">{t("refund.title")}</h3>
        <p className="mt-0.5 truncate text-sm text-slate-600">{sale.product_name}</p>

        {left > 1 && (
          <div className="mt-3">
            <p className="text-xs font-medium text-slate-600">{t("refund.quantity")}</p>
            <div className="mt-1 flex items-center gap-2">
              <button type="button" aria-label="-1" disabled={qty <= 1 || busy} onClick={() => setQty(qty - 1)} className={step}><Minus size={14} /></button>
              <input type="number" inputMode="numeric" min={1} max={left} value={qty} disabled={busy} aria-label={t("refund.quantity")}
                onChange={(e) => setQty(Math.min(left, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))}
                className="h-9 w-20 rounded-lg border border-slate-200 text-center text-sm font-semibold tabular-nums text-slate-800 outline-none focus:border-[#0a66c2]" />
              <button type="button" aria-label="+1" disabled={qty >= left || busy} onClick={() => setQty(qty + 1)} className={step}><Plus size={14} /></button>
              <span className="text-xs text-slate-500">{t("refund.of_left").replace("{n}", left.toLocaleString())}</span>
            </div>
          </div>
        )}

        <label className="mt-3 block text-xs font-medium text-slate-600">{t("refund.reason")}
          <select value={reason} disabled={busy} onChange={(e) => setReason(e.target.value as RefundReason)} className={field}>
            {REFUND_REASONS.map((r) => <option key={r} value={r}>{t(`refund.r_${r}`)}</option>)}
          </select>
        </label>
        <label className="mt-3 block text-xs font-medium text-slate-600">{t("refund.note")}
          <input value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} maxLength={500} className={field} />
        </label>

        <div className="mt-4 min-h-[64px] rounded-lg bg-slate-50 px-3 py-2.5 text-sm" aria-live="polite">
          {now?.error ? <p className="text-red-600">{now.error}</p> : !plan ? (
            <div className="flex h-11 items-center justify-center text-slate-400"><Spinner size={16} /></div>
          ) : (<>
            {plan.off_debt > 0 && (
              <p className="flex justify-between gap-3 py-0.5 text-slate-600"><span>{t("refund.off_debt")}</span><span className="tabular-nums">{money(plan.off_debt)}</span></p>
            )}
            <p className="flex justify-between gap-3 py-0.5 font-semibold text-slate-900"><span>{t("refund.money_back")}</span><span className="tabular-nums">{money(plan.money_back)}</span></p>
            {plan.debt_unknown && <p className="mt-1 text-xs text-amber-700">{t("refund.debt_unknown")}</p>}
          </>)}
        </div>

        {!!plan && plan.money_back > 0 && (
          <label className="mt-3 block text-xs font-medium text-slate-600">{t("refund.method")}
            <select value={method} disabled={busy} onChange={(e) => setMethod(e.target.value)} className={field}>
              {METHODS.map((m) => <option key={m} value={m}>{t(`sales.pm_${m}`)}</option>)}
            </select>
          </label>
        )}

        <p className="mt-3 text-xs text-slate-500">{t("refund.stock_note")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">{t("common.cancel")}</button>
          <button type="button" onClick={() => void confirm()} disabled={busy || !plan}
            className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50">
            {busy ? <Spinner size={12} /> : <Undo2 size={13} />} {t("refund.action")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
