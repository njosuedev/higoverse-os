import 'config.dart';
import 'format.dart';
import 'i18n.dart';
import 'session.dart';
import 'money_entry.dart';

// Car companies: the money received from car sales and booking fees, as rows
// of the Income screen (the website's lib/car-money.ts; change both). Nothing
// is stored twice: sale-service works them out from the sales, deposits, debt
// payments and refunds. A booking fee and the rest of the price are counted
// once each, on the day they were paid.

/// Only the owner of a car company sees the business's money.
bool seesCarMoney(Session s) => s.canUseLedger;

/// The rows of a period, shaped like incomes and marked 'automatic', newest
/// first. Throws when they can't all be read.
Future<List<Map<String, dynamic>>> loadCarMoney(Session s, T t, {required String from, required String to, String search = ''}) async {
  final res = await s.api.get('${Svc.sales}/ledger/received', query: {'from_date': from, 'to_date': to});
  final data = res is Map ? res['data'] : null;
  if (data is! Map || data['items'] is! List || (data['warnings'] as List? ?? const []).isNotEmpty) {
    throw const FormatException('Sales and booking fees could not be read.');
  }
  final find = search.trim().toLowerCase();
  return [
    for (final r in data['items'] as List)
      if (r is Map)
        if (_row(r, t) case final e when find.isEmpty || ['title', 'payer', 'reference', 'notes'].any((k) => '${e[k] ?? ''}'.toLowerCase().contains(find))) e
  ];
}

Map<String, dynamic> _row(Map r, T t) {
  final kind = r['kind'];
  final car = '${r['memo'] ?? ''}'.replaceFirst(RegExp(r'^(Deposit on|Refund:)\s*'), '');
  final used = numOf(r['deposits_used']), owed = numOf(r['owed']);
  return {
    'id': r['id'],
    'automatic': true,
    'source': kind == 'deposit' ? 'booking' : 'sale',
    'scope': 'rwanda',
    'title': kind == 'refund' ? '${t('income.car_refund')}: $car' : kind == 'payment' ? t('income.car_debt_paid') : car,
    'amount': numOf(r['amount']),
    'income_date': r['date'],
    'payment_method': r['method'],
    'payer': r['name'],
    'reference': r['num'],
    if (kind == 'sale' && (used > 0 || owed > 0))
      'notes': [
        '${t('income.car_price')} ${groupDigits(numOf(r['price']))}',
        if (used > 0) '${t('income.car_booked')} ${groupDigits(used)}',
        if (owed > 0) '${t('income.car_owed')} ${groupDigits(owed)}',
      ].join(' · '),
  };
}
