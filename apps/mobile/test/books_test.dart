import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:higoverse_inventory_mobile/src/app_settings.dart';
import 'package:higoverse_inventory_mobile/src/forms.dart';
import 'package:higoverse_inventory_mobile/src/i18n.dart';
import 'package:higoverse_inventory_mobile/src/ledger.dart';
import 'package:higoverse_inventory_mobile/src/live/live.dart';
import 'package:higoverse_inventory_mobile/src/money_entry.dart';
import 'package:higoverse_inventory_mobile/src/refund.dart';
import 'package:higoverse_inventory_mobile/src/rental_agreement.dart';
import 'package:higoverse_inventory_mobile/src/screens/expenses_screen.dart';
import 'package:higoverse_inventory_mobile/src/screens/income_screen.dart';
import 'package:higoverse_inventory_mobile/src/screens/ledger_screen.dart';
import 'package:higoverse_inventory_mobile/src/screens/more_screen.dart';
import 'package:higoverse_inventory_mobile/src/sheets.dart';
import 'package:higoverse_inventory_mobile/src/screens/rentals_screen.dart';
import 'package:higoverse_inventory_mobile/src/session.dart';
import 'package:higoverse_inventory_mobile/src/theme.dart';

// Refunds, Income, Expenses, Rentals and the Ledger against a fake server:
// what they show, and exactly what they send.

String day([int daysAgo = 0]) {
  final n = DateTime.now();
  final d = DateTime(n.year, n.month, n.day - daysAgo);
  return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}

final incomes = [
  {
    'id': 'i1', 'title': 'Transport to Huye', 'source': 'transport', 'amount': 290000, 'income_date': '${day(1)}T00:00:00', 'payer': 'Aline',
    'payment_method': 'bank', 'scope': 'abroad', 'currency': 'USD', 'foreign_amount': 200, 'exchange_rate': 1450, 'has_proof': false,
  },
  {'id': 'i2', 'title': 'Car wash', 'source': 'services', 'amount': 15000, 'income_date': '${day(2)}T00:00:00', 'scope': 'rwanda', 'currency': 'RWF'},
];

final expenses = [
  {'id': 'e1', 'title': 'Office rent', 'category': 'rent', 'amount': 100000, 'expense_date': '${day(1)}T00:00:00', 'payment_method': 'bank',
   'direction': 'out', 'scope': 'rwanda', 'currency': 'RWF'},
  {'id': 'e2', 'title': 'Refund from supplier', 'category': 'other', 'amount': 40000, 'expense_date': '${day(1)}T00:00:00', 'payment_method': 'mtn',
   'direction': 'in', 'scope': 'rwanda', 'currency': 'RWF'},
];

Map<String, dynamic> rental([Map<String, dynamic> more = const {}]) => {
      'id': 'r1', 'rental_no': 'RENT-0001', 'customer_id': 'c1', 'customer': 'Jean Mugisha', 'customer_phone': '0781234567',
      'customer_id_no': '1199080012345678', 'customer_address': 'Musanze', 'product_id': 'p1', 'car_name': 'BYD Yuan Up', 'car_type': 'SUV',
      'plate_no': 'RAH123B', 'chassis_no': 'LL3123', 'start_date': day(10), 'end_date': day(2), 'agreement_date': day(10),
      'rent_amount': 500000, 'deposit': 100000, 'deposit_total': 150000, 'currency': 'RWF', 'notes': '', 'status': 'active', 'return_note': '',
      'extra_deposits': [
        {'id': 'd1', 'amount': 50000, 'method': 'mtn', 'date': day(5), 'reference': 'TX9'},
      ],
      ...more,
    };

Map<String, Object> line(String txn, String date, String account, num debit, num credit, {String type = 'sale'}) =>
    {'txn': txn, 'date': date, 'type': type, 'num': txn, 'name': 'Jean', 'memo': 'BYD', 'account': account, 'debit': debit, 'credit': credit, 'currency': 'RWF'};

