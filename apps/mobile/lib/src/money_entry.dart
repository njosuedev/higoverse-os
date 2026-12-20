import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'config.dart';
import 'format.dart';
import 'forms.dart';
import 'i18n.dart';
import 'session.dart';
import 'theme.dart';
import 'widgets.dart';

// What the Expenses and Income forms share, as on the website: an amount
// paid in francs, US dollars or yuan (lib/currency.ts), where the money was
// spent or received (Rwanda or abroad, car companies), and moving a record
// entered on the wrong side.

num numOf(Object? v) => v is num ? v : num.tryParse('$v') ?? 0;

const payCurrencies = ['RWF', 'USD', 'CNY'];
bool isForeign(Object? currency) => currency == 'USD' || currency == 'CNY';

/// 1234.5 → "1,234.5"; whole numbers without decimals.
String plainAmount(num n) {
  final cents = (n.abs() * 100).round();
  final rest = cents % 100;
  final whole = groupDigits(cents ~/ 100);
  final text = rest == 0 ? whole : '$whole.${'$rest'.padLeft(2, '0').replaceAll(RegExp(r'0$'), '')}';
  return n < 0 && cents != 0 ? '-$text' : text;
}

/// "USD 1,200" for a record paid in another currency; empty for francs.
String originalAmount(Map r) =>
    isForeign(r['currency']) && r['foreign_amount'] != null ? '${r['currency']} ${plainAmount(numOf(r['foreign_amount']))}' : '';

/// An amount being typed, with its currency and exchange rate.
class MoneyEntry {
  MoneyEntry([Map? saved]) {
    if (saved == null) return;
    if (isForeign(saved['currency']) && saved['foreign_amount'] != null) {
      currency = '${saved['currency']}';
      amount.text = plainAmount(numOf(saved['foreign_amount']));
      final r = numOf(saved['exchange_rate']);
      rate.text = r == r.roundToDouble() ? '${r.round()}' : '$r';
    } else {
      amount.text = plainAmount(numOf(saved['amount']));
    }
  }

  final amount = TextEditingController(), rate = TextEditingController();
  String currency = 'RWF';

  /// The last rate used for each currency while the app is open.
  static final _lastRate = <String, String>{};

  void pick(String c) {
    if (c == currency) return;
    currency = c;
    rate.text = _lastRate[c] ?? '';
  }

  num get _typed => parseAmount(amount.text) ?? 0;
  num get _rate => parseAmount(rate.text) ?? 0;

  /// What it is in francs.
  num get francs => isForeign(currency) ? (_typed * _rate * 100).round() / 100 : _typed;

  /// The fields to send (the website's currencyPayload).
  Map<String, Object?> payload() {
    if (!isForeign(currency)) return {'amount': _typed, 'currency': 'RWF', 'foreign_amount': null, 'exchange_rate': null};
    _lastRate[currency] = rate.text;
    return {'amount': francs, 'currency': currency, 'foreign_amount': _typed, 'exchange_rate': _rate};
  }

  void dispose() {
    amount.dispose();
    rate.dispose();
  }
}

/// Groups the thousands as they're typed and keeps up to [decimals]
/// decimals ("1200.5" → "1,200.5"): dollars and rates have cents.
class GroupedDecimal extends TextInputFormatter {
  const GroupedDecimal(this.decimals);
  final int decimals;

  @override
  TextEditingValue formatEditUpdate(TextEditingValue old, TextEditingValue next) {
    final clean = next.text.replaceAll(RegExp(r'[^0-9.]'), '');
    if (clean.isEmpty) return const TextEditingValue();
    final dot = clean.indexOf('.');
    final whole = dot < 0 ? clean : clean.substring(0, dot);
    if (whole.length > 15) return old;
    var text = groupDigits(int.parse(whole.isEmpty ? '0' : whole));
    if (dot >= 0) {
      final rest = clean.substring(dot + 1).replaceAll('.', '');
      text += '.${rest.length > decimals ? rest.substring(0, decimals) : rest}';
    }
    return TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
  }
}

