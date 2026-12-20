import 'package:flutter/material.dart';
import 'package:printing/printing.dart';

import '../activity_log.dart';
import '../config.dart';
import '../format.dart';
import '../forms.dart';
import '../i18n.dart';
import '../live/scoped_route.dart';
import '../money_entry.dart';
import '../rental_agreement.dart';
import '../rentals.dart';
import '../reservation.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

void openRentals(BuildContext context) => pushScoped<void>(context, const RentalsScreen());

/// Roles that may delete a rental or a deposit (sale-service's MANAGER_ROLES).
bool _manages(Session s) => const {'owner', 'admin', 'manager'}.contains(s.user?.role);

/// Still out after its last day.
bool rentalLate(Map r, [DateTime? now]) => r['status'] == 'active' && '${r['end_date']}'.compareTo(ymd(now ?? DateTime.now())) < 0;

(String, Color) _status(BuildContext context, Map r) {
  final t = T.of(context);
  final c = Hgv.of(context);
  if (rentalLate(r)) return (t('rental.late'), c.danger);
  return switch (r['status']) {
    'active' => (t('rental.status_active'), c.ink),
    'returned' => (t('rental.status_returned'), c.success),
    _ => (t('rental.status_cancelled'), c.faint),
  };
}

/// The cars a company rents out (the website's Sales → Rentals): who has
/// each one, until when, its rent and deposits.
class RentalsScreen extends StatefulWidget {
  const RentalsScreen({super.key});

  @override
  State<RentalsScreen> createState() => _RentalsScreenState();
}

class _RentalsScreenState extends State<RentalsScreen> {
  static const _filters = ['active', 'returned', 'cancelled'];
  String _filter = 'active';
  final _q = TextEditingController();
  List<Map<String, dynamic>>? _items;
  Object? _error;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started) {
      _started = true;
      _load();
    }
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final s = SessionScope.of(context);
    try {
      final res = await s.api.get('${Svc.sales}/rentals');
      if (!mounted) return;
      setState(() {
        _items = [
          for (final e in (res as Map)['data'] as List? ?? [])
            if (e is Map) Map<String, dynamic>.from(e)
        ];
        _error = null;
      });
      // The vehicle lists show "Rented" from the same records.
      loadRentals(s, fresh: true);
    } catch (e) {
      if (!mounted) return;
      if (_items == null) {
        setState(() => _error = e);
      } else {
        say(context, errorText(T.of(context), e));
      }
    }
  }

  void _retry() {
    setState(() => _error = null);
    _load();
  }

  Future<void> _new() async {
    final saved = await pushScoped<Map<String, dynamic>>(context, const RentalFormScreen());
    if (saved == null || !mounted) return;
    _load();
    await _open(saved);
  }

  Future<void> _open(Map<String, dynamic> r) async {
    if (await pushScoped<bool>(context, RentalScreen(rental: r)) == true && mounted) _load();
  }

  bool _matches(Map r) {
    final q = _q.text.trim().toLowerCase();
    if (q.isEmpty) return true;
    return [r['rental_no'], r['customer'], r['customer_phone'], r['car_name'], r['plate_no'], r['chassis_no']]
        .any((x) => '${x ?? ''}'.toLowerCase().contains(q));
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final all = _items;
    final shown = all?.where((r) => r['status'] == _filter && _matches(r)).toList();
    return Scaffold(
      appBar: AppBar(title: Text(t('rental.title'))),
      floatingActionButton: FloatingActionButton.extended(onPressed: _new, icon: const Icon(Icons.add), label: Text(t('rental.new'))),
      body: Column(children: [
        Container(
          width: double.infinity,
          color: c.chrome,
          padding: const EdgeInsets.fromLTRB(10, 2, 10, 8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SearchField(controller: _q, hint: t('rental.search'), compact: true, onChanged: (_) => setState(() {})),
            const SizedBox(height: 6),
            Choices<String>(
              options: [
                for (final f in _filters)
                  (f, '${t('rental.status_$f')}${all == null ? '' : ' ${all.where((r) => r['status'] == f).length}'}')
              ],
              value: _filter,
              onChanged: (f) => setState(() => _filter = f),
            ),
          ]),
        ),
        const Divider(),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _load,
            child: _error != null && all == null
                ? ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [EmptyState(icon: Icons.cloud_off_outlined, message: errorText(t, _error!), onRetry: _retry)])
                : shown == null
                    ? ListView(children: const [ListSkeleton(count: 8)])
                    : shown.isEmpty
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            children: [EmptyState(icon: Icons.car_rental_outlined, message: t('rental.none'))])
                        : ListView.separated(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.fromLTRB(8, 8, 8, 96),
                            itemCount: shown.length,
                            separatorBuilder: (_, __) => const SizedBox(height: 6),
                            itemBuilder: (context, i) => _row(shown[i]),
                          ),
          ),
        ),
      ]),
    );
  }

  Widget _row(Map<String, dynamic> r) {
    final (label, color) = _status(context, r);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: () => _open(r),
        title: Row(children: [
          Expanded(
            child: Text('${r['customer'] ?? ''}',
                maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800)),
          ),
          const SizedBox(width: 8),
          StatusChip(label, color),
        ]),
        subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text([r['car_name'], r['plate_no']].where((x) => '${x ?? ''}'.isNotEmpty).join(' · '),
              maxLines: 1, overflow: TextOverflow.ellipsis),
          Text('${r['start_date']} → ${r['end_date']}', maxLines: 1, overflow: TextOverflow.ellipsis),
          Text(money(numOf(r['rent_amount']), '${r['currency']}'),
              style: TextStyle(fontWeight: FontWeight.w700, color: Hgv.of(context).text)),
        ]),
      ),
    );
  }
}

