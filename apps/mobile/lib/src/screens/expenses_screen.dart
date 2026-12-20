import 'dart:async';

import 'package:flutter/material.dart';

import '../config.dart';
import '../expense_proof.dart';
import '../format.dart';
import '../forms.dart';
import '../i18n.dart';
import '../live/live.dart';
import '../live/scoped_route.dart';
import '../money_entry.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';
import 'income_screen.dart';

void openExpenses(BuildContext context) => pushScoped<void>(context, const ExpensesScreen());

/// What the business spent this month (or the last 7 / 90 days), newest
/// first, and a button to record one. An expense opens its details, to edit
/// or delete it. The owner, the manager and the accountant
/// (expense-service's EXPENSE_ROLES).
class ExpensesScreen extends StatefulWidget {
  const ExpensesScreen({super.key});

  @override
  State<ExpensesScreen> createState() => _ExpensesScreenState();
}

class _ExpensesScreenState extends State<ExpensesScreen> with LiveListener {
  static const _periods = [(7, 'sales.7d'), (30, 'sales.30d'), (90, 'exp.90d')];
  static const _pageSize = 100;
  int _days = 30, _limit = _pageSize;
  final _q = TextEditingController();
  Timer? _typing;
  String _scope = ''; // '' everywhere, 'rwanda', 'abroad' (car companies)
  List<Map<String, dynamic>>? _items;
  int _total = 0;

  /// The period's totals from the server: the list may be only its first page.
  Map _sum = const {};
  Object? _error;
  int _gen = 0;
  final _debounce = Debouncer(const Duration(milliseconds: 600));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_gen == 0) _load();
  }

  @override
  void dispose() {
    _debounce.dispose();
    _typing?.cancel();
    _q.dispose();
    super.dispose();
  }

  @override
  void onLive(LiveEvent e) {
    if (e.topic == 'expense' || e.isResync) _debounce(() => _load(quiet: true));
  }

  Future<void> _load({bool quiet = false}) async {
    final gen = ++_gen;
    if (!quiet) {
      setState(() {
        _items = null;
        _error = null;
      });
    }
    final range = lastDays(_days);
    try {
      final api = SessionScope.of(context).api;
      final filter = {
        'from_date': range.from,
        'to_date': range.to,
        if (_scope.isNotEmpty) 'scope': _scope,
        if (_q.text.trim().isNotEmpty) 'search': _q.text.trim(),
      };
      final answers = await Future.wait([
        api.get('${Svc.expenses}/expenses', query: {...filter, 'page': '1', 'limit': '$_limit'}),
        api.get('${Svc.expenses}/expenses/summary', query: filter),
      ]);
      final data = (answers[0] as Map)['data'] as Map? ?? {};
      if (!mounted || gen != _gen) return;
      setState(() {
        _items = (data['items'] as List? ?? []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _total = (data['total'] as num? ?? 0).toInt();
        _sum = (answers[1] as Map)['data'] as Map? ?? {};
        _error = null;
      });
    } catch (e) {
      if (mounted && gen == _gen) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final s = SessionScope.of(context);
    final items = _items;
    final received = numOf(_sum['total_in']);
    return Scaffold(
      appBar: AppBar(title: Text(t('exp.title'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          if (await recordExpense(context)) _load(quiet: true);
        },
        icon: const Icon(Icons.add),
        label: Text(t('form.new_expense')),
      ),
      body: Column(children: [
        BookFilters(
          days: _days,
          periods: _periods,
          search: _q,
          searchHint: t('exp.search'),
          scope: s.isCar ? _scope : null,
          onDays: (d) {
            _days = d;
            _limit = _pageSize;
            _load();
          },
          onSearch: () {
            _typing?.cancel();
            _typing = Timer(const Duration(milliseconds: 350), () => _load(quiet: true));
          },
          onScope: (v) {
            _scope = v;
            _load();
          },
        ),
        const Divider(),
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => _load(quiet: true),
            child: _error != null && items == null
                ? ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [EmptyState(icon: Icons.cloud_off_outlined, message: errorText(t, _error!), onRetry: _load)])
                : items == null
                    ? ListView(children: const [ListSkeleton(count: 8)])
                    : ListView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        padding: const EdgeInsets.fromLTRB(8, 8, 8, 96),
                        children: [
                          FigureTile(
                            label: t('exp.spent'),
                            value: money(numOf(_sum['total_expenses']), s.currency),
                            detail: [
                              t('exp.count_n', {'n': numOf(_sum['count']).toInt()}),
                              // Money received kept in Expenses is not spending.
                              if (received > 0) t('exp.received', {'amount': money(received, s.currency)}),
                            ].join(' · '),
                            icon: Icons.payments_outlined,
                          ),
                          if (items.isEmpty)
                            EmptyState(icon: Icons.receipt_outlined, message: t('exp.none'))
                          else ...[
                            const SizedBox(height: 8),
                            Card(
                              clipBehavior: Clip.antiAlias,
                              child: Column(children: [
                                for (var i = 0; i < items.length; i++) ...[
                                  if (i > 0) const Divider(indent: 16, endIndent: 16),
                                  ListTile(
                                    onTap: () async {
                                      if (await showExpenseSheet(context, items[i])) _load(quiet: true);
                                    },
                                    title: Text('${items[i]['title'] ?? ''}',
                                        maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
                                    subtitle: Text([
                                      t('exp.cat_${expenseCategories.contains(items[i]['category']) ? items[i]['category'] : 'other'}'),
                                      if (parseTimestamp(items[i]['expense_date']) case final d?) t.date(d),
                                      if (items[i]['payment_method'] != null) t('pm.${items[i]['payment_method']}'),
                                      if (items[i]['direction'] == 'in') t('scope.received'),
                                      if (s.isCar && items[i]['scope'] == 'abroad') t('scope.abroad_short'),
                                    ].join(' · ')),
                                    trailing: AmountWithOriginal(items[i]),
                                  ),
                                ],
                              ]),
                            ),
                            if (items.length < _total)
                              LoadMoreButton(onTap: () {
                                _limit += _pageSize;
                                return _load(quiet: true);
                              }),
                          ],
                        ],
                      ),
          ),
        ),
      ]),
    );
  }
}

