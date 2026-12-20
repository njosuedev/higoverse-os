import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../activity_log.dart';
import '../format.dart';
import '../forms.dart';
import '../i18n.dart';
import '../ledger.dart';
import '../ledger_accounts.dart';
import '../live/scoped_route.dart';
import '../money_entry.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

void openLedger(BuildContext context) => pushScoped<void>(context, const LedgerScreen());

/// The General Ledger and Trial Balance (the website's Ledger page), for a
/// car company's owner. View and share only: the postings come from the
/// records already kept.
class LedgerScreen extends StatefulWidget {
  const LedgerScreen({super.key});

  @override
  State<LedgerScreen> createState() => _LedgerScreenState();
}

class _LedgerScreenState extends State<LedgerScreen> {
  late DateTimeRange _range;
  bool _trial = false, _sharing = false, _missing = false;
  String _account = '';
  List<LedgerLine>? _lines;
  Object? _error;
  int _gen = 0;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _range = DateTimeRange(start: DateTime(now.year, now.month), end: DateTime(now.year, now.month, now.day));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_gen == 0 && SessionScope.of(context).canUseLedger) _load();
  }

  String get _from => ymd(_range.start);
  String get _to => ymd(_range.end);

  Future<void> _load({bool quiet = false}) async {
    final gen = ++_gen;
    if (!quiet) {
      setState(() {
        _lines = null;
        _error = null;
      });
    }
    try {
      final r = await loadLedger(SessionScope.of(context), _to);
      if (!mounted || gen != _gen) return;
      setState(() {
        _lines = r.lines;
        _missing = r.vehiclesMissing;
        _error = null;
      });
    } catch (e) {
      if (!mounted || gen != _gen) return;
      if (_lines == null) {
        setState(() => _error = e);
      } else {
        say(context, errorText(T.of(context), e));
      }
    }
  }

  Future<void> _pickRange() async {
    final r = await showDateRangePicker(
        context: context, firstDate: DateTime(2020), lastDate: DateTime.now(), initialDateRange: _range);
    if (r == null || !mounted) return;
    _range = r;
    _load();
  }

  List<LedgerSection> _sections() =>
      generalLedger(_lines ?? const [], _from, _to).where((g) => _account.isEmpty || g.account.code == _account).toList();

  Future<void> _share() async {
    final t = T.of(context);
    final s = SessionScope.of(context);
    setState(() => _sharing = true);
    try {
      final bytes = await ledgerPdf(s, t, from: _from, to: _to, sections: _trial ? null : _sections(), lines: _lines!);
      final name = '${_trial ? 'trial-balance' : 'general-ledger'}-$_to.pdf';
      ActivityLog.instance.downloaded(name);
      await Printing.sharePdf(bytes: bytes, filename: name);
    } catch (e) {
      if (mounted) say(context, errorText(t, e));
    } finally {
      if (mounted) setState(() => _sharing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    if (!SessionScope.of(context).canUseLedger) {
      return Scaffold(
          appBar: AppBar(title: Text(t('ledger.title'))),
          body: EmptyState(icon: Icons.lock_outline, message: t('ledger.no_access_short')));
    }
    final lines = _lines;
    String day(DateTime d) => '${t.date(d)} ${d.year}';
    return Scaffold(
      appBar: AppBar(title: Text(t('ledger.title')), actions: [
        IconButton(
          tooltip: t('doc.share'),
          onPressed: lines == null || _sharing ? null : _share,
          icon: _sharing
              ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.share_outlined),
        ),
      ]),
      body: Column(children: [
        Container(
          width: double.infinity,
          color: c.chrome,
          padding: const EdgeInsets.fromLTRB(10, 2, 10, 8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Choices<bool>(
              options: [(false, t('ledger.general_ledger')), (true, t('ledger.trial_balance'))],
              value: _trial,
              onChanged: (v) => setState(() => _trial = v),
            ),
            const SizedBox(height: 6),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(42), alignment: Alignment.centerLeft),
              onPressed: _pickRange,
              icon: const Icon(Icons.date_range_outlined, size: 18),
              label: Text(_trial ? '${t('ledger.as_of')} ${day(_range.end)}' : '${day(_range.start)} → ${day(_range.end)}',
                  maxLines: 1, overflow: TextOverflow.ellipsis),
            ),
            if (!_trial) ...[
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _account,
                items: [
                  DropdownMenuItem(value: '', child: Text(t('ledger.all_accounts'))),
                  for (final a in ledgerAccounts)
                    DropdownMenuItem(value: a.code, child: Text(a.label(t.lang), overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() => _account = v ?? ''),
              ),
            ],
          ]),
        ),
        const Divider(),
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => _load(quiet: true),
            child: _error != null && lines == null
                ? ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [EmptyState(icon: Icons.cloud_off_outlined, message: errorText(t, _error!), onRetry: _load)])
                : lines == null
                    ? ListView(children: const [ListSkeleton(count: 8)])
                    : ListView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        padding: const EdgeInsets.fromLTRB(8, 8, 8, 24),
                        children: [
                          if (_missing)
                            Padding(
                              padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                              child: Text(t('ledger.warn_vehicles'), style: TextStyle(color: c.warning, fontWeight: FontWeight.w600)),
                            ),
                          if (_trial) _Trial(trialBalance(lines, _to)) else ..._general(t),
                        ],
                      ),
          ),
        ),
      ]),
    );
  }

  List<Widget> _general(T t) {
    final sections = _sections();
    if (sections.isEmpty) return [EmptyState(icon: Icons.menu_book_outlined, message: t('ledger.empty'))];
    return [
      for (final g in sections) _Section(g, key: ValueKey('$_from $_to ${sections.length == 1} ${g.account.code}'), open: sections.length == 1),
    ];
  }
}

