import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:phosphor_icons/phosphor_icons.dart';

import 'car_photos.dart';
import 'api.dart';
import 'config.dart';
import 'expense_proof.dart';
import 'format.dart';
import 'i18n.dart';
import 'live/scoped_route.dart';
import 'money_entry.dart';
import 'proforma.dart' show RefundableChips;
import 'reservation.dart';
import 'screens/partners_screen.dart';
import 'screens/purchases_screen.dart';
import 'session.dart';
import 'sheets.dart';
import 'shop_sale.dart';
import 'theme.dart';
import 'widgets.dart';

// Recording things from the phone: a sale, a debt and its payments, a product
// and its stock, an expense. Same calls and rules as the website's forms
// (apps/web/app/(dashboard)/sales, items, expenses); every change reaches the
// other phones and the website through the live connection.

num _n(Object? v) => v is num ? v : num.tryParse('$v') ?? 0;

/// "1,500", "1 500" → 1500. Null when it is not a number.
num? parseAmount(String text) {
  final clean = text.replaceAll(RegExp(r'[\s,]'), '');
  return clean.isEmpty ? null : num.tryParse(clean);
}

/// Numbers with digits grouped as you type them ("1500000" → "1,500,000").
class GroupedDigits extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue old, TextEditingValue next) {
    final digits = next.text.replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.isEmpty) return const TextEditingValue();
    final text = groupDigits(int.parse(digits));
    return TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
  }
}

/// Groups digits as they're typed, for amount fields outside this file.
TextInputFormatter groupedDigits() => GroupedDigits();

String amountText(num? v) => v == null || v <= 0 ? '' : groupDigits(v.round());

void say(BuildContext context, String text) =>
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

/// A form on its own page: fields that scroll, the save button kept above
/// the keyboard.
class FormPage extends StatelessWidget {
  const FormPage({super.key, required this.title, required this.formKey, required this.children, required this.saveLabel, required this.saving, required this.onSave});
  final String title, saveLabel;
  final GlobalKey<FormState> formKey;
  final List<Widget> children;
  final bool saving;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    final c = Hgv.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: Form(
        key: formKey,
        child: ListView(padding: const EdgeInsets.fromLTRB(14, 8, 14, 24), children: children),
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          decoration: BoxDecoration(color: c.surface, border: Border(top: BorderSide(color: c.border))),
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
          child: FilledButton(
            onPressed: saving ? null : onSave,
            child: saving
                ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                : Text(saveLabel),
          ),
        ),
      ),
    );
  }
}

/// A labelled field.
class LabeledField extends StatelessWidget {
  const LabeledField(this.label, this.child, {super.key, this.hint});
  final String label;
  final String? hint;
  final Widget child;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Hgv.of(context).muted)),
          const SizedBox(height: 6),
          child,
          if (hint != null) ...[
            const SizedBox(height: 4),
            Text(hint!, style: TextStyle(fontSize: 12, color: Hgv.of(context).faint)),
          ],
        ]),
      );
}

Widget textField(TextEditingController c,
        {String? hint, String? Function(String?)? validator, TextInputType? keyboard, int lines = 1, bool caps = true}) =>
    TextFormField(
      controller: c,
      validator: validator,
      keyboardType: keyboard ?? (lines > 1 ? TextInputType.multiline : TextInputType.text),
      textCapitalization: caps ? TextCapitalization.sentences : TextCapitalization.none,
      minLines: lines,
      maxLines: lines,
      decoration: InputDecoration(hintText: hint),
    );

Widget moneyField(TextEditingController c, {String? suffix, String? Function(String?)? validator, ValueChanged<String>? onChanged}) =>
    TextFormField(
      controller: c,
      validator: validator,
      onChanged: onChanged,
      keyboardType: TextInputType.number,
      inputFormatters: [GroupedDigits()],
      decoration: InputDecoration(suffixText: suffix, hintText: '0'),
    );

/// Choice of one among a few, as chips.
class Choices<V> extends StatelessWidget {
  const Choices({super.key, required this.options, required this.value, required this.onChanged});
  final List<(V, String)> options;
  final V? value;
  final ValueChanged<V> onChanged;

  @override
  Widget build(BuildContext context) => Wrap(spacing: 6, runSpacing: 6, children: [
        for (final (v, label) in options)
          ChoiceChip(label: Text(label), selected: v == value, showCheckmark: false, onSelected: (_) => onChanged(v)),
      ]);
}

// ─────────────────────────── Sale ───────────────────────────

/// Opens the sale form, optionally for one product. True when a sale was recorded.
/// Shops sell several items at once (as on the website); car companies one car.
Future<bool> recordSale(BuildContext context, {Map<String, dynamic>? product}) async =>
    await pushScoped<bool>(
        context, SessionScope.of(context).isCar ? SaleFormScreen(product: product) : ShopSaleFormScreen(product: product)) ==
    true;

class SaleFormScreen extends StatefulWidget {
  const SaleFormScreen({super.key, this.product});
  final Map<String, dynamic>? product;

  @override
  State<SaleFormScreen> createState() => _SaleFormScreenState();
}

class _SaleFormScreenState extends State<SaleFormScreen> {
  static const _methods = ['cash', 'mtn', 'airtel', 'bank', 'card', 'debt'];
  final _form = GlobalKey<FormState>();
  final _price = TextEditingController();
  final _debtor = TextEditingController();
  final _phone = TextEditingController();
  final _notes = TextEditingController();

  /// Car companies: what the buyer pays today, out of the agreed price.
  final _paidNow = TextEditingController();

  /// Until typed into, "paid now" follows the price (paid in full).
  bool _paidTouched = false;
  Map<String, dynamic>? _product;
  int _qty = 1;
  String _method = 'cash';
  bool _saving = false;
  bool _tried = false;

  /// Car companies: the buyer is one of the saved customers.
  Future<List<Map<String, dynamic>>>? _customers;
  Map<String, dynamic>? _customer;

  @override
  void initState() {
    super.initState();
    if (widget.product != null) _setProduct(widget.product!);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final s = SessionScope.of(context);
    if (s.isCar) _customers ??= loadCustomers(s);
  }

  @override
  void dispose() {
    for (final c in [_price, _debtor, _phone, _notes, _paidNow]) {
      c.dispose();
    }
    super.dispose();
  }

  void _setProduct(Map<String, dynamic> p) {
    _product = p;
    _qty = 1;
    final price = p['selling_price'];
    _price.text = price == null ? '' : amountText(_n(price));
    _followPrice();
  }

  int get _stock => _n(_product?['quantity']).toInt();
  num get _total => (parseAmount(_price.text) ?? 0) * _qty;

  /// Car companies: paid today (nothing on credit), and what is left.
  num get _paid => _method == 'debt' ? 0 : (parseAmount(_paidNow.text) ?? 0);
  num get _remaining => (_total - _paid).clamp(0, _total);

  void _followPrice() {
    if (!_paidTouched) _paidNow.text = _total > 0 ? amountText(_total) : '';
  }

  Future<void> _pickProduct() async {
    final p = await pushScoped<Map<String, dynamic>>(context, const ProductPickerScreen());
    if (p != null && mounted) setState(() => _setProduct(p));
  }

  void _pickCustomer(Map<String, dynamic>? c) => setState(() {
        _customer = c;
        if (c != null) {
          _debtor.text = '${c['name'] ?? ''}';
          _phone.text = '${c['phone'] ?? ''}';
        }
      });