/// The amount, its currency and, when it isn't francs, the rate.
class MoneyEntryField extends StatefulWidget {
  const MoneyEntryField(this.entry, {super.key});
  final MoneyEntry entry;

  @override
  State<MoneyEntryField> createState() => _MoneyEntryFieldState();
}

class _MoneyEntryFieldState extends State<MoneyEntryField> {
  static const _number = TextInputType.numberWithOptions(decimal: true);

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final e = widget.entry;
    final foreign = isForeign(e.currency);
    String? positive(String? v, String message) => (parseAmount(v ?? '') ?? 0) <= 0 ? message : null;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      LabeledField(
        t('form.amount'),
        TextFormField(
          controller: e.amount,
          keyboardType: _number,
          inputFormatters: const [GroupedDecimal(2)],
          onChanged: (_) => setState(() {}),
          validator: (v) => positive(v, t('form.need_amount')),
          decoration: InputDecoration(suffixText: e.currency, hintText: '0'),
        ),
      ),
      LabeledField(
        t('money.currency'),
        Choices<String>(
          options: [for (final k in payCurrencies) (k, k)],
          value: e.currency,
          onChanged: (k) => setState(() => e.pick(k)),
        ),
      ),
      if (foreign)
        LabeledField(
          '${t('money.rate')} (1 ${e.currency})',
          TextFormField(
            controller: e.rate,
            keyboardType: _number,
            inputFormatters: const [GroupedDecimal(6)],
            onChanged: (_) => setState(() {}),
            validator: (v) => positive(v, t('money.rate_needed', {'cur': e.currency})),
            decoration: const InputDecoration(suffixText: 'RWF', hintText: '0'),
          ),
        ),
      if (foreign && e.francs > 0)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text('= ${money(e.francs, 'RWF')}', style: TextStyle(fontWeight: FontWeight.w800, color: c.ink)),
        ),
    ]);
  }
}

/// In Rwanda, or abroad before the cars arrive (car companies).
class ScopeField extends StatelessWidget {
  const ScopeField({super.key, required this.label, required this.value, required this.onChanged});
  final String label, value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    return LabeledField(
      label,
      Choices<String>(
        options: [('rwanda', t('scope.rwanda')), ('abroad', t('scope.abroad'))],
        value: value,
        onChanged: onChanged,
      ),
    );
  }
}

/// A day to pick, shown as a button. [last] defaults to today.
class DateButton extends StatelessWidget {
  const DateButton({super.key, required this.value, required this.onPicked, this.first, this.last});
  final DateTime? value, first, last;
  final ValueChanged<DateTime> onPicked;

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final d = value;
    return OutlinedButton.icon(
      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46), alignment: Alignment.centerLeft),
      onPressed: () async {
        final from = first ?? DateTime(2020), until = last ?? DateTime.now();
        var start = d ?? DateTime.now();
        if (start.isBefore(from)) start = from;
        if (start.isAfter(until)) start = until;
        final picked = await showDatePicker(context: context, initialDate: start, firstDate: from, lastDate: until);
        if (picked != null) onPicked(picked);
      },
      icon: const Icon(Icons.calendar_today_outlined, size: 18),
      label: Text(d == null ? '-' : '${t.date(d)} ${d.year}', maxLines: 1, overflow: TextOverflow.ellipsis),
    );
  }
}

/// Yes or no before something that can't be undone.
Future<bool> confirmBox(BuildContext context, String question, {String? body, required String yes}) async {
  final t = T.of(context);
  final color = Hgv.of(context).danger;
  return await showDialog<bool>(
        context: context,
        builder: (d) => AlertDialog(
          title: Text(question),
          content: body == null ? null : Text(body),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: Text(t('app.cancel'))),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(0, 40), backgroundColor: color),
              onPressed: () => Navigator.pop(d, true),
              child: Text(yes),
            ),
          ],
        ),
      ) ==
      true;
}

