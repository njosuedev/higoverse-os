// Whether deposits are refundable, as the proforma and the partial payment
// invoice say it. Each deposit carries its own choice; one recorded before
// this was asked (or from an older phone app) has none.
//
// The phone app words its PDF the same way (apps/mobile
// lib/src/deposit_terms.dart): change both together.

type D = { refundable?: boolean | null };

/** What the deposits are, taken together; null when none was marked. */
export function refundKind(deposits: readonly D[] | null | undefined): "yes" | "no" | "mixed" | null {
  const all = deposits ?? [];
  if (!all.some((d) => typeof d.refundable === "boolean")) return null;
  if (all.every((d) => d.refundable === true)) return "yes";
  if (all.every((d) => d.refundable === false)) return "no";
  return "mixed";
}

/** The words for one deposit's choice ("" when not marked). */
export const refundWord = (d: D, t: (k: string) => string) =>
  typeof d.refundable === "boolean" ? t(d.refundable ? "deposit.refundable" : "deposit.non_refundable") : "";

/** The dictionary key of the printed "Deposit amount" label. */
export function depositLabelKey(deposits: readonly D[] | null | undefined): string {
  const kind = refundKind(deposits);
  // Not marked: printed as it always was.
  return kind === "no" ? "proforma.deposit_no" : kind === "mixed" ? "proforma.deposit_mixed" : "proforma.deposit";
}

// The sentence of the standard terms (proforma.default_terms) on deposits.
const STANDARD = "Deposits are non-refundable unless the vehicle cannot be delivered within the agreed timeframe.";
const REFUNDABLE = "Deposits are refundable.";
const MIXED = "Deposits marked refundable are refundable; any other deposit is non-refundable unless the vehicle cannot be delivered within the agreed timeframe.";

/** The terms as printed: the standard sentence on deposits says what was
 *  chosen for them. Terms the company worded itself are never touched. */
export function depositTerms(terms: string, deposits: readonly D[] | null | undefined): string {
  const kind = refundKind(deposits);
  if (!kind || kind === "no" || !(deposits ?? []).some((d) => d.refundable)) return terms;
  return terms.replace(STANDARD, kind === "yes" ? REFUNDABLE : MIXED);
}
