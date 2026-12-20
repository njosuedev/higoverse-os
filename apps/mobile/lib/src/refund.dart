import 'dart:async';

import 'package:flutter/material.dart';

import 'config.dart';
import 'format.dart';
import 'forms.dart';
import 'holder.dart';
import 'i18n.dart';
import 'session.dart';
import 'sheets.dart' show payLabel;
import 'theme.dart';
import 'widgets.dart';

// A recorded sale is never deleted. Refunding it adds a row of its own with
// negative amounts beside it (sale-service core/refunds.py).

num _n(Object? v) => v is num ? v : num.tryParse('$v') ?? 0;

/// The server's REFUND_ROLES, which it enforces.
bool mayRefund(Session s) => const {'owner', 'admin', 'manager'}.contains(s.user?.role);

const refundReasons = ['returned', 'damaged', 'wrong_item', 'mistake', 'other'];
const _methods = ['cash', 'mtn', 'airtel', 'bank', 'card'];

/// A refund itself, not a sale.
bool isRefund(Map<String, dynamic> sale) => sale['refund_of'] != null;

/// Whether part or all of it was refunded, or it is a refund: it can't change.
bool touchedByRefund(Map<String, dynamic> sale) => isRefund(sale) || _n(sale['refunded_quantity']) > 0;

/// How many of a sale can still be refunded (none on a refund itself).
int leftToRefund(Map<String, dynamic> sale) =>
    isRefund(sale) ? 0 : (_n(sale['quantity']) - _n(sale['refunded_quantity'])).toInt();

/// "Refund", "Refunded", "2 refunded", or null for an ordinary sale.
String? refundBadge(T t, Map<String, dynamic> sale) {
  if (isRefund(sale)) return t('refund.badge');
  final n = _n(sale['refunded_quantity']);
  if (n <= 0) return null;
  return n >= _n(sale['quantity']) ? t('refund.badge_all') : t('refund.badge_some', {'n': n});
}

/// The badge before a list row's details: "Refund · ".
String refundPrefix(T t, Map<String, dynamic> sale) {
  final b = refundBadge(t, sale);
  return b == null ? '' : '$b · ';
}

/// Refunds a sale, all of it or part of the quantity. True when refunded.
Future<bool> refundSale(BuildContext context, Map<String, dynamic> sale) async {
  final s = SessionScope.of(context);
  final done = await showDialog<String>(context: context, builder: (_) => _RefundDialog(session: s, sale: sale));
  if (done == null) return false;
  forgetHolders(s);
  if (context.mounted) say(context, done);
  return true;
}

class _RefundDialog extends StatefulWidget {
  const _RefundDialog({required this.session, required this.sale});
  final Session session;
  final Map<String, dynamic> sale;

  @override
  State<_RefundDialog> createState() => _RefundDialogState();
}

class _RefundDialogState extends State<_RefundDialog> {
  late final int _left = leftToRefund(widget.sale);
  late int _qty = _left;
  late String _method = _methods.contains(widget.sale['payment_method']) ? '${widget.sale['payment_method']}' : 'cash';
  String _reason = refundReasons.first;
  final _note = TextEditingController();
  bool _busy = false;

  /// What the server says this refund does (null while asking).
  Map<String, dynamic>? _plan;
  Object? _error;
  int _asked = 0;
  Timer? _soon;

  String get _path => '${Svc.sales}/sales/${widget.sale['id']}/refund';

  @override
  void initState() {
    super.initState();
    _ask();
  }

  @override
  void dispose() {
    _soon?.cancel();
    _note.dispose();
    super.dispose();
  }

  Future<void> _ask() async {
    final mine = ++_asked;
    try {
      final res = await widget.session.api.get(_path, query: {'quantity': '$_qty'});
      if (!mounted || mine != _asked) return;
      setState(() => _plan = Map<String, dynamic>.from((res as Map)['data'] as Map));
    } catch (e) {
      if (mounted && mine == _asked) setState(() => _error = e);
    }
  }

