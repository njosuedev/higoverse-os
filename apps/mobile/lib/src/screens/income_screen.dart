import 'dart:async';

import 'package:flutter/material.dart';

import '../car_money.dart';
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

void openIncome(BuildContext context) => pushScoped<void>(context, const IncomeScreen());

/// Money earned outside sales (services, commissions, interest…), the
/// website's Income page. Same people as Expenses. The owner of a car company
/// also sees the money from car sales and booking fees (car_money.dart).
class IncomeScreen extends StatefulWidget {
  const IncomeScreen({super.key});

  @override
  State<IncomeScreen> createState() => _IncomeScreenState();
}

class _IncomeScreenState extends State<IncomeScreen> with LiveListener {
  static const _periods = [(7, 'sales.7d'), (30, 'sales.30d'), (90, 'exp.90d')];
  static const _pageSize = 100;
  int _days = 30, _limit = _pageSize;
  final _q = TextEditingController();
  Timer? _typing;
  String _scope = ''; // '' everywhere, 'rwanda', 'abroad' (car companies)
  List<Map<String, dynamic>>? _items;
  int _count = 0;
  List<Map<String, dynamic>> _fromSales = const [];
  bool _salesMissing = false;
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

  /// Someone saved something: an income or a booking fee kept with the car, or
  /// a sale, a proforma deposit, a debt payment or a refund.
  @override
  void onLive(LiveEvent e) {
    if (e.isResync || (e.type == 'changed' && _areas.contains(e.data['area']))) _debounce(() => _load(quiet: true));
  }

  static const _areas = {'expense', 'sale', 'product'};

  Future<void> _load({bool quiet = false}) async {
    final gen = ++_gen;
    if (!quiet) {
      setState(() {
        _items = null;
        _error = null;
      });
    }
    final range = lastDays(_days);
    final s = SessionScope.of(context);
    final t = T.of(context);
    final api = s.api;
    final filter = {'from_date': range.from, 'to_date': range.to, if (_q.text.trim().isNotEmpty) 'search': _q.text.trim()};
    var missing = false;
    try {
      final carMoney = !seesCarMoney(s) || _scope == 'abroad'
          ? Future.value(const <Map<String, dynamic>>[])
          : loadCarMoney(s, t, from: range.from, to: range.to, search: _q.text).catchError((Object _) {
              missing = true;
              return const <Map<String, dynamic>>[];
            });
      final answers = await Future.wait([
        api.get('${Svc.expenses}/incomes', query: {...filter, 'page': '1', 'limit': '$_limit', if (_scope.isNotEmpty) 'scope': _scope}),
        api.get('${Svc.expenses}/incomes/summary', query: filter),
      ]);
      final fromSales = await carMoney;
      if (!mounted || gen != _gen) return;
      final data = (answers[0] as Map)['data'] as Map? ?? {};
      setState(() {
        _items = [
          for (final e in data['items'] as List? ?? [])
            if (e is Map) Map<String, dynamic>.from(e)
        ];
        _fromSales = fromSales;
        _salesMissing = missing;
        _count = numOf(data['total']).toInt();
        _sum = (answers[1] as Map)['data'] as Map? ?? {};
        _error = null;
      });
    } catch (e) {
      if (!mounted || gen != _gen) return;
      if (_items == null) {
        setState(() => _error = e);
      } else {
        say(context, errorText(T.of(context), e));
      }
    }
  }