  Future<void> _save() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    setState(() => _tried = true);
    if (_product == null) return say(context, t('form.pick_product_first'));
    if (!_form.currentState!.validate()) return;
    if (s.isCar) {
      if (_customer == null) return say(context, t('form.pick_buyer'));
      if (!customerComplete(_customer!)) return say(context, t('form.buyer_incomplete'));
    }
    // Car companies: paid less than the agreed price today, the car is
    // reserved for the buyer (pending) with this as its first deposit, and
    // sold when the deposits reach the price — as on the website.
    if (_reserves) return _reserve();
    final debt = _method == 'debt';
    final debtor = _debtor.text.trim();
    final notes = _notes.text.trim();
    final total = _total;
    setState(() => _saving = true);
    try {
      final res = await s.api.post('${Svc.sales}/sales', {
        'product_id': '${_product!['id']}',
        if (_customer != null) 'customer_id': '${_customer!['id']}',
        'quantity': _qty,
        'unit_price': parseAmount(_price.text) ?? 0,
        if (notes.isNotEmpty) 'notes': notes,
        'payment_method': _method,
        if (debt) 'amount_paid': 0,
        if (s.isCar && !debt) 'amount_paid': total,
      });
      final sale = (res as Map?)?['data'];
      if (debt) {
        // As on the website: the sale stands even if the debt can't be written.
        try {
          await s.api.post('${Svc.sales}/debts', {
            'debtor_name': debtor,
            if (_phone.text.trim().isNotEmpty) 'phone': _phone.text.trim(),
            'amount_owed': total,
            'amount_paid': 0,
            if (notes.isNotEmpty) 'notes': notes,
            if (sale is Map && sale['id'] != null) 'sale_id': '${sale['id']}',
          });
        } catch (_) {
          if (mounted) say(context, t('form.debt_not_saved'));
        }
      }
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      say(context, t('form.sale_saved', {'amount': money(total, s.currency)}));
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Car companies: less than the agreed price paid today (not on credit).
  bool get _reserves => SessionScope.of(context).isCar && _method != 'debt' && _total > 0 && _paid < _total;

  Future<void> _reserve() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    final paid = _paid;
    setState(() => _saving = true);
    try {
      await reserveCar(s, _product!,
          buyer: _customer!, price: _total, deposit: paid > 0 ? {'amount': paid, 'method': _method} : null, note: _notes.text);
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      say(context, t('car.marked_pending'));
      Navigator.pop(context, true);
    } on ReserveException catch (e) {
      if (mounted) say(context, e.text(t));
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final s = SessionScope.of(context);
    final p = _product;
    return FormPage(
      title: t('form.new_sale'),
      formKey: _form,
      saving: _saving,
      saveLabel: _reserves ? t('car.reserve_save') : t('form.save_sale'),
      onSave: _save,
      children: [
        LabeledField(
          s.isCar ? t('form.vehicle') : t('form.product'),
          Card(
            margin: EdgeInsets.zero,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
              side: BorderSide(color: _tried && p == null ? c.danger : c.border),
            ),
            child: ListTile(
              onTap: _pickProduct,
              leading: p == null || !s.showsPhotos ? null : ProductThumb(p['thumbnail'] as String?, isCar: s.isCar),
              title: Text(p == null ? t('form.pick_product') : '${p['name'] ?? ''}',
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontWeight: FontWeight.w700, color: p == null ? c.faint : c.text)),
              subtitle: p == null || s.isCar ? null : Text(t('stock.in_stock_n', {'n': groupDigits(_stock)})),
              trailing: const Icon(Icons.chevron_right),
            ),
          ),
        ),
        if (!s.isCar)
          LabeledField(
            t('sale.quantity'),
            Row(children: [
              IconButton.outlined(
                onPressed: _qty > 1 ? () => setState(() => _qty--) : null,
                icon: const Icon(Icons.remove),
              ),
              Expanded(
                child: Text('$_qty', textAlign: TextAlign.center, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
              ),
              IconButton.outlined(
                onPressed: p != null && _qty < _stock ? () => setState(() => _qty++) : null,
                icon: const Icon(Icons.add),
              ),
            ]),
          ),
        LabeledField(
          // Car companies: the price agreed with the buyer, paid now or in part.
          s.isCar ? t('sale.agreed_price') : t('sale.unit_price'),
          moneyField(_price,
              suffix: s.currency,
              onChanged: (_) => setState(_followPrice),
              validator: (v) => (parseAmount(v ?? '') ?? -1) < 0 ? t('form.need_price') : null),
          hint: s.isCar ? t('sale.agreed_hint') : null,
        ),
        if (s.isCar)
          LabeledField(
            t('form.buyer'),
            FutureBuilder<List<Map<String, dynamic>>>(
              future: _customers,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) {
                  return const Shimmer(child: RowSkeleton(leading: RowLead.circle, titleWidth: 140));
                }
                final list = snap.data ?? const [];
                if (list.isEmpty) return Text(t('form.no_customers'), style: TextStyle(color: c.warning));
                return DropdownButtonFormField<String>(
                  isExpanded: true,
                  initialValue: _customer == null ? null : '${_customer!['id']}',
                  hint: Text(t('form.pick_buyer_hint')),
                  items: [
                    for (final cu in list)
                      DropdownMenuItem(
                        value: '${cu['id']}',
                        child: Text([cu['name'], cu['phone']].where((x) => '${x ?? ''}'.isNotEmpty).join(' · '),
                            overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  onChanged: (id) => _pickCustomer(list.firstWhere((x) => '${x['id']}' == id)),
                );
              },
            ),
            hint: _customer != null && !customerComplete(_customer!) ? t('form.buyer_incomplete') : null,
          ),
        LabeledField(
          t('sale.payment'),
          Choices<String>(
            options: [for (final m in _methods) (m, payLabel(t, m))],
            value: _method,
            onChanged: (m) => setState(() => _method = m),
          ),
        ),
        // Car companies: part of the agreed price may be paid today, the
        // rest later (the buyer is the debtor). Credit: nothing today.
        if (s.isCar && _method != 'debt')
          LabeledField(
            t('sale.paid_now'),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                child: moneyField(_paidNow,
                    suffix: s.currency,
                    onChanged: (_) => setState(() => _paidTouched = true),
                    validator: (v) => (parseAmount(v ?? '') ?? 0) > _total ? t('form.paid_over') : null),
              ),
              const SizedBox(width: 8),
              SizedBox(
                height: 48,
                child: OutlinedButton(
                  onPressed: _total <= 0
                      ? null
                      : () => setState(() {
                            _paidTouched = false;
                            _followPrice();
                          }),
                  child: Text(t('sale.full_amount')),
                ),
              ),
            ]),
            hint: t('sale.paid_now_hint'),
          ),
        if (!s.isCar && _method == 'debt') ...[
          LabeledField(
            t('form.debtor_name'),
            textField(_debtor, validator: (v) => (v ?? '').trim().isEmpty ? t('form.need_debtor') : null),
          ),
          LabeledField(t('form.phone'), textField(_phone, keyboard: TextInputType.phone, caps: false)),
        ],
        LabeledField(t('sale.notes'), textField(_notes, hint: t('form.optional'), lines: 2)),
        const SizedBox(height: 18),
        if (s.isCar)
          _PaySummary(total: _total, paid: _paid, left: _remaining, currency: s.currency)
        else
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: c.paper, borderRadius: BorderRadius.circular(12)),
            child: Row(children: [
              Text(t('sale.total'), style: TextStyle(color: c.muted, fontWeight: FontWeight.w700)),
              const Spacer(),
              Text(money(_total, s.currency), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
            ]),
          ),
      ],
    );
  }
}