/// One rental: its details and deposits, and what can be done with it.
/// Pops true when something changed.
class RentalScreen extends StatefulWidget {
  const RentalScreen({super.key, required this.rental});
  final Map<String, dynamic> rental;

  @override
  State<RentalScreen> createState() => _RentalScreenState();
}

class _RentalScreenState extends State<RentalScreen> {
  late Map<String, dynamic> _r = widget.rental;
  bool _changed = false, _busy = false;

  String get _path => '${Svc.sales}/rentals/${_r['id']}';

  /// Runs one change and shows the rental as the server now has it.
  Future<bool> _do(Future<dynamic> Function(Session s) job, [String? done]) async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    setState(() => _busy = true);
    try {
      final res = await job(s);
      if (!mounted) return true;
      final data = res is Map ? res['data'] : null;
      setState(() {
        if (data is Map) _r = Map<String, dynamic>.from(data);
        _changed = true;
      });
      if (done != null) say(context, t(done));
      return true;
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _edit() async {
    final saved = await pushScoped<Map<String, dynamic>>(context, RentalFormScreen(rental: _r));
    if (saved == null || !mounted) return;
    setState(() {
      _r = saved;
      _changed = true;
    });
  }

  Future<void> _addDeposit() async {
    final body =
        await showDialog<Map<String, dynamic>>(context: context, builder: (_) => _DepositDialog(currency: '${_r['currency']}'));
    if (body != null && mounted) await _do((s) => s.api.post('$_path/deposits', body), 'rental.deposit_recorded');
  }

  Future<void> _removeDeposit(Map d) async {
    final t = T.of(context);
    final ok = await confirmBox(context, t('rental.remove_deposit_q'),
        body: money(numOf(d['amount']), '${_r['currency']}'), yes: t('app.delete'));
    if (ok && mounted) await _do((s) => s.api.delete('$_path/deposits/${d['id']}'));
  }

  Future<void> _return() async {
    final body = await showDialog<Map<String, dynamic>>(context: context, builder: (_) => _ReturnDialog(rental: _r));
    if (body != null && mounted) await _do((s) => s.api.post('$_path/return', body), 'rental.returned_ok');
  }

  Future<void> _cancel() async {
    final t = T.of(context);
    final ok =
        await confirmBox(context, t('rental.cancel_q'), body: '${_r['customer']} · ${_r['car_name']}', yes: t('rental.cancel'));
    if (ok && mounted) await _do((s) => s.api.post('$_path/cancel', const {}));
  }

  Future<void> _delete() async {
    final t = T.of(context);
    final ok = await confirmBox(context, t('rental.delete_q'), body: '${_r['customer']} · ${_r['rental_no']}', yes: t('app.delete'));
    if (!ok || !mounted) return;
    if (await _do((s) => s.api.delete(_path)) && mounted) Navigator.pop(context, true);
  }

  /// The agreement in the language picked: printed, or shared as a PDF.
  Future<void> _agreement() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    final pick = await showModalBottomSheet<(String, bool)>(
      context: context,
      showDragHandle: true,
      useSafeArea: true,
      backgroundColor: Hgv.of(context).elevated,
      builder: (c) => Column(mainAxisSize: MainAxisSize.min, children: [
        Text(t('rental.print_lang'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        const SizedBox(height: 6),
        for (final (code, label) in agreementLangs)
          ListTile(
            leading: const Icon(Icons.print_outlined),
            title: Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
            onTap: () => Navigator.pop(c, (code, true)),
            trailing: IconButton(
              tooltip: t('doc.share'),
              icon: const Icon(Icons.share_outlined),
              onPressed: () => Navigator.pop(c, (code, false)),
            ),
          ),
        const SizedBox(height: 12),
      ]),
    );
    if (pick == null || !mounted) return;
    setState(() => _busy = true);
    try {
      // The company's own wording, read now: an agreement must not fall back
      // to the standard one just because the connection dropped.
      final res = await s.api.get('${Svc.sales}/rentals/agreement-template');
      final data = res is Map ? res['data'] : null;
      final bytes = await rentalAgreementPdf(_r, s, pick.$1, own: data is Map ? data['templates'] as Map? : null);
      final name = '${_r['rental_no']}.pdf';
      if (pick.$2) {
        ActivityLog.instance.printed(name);
        await Printing.layoutPdf(onLayout: (_) async => bytes, name: name);
      } else {
        ActivityLog.instance.downloaded(name);
        await Printing.sharePdf(bytes: bytes, filename: name);
      }
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final s = SessionScope.of(context);
    final cur = '${_r['currency']}';
    final active = _r['status'] == 'active';
    final extra = (_r['extra_deposits'] as List? ?? const []).whereType<Map>().toList();
    final (label, color) = _status(context, _r);
    String text(String k) => '${_r[k] ?? ''}'.trim();
    List<Widget> rows(List<(String, String)> of) => [
          for (final (k, v) in of)
            if (v.isNotEmpty) InfoRow(k, v)
        ];
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (popped, _) {
        if (!popped) Navigator.pop(context, _changed);
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(text('rental_no')),
          actions: [
            IconButton(tooltip: t('rental.print'), onPressed: _busy ? null : _agreement, icon: const Icon(Icons.print_outlined)),
            if (_manages(s))
              IconButton(tooltip: t('app.delete'), onPressed: _busy ? null : _delete, icon: const Icon(Icons.delete_outline)),
          ],
        ),
        body: ListView(padding: const EdgeInsets.fromLTRB(8, 8, 8, 24), children: [
          if (_busy) const LinearProgressIndicator(minHeight: 2),
          Panel(
            title: text('customer'),
            trailing: StatusChip(label, color),
            child: Column(children: [
              ...rows([
                (t('rental.phone'), text('customer_phone')),
                (t('rental.id_no'), text('customer_id_no')),
                (t('rental.address'), text('customer_address')),
              ]),
              const Divider(height: 18),
              ...rows([
                (t('rental.car'), text('car_name')),
                (t('rental.car_type'), text('car_type')),
                (t('rental.plate'), text('plate_no')),
                (t('rental.chassis'), text('chassis_no')),
              ]),
              const Divider(height: 18),
              InfoRow(t('rental.start'), text('start_date')),
              InfoRow(t('rental.end'), '${text('end_date')} (${rentalDays(_r['start_date'], _r['end_date'])} ${t('rental.days')})'),
              InfoRow(t('rental.signed_on'), text('agreement_date')),
              InfoRow(t('rental.rent'), money(numOf(_r['rent_amount']), cur), strong: true),
              ...rows([(t('sale.notes'), text('notes'))]),
            ]),
          ),
          const SizedBox(height: 8),
          Panel(
            title: t('rental.deposit'),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              InfoRow(t('rental.deposit_at_signing'), money(numOf(_r['deposit']), cur)),
              for (final d in extra)
                Row(children: [
                  Expanded(
                    child: InfoRow(
                        ['${d['date']}', t('pm.${d['method']}'), if ('${d['reference'] ?? ''}'.isNotEmpty) '${d['reference']}'].join(' · '),
                        money(numOf(d['amount']), cur)),
                  ),
                  if (active && _manages(s))
                    IconButton(
                        tooltip: t('app.delete'),
                        onPressed: _busy ? null : () => _removeDeposit(d),
                        icon: Icon(Icons.close, size: 18, color: c.muted)),
                ]),
              const Divider(height: 14),
              InfoRow(t('rental.deposit_total'), money(depositTotal(_r), cur), strong: true),
              if (_r['status'] == 'returned') InfoRow(t('rental.deposit_back'), money(numOf(_r['deposit_returned']), cur)),
              ...rows([(t('sale.notes'), text('return_note'))]),
              if (active) ...[
                const SizedBox(height: 8),
                OutlinedButton.icon(
                    onPressed: _busy ? null : _addDeposit, icon: const Icon(Icons.add), label: Text(t('car.add_deposit'))),
              ],
            ]),
          ),
          if (active) ...[
            const SizedBox(height: 14),
            FilledButton.icon(
                onPressed: _busy ? null : _return,
                icon: const Icon(Icons.assignment_turned_in_outlined),
                label: Text(t('rental.mark_returned'))),
            const SizedBox(height: 10),
            OutlinedButton.icon(onPressed: _busy ? null : _edit, icon: const Icon(Icons.edit_outlined), label: Text(t('app.edit'))),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(foregroundColor: c.danger, side: BorderSide(color: c.danger)),
              onPressed: _busy ? null : _cancel,
              icon: const Icon(Icons.block),
              label: Text(t('rental.cancel')),
            ),
          ],
        ]),
      ),
    );
  }
}