  /// The incomes loaded so far with the money from Sales, newest first. While
  /// older incomes are still to load, rows from Sales older than those shown
  /// wait for them.
  List<Map<String, dynamic>> _merged(List<Map<String, dynamic>> recorded) {
    if (_fromSales.isEmpty) return recorded;
    String day(Map e) => '${e['income_date'] ?? ''}'.padRight(10).substring(0, 10);
    final oldest = recorded.length < _count && recorded.isNotEmpty ? day(recorded.last) : '';
    final rows = [...recorded, for (final e in _fromSales) if (day(e).compareTo(oldest) >= 0) e].indexed.toList()
      ..sort((a, b) {
        final byDay = day(b.$2).compareTo(day(a.$2));
        return byDay != 0 ? byDay : a.$1 - b.$1;
      });
    return [for (final x in rows) x.$2];
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final s = SessionScope.of(context);
    final items = _items == null ? null : _merged(_items!);
    final sold = _fromSales.fold<num>(0, (sum, e) => sum + numOf(e['amount']));
    final kept = numOf(_sum['from_expenses']);
    return Scaffold(
      appBar: AppBar(title: Text(t('income.title'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          if (await pushScoped<bool>(context, const IncomeFormScreen()) == true) _load(quiet: true);
        },
        icon: const Icon(Icons.add),
        label: Text(t('income.new')),
      ),
      body: Column(children: [
        BookFilters(
          days: _days,
          periods: _periods,
          search: _q,
          searchHint: t('income.search'),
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
                            label: t('income.total'),
                            value: money(numOf(_sum[_scope.isEmpty ? 'total_income' : _scope]) + sold, s.currency),
                            detail: '${groupDigits(_count + _fromSales.length)} ${t('income.records')}',
                            icon: Icons.trending_up,
                          ),
                          if (_salesMissing)
                            Padding(
                              padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
                              child: Text(t('income.car_missing'),
                                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.danger)),
                            ),
                          if (kept > 0 && _scope.isEmpty)
                            Padding(
                              padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
                              child: Text(t('income.expenses_note', {'amount': money(kept, s.currency)}),
                                  style: TextStyle(fontSize: 12.5, color: c.muted)),
                            ),
                          if (items.isEmpty)
                            EmptyState(icon: Icons.trending_up, message: t('income.none'))
                          else ...[
                            const SizedBox(height: 8),
                            Card(
                              clipBehavior: Clip.antiAlias,
                              child: Column(children: [
                                for (final (i, e) in items.indexed) ...[
                                  if (i > 0) const Divider(indent: 16, endIndent: 16),
                                  ListTile(
                                    onTap: () async {
                                      if (await showIncomeSheet(context, e)) _load(quiet: true);
                                    },
                                    title: Text('${e['title'] ?? ''}',
                                        maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
                                    subtitle: Text([
                                      t('income.src_${e['source']}'),
                                      if (parseTimestamp(e['income_date']) case final d?) t.date(d),
                                      if ('${e['payer'] ?? ''}'.isNotEmpty) '${e['payer']}',
                                      if (s.isCar && e['scope'] == 'abroad') t('scope.abroad_short'),
                                      if (e['automatic'] == true && e['notes'] != null) '${e['notes']}',
                                    ].join(' · ')),
                                    trailing: AmountWithOriginal(e),
                                  ),
                                ],
                              ]),
                            ),
                            if (_items!.length < _count)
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

/// The search, the period and (car companies) Rwanda or abroad, above the
/// Income and Expenses lists.
class BookFilters extends StatelessWidget {
  const BookFilters(
      {super.key,
      required this.days,
      required this.periods,
      required this.search,
      required this.searchHint,
      required this.scope,
      required this.onDays,
      required this.onSearch,
      required this.onScope});
  final int days;
  final List<(int, String)> periods;
  final TextEditingController search;
  final String searchHint;

  /// Null: the business doesn't split Rwanda from abroad.
  final String? scope;
  final ValueChanged<int> onDays;
  final VoidCallback onSearch;
  final ValueChanged<String> onScope;

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    return Container(
      width: double.infinity,
      color: Hgv.of(context).chrome,
      padding: const EdgeInsets.fromLTRB(10, 2, 10, 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SearchField(controller: search, hint: searchHint, compact: true, onChanged: (_) => onSearch()),
        const SizedBox(height: 8),
        SegmentedButton<int>(
          segments: [for (final p in periods) ButtonSegment(value: p.$1, label: Text(t(p.$2)))],
          selected: {days},
          showSelectedIcon: false,
          onSelectionChanged: (v) => onDays(v.first),
        ),
        if (scope != null) ...[
          const SizedBox(height: 4),
          Choices<String>(
            options: [('', t('scope.all')), ('rwanda', t('scope.rwanda_short')), ('abroad', t('scope.abroad_short'))],
            value: scope,
            onChanged: onScope,
          ),
        ],
      ]),
    );
  }
}

/// A record's amount in francs, and what was paid when it was dollars or yuan.
class AmountWithOriginal extends StatelessWidget {
  const AmountWithOriginal(this.record, {super.key});
  final Map record;

  @override
  Widget build(BuildContext context) {
    final original = originalAmount(record);
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
      Text(money(numOf(record['amount']), SessionScope.of(context).currency), style: TextStyle(fontWeight: FontWeight.w800, color: numOf(record['amount']) < 0 ? Hgv.of(context).danger : null)),
      if (original.isNotEmpty) Text(original, style: TextStyle(fontSize: 11.5, color: Hgv.of(context).muted)),
    ]);
  }
}

class LoadMoreButton extends StatefulWidget {
  const LoadMoreButton({super.key, required this.onTap});
  final Future<void> Function() onTap;

  @override
  State<LoadMoreButton> createState() => _LoadMoreButtonState();
}

class _LoadMoreButtonState extends State<LoadMoreButton> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Center(
          child: OutlinedButton(
            onPressed: _busy
                ? null
                : () async {
                    setState(() => _busy = true);
                    await widget.onTap();
                    if (mounted) setState(() => _busy = false);
                  },
            child: Text(T.of(context)(_busy ? 'app.loading' : 'list.load_more')),
          ),
        ),
      );
}

/// One income: its details, receipts, Edit, Move to Expenses and Delete.
/// True when it changed.
Future<bool> showIncomeSheet(BuildContext context, Map<String, dynamic> e) async {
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
      final date = parseTimestamp(e['income_date']);
      String text(String k) => '${e[k] ?? ''}'.trim();
      void done(bool ok) {
        if (!ok) return;
        changed = true;
        if (sheet.mounted) Navigator.pop(sheet);
      }

      return SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(text('title'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: -0.3)),
          Text(t('income.src_${e['source']}'), style: TextStyle(color: c.faint, fontWeight: FontWeight.w500)),
          const SizedBox(height: 12),
          InfoRow(t('income.amount'), money(numOf(e['amount']), s.currency), strong: true),
          if (originalAmount(e).isNotEmpty)
            InfoRow(t('money.currency'), '${originalAmount(e)} × ${plainAmount(numOf(e['exchange_rate']))}'),
          if (date != null) InfoRow(t('income.date'), '${t.weekday(date.weekday)} ${t.date(date)} ${date.year}'),
          if (s.isCar) InfoRow(t('scope.where_received'), t(e['scope'] == 'abroad' ? 'scope.abroad_short' : 'scope.rwanda_short')),
          if (text('payment_method').isNotEmpty) InfoRow(t('income.method'), t('pm.${text('payment_method')}')),
          if (text('payer').isNotEmpty) InfoRow(t('income.payer'), text('payer')),
          if (text('reference').isNotEmpty) InfoRow(t('income.reference'), text('reference')),
          if (text('notes').isNotEmpty) InfoRow(t('sale.notes'), text('notes')),
          const SizedBox(height: 14),
          // From Sales: changed there, never here.
          if (e['automatic'] == true)
            Text(t('income.car_open'), style: TextStyle(color: c.muted))
          else ...[
            if (e['has_proof'] == true) ...[
              OutlinedButton.icon(
                onPressed: () async {
                  try {
                    await showExpenseProof(sheet, '${e['id']}', kind: 'incomes');
                  } catch (err) {
                    if (sheet.mounted) say(sheet, errorText(t, err));
                  }
                },
                icon: const Icon(Icons.attach_file),
                label: Text(t('exp.view_proof')),
              ),
              const SizedBox(height: 10),
            ],
            FilledButton.icon(
              onPressed: () async => done(await pushScoped<bool>(sheet, IncomeFormScreen(income: e)) == true),
              icon: const Icon(Icons.edit_outlined),
              label: Text(t('app.edit')),
            ),
            if (mayCorrect(s)) ...[
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () async => done(await moveRecord(sheet, e, toIncome: false)),
                icon: const Icon(Icons.swap_horiz),
                label: Text(t('move.to_expenses')),
              ),
            ],
            const SizedBox(height: 10),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(foregroundColor: c.danger, side: BorderSide(color: c.danger)),
              onPressed: () async {
                if (!await confirmBox(sheet, t('income.delete_q'), body: text('title'), yes: t('app.delete'))) return;
                try {
                  await s.api.delete('${Svc.expenses}/incomes/${e['id']}');
                  done(true);
                } catch (err) {
                  if (sheet.mounted) say(sheet, errorText(t, err));
                }
              },
              icon: const Icon(Icons.delete_outline),
              label: Text(t('app.delete')),
            ),
          ],
        ]),
      );
    },
  );
  return changed;
}