/// A car sale's money at a glance: the agreed price, what the buyer pays
/// today and what is left. Left over, the car is reserved for the buyer
/// (pending) until the deposits reach the price. Neutral like the rest of
/// the form: the figures and their labels say it, one bar in the brand's
/// ink shows how far the payment goes.
class _PaySummary extends StatelessWidget {
  const _PaySummary({required this.total, required this.paid, required this.left, required this.currency});
  final num total, paid, left;
  final String currency;

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    Widget line(String label, num v, {bool strong = false}) => Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(children: [
            Text(label, style: TextStyle(color: strong ? c.text : c.muted, fontWeight: strong ? FontWeight.w800 : FontWeight.w600)),
            const Spacer(),
            Text(money(v, currency), style: TextStyle(fontSize: strong ? 17 : 15, fontWeight: strong ? FontWeight.w900 : FontWeight.w700)),
          ]),
        );
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      decoration: BoxDecoration(color: c.paper, borderRadius: BorderRadius.circular(12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Text(t('sale.agreed_price'), style: TextStyle(color: c.muted, fontWeight: FontWeight.w700)),
          const Spacer(),
          Text(money(total, currency), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
        ]),
        if (total > 0 && left > 0) ...[
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(value: (paid / total).clamp(0, 1).toDouble(), minHeight: 6, backgroundColor: c.border, color: c.ink),
          ),
          line(t('sale.paid_now'), paid),
          line(t('sale.remaining'), left, strong: true),
          const SizedBox(height: 8),
          Text(t('sale.remaining_hint'), style: TextStyle(fontSize: 12, color: c.muted, height: 1.3)),
        ] else if (total > 0)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(t('sale.paid_full'), style: TextStyle(color: c.muted, fontWeight: FontWeight.w600)),
          ),
      ]),
    );
  }
}

// ─────────────────────── Reserve a car (pending) ───────────────────────

/// "Mark pending": reserves an available car for a buyer who pays it in
/// deposits (see reservation.dart). True when it was reserved.
Future<bool> reserveVehicle(BuildContext context, Map<String, dynamic> vehicle) async =>
    await pushScoped<bool>(context, ReserveCarScreen(vehicle: vehicle)) == true;

class ReserveCarScreen extends StatefulWidget {
  const ReserveCarScreen({super.key, required this.vehicle});
  final Map<String, dynamic> vehicle;

  @override
  State<ReserveCarScreen> createState() => _ReserveCarScreenState();
}

class _ReserveCarScreenState extends State<ReserveCarScreen> {
  final _form = GlobalKey<FormState>();
  late final _price = TextEditingController(text: amountText(_n(widget.vehicle['selling_price'])));
  final _deposit = TextEditingController();
  bool? _refundable;
  final _note = TextEditingController();
  String _method = 'cash';
  Future<List<Map<String, dynamic>>>? _customers;
  Map<String, dynamic>? _buyer;
  bool _saving = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _customers ??= loadCustomers(SessionScope.of(context));
  }

  @override
  void dispose() {
    for (final c in [_price, _deposit, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    if (_buyer == null) return say(context, t('form.pick_buyer'));
    if (!_form.currentState!.validate()) return;
    final first = parseAmount(_deposit.text) ?? 0;
    if (first > 0 && _refundable == null) return say(context, t('pf.err_refund'));
    setState(() => _saving = true);
    try {
      await reserveCar(s, widget.vehicle,
          buyer: _buyer!,
          price: parseAmount(_price.text) ?? 0,
          deposit: first > 0 ? {'amount': first, 'method': _method, 'refundable': _refundable} : null,
          note: _note.text);
      if (!mounted) return;
      say(context, t('car.marked_pending'));
      Navigator.pop(context, true);
    } on ReserveException catch (e) {
      if (mounted) say(context, e.text(t));
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final s = SessionScope.of(context);
    final a = attributesOf(widget.vehicle['attributes']);
    final idsMissing = (a['plate_no'] ?? '').trim().isEmpty || (a['chassis_no'] ?? '').trim().isEmpty;
    final first = parseAmount(_deposit.text) ?? 0;
    return FormPage(
      title: t('car.mark_pending'),
      formKey: _form,
      saving: _saving || idsMissing,
      saveLabel: t('car.mark_pending'),
      onSave: _save,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(t('car.pending_explain'), style: TextStyle(color: c.muted, height: 1.35)),
        ),
        LabeledField(t('form.vehicle'), Text('${widget.vehicle['name'] ?? ''}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
        // Plate and chassis identify the car; they're changed with Edit, never here.
        InfoRow(t('car.plate_no'), (a['plate_no'] ?? '').isEmpty ? '-' : a['plate_no']!),
        InfoRow(t('car.chassis_no'), (a['chassis_no'] ?? '').isEmpty ? '-' : a['chassis_no']!),
        if (idsMissing)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(t('car.ids_missing'), style: TextStyle(color: c.danger, fontWeight: FontWeight.w600, fontSize: 12.5)),
          ),
        LabeledField(
          t('form.buyer'),
          FutureBuilder<List<Map<String, dynamic>>>(
            future: _customers,
            builder: (context, snap) {
              if (snap.connectionState != ConnectionState.done) {
                return const Shimmer(child: RowSkeleton(leading: RowLead.circle, titleWidth: 140));
              }
              final list = snap.data ?? const [];
              if (list.isEmpty) return Text(t('form.no_customers'), style: TextStyle(color: c.warning));
              return DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _buyer == null ? null : '${_buyer!['id']}',
                hint: Text(t('form.pick_buyer_hint')),
                items: [
                  for (final cu in list)
                    DropdownMenuItem(
                      value: '${cu['id']}',
                      child: Text([cu['name'], cu['phone']].where((x) => '${x ?? ''}'.isNotEmpty).join(' · '), overflow: TextOverflow.ellipsis),
                    ),
                ],
                onChanged: (id) => setState(() => _buyer = list.firstWhere((x) => '${x['id']}' == id)),
              );
            },
          ),
        ),
        LabeledField(
          t('car.agreed_price'),
          moneyField(_price,
              suffix: s.currency,
              onChanged: (_) => setState(() {}),
              validator: (v) => (parseAmount(v ?? '') ?? 0) <= 0 ? t('car.price_invalid') : null),
        ),
        LabeledField(
          t('car.first_deposit'),
          moneyField(_deposit, suffix: s.currency, onChanged: (_) => setState(() {}), validator: (v) {
            final d = parseAmount(v ?? '') ?? 0;
            return d > 0 && d >= (parseAmount(_price.text) ?? 0) ? t('car.deposit_is_full') : null;
          }),
          hint: t('form.optional'),
        ),
        if (first > 0)
          LabeledField(
            t('pf.deposit_method'),
            Choices<String>(options: [for (final m in carDepositMethods) (m, payLabel(t, m))], value: _method, onChanged: (m) => setState(() => _method = m)),
          ),
        if (first > 0) LabeledField(t('pf.refund_q'), RefundableChips(value: _refundable, onChanged: (v) => setState(() => _refundable = v))),
        LabeledField(t('car.pending_note'), textField(_note, hint: t('car.pending_note_placeholder'))),
        const SizedBox(height: 12),
        Text(t('car.fines_still_yours'), style: TextStyle(fontSize: 12, color: c.faint, height: 1.3)),
      ],
    );
  }
}