/// More deposit from the renter: how much, how and when. Pops the request body.
class _DepositDialog extends StatefulWidget {
  const _DepositDialog({required this.currency});
  final String currency;

  @override
  State<_DepositDialog> createState() => _DepositDialogState();
}

class _DepositDialogState extends State<_DepositDialog> {
  final _form = GlobalKey<FormState>();
  final _amount = TextEditingController(), _reference = TextEditingController();
  String _method = 'cash';
  DateTime _date = DateTime.now();

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    return AlertDialog(
      title: Text(t('car.add_deposit')),
      content: Form(
        key: _form,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            LabeledField(
                t('pf.deposit_amount'),
                moneyField(_amount,
                    suffix: widget.currency, validator: (v) => (parseAmount(v ?? '') ?? 0) <= 0 ? t('form.need_amount') : null)),
            LabeledField(
              t('pf.deposit_method'),
              Choices<String>(
                options: [for (final m in carDepositMethods) (m, t('pm.$m'))],
                value: _method,
                onChanged: (m) => setState(() => _method = m),
              ),
            ),
            LabeledField(t('pf.deposit_date'), DateButton(value: _date, onPicked: (d) => setState(() => _date = d))),
            LabeledField(t('pf.deposit_ref'), textField(_reference, hint: t('pf.deposit_ref_hint'))),
          ]),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(t('app.cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
          onPressed: () {
            if (!_form.currentState!.validate()) return;
            Navigator.pop(context, <String, dynamic>{
              'amount': parseAmount(_amount.text),
              'method': _method,
              'date': ymd(_date),
              'reference': _reference.text.trim(),
            });
          },
          child: Text(t('form.save')),
        ),
      ],
    );
  }
}