/// Records an income, or changes [income].
class IncomeFormScreen extends StatefulWidget {
  const IncomeFormScreen({super.key, this.income});
  final Map<String, dynamic>? income;

  @override
  State<IncomeFormScreen> createState() => _IncomeFormScreenState();
}

class _IncomeFormScreenState extends State<IncomeFormScreen> {
  final _form = GlobalKey<FormState>();
  late final Map<String, dynamic>? _was = widget.income;
  late final _title = TextEditingController(text: _text('title'));
  late final _payer = TextEditingController(text: _text('payer'));
  late final _reference = TextEditingController(text: _text('reference'));
  late final _notes = TextEditingController(text: _text('notes'));
  late final _money = MoneyEntry(_was);
  late String _source = _was == null ? 'services' : '${_was['source']}';
  late String? _method = _was?['payment_method'] as String?;
  late String _scope = _was?['scope'] == 'abroad' ? 'abroad' : 'rwanda';
  late DateTime _date = parseTimestamp(_was?['income_date']) ?? DateTime.now();
  bool _saving = false;

  String _text(String k) => '${_was?[k] ?? ''}';

  @override
  void dispose() {
    for (final c in [_title, _payer, _reference, _notes]) {
      c.dispose();
    }
    _money.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final t = T.of(context);
    if (!_form.currentState!.validate()) return;
    final s = SessionScope.of(context);
    String? opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
    final body = {
      'title': _title.text.trim(),
      'source': _source,
      ..._money.payload(),
      'income_date': '${ymd(_date)}T00:00:00',
      'payment_method': _method,
      'payer': opt(_payer),
      'reference': opt(_reference),
      'notes': opt(_notes),
      'scope': s.isCar ? _scope : 'rwanda',
    };
    setState(() => _saving = true);
    try {
      if (_was == null) {
        await s.api.post('${Svc.expenses}/incomes', body);
      } else {
        await s.api.put('${Svc.expenses}/incomes/${_was['id']}', body);
      }
      if (!mounted) return;
      say(context, t('income.saved'));
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final s = SessionScope.of(context);
    return FormPage(
      title: t(_was == null ? 'income.new' : 'income.edit'),
      formKey: _form,
      saving: _saving,
      saveLabel: t('form.save'),
      onSave: _save,
      children: [
        LabeledField(
            t('income.what'),
            textField(_title,
                hint: t('income.what_ph'), validator: (v) => (v ?? '').trim().isEmpty ? t('income.err_title') : null)),
        MoneyEntryField(_money),
        LabeledField(
          t('income.source'),
          Choices<String>(
            // "Rentals" only on income recorded before rentals had their own screen.
            options: [
              for (final k in [if (_was?['source'] == 'rental') 'rental', ...incomeSources]) (k, t('income.src_$k'))
            ],
            value: _source,
            onChanged: (k) => setState(() => _source = k),
          ),
        ),
        if (s.isCar) ScopeField(label: t('scope.where_received'), value: _scope, onChanged: (v) => setState(() => _scope = v)),
        LabeledField(t('income.date'), DateButton(value: _date, onPicked: (d) => setState(() => _date = d))),
        LabeledField(
          t('income.method'),
          Choices<String>(
            options: [for (final m in const ['cash', 'mtn', 'bank']) (m, t('pm.$m'))],
            value: _method,
            onChanged: (m) => setState(() => _method = m),
          ),
        ),
        LabeledField(t('income.payer'), textField(_payer, hint: t('form.optional'))),
        LabeledField(t('income.reference'), textField(_reference, hint: t('form.optional'))),
        LabeledField(t('sale.notes'), textField(_notes, hint: t('form.optional'), lines: 2)),
      ],
    );
  }
}