/// The business's customers (the website's Customers page; suppliers, saved
/// with a TIN, are left out).
Future<List<Map<String, dynamic>>> loadCustomers(Session s) async {
  final res = await s.api.get('${Svc.suppliers}/suppliers');
  final data = (res as Map?)?['data'];
  final list = data is Map ? data['items'] : data;
  return (list is List ? list : const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .where((c) => !'${c['address'] ?? ''}'.startsWith('TIN:'))
      .toList();
}

/// A car buyer needs a name, phone, ID and address (website rule).
bool customerComplete(Map<String, dynamic> c) =>
    ['name', 'phone', 'id_number', 'address'].every((k) => '${c[k] ?? ''}'.trim().isNotEmpty);

/// Search the stock and pick one that can be sold.
class ProductPickerScreen extends StatefulWidget {
  const ProductPickerScreen({super.key, this.allowSoldOut = false});

  /// Quotes (proformas) may list items that are sold out right now. Car
  /// companies only ever see cars in stock that nobody has booked.
  final bool allowSoldOut;

  @override
  State<ProductPickerScreen> createState() => _ProductPickerScreenState();
}

class _ProductPickerScreenState extends State<ProductPickerScreen> {
  final _q = TextEditingController();
  Timer? _debounce;
  List<Map<String, dynamic>>? _items;
  Object? _error;
  int _gen = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_gen == 0) _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _q.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final gen = ++_gen;
    final s = SessionScope.of(context);
    setState(() => _error = null);
    try {
      final res = await s.api.get('${Svc.products}/products', query: {
        'page': '1',
        'limit': '40',
        if (_q.text.trim().isNotEmpty) 'q': _q.text.trim(),
        if (s.isCar) 'status': 'available',
      });
      final data = (res as Map)['data'] as Map? ?? {};
      if (!mounted || gen != _gen) return;
      setState(() => _items = (data['items'] as List? ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList());
    } catch (e) {
      if (mounted && gen == _gen) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final s = SessionScope.of(context);
    final items = _items;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Padding(
          padding: const EdgeInsets.only(right: 12),
          child: SearchField(
            controller: _q,
            autofocus: true,
            hint: s.isCar ? t('stock.search_car') : t('stock.search'),
            compact: true,
            onChanged: (_) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 300), _load);
            },
          ),
        ),
      ),
      body: _error != null && items == null
          ? EmptyState(icon: Icons.cloud_off_outlined, message: errorText(t, _error!), onRetry: _load)
          : items == null
              ? ListView(children: [ListSkeleton(count: 8, leading: s.showsPhotos ? RowLead.thumb : RowLead.none)])
              : items.isEmpty
                  ? EmptyState(icon: Icons.search_off, message: t('stock.no_match', {'q': _q.text}))
                  : ListView.separated(
                      itemCount: items.length,
                      separatorBuilder: (_, __) => const Divider(indent: 16, endIndent: 16),
                      itemBuilder: (context, i) {
                        final p = items[i];
                        final qty = _n(p['quantity']).toInt();
                        return ListTile(
                          enabled: qty > 0 || widget.allowSoldOut,
                          onTap: () => Navigator.pop(context, p),
                          leading: s.showsPhotos ? ProductThumb(p['thumbnail'] as String?, isCar: s.isCar) : null,
                          // Cars read "BYD Yuan Up - LL31233343" (name - chassis).
                          title: Text(s.isCar && (attributesOf(p['attributes'])['chassis_no'] ?? '').isNotEmpty
                                  ? '${p['name'] ?? ''} - ${attributesOf(p['attributes'])['chassis_no']}'
                                  : '${p['name'] ?? ''}',
                              maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text(qty <= 0 ? t('dash.out_of_stock') : t('stock.in_stock_n', {'n': groupDigits(qty)}),
                              style: TextStyle(color: qty <= 0 ? c.danger : c.muted)),
                          trailing: p['selling_price'] == null
                              ? null
                              : Text(money(_n(p['selling_price']), s.currency), style: const TextStyle(fontWeight: FontWeight.w700)),
                        );
                      },
                    ),
    );
  }
}

// ─────────────────────────── Debts ───────────────────────────

/// Money received on a debt. True when it was recorded.
Future<bool> recordDebtPayment(BuildContext context, Map<String, dynamic> debt) async {
  final t = T.of(context);
  final s = SessionScope.of(context);
  final owed = _n(debt['amount_owed']), paid = _n(debt['amount_paid']);
  final balance = owed - paid;
  final ctrl = TextEditingController(text: amountText(balance));
  final key = GlobalKey<FormState>();
  final amount = await showDialog<num>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(t('form.record_payment')),
      content: Form(
        key: key,
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t('form.balance_left', {'amount': money(balance, s.currency)}), style: TextStyle(color: Hgv.of(c).muted)),
          const SizedBox(height: 12),
          TextFormField(
            controller: ctrl,
            autofocus: true,
            keyboardType: TextInputType.number,
            inputFormatters: [GroupedDigits()],
            decoration: InputDecoration(labelText: t('form.amount_received'), suffixText: s.currency),
            validator: (v) {
              final a = parseAmount(v ?? '') ?? 0;
              if (a <= 0) return t('form.need_amount');
              if (a > balance) return t('form.more_than_balance');
              return null;
            },
          ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c), child: Text(t('app.cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
          onPressed: () {
            if (key.currentState!.validate()) Navigator.pop(c, parseAmount(ctrl.text));
          },
          child: Text(t('form.save')),
        ),
      ],
    ),
  );
  ctrl.dispose();
  if (amount == null || !context.mounted) return false;
  try {
    await s.api.put('${Svc.sales}/debts/${debt['id']}', {'amount_paid': paid + amount});
    if (context.mounted) {
      HapticFeedback.mediumImpact();
      say(context, t(paid + amount >= owed ? 'form.debt_settled' : 'form.payment_saved', {'amount': money(amount, s.currency)}));
    }
    return true;
  } catch (e) {
    if (context.mounted) say(context, errorText(t, e));
    return false;
  }
}

/// Someone owes money for something not sold here (or before the app).
Future<bool> recordDebt(BuildContext context) async => await pushScoped<bool>(context, const DebtFormScreen()) == true;

class DebtFormScreen extends StatefulWidget {
  const DebtFormScreen({super.key});

  @override
  State<DebtFormScreen> createState() => _DebtFormScreenState();
}