/// Money from car sales (sale-service /ledger/received), none unless a test says so.
List<Map<String, Object?>> received = [];
List<String> receivedWarnings = [];
Map<String, Object?> got(String id, String kind, int daysAgo, String memo, num amount, [Map<String, Object?> more = const {}]) => {
      'id': id, 'kind': kind, 'date': day(daysAgo), 'name': 'Eric', 'memo': memo, 'num': '', 'method': 'airtel', 'amount': amount,
      'price': 0, 'deposits_used': 0, 'owed': 0, ...more};

/// What was sent to the server: "POST /path" and its body.
final sent = <(String, dynamic)>[];
final asked = <Uri>[];

Object answer(http.Request req) {
  final p = req.url.path;
  asked.add(req.url);
  if (req.method != 'GET') sent.add(('${req.method} ${p.replaceFirst('/svc', '')}', req.body.isEmpty ? null : jsonDecode(req.body)));
  if (p.endsWith('/incomes/summary')) {
    return {'data': {'total_income': 345000, 'count': 2, 'from_expenses': 40000, 'abroad': 290000, 'rwanda': 15000}};
  }
  if (p.endsWith('/incomes')) return {'data': {'items': incomes, 'total': 2, 'id': 'i3'}};
  if (p.endsWith('/expenses/summary')) return {'data': {'total_expenses': 7100000, 'count': 250, 'total_in': 40000}};
  if (p.endsWith('/expenses/expenses')) return {'data': {'items': expenses, 'total': 251, 'id': 'e3'}};
  if (p.endsWith('/agreement-template')) return {'data': null};
  if (p.endsWith('/rentals/busy')) return {'data': []};
  if (p.endsWith('/return')) return {'data': rental({'status': 'returned', 'deposit_returned': 120000, 'return_note': 'Scratch'})};
  if (p.endsWith('/rentals')) {
    return {'data': req.method == 'GET' ? [rental(), rental({'id': 'r2', 'customer': 'Aline Uwase', 'status': 'returned', 'deposit_returned': 100000})] : rental()};
  }
  if (p.endsWith('/suppliers/suppliers')) {
    return {'data': {'items': [{'id': 'c1', 'name': 'Jean Mugisha', 'phone': '0781234567', 'id_number': '1', 'address': 'Musanze'}]}};
  }
  if (p.endsWith('/products/products')) {
    return {'data': {'items': [{'id': 'p1', 'name': 'BYD Yuan Up', 'quantity': 1, 'attributes': '{"plate_no":"RAH123B","chassis_no":"LL3123"}'}], 'total': 1}};
  }
  if (p.endsWith('/sales/ledger/received')) {
    return {'data': {'warnings': receivedWarnings, 'items': received}};
  }
  if (p.endsWith('/sales/ledger/lines')) {
    return {'data': {'warnings': [], 'lines': [
      line('S1', '2020-05-01', '1000', 1000000, 0), line('S1', '2020-05-01', '4000', 0, 1000000),
      line('S2', day(), '1000', 200000, 0), line('S2', day(), '1100', 300000, 0), line('S2', day(), '4000', 0, 500000),
    ]}};
  }
  if (p.endsWith('/expenses/ledger/lines')) {
    return {'data': {'lines': [line('E1', day(), '6010', 100000, 0, type: 'expense'), line('E1', day(), '1000', 0, 100000, type: 'expense')]}};
  }
  if (p.endsWith('/refund')) {
    if (req.method == 'POST') return {'data': {'money_back': 2000, 'restocked': true}};
    final q = int.parse(req.url.queryParameters['quantity'] ?? '3');
    return {'data': {'quantity': q, 'left': 3, 'total': q * 1000, 'money_back': q * 1000, 'off_debt': 0, 'debt_unknown': false}};
  }
  return {'data': {}};
}