/// One account: its balance, and its transactions once opened.
class _Section extends StatelessWidget {
  const _Section(this.g, {super.key, required this.open});
  final LedgerSection g;
  final bool open;

  Widget _row(BuildContext context, LedgerRow r) {
    final t = T.of(context);
    final c = Hgv.of(context);
    final l = r.line;
    final small = TextStyle(fontSize: 12, color: c.muted);
    const amount = TextStyle(fontWeight: FontWeight.w700);
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(['${t('ledger.txn_${l.type}')} ${l.no}'.trim(), if (l.name.isNotEmpty) l.name].join(' · '),
              maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600)),
          Text(
              [
                l.date,
                if (l.memo.isNotEmpty) l.memo,
                if (l.currency.isNotEmpty && l.currency != SessionScope.of(context).currency) l.currency,
                r.split?.label(t.lang) ?? t('ledger.split_many'),
              ].join(' · '),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: small),
        ]),
      ),
      const SizedBox(width: 10),
      Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
        if (l.debit != 0) Text('${t('ledger.debit')} ${plainAmount(l.debit)}', style: amount),
        if (l.credit != 0) Text('${t('ledger.credit')} ${plainAmount(l.credit)}', style: amount),
        Text('= ${plainAmount(r.balance)}', style: small),
      ]),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: ExpansionTile(
          initiallyExpanded: open,
          shape: const Border(),
          title: Text(g.account.label(t.lang), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
          subtitle: Text(t('ledger.type_${g.account.type}'), style: TextStyle(color: Hgv.of(context).muted, fontSize: 12)),
          trailing: Text(plainAmount(g.closing), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
          childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
          children: [
            InfoRow(t('ledger.beginning'), plainAmount(g.opening)),
            for (final r in g.rows) ...[const Divider(height: 10), _row(context, r)],
            const Divider(height: 14),
            InfoRow('${t('ledger.total')} · ${t('ledger.debit')}', plainAmount(g.debit)),
            InfoRow('${t('ledger.total')} · ${t('ledger.credit')}', plainAmount(g.credit)),
            InfoRow(t('ledger.balance'), plainAmount(g.closing), strong: true),
          ],
        ),
      ),
    );
  }
}

class _Trial extends StatelessWidget {
  const _Trial(this.tb);
  final ({List<TrialRow> rows, num debit, num credit}) tb;

  Widget _row(String name, String debit, String credit, {bool bold = false}) {
    final style = TextStyle(fontSize: 12.5, fontWeight: bold ? FontWeight.w800 : FontWeight.w600);
    Widget amount(String x) => Expanded(
        flex: 4,
        child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerRight, child: Text(x, maxLines: 1, style: style)));
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(children: [
        Expanded(flex: 6, child: Text(name, style: style)),
        const SizedBox(width: 8),
        amount(debit),
        const SizedBox(width: 8),
        amount(credit),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    if (tb.rows.isEmpty) return EmptyState(icon: Icons.balance_outlined, message: t('ledger.empty'));
    final balanced = tb.debit == tb.credit;
    String a(num n) => n == 0 ? '' : plainAmount(n);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _row(t('ledger.account'), t('ledger.debit'), t('ledger.credit'), bold: true),
          const Divider(),
          for (final r in tb.rows) _row(r.account.label(t.lang), a(r.debit), a(r.credit)),
          const Divider(),
          _row(t('ledger.total'), plainAmount(tb.debit), plainAmount(tb.credit), bold: true),
          const SizedBox(height: 6),
          Text(t(balanced ? 'ledger.balanced' : 'ledger.unbalanced'),
              style: TextStyle(fontSize: 12.5, color: balanced ? c.success : c.danger)),
        ]),
      ),
    );
  }
}