class _DebtFormScreenState extends State<DebtFormScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(), _phone = TextEditingController();
  final _owed = TextEditingController(), _paid = TextEditingController(), _notes = TextEditingController();
  bool _saving = false;

  @override
  void dispose() {
    for (final c in [_name, _phone, _owed, _paid, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final t = T.of(context);
    final s = SessionScope.of(context);
    setState(() => _saving = true);
    try {
      await s.api.post('${Svc.sales}/debts', {
        'debtor_name': _name.text.trim(),
        if (_phone.text.trim().isNotEmpty) 'phone': _phone.text.trim(),
        'amount_owed': parseAmount(_owed.text) ?? 0,
        'amount_paid': parseAmount(_paid.text) ?? 0,
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
      });
      if (!mounted) return;
      say(context, t('form.debt_saved'));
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
      title: t('form.new_debt'),
      formKey: _form,
      saving: _saving,
      saveLabel: t('form.save'),
      onSave: _save,
      children: [
        LabeledField(t('form.debtor_name'), textField(_name, validator: (v) => (v ?? '').trim().isEmpty ? t('form.need_debtor') : null)),
        LabeledField(t('form.phone'), textField(_phone, keyboard: TextInputType.phone, caps: false)),
        LabeledField(
          t('debts.owed'),
          moneyField(_owed, suffix: s.currency, validator: (v) => (parseAmount(v ?? '') ?? 0) <= 0 ? t('form.need_amount') : null),
        ),
        LabeledField(
          t('form.already_paid'),
          moneyField(_paid,
              suffix: s.currency,
              validator: (v) =>
                  (parseAmount(v ?? '') ?? 0) > (parseAmount(_owed.text) ?? 0) ? t('form.more_than_balance') : null),
        ),
        LabeledField(t('sale.notes'), textField(_notes, hint: t('form.optional'), lines: 2)),
      ],
    );
  }
}

// ─────────────────────────── Products (shops) ───────────────────────────

/// Adds a product, or edits [product]. Returns the saved product.
Future<Map<String, dynamic>?> editProduct(BuildContext context, {Map<String, dynamic>? product}) =>
    pushScoped<Map<String, dynamic>>(context, ProductFormScreen(product: product));

class ProductFormScreen extends StatefulWidget {
  const ProductFormScreen({super.key, this.product});
  final Map<String, dynamic>? product;

  @override
  State<ProductFormScreen> createState() => _ProductFormScreenState();
}

class _ProductFormScreenState extends State<ProductFormScreen> {
  final _form = GlobalKey<FormState>();
  late final p = widget.product;
  late final _name = TextEditingController(text: '${p?['name'] ?? ''}');
  late final _category = TextEditingController(text: '${p?['category'] ?? ''}');
  late final _cost = TextEditingController(text: amountText(p == null ? null : _n(p!['cost_price'])));
  late final _price = TextEditingController(text: amountText(p == null ? null : _n(p!['selling_price'])));
  late final _qty = TextEditingController(text: p == null ? '' : '${_n(p!['quantity']).toInt()}');
  late final _barcode = TextEditingController(text: '${p?['barcode'] ?? ''}');
  late final _description = TextEditingController(text: '${p?['description'] ?? ''}');
  bool _saving = false;

  /// Who supplies it (Partners with a TIN), as on the website.
  late String? _supplierId = '${p?['supplier_id'] ?? ''}'.isEmpty ? null : '${p!['supplier_id']}';
  Future<List<Partner>>? _suppliers;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _suppliers ??= loadSuppliers(SessionScope.of(context)).catchError((_) => <Partner>[]);
  }

  /// New products: up to 7 photos, the first is the cover. (An existing
  /// product's photos are managed on its page.)
  final List<CarPhoto> _photos = [];
  bool _picking = false;

  Future<void> _addPhotos() async {
    if (_picking) return;
    setState(() => _picking = true);
    try {
      final picked = await pickPhotos(context, room: maxCarPhotos - _photos.length);
      if (mounted) setState(() => _photos.addAll(picked.take(maxCarPhotos - _photos.length)));
    } catch (_) {
      if (mounted) say(context, T.of(context)('photo.unreadable'));
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }

  @override
  void dispose() {
    for (final c in [_name, _category, _cost, _price, _qty, _barcode, _description]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final t = T.of(context);
    final s = SessionScope.of(context);
    String? opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
    final price = parseAmount(_price.text);
    final body = <String, dynamic>{
      'name': _name.text.trim(),
      'category': opt(_category),
      'cost_price': parseAmount(_cost.text),
      // Left empty: sold at cost, as on the website.
      if (price != null && price > 0) 'selling_price': price,
      'quantity': int.tryParse(_qty.text.trim()) ?? 0,
      'barcode': opt(_barcode),
      'description': opt(_description),
      'supplier_id': _supplierId,
      if (p == null && s.showsPhotos && _photos.isNotEmpty) ...{
        'images': jsonEncode([for (final x in _photos) x.photo]),
        'thumbnail': _photos.first.thumb,
      },
    };
    setState(() => _saving = true);
    try {
      final res = p == null
          ? await s.api.post('${Svc.products}/products', body)
          : await s.api.put('${Svc.products}/products/${p!['id']}', body);
      final data = (res as Map?)?['data'];
      if (!mounted) return;
      say(context, t(p == null ? 'form.product_added' : 'form.product_saved'));
      Navigator.pop(context, data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{...?p, ...body});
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
      title: t(p == null ? 'form.new_product' : 'form.edit_product'),
      formKey: _form,
      saving: _saving,
      saveLabel: t('form.save'),
      onSave: _save,
      children: [
        LabeledField(t('form.product_name'), textField(_name, validator: (v) => (v ?? '').trim().isEmpty ? t('form.need_name') : null)),
        LabeledField(t('detail.category'), textField(_category, hint: t('form.optional'))),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: LabeledField(
              t('form.cost_price'),
              moneyField(_cost, suffix: s.currency, validator: (v) => (parseAmount(v ?? '') ?? 0) <= 0 ? t('form.need_amount') : null),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(child: LabeledField(t('form.selling_price'), moneyField(_price, suffix: s.currency))),
        ]),
        LabeledField(
          t('detail.in_stock'),
          TextFormField(
            controller: _qty,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(hintText: '0'),
            validator: (v) => int.tryParse((v ?? '').trim()) == null ? t('form.need_quantity') : null,
          ),
        ),
        LabeledField(
          t('purchases.col_supplier'),
          FutureBuilder<List<Partner>>(
            future: _suppliers,
            builder: (context, snap) {
              final list = snap.data ?? const <Partner>[];
              return DropdownButtonFormField<String?>(
                key: ValueKey(list.length),
                isExpanded: true,
                initialValue: list.any((x) => x.id == _supplierId) ? _supplierId : null,
                hint: Text(t('form.optional')),
                items: [
                  DropdownMenuItem<String?>(value: null, child: Text(t('m.no_supplier'))),
                  for (final x in list) DropdownMenuItem<String?>(value: x.id, child: Text(x.name, overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() => _supplierId = v),
              );
            },
          ),
        ),
        LabeledField(t('detail.barcode'), textField(_barcode, hint: t('form.optional'), caps: false)),
        LabeledField(t('form.description'), textField(_description, hint: t('form.optional'), lines: 3)),
        if (p == null && s.showsPhotos)
          LabeledField(
            '${t('form.photos')} (${_photos.length}/$maxCarPhotos)',
            _PhotoStrip(
              photos: _photos,
              busy: _picking,
              onAdd: _photos.length < maxCarPhotos ? _addPhotos : null,
              onRemove: (i) => setState(() => _photos.removeAt(i)),
            ),
            hint: t('form.photos_hint'),
          ),
      ],
    );
  }
}

/// Picked photos in a row: the first marked as the cover, ✕ to remove, and
/// a tile to add more.
class _PhotoStrip extends StatelessWidget {
  const _PhotoStrip({required this.photos, required this.busy, required this.onAdd, required this.onRemove});
  final List<CarPhoto> photos;
  final bool busy;
  final VoidCallback? onAdd;
  final ValueChanged<int> onRemove;

  @override
  Widget build(BuildContext context) {
    final c = Hgv.of(context);
    final t = T.of(context);
    const size = 76.0;
    return Wrap(spacing: 8, runSpacing: 8, children: [
      for (var i = 0; i < photos.length; i++)
        SizedBox.square(
          dimension: size,
          child: Stack(fit: StackFit.expand, children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: UrlImage(url: photos[i].thumb, fallback: ColoredBox(color: c.paper)),
            ),
            if (i == 0)
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 2),
                  decoration: const BoxDecoration(
                    color: Colors.black54,
                    borderRadius: BorderRadius.vertical(bottom: Radius.circular(10)),
                  ),
                  child: Text(t('form.cover'),
                      textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700)),
                ),
              ),
            Positioned(
              top: 3,
              right: 3,
              child: InkWell(
                onTap: () => onRemove(i),
                customBorder: const CircleBorder(),
                child: Container(
                  width: 22,
                  height: 22,
                  decoration: const BoxDecoration(shape: BoxShape.circle, color: Colors.black87),
                  child: const Icon(Icons.close_rounded, size: 14, color: Colors.white),
                ),
              ),
            ),
          ]),
        ),
      if (onAdd != null)
        SizedBox.square(
          dimension: size,
          child: Material(
            color: c.paper,
            borderRadius: BorderRadius.circular(10),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: busy ? null : onAdd,
              child: Center(
                child: busy
                    ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4))
                    : Column(mainAxisSize: MainAxisSize.min, children: [
                        Icon(Icons.add_photo_alternate_outlined, color: c.ink),
                        const SizedBox(height: 2),
                        Text(t('photo.add'), style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: c.ink)),
                      ]),
              ),
            ),
          ),
        ),
    ]);
  }
}

/// Stock received: recorded as a purchase (cost, supplier), as the
/// website's Restock does; the server adds it to what is in stock now.
/// Returns the new quantity.
Future<int?> restock(BuildContext context, Map<String, dynamic> product) async {
  final s = SessionScope.of(context);
  final bought = await recordPurchase(context, product: product);
  if (bought == null || !context.mounted) return null;
  try {
    final fresh = (await s.api.get('${Svc.products}/products/${product['id']}') as Map)['data'] as Map;
    return _n(fresh['quantity']).toInt();
  } catch (_) {
    return _n(product['quantity']).toInt() + _n(bought['quantity_added']).toInt();
  }
}

// ─────────────────────────── Expenses ───────────────────────────