/// Who may move a record between Expenses and Income (expense-service's
/// CORRECTION_ROLES).
bool mayCorrect(Session s) => const {'owner', 'admin', 'accountant'}.contains(s.user?.role);

const incomeSources = ['services', 'commission', 'transport', 'interest', 'other'];

/// Moves an expense that was really income to Income, or the other way. The
/// server keeps it in the correction history with the reason. True when moved.
Future<bool> moveRecord(BuildContext context, Map<String, dynamic> record, {required bool toIncome}) async =>
    await showDialog<bool>(context: context, builder: (_) => _MoveDialog(record: record, toIncome: toIncome)) == true;

class _MoveDialog extends StatefulWidget {
  const _MoveDialog({required this.record, required this.toIncome});
  final Map<String, dynamic> record;
  final bool toIncome;

  @override
  State<_MoveDialog> createState() => _MoveDialogState();
}

class _MoveDialogState extends State<_MoveDialog> {
  final _form = GlobalKey<FormState>();
  final _reason = TextEditingController();
  String _kind = 'other';
  late String? _method =
      const {'mtn', 'bank'}.contains(widget.record['payment_method']) ? widget.record['payment_method'] as String : null;
  bool _saving = false;
  String? _problem;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final t = T.of(context);
    if (!_form.currentState!.validate()) return;
    if (!widget.toIncome && _method == null) return setState(() => _problem = t('move.err_method'));
    final s = SessionScope.of(context);
    final id = widget.record['id'];
    setState(() {
      _saving = true;
      _problem = null;
    });
    try {
      if (widget.toIncome) {
        await s.api.post('${Svc.expenses}/incomes/from-expense/$id', {'reason': _reason.text.trim(), 'source': _kind});
      } else {
        await s.api.post('${Svc.expenses}/incomes/$id/to-expense',
            {'reason': _reason.text.trim(), 'category': _kind, 'payment_method': _method});
      }
      if (!mounted) return;
      say(context, t(widget.toIncome ? 'move.done_income' : 'move.done_expense'));
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => _problem = errorText(t, e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final s = SessionScope.of(context);
    final toIncome = widget.toIncome;
    return AlertDialog(
      title: Text(t(toIncome ? 'move.to_income' : 'move.to_expenses')),
      content: Form(
        key: _form,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(
                t(toIncome ? 'move.confirm_to_income' : 'move.confirm_to_expense',
                    {'title': '${widget.record['title'] ?? ''}', 'amount': money(numOf(widget.record['amount']), s.currency)}),
                style: TextStyle(color: c.muted, height: 1.35)),
            LabeledField(
              t(toIncome ? 'move.pick_source' : 'move.pick_category'),
              Choices<String>(
                options: toIncome
                    ? [for (final k in incomeSources) (k, t('income.src_$k'))]
                    : [for (final k in expenseCategories) (k, t('exp.cat_$k'))],
                value: _kind,
                onChanged: (k) => setState(() => _kind = k),
              ),
            ),
            if (!toIncome)
              LabeledField(
                t('move.pick_method'),
                Choices<String>(
                  options: [for (final m in const ['mtn', 'bank']) (m, t('pm.$m'))],
                  value: _method,
                  onChanged: (m) => setState(() => _method = m),
                ),
              ),
            LabeledField(
              t('move.reason'),
              textField(_reason,
                  hint: t('move.reason_ph'), lines: 2, validator: (v) => (v ?? '').trim().length < 5 ? t('move.err_reason') : null),
            ),
            if (_problem != null)
              Padding(padding: const EdgeInsets.only(top: 10), child: Text(_problem!, style: TextStyle(color: c.danger))),
          ]),
        ),
      ),
      actions: [
        TextButton(onPressed: _saving ? null : () => Navigator.pop(context), child: Text(t('app.cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
          onPressed: _saving ? null : _save,
          child: Text(t(toIncome ? 'move.to_income' : 'move.to_expenses')),
        ),
      ],
    );
  }
}
