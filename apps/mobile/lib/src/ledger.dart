import 'config.dart';
import 'ledger_accounts.dart';
import 'money_entry.dart';
import 'session.dart';

// A car company's General Ledger and Trial Balance, worked out exactly as on
// the website (apps/web/lib/ledger.ts) from the postings of sale-service and
// expense-service (GET /ledger/lines).

class LedgerLine {
  LedgerLine(Map m)
      : txn = '${m['txn'] ?? ''}',
        date = '${m['date'] ?? ''}',
        type = '${m['type'] ?? ''}',
        no = '${m['num'] ?? ''}',
        name = '${m['name'] ?? ''}',
        memo = '${m['memo'] ?? ''}',
        account = '${m['account'] ?? ''}',
        currency = '${m['currency'] ?? ''}',
        debit = numOf(m['debit']),
        credit = numOf(m['credit']);
  final String txn, date, type, no, name, memo, account, currency;
  final num debit, credit;
}

/// One transaction in an account: the other account ([split]; null when
/// there are several) and the balance after it.
typedef LedgerRow = ({LedgerLine line, LedgerAccount? split, num balance});

class LedgerSection {
  LedgerSection(this.account);
  final LedgerAccount account;
  num opening = 0, debit = 0, credit = 0, closing = 0;
  final rows = <LedgerRow>[];
}

num _r2(num n) => (n * 100).round() / 100;

/// Each account from [from] to [to]: its beginning balance, its
/// transactions with a running balance, and its total.
List<LedgerSection> generalLedger(List<LedgerLine> lines, String from, String to) {
  final inTxn = <String, Set<String>>{};
  for (final l in lines) {
    (inTxn[l.txn] ??= {}).add(l.account);
  }
  final out = <String, LedgerSection>{};
  for (final l in lines) {
    if (l.date.compareTo(to) > 0) continue;
    final g = out[l.account] ??= LedgerSection(accountOf(l.account));
    final net = l.debit - l.credit;
    g.closing = _r2(g.closing + (g.account.debitNormal ? net : -net));
    if (l.date.compareTo(from) < 0) {
      g.opening = g.closing;
      continue;
    }
    g.debit = _r2(g.debit + l.debit);
    g.credit = _r2(g.credit + l.credit);
    final others = inTxn[l.txn]!.where((a) => a != l.account).toList();
    g.rows.add((line: l, split: others.length == 1 ? accountOf(others.first) : null, balance: g.closing));
  }
  return out.values.where((g) => g.rows.isNotEmpty || g.opening != 0).toList()
    ..sort((a, b) => a.account.code.compareTo(b.account.code));
}

typedef TrialRow = ({LedgerAccount account, num debit, num credit});

/// Every account's balance as of [to], in its debit or credit column.
({List<TrialRow> rows, num debit, num credit}) trialBalance(List<LedgerLine> lines, String to) {
  final net = <String, num>{};
  for (final l in lines) {
    if (l.date.compareTo(to) <= 0) net[l.account] = _r2((net[l.account] ?? 0) + l.debit - l.credit);
  }
  final rows = <TrialRow>[
    for (final e in net.entries)
      if (e.value != 0) (account: accountOf(e.key), debit: e.value > 0 ? e.value : 0, credit: e.value < 0 ? -e.value : 0),
  ]..sort((a, b) => a.account.code.compareTo(b.account.code));
  return (
    rows: rows,
    debit: _r2(rows.fold<num>(0, (a, r) => a + r.debit)),
    credit: _r2(rows.fold<num>(0, (a, r) => a + r.credit)),
  );
}

/// Every posting up to [to] (all history, for the beginning balances).
Future<({List<LedgerLine> lines, bool vehiclesMissing})> loadLedger(Session s, String to) async {
  // Both or nothing: half the postings would show books that don't balance.
  final answers = await Future.wait([
    for (final svc in [Svc.sales, Svc.expenses]) s.api.get('$svc/ledger/lines', query: {'to': to}),
  ]);
  final data = [for (final a in answers) (a as Map)['data'] as Map? ?? const {}];
  final lines = [
    for (final d in data)
      for (final l in d['lines'] as List? ?? const [])
        if (l is Map) LedgerLine(l)
  ]..sort((a, b) => a.date != b.date ? a.date.compareTo(b.date) : a.txn.compareTo(b.txn));
  return (
    lines: lines,
    vehiclesMissing: data.any((d) => (d['warnings'] as List? ?? const []).contains('vehicles_unreachable')),
  );
}