/// The car came back: how much of the deposit is given back, and why not all.
class _ReturnDialog extends StatefulWidget {
  const _ReturnDialog({required this.rental});
  final Map rental;

  @override
  State<_ReturnDialog> createState() => _ReturnDialogState();
}

class _ReturnDialogState extends State<_ReturnDialog> {
  final _form = GlobalKey<FormState>();
  late final num _total = depositTotal(widget.rental);
  late final _back = TextEditingController(text: groupDigits(_total));
  final _note = TextEditingController();

  @override
  void dispose() {
    _back.dispose();
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final cur = '${widget.rental['currency']}';
    return AlertDialog(
      title: Text(t('rental.mark_returned')),
      content: Form(
        key: _form,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${widget.rental['customer']} · ${widget.rental['car_name']}', style: TextStyle(color: Hgv.of(context).muted)),
            LabeledField(
              t('rental.deposit_back'),
              moneyField(_back, suffix: cur, validator: (v) {
                final n = parseAmount(v ?? '');
                return n == null || n > _total ? t('rental.err_deposit_back') : null;
              }),
              hint: '${t('rental.deposit')}: ${money(_total, cur)}',
            ),
            LabeledField(t('rental.return_note'), textField(_note, hint: t('form.optional'), lines: 2)),
          ]),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(t('app.cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
          onPressed: () {
            if (!_form.currentState!.validate()) return;
            Navigator.pop(context, <String, dynamic>{'deposit_returned': parseAmount(_back.text), 'return_note': _note.text.trim()});
          },
          child: Text(t('form.save')),
        ),
      ],
    );
  }
}