const expenseCategories = [
  'rent', 'utilities', 'salaries', 'supplies', 'maintenance', 'marketing', 'transport', 'taxes', 'other',
];

/// Records an expense. True when it was saved.
Future<bool> recordExpense(BuildContext context) async =>
    await pushScoped<bool>(context, const ExpenseFormScreen()) == true;

/// Changes [expense] (the same form, filled in). True when it was saved.
Future<bool> editExpense(BuildContext context, Map<String, dynamic> expense) async =>
    await pushScoped<bool>(context, ExpenseFormScreen(expense: expense)) == true;

/// Deletes [expense] after asking. True when it was deleted.
Future<bool> deleteExpense(BuildContext context, Map<String, dynamic> expense) async {
  final t = T.of(context);
  final c = Hgv.of(context);
  final ok = await showDialog<bool>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(t('exp.delete_q')),
      content: Text(t('exp.delete_body', {'title': '${expense['title'] ?? ''}'})),
      actions: [
        TextButton(onPressed: () => Navigator.pop(d, false), child: Text(t('app.cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 40), backgroundColor: c.danger),
          onPressed: () => Navigator.pop(d, true),
          child: Text(t('app.delete')),
        ),
      ],
    ),
  );
  if (ok != true || !context.mounted) return false;
  try {
    await SessionScope.of(context).api.delete('${Svc.expenses}/expenses/${expense['id']}');
    if (context.mounted) say(context, t('exp.deleted'));
    return true;
  } catch (e) {
    if (context.mounted) say(context, errorText(t, e));
    return false;
  }
}

class ExpenseFormScreen extends StatefulWidget {
  const ExpenseFormScreen({super.key, this.expense});

  /// The expense being changed; null for a new one.
  final Map<String, dynamic>? expense;

  @override
  State<ExpenseFormScreen> createState() => _ExpenseFormScreenState();
}

class _ExpenseFormScreenState extends State<ExpenseFormScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(), _notes = TextEditingController();
  late final _money = MoneyEntry(widget.expense);
  late String _scope = widget.expense?['scope'] == 'abroad' ? 'abroad' : 'rwanda';
  final _bank = TextEditingController(), _account = TextEditingController(), _phone = TextEditingController();
  String _category = 'other';
  String? _method;
  DateTime _date = DateTime.now();
  bool _saving = false;
  // Receipt photos for a new expense, uploaded once it's saved.
  final _proof = <ProofFile>[];

  @override
  void initState() {
    super.initState();
    // Editing: start from what was recorded.
    final e = widget.expense;
    if (e == null) return;
    String text(Object? v) => v == null ? '' : '$v';
    _title.text = text(e['title']);
    _notes.text = text(e['notes']);
    _bank.text = text(e['bank_name']);
    _account.text = text(e['bank_account']);
    _phone.text = text(e['receiver_phone']);
    if (expenseCategories.contains(e['category'])) _category = e['category'] as String;
    // Only MTN and bank are accepted now: anything older is chosen again.
    if (const {'mtn', 'bank'}.contains(e['payment_method'])) _method = e['payment_method'] as String;
    _date = parseTimestamp(e['expense_date']) ?? _date;
  }

  @override
  void dispose() {
    for (final c in [_title, _notes, _bank, _account, _phone]) {
      c.dispose();
    }
    _money.dispose();
    super.dispose();
  }

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2020),
      lastDate: DateTime.now(),
    );
    if (d != null) setState(() => _date = d);
  }

  Future<void> _save() async {
    final t = T.of(context);
    if (!_form.currentState!.validate()) return;
    if (_method == null) return say(context, t('form.need_method'));
    final s = SessionScope.of(context);
    String? opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
    setState(() => _saving = true);
    final editing = widget.expense;
    try {
      if (editing == null) {
        final res = await s.api.post('${Svc.expenses}/expenses', {
          'title': _title.text.trim(),
          'category': _category,
          ..._money.payload(),
          if (s.isCar) 'scope': _scope,
          if (opt(_notes) != null) 'notes': opt(_notes),
          'expense_date': '${ymd(_date)}T00:00:00',
          'payment_method': _method,
          if (_method == 'bank' && opt(_bank) != null) 'bank_name': opt(_bank),
          if (_method == 'bank' && opt(_account) != null) 'bank_account': opt(_account),
          if (opt(_phone) != null) 'receiver_phone': opt(_phone),
        });
        final id = res is Map && res['data'] is Map ? res['data']['id'] : null;
        if (_proof.isNotEmpty && id != null) {
          try {
            await uploadExpenseProof(s, '$id', _proof);
          } catch (e) {
            // The expense is saved; the proof can be added from its details.
            if (mounted) say(context, '${t('exp.proof_failed')} ${errorText(t, e)}');
            if (mounted) Navigator.pop(context, true);
            return;
          }
        }
      } else {
        // Every field, so one cleared on the form is cleared on the server.
        await s.api.put('${Svc.expenses}/expenses/${editing['id']}', {
          'title': _title.text.trim(),
          'category': _category,
          ..._money.payload(),
          if (s.isCar) 'scope': _scope,
          'notes': opt(_notes),
          'expense_date': '${ymd(_date)}T00:00:00',
          'payment_method': _method,
          'bank_name': _method == 'bank' ? opt(_bank) : null,
          'bank_account': _method == 'bank' ? opt(_account) : null,
          'receiver_phone': opt(_phone),
        });
      }
      if (!mounted) return;
      say(context, editing == null ? t('form.expense_saved') : t('exp.updated'));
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
      title: widget.expense == null ? t('form.new_expense') : t('exp.edit'),
      formKey: _form,
      saving: _saving,
      saveLabel: t('form.save'),
      onSave: _save,
      children: [
        LabeledField(t('form.expense_title'), textField(_title, hint: t('form.expense_title_hint'), validator: (v) => (v ?? '').trim().isEmpty ? t('form.need_title') : null)),
        MoneyEntryField(_money),
        if (s.isCar) ScopeField(label: t('scope.where_spent'), value: _scope, onChanged: (v) => setState(() => _scope = v)),
        LabeledField(
          t('detail.category'),
          Choices<String>(
            options: [for (final k in expenseCategories) (k, t('exp.cat_$k'))],
            value: _category,
            onChanged: (v) => setState(() => _category = v),
          ),
        ),
        LabeledField(
          t('sale.time'),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46), alignment: Alignment.centerLeft),
            onPressed: _pickDate,
            icon: const Icon(Icons.calendar_today_outlined, size: 18),
            label: Text(daysAgo(_date) == 0 ? t('act.today') : '${t.weekday(_date.weekday)} ${t.date(_date)} ${_date.year}'),
          ),
        ),
        LabeledField(
          t('form.paid_with'),
          Choices<String>(
            options: [('mtn', payLabel(t, 'mtn')), ('bank', payLabel(t, 'bank'))],
            value: _method,
            onChanged: (v) => setState(() => _method = v),
          ),
        ),
        if (_method == 'bank') ...[
          LabeledField(t('form.bank_name'), textField(_bank, hint: t('form.optional'))),
          LabeledField(t('form.bank_account'), textField(_account, hint: t('form.optional'), keyboard: TextInputType.number, caps: false)),
        ],
        if (_method != null)
          LabeledField(t('form.receiver_phone'), textField(_phone, hint: t('form.optional'), keyboard: TextInputType.phone, caps: false)),
        LabeledField(t('sale.notes'), textField(_notes, hint: t('form.optional'), lines: 2)),
        if (widget.expense == null)
          LabeledField(
            t('exp.proof'),
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (_proof.isNotEmpty)
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final (i, f) in _proof.indexed)
                    Stack(clipBehavior: Clip.none, children: [
                      ClipRRect(
                        borderRadius: BorderRadius.circular(10),
                        child: Image.memory(f.bytes, width: 72, height: 72, fit: BoxFit.cover, cacheWidth: 216),
                      ),
                      Positioned(
                        top: -8,
                        right: -8,
                        child: IconButton.filledTonal(
                          visualDensity: VisualDensity.compact,
                          iconSize: 16,
                          onPressed: () => setState(() => _proof.removeAt(i)),
                          icon: const Icon(Icons.close),
                        ),
                      ),
                    ]),
                ]),
              if (_proof.length < maxProofFiles) ...[
                if (_proof.isNotEmpty) const SizedBox(height: 10),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46)),
                  onPressed: _saving
                      ? null
                      : () async {
                          final picked = await pickProofPhotos(context, room: maxProofFiles - _proof.length);
                          if (picked.isNotEmpty && mounted) setState(() => _proof.addAll(picked));
                        },
                  icon: const Icon(Icons.add_a_photo_outlined),
                  label: Text(t('exp.add_proof')),
                ),
              ],
            ]),
          ),
      ],
    );
  }
}