/// A live connection whose events the test sends itself.
class FakeLive extends Live {
  FakeLive() : super(sessionOf());
  final sender = StreamController<LiveEvent>.broadcast();
  @override
  Stream<LiveEvent> get events => sender.stream;
}

Session sessionOf({String layout = 'car', String role = 'owner'}) => Session(
    client: MockClient((req) async => http.Response(jsonEncode(answer(req)), 200, headers: {'content-type': 'application/json'})))
  ..accessToken = 't'
  ..user = User(id: 'u', name: 'Kalisa', email: 'k@duka.rw', role: role)
  ..shop = Shop(id: 's', name: 'Kalisa Motors', layout: layout, phone: '+250788123456', tin: '123456789', address: 'KK 15 Ave|Lat:-1.9|Lng:30.1');

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 120));
  }
}

Future<void> open(WidgetTester tester, Widget screen, {Session? session, double width = 1080, String lang = 'en', ThemeData? theme}) async {
  sent.clear();
  asked.clear();
  tester.view.physicalSize = Size(width, 2340);
  tester.view.devicePixelRatio = 2.625;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(AppSettingsScope(
    key: UniqueKey(),
    settings: AppSettings(),
    child: SessionScope(
      session: session ?? sessionOf(),
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: theme ?? buildTheme(Brightness.light),
        builder: (context, c) => LangScope(lang: lang, child: c!),
        home: screen,
      ),
    ),
  ));
  await settle(tester);
}

Map<String, dynamic> saleOf(num qty, [Map<String, dynamic> more = const {}]) =>
    {'id': 's1', 'product_name': 'Sugar 1kg', 'quantity': qty, 'total_amount': qty * 1000, 'payment_method': 'cash', ...more};