/// Records a rental, or corrects [rental]. The renter comes from Customers
/// and the car from Vehicles; the server copies their details. Pops the
/// saved rental.
class RentalFormScreen extends StatefulWidget {
  const RentalFormScreen({super.key, this.rental});
  final Map<String, dynamic>? rental;

  @override
  State<RentalFormScreen> createState() => _RentalFormScreenState();
}

class _RentalFormScreenState extends State<RentalFormScreen> {
  final _form = GlobalKey<FormState>();
  late final Map<String, dynamic>? _was = widget.rental;
  late final _rent = TextEditingController(text: amountText(numOf(_was?['rent_amount'])));
  late final _deposit = TextEditingController(text: amountText(numOf(_was?['deposit'])));
  late final _notes = TextEditingController(text: '${_was?['notes'] ?? ''}');
  late String? _customerId = _was?['customer_id'] as String?;
  late String? _carId = _was?['product_id'] as String?;
  late String _car = _was == null ? '' : _carLabel(_was['car_name'], _was);
  late DateTime _start = _day('start_date') ?? DateTime.now();
  late DateTime? _end = _day('end_date');
  late DateTime _signed = _day('agreement_date') ?? DateTime.now();
  Future<List<Map<String, dynamic>>>? _customers;
  bool _saving = false;

  DateTime? _day(String k) => DateTime.tryParse('${_was?[k] ?? ''}');