  void _setQty(int q) {
    setState(() {
      _qty = q;
      _plan = null;
      _error = null;
    });
    _asked++; // an answer still on its way is for the old quantity
    _soon?.cancel();
    _soon = Timer(const Duration(milliseconds: 200), _ask);
  }

  Future<void> _confirm() async {
    final t = T.of(context);
    final back = _n(_plan?['money_back']);
    setState(() => _busy = true);
    try {
      final res = await widget.session.api.post(_path, {
        'quantity': _qty,
        'reason': _reason,
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
        if (back > 0) 'payment_method': _method,
      });
      if (!mounted) return;
      final d = (res as Map)['data'] as Map;
      final given = _n(d['money_back']);
      Navigator.pop(context, [
        given > 0 ? t('refund.done_money', {'amount': money(given, widget.session.currency)}) : t('refund.done'),
        if (d['restocked'] == false) t('refund.no_stock'),
        if (d['debt_unknown'] == true) t('refund.debt_unknown'),
      ].join('\n'));
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final currency = widget.session.currency;
    final plan = _plan;
    final back = _n(plan?['money_back']), off = _n(plan?['off_debt']);
    return AlertDialog(
      title: Text(t('refund.title')),
      content: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('${widget.sale['product_name'] ?? t('sale.default')}', style: const TextStyle(fontWeight: FontWeight.w700)),
          if (_left > 1) ...[
            const SizedBox(height: 12),
            Text(t('refund.quantity'), style: TextStyle(color: c.muted, fontWeight: FontWeight.w600)),
            Row(children: [
              IconButton(
                  tooltip: '-1', onPressed: _busy || _qty <= 1 ? null : () => _setQty(_qty - 1), icon: const Icon(Icons.remove_circle_outline)),
              Text('$_qty', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
              IconButton(
                  tooltip: '+1', onPressed: _busy || _qty >= _left ? null : () => _setQty(_qty + 1), icon: const Icon(Icons.add_circle_outline)),
              Flexible(child: Text(t('refund.of_left', {'n': _left}), style: TextStyle(color: c.faint))),
            ]),
          ],
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _reason,
            isExpanded: true,
            decoration: InputDecoration(labelText: t('refund.reason')),
            items: [for (final r in refundReasons) DropdownMenuItem(value: r, child: Text(t('refund.r_$r'), overflow: TextOverflow.ellipsis))],
            onChanged: _busy ? null : (v) => setState(() => _reason = v ?? _reason),
          ),
          const SizedBox(height: 10),
          TextField(
              controller: _note, enabled: !_busy, maxLength: 500, decoration: InputDecoration(labelText: t('refund.note'), counterText: '')),
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            decoration: BoxDecoration(color: c.paper, borderRadius: BorderRadius.circular(12)),
            child: _error != null
                ? Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Text(errorText(t, _error!), style: TextStyle(color: c.danger)))
                : plan == null
                    ? const Padding(
                        padding: EdgeInsets.all(8),
                        child: Center(child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))))
                    : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        if (off > 0) InfoRow(t('refund.off_debt'), money(off, currency)),
                        InfoRow(t('refund.money_back'), money(back, currency), strong: true),
                        if (plan['debt_unknown'] == true)
                          Padding(
                              padding: const EdgeInsets.only(bottom: 6),
                              child: Text(t('refund.debt_unknown'), style: TextStyle(color: c.warning, fontSize: 13))),
                      ]),
          ),
          if (back > 0) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _method,
              isExpanded: true,
              decoration: InputDecoration(labelText: t('refund.method')),
              items: [for (final m in _methods) DropdownMenuItem(value: m, child: Text(payLabel(t, m)))],
              onChanged: _busy ? null : (v) => setState(() => _method = v ?? _method),
            ),
          ],
          const SizedBox(height: 12),
          Text(t('refund.stock_note'), style: TextStyle(color: c.faint, fontSize: 13)),
        ]),
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.pop(context), child: Text(t('app.cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 40), backgroundColor: c.danger),
          onPressed: _busy || plan == null ? null : _confirm,
          child: Text(t('refund.action')),
        ),
      ],
    );
  }
}