// ─────────────────────────── Vehicles (car dealers) ───────────────────────────

/// Built-in vehicle types, as on the website (VEHICLE_FIELDS / CAR_TYPES).
const carTypes = ['sedan', 'suv', 'pickup', 'hatchback', 'van', 'bus', 'truck', 'coupe', 'other'];

/// What a new vehicle's type starts as (DEFAULT_CAR_TYPE on the website).
const defaultCarType = 'Jeep';

/// Adds one vehicle, with its own chassis and plate (cars are never stocked
/// in by count). [name] starts it as another car of that model. Returns the
/// saved one.
Future<Map<String, dynamic>?> addVehicle(BuildContext context, {String? name}) =>
    pushScoped<Map<String, dynamic>>(context, VehicleFormScreen(name: name));

/// Edits [vehicle]'s details. Returns the saved one.
Future<Map<String, dynamic>?> editVehicle(BuildContext context, Map<String, dynamic> vehicle) =>
    pushScoped<Map<String, dynamic>>(context, VehicleFormScreen(vehicle: vehicle));

/// Plate/chassis as compared: "rac 123 a" and "RAC123A" are the same car
/// (product-service `_car_key`).
String carKey(String? v) => (v ?? '').replaceAll(RegExp(r'\s+'), '').toUpperCase();

/// A vehicle with the website's required details: chassis and plate
/// (unique; stored upper case), type, year, battery range, colour, price,
/// and up to 7 photos when it's new. Editing changes only these details:
/// a booking, deposits and fines on the car stay as they are.
class VehicleFormScreen extends StatefulWidget {
  const VehicleFormScreen({super.key, this.vehicle, this.name});
  final Map<String, dynamic>? vehicle;

  /// The car model a new vehicle starts with.
  final String? name;

  @override
  State<VehicleFormScreen> createState() => _VehicleFormScreenState();
}

/// What the uniqueness check knows about a chassis or plate number.
enum _Unique { unknown, checking, ok, taken }

class _VehicleFormScreenState extends State<VehicleFormScreen> {
  final _form = GlobalKey<FormState>();
  late final Map<String, dynamic>? v = widget.vehicle;
  late final Map<String, String> _a = attributesOf(v?['attributes']);
  late final _name = TextEditingController(text: '${v?['name'] ?? widget.name ?? ''}');
  late final _chassis = TextEditingController(text: _a['chassis_no'] ?? '');
  late final _plate = TextEditingController(text: _a['plate_no'] ?? '');
  late final _year = TextEditingController(text: _a['year'] ?? '');
  late final _range = TextEditingController(text: _a['battery_range'] ?? '');
  late final _color = TextEditingController(text: _a['color'] ?? '');
  late final _mileage = TextEditingController(text: _a['mileage'] ?? '');
  // Optional; printed on proformas: 'new' or 'used'. A new car starts used.
  late String? _condition = (_a['condition'] ?? '').isEmpty ? (_editing ? null : 'used') : _a['condition'];
  late final _price = TextEditingController(text: amountText(v == null ? null : _n(v!['selling_price'])));
  // A new car starts as a Jeep (stored as typed, like the website).
  late String? _type = (_a['car_type'] ?? '').isEmpty ? (_editing ? null : defaultCarType) : _a['car_type'];
  final List<CarPhoto> _photos = [];
  bool _saving = false, _picking = false;

  // Each car is one physical vehicle: its chassis and plate are checked
  // against the rest of the stock (sold cars too) while typing.
  final Map<String, _Unique> _state = {'chassis_no': _Unique.unknown, 'plate_no': _Unique.unknown};
  final Map<String, String> _takenBy = {};
  final Map<String, Timer> _timers = {};

  bool get _editing => v != null;

  @override
  void initState() {
    super.initState();
    // The car's own numbers are fine as they are.
    if (_editing) {
      if (_chassis.text.isNotEmpty) _state['chassis_no'] = _Unique.ok;
      if (_plate.text.isNotEmpty) _state['plate_no'] = _Unique.ok;
    }
  }

  @override
  void dispose() {
    for (final t in _timers.values) {
      t.cancel();
    }
    for (final c in [_name, _chassis, _plate, _year, _range, _color, _price, _mileage]) {
      c.dispose();
    }
    super.dispose();
  }

  static String _id(String v) => v.trim().replaceAll(RegExp(r'\s+'), ' ').toUpperCase();

  void _onIdChanged(String field, String value) {
    _timers[field]?.cancel();
    final key = carKey(value);
    if (key.isEmpty || (_editing && key == carKey(_a[field]))) {
      setState(() => _state[field] = key.isEmpty ? _Unique.unknown : _Unique.ok);
      return;
    }
    setState(() => _state[field] = _Unique.checking);
    _timers[field] = Timer(const Duration(milliseconds: 450), () => _checkUnique(field, value));
  }

  Future<void> _checkUnique(String field, String value) async {
    final key = carKey(value);
    try {
      final res = await SessionScope.of(context).api.get('${Svc.products}/products', query: {'page': '1', 'limit': '25', 'q': value.trim()});
      final items = ((res as Map)['data'] as Map?)?['items'] as List? ?? const [];
      final other = items.whereType<Map>().where((p) => p['id'] != v?['id']).firstWhere(
            (p) => carKey(attributesOf(p['attributes'])[field]) == key,
            orElse: () => const {},
          );
      // A newer keystroke already moved on.
      final now = field == 'chassis_no' ? _chassis.text : _plate.text;
      if (!mounted || carKey(now) != key) return;
      setState(() {
        if (other.isEmpty) {
          _state[field] = _Unique.ok;
        } else {
          _state[field] = _Unique.taken;
          _takenBy[field] = '${other['name'] ?? ''}';
        }
      });
      _form.currentState?.validate();
    } catch (_) {
      // Offline or the search failed: the server still checks on save.
      if (mounted) setState(() => _state[field] = _Unique.unknown);
    }
  }