  static String _join(List<Object?> of) => of.where((x) => '${x ?? ''}'.isNotEmpty).join(' · ');
  static String _carLabel(Object? name, Map ids) =>
      _join([name, '${ids['plate_no'] ?? ''}'.isNotEmpty ? ids['plate_no'] : ids['chassis_no']]);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _customers ??= loadCustomers(SessionScope.of(context));
  }

  @override
  void dispose() {
    for (final c in [_rent, _deposit, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickCar() async {
    final p = await pushScoped<Map<String, dynamic>>(context, const ProductPickerScreen());
    if (p == null || !mounted) return;
    setState(() {
      _carId = '${p['id']}';
      _car = _carLabel(p['name'], attributesOf(p['attributes']));
    });
  }

  Future<void> _save() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    if (_customerId == null) return say(context, t('rental.err_renter'));
    if (_carId == null) return say(context, t('rental.err_car'));
    final end = _end;
    if (end == null || ymd(end).compareTo(ymd(_start)) < 0) return say(context, t('rental.err_dates'));
    if (!_form.currentState!.validate()) return;
    final body = {
      'customer_id': _customerId,
      'product_id': _carId,
      'start_date': ymd(_start),
      'end_date': ymd(end),
      'agreement_date': ymd(_signed),
      'rent_amount': parseAmount(_rent.text) ?? 0,
      'deposit': parseAmount(_deposit.text) ?? 0,
      'currency': _was?['currency'] ?? s.currency,
      'notes': _notes.text.trim(),
    };
    setState(() => _saving = true);
    try {
      final res =
          _was == null ? await s.api.post('${Svc.sales}/rentals', body) : await s.api.put('${Svc.sales}/rentals/${_was['id']}', body);
      if (!mounted) return;
      say(context, t('rental.saved'));
      Navigator.pop(context, Map<String, dynamic>.from((res as Map)['data'] as Map));
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final cur = '${_was?['currency'] ?? SessionScope.of(context).currency}';
    final far = DateTime(DateTime.now().year + 10);
    final end = _end;
    final days = end == null || end.isBefore(_start) ? 0 : rentalDays(ymd(_start), ymd(end));
    return FormPage(
      title: t(_was == null ? 'rental.new' : 'rental.edit'),
      formKey: _form,
      saving: _saving,
      saveLabel: t('form.save'),
      onSave: _save,
      children: [
        LabeledField(t('rental.renter'), FutureBuilder<List<Map<String, dynamic>>>(future: _customers, builder: _renter)),
        LabeledField(
          t('rental.car'),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46), alignment: Alignment.centerLeft),
            onPressed: _pickCar,
            icon: const Icon(Icons.directions_car_outlined, size: 18),
            label: Text(_car.isEmpty ? t('rental.pick_car') : _car, maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
        ),
        LabeledField(t('rental.start'), DateButton(value: _start, last: far, onPicked: (d) => setState(() => _start = d))),
        LabeledField(
          t('rental.end'),
          DateButton(value: end, first: _start, last: far, onPicked: (d) => setState(() => _end = d)),
          hint: days > 0 ? '$days ${t('rental.days')}' : null,
        ),
        LabeledField(t('rental.signed_on'), DateButton(value: _signed, last: far, onPicked: (d) => setState(() => _signed = d))),
        LabeledField(t('rental.rent'), moneyField(_rent, suffix: cur)),
        LabeledField(t('rental.deposit'), moneyField(_deposit, suffix: cur)),
        LabeledField(t('sale.notes'), textField(_notes, hint: t('form.optional'), lines: 2)),
      ],
    );
  }

  Widget _renter(BuildContext context, AsyncSnapshot<List<Map<String, dynamic>>> snap) {
    final t = T.of(context);
    final c = Hgv.of(context);
    if (snap.connectionState != ConnectionState.done) {
      return const Shimmer(child: RowSkeleton(leading: RowLead.circle, titleWidth: 140));
    }
    if (snap.hasError) {
      return EmptyState(
          icon: Icons.cloud_off_outlined,
          message: errorText(t, snap.error!),
          onRetry: () => setState(() => _customers = loadCustomers(SessionScope.of(context))));
    }
    final list = snap.data ?? const [];
    if (list.isEmpty) return Text(t('form.no_customers'), style: TextStyle(color: c.warning));
    final picked = list.where((x) => '${x['id']}' == _customerId).firstOrNull;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      DropdownButtonFormField<String>(
        isExpanded: true,
        initialValue: picked == null ? null : _customerId,
        hint: Text(t('rental.pick_customer')),
        items: [
          for (final cu in list)
            DropdownMenuItem(value: '${cu['id']}', child: Text(_join([cu['name'], cu['phone']]), overflow: TextOverflow.ellipsis)),
        ],
        onChanged: (id) => setState(() => _customerId = id),
      ),
      if (picked != null && !customerComplete(picked))
        Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Text(t('rental.missing_customer'), style: TextStyle(fontSize: 12, color: c.warning)),
        ),
    ]);
  }
}