/// The General Ledger ([sections]) or, without them, the Trial Balance.
Future<Uint8List> ledgerPdf(Session s, T t,
    {required String from, required String to, required List<LedgerSection>? sections, required List<LedgerLine> lines}) async {
  pw.ThemeData? theme;
  try {
    Future<pw.Font> font(Future<pw.Font> f) => f.timeout(const Duration(seconds: 6));
    theme = pw.ThemeData.withFont(
        base: await font(PdfGoogleFonts.notoSansRegular()),
        bold: await font(PdfGoogleFonts.notoSansBold()),
        fontFallback: [if (t.lang == 'zh') await font(PdfGoogleFonts.notoSansSCRegular())]);
  } catch (_) {}
  final doc = pw.Document(theme: theme, author: s.shop?.name ?? 'Higoverse');
  final title = t(sections != null ? 'ledger.general_ledger' : 'ledger.trial_balance');
  final period = sections != null ? '$from - $to  |  ${s.currency}  |  ${t('ledger.accrual')}' : '${t('ledger.as_of')} $to  |  ${s.currency}';
  final bold = pw.TextStyle(fontSize: 8, fontWeight: pw.FontWeight.bold);
  const small = pw.TextStyle(fontSize: 8);
  String a(num n) => n == 0 ? '' : plainAmount(n);

  pw.Widget table(List<String> head, List<List<String>> rows, Map<int, pw.TableColumnWidth> widths, int firstAmount) =>
      pw.TableHelper.fromTextArray(
        headers: head,
        data: rows,
        headerStyle: bold,
        cellStyle: small,
        headerDecoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFFEBF2FD)),
        cellPadding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 3),
        cellHeight: 0,
        headerAlignment: pw.Alignment.centerLeft,
        border: const pw.TableBorder(horizontalInside: pw.BorderSide(color: PdfColors.grey300, width: 0.4)),
        columnWidths: widths,
        cellAlignments: {for (var i = firstAmount; i < head.length; i++) i: pw.Alignment.centerRight},
      );

  final tb = trialBalance(lines, to);
  doc.addPage(pw.MultiPage(
    pageFormat: sections != null ? PdfPageFormat.a4.landscape : PdfPageFormat.a4,
    margin: const pw.EdgeInsets.all(28),
    maxPages: 2000,
    crossAxisAlignment: pw.CrossAxisAlignment.stretch,
    footer: (x) => pw.Text('${x.pageNumber}/${x.pagesCount}', textAlign: pw.TextAlign.right, style: small),
    build: (_) => [
      pw.Text(s.shop?.name ?? '', style: pw.TextStyle(fontSize: 13, fontWeight: pw.FontWeight.bold)),
      if ((s.shop?.tin ?? '').isNotEmpty) pw.Text('TIN: ${s.shop!.tin}', style: small),
      pw.SizedBox(height: 6),
      pw.Text(title, style: pw.TextStyle(fontSize: 12, fontWeight: pw.FontWeight.bold)),
      pw.Text(period, style: small),
      pw.SizedBox(height: 10),
      if (sections != null)
        for (final g in sections) ...[
          pw.Text(g.account.label(t.lang), style: pw.TextStyle(fontSize: 9.5, fontWeight: pw.FontWeight.bold)),
          pw.SizedBox(height: 3),
          table(
            [
              for (final k in const ['col_date', 'col_type', 'col_num', 'col_name', 'col_memo', 'col_split', 'debit', 'credit', 'balance'])
                t('ledger.$k'),
            ],
            [
              ['', '', '', '', t('ledger.beginning'), '', '', '', plainAmount(g.opening)],
              for (final r in g.rows)
                [
                  r.line.date,
                  t('ledger.txn_${r.line.type}'),
                  r.line.no,
                  r.line.name,
                  r.line.memo,
                  r.split?.label(t.lang) ?? t('ledger.split_many'),
                  a(r.line.debit),
                  a(r.line.credit),
                  plainAmount(r.balance),
                ],
              ['', '', '', '', t('ledger.total'), '', plainAmount(g.debit), plainAmount(g.credit), plainAmount(g.closing)],
            ],
            const {
              0: pw.FixedColumnWidth(56),
              1: pw.FlexColumnWidth(1.4),
              2: pw.FlexColumnWidth(1.2),
              3: pw.FlexColumnWidth(1.8),
              4: pw.FlexColumnWidth(2.6),
              5: pw.FlexColumnWidth(2),
              6: pw.FixedColumnWidth(72),
              7: pw.FixedColumnWidth(72),
              8: pw.FixedColumnWidth(76),
            },
            6,
          ),
          pw.SizedBox(height: 10),
        ]
      else
        table(
          [t('ledger.account'), t('ledger.debit'), t('ledger.credit')],
          [
            for (final r in tb.rows) [r.account.label(t.lang), a(r.debit), a(r.credit)],
            [t('ledger.total'), plainAmount(tb.debit), plainAmount(tb.credit)],
          ],
          const {0: pw.FlexColumnWidth(3), 1: pw.FlexColumnWidth(1.3), 2: pw.FlexColumnWidth(1.3)},
          1,
        ),
    ],
  ));
  return doc.save();
}