  Widget? _uniqueIcon(String field) {
    final c = Hgv.of(context);
    return switch (_state[field]!) {
      _Unique.checking => const Padding(padding: EdgeInsets.all(14), child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))),
      _Unique.ok => Icon(PhosphorIconsFill.checkCircle, color: c.success, size: 20),
      _Unique.taken => Icon(PhosphorIconsFill.warningCircle, color: c.danger, size: 20),
      _Unique.unknown => null,
    };
  }

  String? _idValidator(String field, String? value) {
    final t = T.of(context);
    final x = carKey(value);
    if (x.isEmpty) return t('vehicle.required');
    if (field == 'chassis_no' && !RegExp(r'^[A-Z0-9]{6,20}$').hasMatch(x)) return t('vehicle.bad_chassis');
    if (field == 'plate_no' && !RegExp(r'^[A-Z0-9]{4,10}$').hasMatch(x)) return t('vehicle.bad_plate');
    if (_state[field] == _Unique.taken) {
      return t(field == 'chassis_no' ? 'vehicle.chassis_taken' : 'vehicle.plate_taken', {'name': _takenBy[field] ?? ''});
    }
    return null;
  }

  Future<void> _addPhotos() async {
    if (_picking) return;
    setState(() => _picking = true);
    try {
      final picked = await pickPhotos(context, room: maxCarPhotos - _photos.length);
      if (mounted) setState(() => _photos.addAll(picked.take(maxCarPhotos - _photos.length)));
    } catch (_) {
      if (mounted) say(context, T.of(context)('photo.unreadable'));
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }

  Future<void> _save() async {
    final t = T.of(context);
    if (!_form.currentState!.validate()) return;
    if (_type == null) return say(context, t('vehicle.need_type'));
    if (_state.values.contains(_Unique.checking)) return say(context, t('vehicle.checking'));
    final s = SessionScope.of(context);
    final price = parseAmount(_price.text) ?? 0;
    final details = {
      'chassis_no': _id(_chassis.text),
      'plate_no': _id(_plate.text),
      'car_type': _type,
      'year': _year.text.trim(),
      'battery_range': _range.text.trim(),
      'color': _color.text.trim(),
      'mileage': _mileage.text.trim(),
      'condition': _condition ?? '',
    };
    final Map<String, dynamic> body;
    if (_editing) {
      // Car companies don't track cost: it follows the price, as when added.
      final costFollows = _n(v!['cost_price']) == _n(v!['selling_price']);
      body = {
        'name': _name.text.trim(),
        'selling_price': price,
        if (costFollows) 'cost_price': price,
        // Booking, deposits, fines… are kept; only the details change.
        'attributes': jsonEncode({..._a, ...details}),
      };
    } else {
      body = {
        'name': _name.text.trim(),
        // Car companies don't track cost: the API needs one, so the price is used (as on the website).
        'cost_price': price,
        'selling_price': price,
        'quantity': 1,
        'attributes': jsonEncode(details),
        if (_photos.isNotEmpty) ...{'images': jsonEncode([for (final x in _photos) x.photo]), 'thumbnail': _photos.first.thumb},
      };
    }
    setState(() => _saving = true);
    try {
      final res = _editing
          ? await s.api.put('${Svc.products}/products/${v!['id']}', body)
          : await s.api.post('${Svc.products}/products', body);
      final data = (res as Map?)?['data'];
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      say(context, t(_editing ? 'vehicle.saved' : 'vehicle.added'));
      Navigator.pop(context, data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{...?v, ...body});
    } on ApiException catch (e) {
      if (!mounted) return;
      final field = '${e.detail?['field'] ?? ''}';
      if (e.status == 409 && _state.containsKey(field)) {
        // Show it on the field that clashes.
        setState(() {
          _state[field] = _Unique.taken;
          _takenBy[field] = '${e.detail?['product_name'] ?? ''}';
        });
        _form.currentState?.validate();
      } else {
        say(context, e.status == 409 ? t('vehicle.duplicate') : errorText(t, e));
      }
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
    String? need(String? v) => (v ?? '').trim().isEmpty ? t('vehicle.required') : null;
    // A company's own type (added on the website) stays selectable as typed.
    final types = [
      if (_type?.toLowerCase() != defaultCarType.toLowerCase()) (defaultCarType, defaultCarType),
      for (final k in carTypes) (k, t('vehicle.type_$k')),
      if (_type != null && !carTypes.contains(_type)) (_type!, _type!),
    ];
    Widget idField(String field, TextEditingController c, String hint) => TextFormField(
          controller: c,
          textCapitalization: TextCapitalization.characters,
          autocorrect: false,
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[A-Za-z0-9 ]')), LengthLimitingTextInputFormatter(24)],
          decoration: InputDecoration(hintText: hint, suffixIcon: _uniqueIcon(field)),
          onChanged: (x) => _onIdChanged(field, x),
          validator: (x) => _idValidator(field, x),
        );
    return FormPage(
      title: t(_editing ? 'vehicle.edit' : 'vehicle.new'),
      formKey: _form,
      saving: _saving,
      saveLabel: t('form.save'),
      onSave: _save,
      children: [
        // The name is picked from the owner's list (website Settings → Car names).
        LabeledField(
          t('vehicle.name'),
          s.carNames.isEmpty
              ? textField(_name, hint: 'BYD Yuan Up', validator: need)
              : DropdownButtonFormField<String>(
                  initialValue: _name.text.isEmpty ? null : _name.text,
                  isExpanded: true,
                  hint: Text(t('vehicle.pick_name')),
                  items: [
                    for (final n in {...s.carNames, if (_name.text.isNotEmpty) _name.text})
                      DropdownMenuItem(value: n, child: Text(n, overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (x) => setState(() => _name.text = x ?? ''),
                  validator: need,
                ),
          hint: s.carNames.isEmpty ? null : t('vehicle.names_on_web'),
        ),
        LabeledField(t('detail.chassis'), idField('chassis_no', _chassis, 'LL31233343'), hint: t('vehicle.unique_hint')),
        LabeledField(t('detail.plate'), idField('plate_no', _plate, 'RAC 123 A')),
        LabeledField(
          t('detail.type'),
          Choices<String>(
            options: types,
            value: _type,
            onChanged: (x) => setState(() => _type = x),
          ),
        ),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: LabeledField(
              t('detail.year'),
              TextFormField(
                controller: _year,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                decoration: const InputDecoration(hintText: '2023'),
                validator: (x) {
                  final y = int.tryParse((x ?? '').trim());
                  return y == null || y < 1950 || y > DateTime.now().year + 1 ? t('vehicle.need_year') : null;
                },
              ),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: LabeledField(
              t('vehicle.range'),
              TextFormField(
                controller: _range,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                decoration: const InputDecoration(hintText: '400', suffixText: 'km'),
                validator: (x) {
                  final r = int.tryParse((x ?? '').trim());
                  return r == null ? t('vehicle.required') : (r < 10 || r > 2000 ? t('vehicle.bad_range') : null);
                },
              ),
            ),
          ),
        ]),
        // Picked from the owner's list (website Settings → Car colours) once it has any.
        LabeledField(
          t('detail.colour'),
          s.carColors.isEmpty
              ? textField(_color, hint: t('vehicle.color_hint'), validator: need)
              : DropdownButtonFormField<String>(
                  initialValue: _color.text.isEmpty ? null : _color.text,
                  isExpanded: true,
                  hint: Text(t('vehicle.pick_color')),
                  items: [
                    for (final n in {...s.carColors, if (_color.text.isNotEmpty) _color.text})
                      DropdownMenuItem(value: n, child: Text(n, overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (x) => setState(() => _color.text = x ?? ''),
                  validator: need,
                ),
          hint: s.carColors.isEmpty ? null : t('vehicle.colors_on_web'),
        ),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: LabeledField(
              '${t('pf.mileage')} (${t('form.optional')})',
              TextFormField(
                controller: _mileage,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
                decoration: const InputDecoration(hintText: '45000', suffixText: 'km'),
              ),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: LabeledField(
              '${t('pf.condition')} (${t('form.optional')})',
              Choices<String>(
                options: [('new', t('pf.condition_new')), ('used', t('pf.condition_used'))],
                value: _condition,
                onChanged: (x) => setState(() => _condition = _condition == x ? null : x),
              ),
            ),
          ),
        ]),
        LabeledField(t('form.selling_price'),
            moneyField(_price, suffix: s.currency, validator: (x) => (parseAmount(x ?? '') ?? 0) <= 0 ? t('form.need_price') : null)),
        if (!_editing)
          LabeledField(
            '${t('form.photos')} (${_photos.length}/$maxCarPhotos)',
            _PhotoStrip(
              photos: _photos,
              busy: _picking,
              onAdd: _photos.length < maxCarPhotos ? _addPhotos : null,
              onRemove: (i) => setState(() => _photos.removeAt(i)),
            ),
            hint: t('form.photos_hint'),
          ),
      ],
    );
  }
}