/// One expense: how much, what for, when and how it was paid; Edit and
/// Delete. True when it was changed or deleted (the list reloads).
Future<bool> showExpenseSheet(BuildContext context, Map<String, dynamic> e) async {
  var changed = false;
  await showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Hgv.of(context).elevated,
    builder: (sheet) {
      final t = T.of(sheet);
      final c = Hgv.of(sheet);
      final s = SessionScope.of(sheet);
      num n(Object? v) => v is num ? v : num.tryParse('$v') ?? 0;
      final category = expenseCategories.contains(e['category']) ? e['category'] : 'other';
      final date = parseTimestamp(e['expense_date']);
      String text(Object? v) => '${v ?? ''}'.trim();
      return SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            IconAvatar(icon: Icons.receipt_long_outlined, color: c.warning, size: 46),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(text(e['title']), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: -0.3)),
                Text(t('exp.cat_$category'), style: TextStyle(color: c.faint, fontWeight: FontWeight.w500)),
              ]),
            ),
          ]),
          const SizedBox(height: 18),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: c.paper, borderRadius: BorderRadius.circular(14)),
            child: Column(children: [
              Text(t('form.amount'), style: TextStyle(color: c.muted, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              FittedBox(
                child: Text(money(n(e['amount']), s.currency), style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: -0.5)),
              ),
            ]),
          ),
          const SizedBox(height: 10),
          if (date != null) InfoRow(t('sale.time'), '${t.weekday(date.weekday)} ${t.date(date)} ${date.year}'),
          if (originalAmount(e).isNotEmpty)
            InfoRow(t('money.currency'), '${originalAmount(e)} × ${plainAmount(numOf(e['exchange_rate']))}'),
          if (s.isCar) InfoRow(t('scope.where_spent'), t(e['scope'] == 'abroad' ? 'scope.abroad_short' : 'scope.rwanda_short')),
          if (text(e['payment_method']).isNotEmpty) InfoRow(t('form.paid_with'), t('pm.${e['payment_method']}')),
          if (text(e['bank_name']).isNotEmpty) InfoRow(t('form.bank_name'), text(e['bank_name'])),
          if (text(e['bank_account']).isNotEmpty) InfoRow(t('form.bank_account'), text(e['bank_account'])),
          if (text(e['receiver_phone']).isNotEmpty) InfoRow(t('form.receiver_phone'), text(e['receiver_phone'])),
          if (text(e['notes']).isNotEmpty) ...[
            const Divider(height: 24),
            Text(t('sale.notes'), style: TextStyle(color: c.muted, fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            Text(text(e['notes'])),
          ],
          const SizedBox(height: 14),
          _ProofButton(expense: e, onAdded: () => changed = true),
          if (mayCorrect(s)) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46)),
              onPressed: () async {
                if (await moveRecord(sheet, e, toIncome: true) && sheet.mounted) {
                  changed = true;
                  Navigator.pop(sheet);
                }
              },
              icon: const Icon(Icons.swap_horiz),
              label: Text(t('move.to_income')),
            ),
          ],
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: FilledButton.icon(
                onPressed: () async {
                  if (await editExpense(sheet, e) && sheet.mounted) {
                    changed = true;
                    Navigator.pop(sheet);
                  }
                },
                icon: const Icon(Icons.edit_outlined),
                label: Text(t('app.edit')),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(50), foregroundColor: c.danger, side: BorderSide(color: c.danger)),
                onPressed: () async {
                  if (await deleteExpense(sheet, e) && sheet.mounted) {
                    changed = true;
                    Navigator.pop(sheet);
                  }
                },
                icon: const Icon(Icons.delete_outline),
                label: Text(t('app.delete')),
              ),
            ),
          ]),
        ]),
      );
    },
  );
  return changed;
}

/// View the expense's proof, or attach receipt photos when it has none
/// (an expense recorded without proof can get it later, as on the website).
class _ProofButton extends StatefulWidget {
  const _ProofButton({required this.expense, required this.onAdded});
  final Map<String, dynamic> expense;
  final VoidCallback onAdded;

  @override
  State<_ProofButton> createState() => _ProofButtonState();
}

class _ProofButtonState extends State<_ProofButton> {
  var _busy = false;

  bool get _hasProof => widget.expense['has_proof'] == true;

  Future<void> _run(Future<void> Function() job) async {
    setState(() => _busy = true);
    try {
      await job();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(errorText(T.of(context), e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _add() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    final files = await pickProofPhotos(context);
    if (files.isEmpty || !mounted) return;
    await _run(() async {
      await uploadExpenseProof(s, '${widget.expense['id']}', files);
      widget.expense['has_proof'] = true;
      widget.onAdded();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('exp.proof_added'))));
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    return OutlinedButton.icon(
      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46)),
      onPressed: _busy ? null : (_hasProof ? () => _run(() => showExpenseProof(context, '${widget.expense['id']}')) : _add),
      icon: _busy
          ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
          : Icon(_hasProof ? Icons.attach_file : Icons.add_a_photo_outlined),
      label: Text(_hasProof ? t('exp.view_proof') : t('exp.add_proof')),
    );
  }
}