void main() {
  const t = T('en');

  test('refund: what is left, the badge and who may', () {
    expect(leftToRefund(saleOf(3)), 3);
    expect(leftToRefund(saleOf(3, {'refunded_quantity': 1})), 2);
    expect(leftToRefund(saleOf(-1, {'refund_of': 's0'})), 0);
    expect(refundBadge(t, saleOf(3)), isNull);
    expect(refundBadge(t, saleOf(3, {'refunded_quantity': 3})), isNot(refundBadge(t, saleOf(3, {'refunded_quantity': 1}))));
    expect(touchedByRefund(saleOf(3, {'refunded_quantity': 1})), isTrue);
    expect([for (final r in ['owner', 'manager', 'cashier']) mayRefund(sessionOf(role: r))], [true, true, false]);
  });

  testWidgets('refund: part of a sale, with what the server says goes back', (tester) async {
    var done = false;
    await open(
        tester,
        Scaffold(
            body: Builder(builder: (c) => TextButton(onPressed: () async => done = await refundSale(c, saleOf(3)), child: const Text('go')))),
        session: sessionOf(layout: 'retail'));
    await tester.tap(find.text('go'));
    await settle(tester);
    expect(find.text('3,000 RWF'), findsOneWidget);
    await tester.tap(find.byTooltip('-1'));
    await settle(tester);
    expect(find.text('2,000 RWF'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, t('refund.action')));
    await settle(tester);
    expect(done, isTrue);
    expect(sent.single.$1, endsWith('/sales/s1/refund'));
    expect(sent.single.$2, {'quantity': 2, 'reason': 'returned', 'payment_method': 'cash'});
  });

  test('money: typed with thousands and decimals, sent in francs with its rate', () {
    TextEditingValue type(String x, int d) =>
        GroupedDecimal(d).formatEditUpdate(TextEditingValue.empty, TextEditingValue(text: x));
    expect(type('1200.505', 2).text, '1,200.50');
    expect(type('1,2000', 2).text, '12,000');
    expect(type('.5', 2).text, '0.5');
    expect(plainAmount(1234.5), '1,234.5');
    expect(plainAmount(-1000), '-1,000');
    expect(plainAmount(10.05), '10.05');

    final m = MoneyEntry()..amount.text = '1,200.5';
    expect(m.payload(), {'amount': 1200.5, 'currency': 'RWF', 'foreign_amount': null, 'exchange_rate': null});
    m.pick('USD');
    m.rate.text = '1,450';
    expect(m.payload(), {'amount': 1740725, 'currency': 'USD', 'foreign_amount': 1200.5, 'exchange_rate': 1450});
    // A saved record opens as it was paid, and goes back unchanged.
    final again = MoneyEntry(incomes[0]);
    expect(again.payload(), {'amount': 290000, 'currency': 'USD', 'foreign_amount': 200, 'exchange_rate': 1450});
  });

  testWidgets('income: totals, list, and one recorded in dollars', (tester) async {
    await open(tester, const IncomeScreen());
    expect(find.text('345,000 RWF'), findsOneWidget);
    expect(find.text('USD 200'), findsOneWidget);
    expect(find.textContaining('40,000 RWF'), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Abroad'));
    await settle(tester);
    expect(asked.where((u) => u.path.endsWith('/incomes')).last.queryParameters['scope'], 'abroad');
    expect(find.text('290,000 RWF'), findsWidgets);

    await open(tester, const IncomeFormScreen());
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pump();
    expect(sent, isEmpty); // nothing without what it is for and an amount
    await tester.enterText(find.byType(TextFormField).at(0), 'Commission');
    await tester.enterText(find.byType(TextFormField).at(1), '100');
    await tester.tap(find.widgetWithText(ChoiceChip, 'USD'));
    await tester.pump();
    await tester.enterText(find.byType(TextFormField).at(2), '1400');
    await tester.pump();
    expect(find.text('= 140,000 RWF'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await settle(tester);
    expect(sent.single.$1, 'POST /expenses/incomes');
    expect(sent.single.$2, containsPair('amount', 140000));
    expect(sent.single.$2, containsPair('foreign_amount', 100));
    expect(sent.single.$2, containsPair('income_date', '${day()}T00:00:00'));
  });

  testWidgets('income: a car company\'s owner sees sales and booking fees, read only', (tester) async {
    addTearDown(() {
      received = [];
      receivedWarnings = [];
    });
    received = [
      got('sale:1', 'sale', 0, 'BYD Yuan', 18000000, {'price': 25000000, 'deposits_used': 2000000, 'owed': 5000000}),
      got('cardep:1', 'deposit', 3, 'Deposit on BYD Yuan RAB 1', 2000000),
      got('refund:2', 'refund', 1, 'Refund: Vitz', -500000),
    ];
    await open(tester, const IncomeScreen());
    expect(find.textContaining('19,845,000'), findsOneWidget); // 345,000 recorded + 19,500,000
    expect(find.textContaining('5 records'), findsOneWidget);
    expect(find.text('BYD Yuan RAB 1'), findsOneWidget);
    expect(find.text('Refund: Vitz'), findsOneWidget);
    await tester.tap(find.text('BYD Yuan'));
    await tester.pumpAndSettle();
    expect(find.text('Price 25,000,000 · booking fees 2,000,000 · still owed 5,000,000'), findsOneWidget);
    expect(find.text('Airtel'), findsOneWidget);
    expect(find.text('Edit'), findsNothing);
    expect(find.text('Delete'), findsNothing);

    // Part of it can't be read: the screen says so and counts none of it.
    receivedWarnings = ['vehicles_unreachable'];
    await open(tester, const IncomeScreen());
    expect(find.textContaining('could not be loaded'), findsOneWidget);
    expect(find.text('BYD Yuan'), findsNothing);
    receivedWarnings = [];

    for (final s in [sessionOf(role: 'manager'), sessionOf(layout: 'retail')]) {
      await open(tester, const IncomeScreen(), session: s);
      expect(find.text('BYD Yuan'), findsNothing);
      expect(asked.where((u) => u.path.endsWith('/received')), isEmpty);
    }
  });

  testWidgets('income: a sale recorded elsewhere appears by itself', (tester) async {
    addTearDown(() => received = []);
    final live = FakeLive();
    await open(tester, LiveScope(live: live, child: const IncomeScreen()));
    expect(find.text('BYD Yuan'), findsNothing);
    received = [got('sale:1', 'sale', 0, 'BYD Yuan', 18000000)];

    asked.clear();
    live.sender.add(LiveEvent('changed', data: {'area': 'supplier'})); // nothing to do with income
    await tester.pump(const Duration(seconds: 1));
    expect(asked, isEmpty);

    for (var i = 0; i < 3; i++) {
      live.sender.add(LiveEvent('changed', data: {'area': 'sale'}));
    }
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 700));
    await settle(tester);
    expect(find.text('BYD Yuan'), findsOneWidget);
    expect(find.textContaining('18,345,000'), findsOneWidget);
    expect(asked.where((u) => u.path.endsWith('/received')).length, 1); // one reload for all three
  });

  testWidgets('income entered by mistake moves to expenses, with a reason', (tester) async {
    await open(tester, const IncomeScreen());
    await tester.tap(find.text('Car wash'));
    await settle(tester);
    await tester.tap(find.text(t('move.to_expenses')));
    await settle(tester);
    await tester.tap(find.widgetWithText(FilledButton, t('move.to_expenses')));
    await tester.pump();
    expect(sent, isEmpty);
    await tester.enterText(find.byType(TextFormField), 'It was money spent');
    final mtn = find.descendant(of: find.byType(AlertDialog), matching: find.widgetWithText(ChoiceChip, 'MTN'));
    await tester.ensureVisible(mtn);
    await settle(tester);
    await tester.tap(mtn);
    await tester.pump();
    await tester.tap(find.widgetWithText(FilledButton, t('move.to_expenses')));
    await settle(tester);
    expect(sent.single.$1, 'POST /expenses/incomes/i2/to-expense');
    expect(sent.single.$2, {'reason': 'It was money spent', 'category': 'other', 'payment_method': 'mtn'});
  });

  testWidgets('expenses: the total is the server\'s, not the page\'s, without money received', (tester) async {
    await open(tester, const ExpensesScreen());
    expect(find.text('7,100,000 RWF'), findsOneWidget);
    expect(find.textContaining('250 expenses'), findsOneWidget);
    expect(find.textContaining('Received: 40,000 RWF'), findsOneWidget);
    await tester.tap(find.text('Show more'));
    await settle(tester);
    expect(asked.where((u) => u.path.endsWith('/expenses/expenses')).last.queryParameters['limit'], '200');
  });

  testWidgets('expense: editing keeps what was recorded', (tester) async {
    await open(tester, ExpenseFormScreen(expense: expenses[0]));
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await settle(tester);
    expect(sent.single.$1, 'PUT /expenses/expenses/e1');
    expect(sent.single.$2, allOf(containsPair('amount', 100000), containsPair('scope', 'rwanda'), containsPair('category', 'rent')));
  });

  testWidgets('rentals: late ones stand out; the car comes back', (tester) async {
    await open(tester, const RentalsScreen());
    expect(find.text('Jean Mugisha'), findsOneWidget);
    expect(find.text('Overdue'), findsOneWidget);
    expect(find.text('Aline Uwase'), findsNothing);
    await tester.tap(find.text('Jean Mugisha'));
    await settle(tester);
    expect(find.text('150,000 RWF'), findsOneWidget);
    await tester.scrollUntilVisible(find.text(t('rental.mark_returned')), 200, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text(t('rental.mark_returned')));
    await settle(tester);
    // More than the deposit is refused before it is sent.
    await tester.enterText(find.byType(TextFormField).first, '200000');
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pump();
    expect(sent, isEmpty);
    await tester.enterText(find.byType(TextFormField).first, '120000');
    await tester.enterText(find.byType(TextFormField).last, 'Scratch');
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await settle(tester);
    expect(sent.single.$1, 'POST /sales/rentals/r1/return');
    expect(sent.single.$2, {'deposit_returned': 120000, 'return_note': 'Scratch'});
    expect(find.text('Returned'), findsOneWidget);
    expect(find.text(t('rental.cancel')), findsNothing); // closed: nothing more to do with it
  });

  testWidgets('rental: needs a renter and an end date; editing sends the same facts', (tester) async {
    await open(tester, const RentalFormScreen());
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pump();
    expect(find.text(t('rental.err_renter')), findsOneWidget);
    expect(sent, isEmpty);
    await open(tester, RentalFormScreen(rental: rental()));
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await settle(tester);
    expect(sent.single.$1, 'PUT /sales/rentals/r1');
    expect(sent.single.$2, {
      'customer_id': 'c1', 'product_id': 'p1', 'start_date': day(10), 'end_date': day(2), 'agreement_date': day(10),
      'rent_amount': 500000, 'deposit': 100000, 'currency': 'RWF', 'notes': '',
    });
  });

  test('rental agreement: every blank filled, the company\'s own wording first', () async {
    final s = sessionOf();
    for (final (lang, _) in agreementLangs) {
      final tpl = agreementWording(lang, null), values = agreementValues(rental(), s.shop, lang);
      final text = [tpl['intro'], for (final a in tpl['articles'] as List) ...[(a as Map)['title'], a['body']], tpl['closing']].join('\n');
      final filled = fillSegs(text, values).map((x) => x.text).join();
      expect(filled, isNot(contains('{')));
      expect(filled, contains('RAH123B'));
      expect(filled, contains('150,000'));
      expect(filled, contains('KK 15 Ave'));
      expect(filled, isNot(contains('Lat:')));
      expect(String.fromCharCodes((await rentalAgreementPdf(rental({'doc_code': 'HGV1.L.x'}), s, lang)).take(4)), '%PDF');
    }
    expect(agreementValues(rental({'plate_no': ''}), s.shop, 'en')['plate']!.text, startsWith('____'));
    expect(agreementWording('en', {'en': {'title': 'OURS', 'articles': []}})['title'], 'OURS');
    expect(agreementWording('rw', {'en': {'title': 'OURS'}})['title'], isNot('OURS'));
    expect(rentalDays('2026-12-01', '2026-12-31'), 30);
    expect(rentalDays('2026-12-01', '2026-12-01'), 1);
  });

  test('ledger: beginning balance, running balance, and books that balance', () {
    final lines = [
      for (final l in [
        line('A', '2026-11-30', '1000', 1000, 0), line('A', '2026-11-30', '4000', 0, 1000),
        line('B', '2026-12-02', '1000', 200, 0), line('B', '2026-12-02', '1100', 300, 0), line('B', '2026-12-02', '4000', 0, 500),
        line('C', '2026-12-05', '6010', 150, 0), line('C', '2026-12-05', '1000', 0, 150),
        line('D', '2027-01-01', '1000', 9, 0), line('D', '2027-01-01', '4000', 0, 9),
      ]) LedgerLine(l)
    ];
    final gl = generalLedger(lines, '2026-12-01', '2026-12-31');
    final cash = gl.first;
    expect((cash.account.code, cash.opening, cash.debit, cash.credit, cash.closing), ('1000', 1000, 200, 150, 1050));
    expect(cash.rows.map((r) => r.balance), [1200, 1050]);
    expect(cash.rows.map((r) => r.split?.code), [null, '6010']);
    final sales = gl.firstWhere((g) => g.account.code == '4000');
    expect((sales.opening, sales.closing), (1000, 1500)); // credits raise income
    final tb = trialBalance(lines, '2026-12-31');
    expect((tb.debit, tb.credit), (1500, 1500));
  });

  testWidgets('ledger: for the owner of a car company only', (tester) async {
    await open(tester, const LedgerScreen());
    expect(find.text('1000 · Cash on Hand'), findsOneWidget);
    expect(find.text('1,100,000'), findsWidgets);
    await tester.tap(find.text('1000 · Cash on Hand'));
    await tester.pumpAndSettle();
    expect(find.text('Beginning Balance'), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Trial Balance'));
    await tester.pump();
    expect(find.text('1,500,000'), findsWidgets);
    expect(find.text(t('ledger.balanced')), findsOneWidget);
    for (final s in [sessionOf(role: 'manager'), sessionOf(layout: 'retail')]) {
      await open(tester, const LedgerScreen(), session: s);
      expect(find.text(t('ledger.no_access_short')), findsOneWidget);
      expect(asked, isEmpty);
    }
  });

  testWidgets('a recorded sale can be refunded, not edited', (tester) async {
    await open(tester, Scaffold(body: Builder(builder: (c) => TextButton(onPressed: () => showSaleSheet(c, saleOf(3)), child: const Text('go')))),
        session: sessionOf(layout: 'retail'));
    await tester.tap(find.text('go'));
    await tester.pumpAndSettle();
    expect(find.text('Refund sale'), findsOneWidget);
    expect(find.text('Receipt'), findsOneWidget);
    expect(find.text('Edit'), findsNothing);
  });

  testWidgets('menu: each role sees only its own sections', (tester) async {
    PackageInfo.setMockInitialValues(appName: 'Higoverse', packageName: 'com.higoverse', version: '1.0.0', buildNumber: '1', buildSignature: '');
    for (final (layout, role, shown) in [
      ('car', 'owner', ['Income', 'Rentals', 'General Ledger']),
      ('car', 'manager', ['Income', 'Rentals']),
      ('car', 'accountant', ['Income']),
      ('car', 'cashier', ['Rentals']),
      ('retail', 'owner', ['Income']),
      ('retail', 'cashier', <String>[]),
    ]) {
      await open(tester, const MoreScreen(), session: sessionOf(layout: layout, role: role));
      tester.view.physicalSize = const Size(1080, 12000);
      await tester.pump();
      for (final x in ['Income', 'Rentals', 'General Ledger']) {
        expect(find.text(x), shown.contains(x) ? findsOneWidget : findsNothing, reason: '$layout $role $x');
      }
    }
  });

  test('ledger: both reports as PDF', () async {
    final s = sessionOf();
    final lines = [for (final l in [line('A', day(), '1000', 10.5, 0), line('A', day(), '4000', 0, 10.5)]) LedgerLine(l)];
    for (final sections in [generalLedger(lines, day(3), day()), null]) {
      final b = await ledgerPdf(s, t, from: day(3), to: day(), sections: sections, lines: lines);
      expect(String.fromCharCodes(b.take(4)), '%PDF');
    }
  });

  testWidgets('a small phone: nothing overflows, in any language', (tester) async {
    addTearDown(() => received = []);
    received = [got('sale:1', 'sale', 0, 'BYD Yuan', 18000000, {'price': 25000000, 'deposits_used': 2000000, 'owed': 5000000})];
    for (final lang in supportedLangs) {
      for (final screen in [
        const IncomeScreen(), const IncomeFormScreen(), IncomeFormScreen(income: incomes[0]), const ExpensesScreen(), const ExpenseFormScreen(),
        const RentalsScreen(), RentalScreen(rental: rental()), RentalFormScreen(rental: rental()), const LedgerScreen(),
      ]) {
        await open(tester, screen, width: 840, lang: lang);
        expect(tester.takeException(), isNull, reason: '$lang ${screen.runtimeType}');
      }
      await tester.tap(find.byType(ExpansionTile).first);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: '$lang ledger account');
      await tester.tap(find.byType(ChoiceChip).last);
      await tester.pump();
      expect(tester.takeException(), isNull, reason: '$lang trial balance');
    }
  });
}
