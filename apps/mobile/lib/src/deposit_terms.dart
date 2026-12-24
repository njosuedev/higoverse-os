// Whether deposits are refundable, as the proforma says it. Each deposit
// carries its own choice; one recorded before this was asked has none.
//
// The website words its papers the same way (apps/web/lib/deposit-terms.ts):
// change both together.

enum RefundKind { yes, no, mixed }

/// What the deposits are, taken together; null when none was marked.
RefundKind? refundKind(List<Map> deposits) {
  if (!deposits.any((d) => d['refundable'] is bool)) return null;
  if (deposits.every((d) => d['refundable'] == true)) return RefundKind.yes;
  if (deposits.every((d) => d['refundable'] == false)) return RefundKind.no;
  return RefundKind.mixed;
}

/// The i18n key of one deposit's choice; null when not marked.
String? refundKey(Map d) => d['refundable'] is bool ? (d['refundable'] == true ? 'pf.refundable' : 'pf.non_refundable') : null;

/// The i18n key of the printed "Deposit amount" label (not marked: as before).
String depositLabelKey(List<Map> deposits) => switch (refundKind(deposits)) {
      RefundKind.no => 'pf.deposit_no',
      RefundKind.mixed => 'pf.deposit_mixed',
      _ => 'pf.deposit',
    };

// The sentence of the standard terms (pf.default_terms) on deposits.
const _standard = 'Deposits are non-refundable unless the vehicle cannot be delivered within the agreed timeframe.';
const _refundable = 'Deposits are refundable.';
const _mixed =
    'Deposits marked refundable are refundable; any other deposit is non-refundable unless the vehicle cannot be delivered within the agreed timeframe.';

/// The terms as printed: the standard sentence on deposits says what was
/// chosen for them. Terms the company worded itself are never touched.
String depositTerms(String terms, List<Map> deposits) {
  final kind = refundKind(deposits);
  if (kind == null || kind == RefundKind.no || !deposits.any((d) => d['refundable'] == true)) return terms;
  return terms.replaceFirst(_standard, kind == RefundKind.yes ? _refundable : _mixed);
}
