// The chart of accounts, as on the website (apps/web/lib/ledger.ts ACCOUNTS);
// codes match the services' routes/ledger.py.

class LedgerAccount {
  const LedgerAccount(this.code, this.type, this.names);

  /// bank, ar, liability, equity, income, cogs or expense.
  final String code, type;
  final Map<String, String> names;

  String label(String lang) => '$code · ${names[lang] ?? names['en']}';

  /// Debits raise assets and costs; credits raise the others.
  bool get debitNormal => const {'bank', 'ar', 'cogs', 'expense'}.contains(type);
}

const ledgerAccounts = <LedgerAccount>[
  LedgerAccount('1000', 'bank', {'en': 'Cash on Hand', 'rw': 'Amafaranga mu ntoki', 'fr': 'Caisse', 'sw': 'Fedha taslimu', 'zh': '库存现金'}),
  LedgerAccount('1010', 'bank', {'en': 'Bank Accounts', 'rw': 'Konti za banki', 'fr': 'Comptes bancaires', 'sw': 'Akaunti za benki', 'zh': '银行存款'}),
  LedgerAccount('1020', 'bank', {'en': 'MTN Mobile Money', 'rw': 'MTN Mobile Money', 'fr': 'MTN Mobile Money', 'sw': 'MTN Mobile Money', 'zh': 'MTN 移动钱包'}),
  LedgerAccount('1030', 'bank', {'en': 'Airtel Money', 'rw': 'Airtel Money', 'fr': 'Airtel Money', 'sw': 'Airtel Money', 'zh': 'Airtel 移动钱包'}),
  LedgerAccount('1100', 'ar', {'en': 'Accounts Receivable (A/R)', 'rw': 'Abatwishyuza (amadeni)', 'fr': 'Comptes clients', 'sw': 'Wadaiwa', 'zh': '应收账款'}),
  LedgerAccount('2000', 'liability', {'en': 'Customer Deposits (Vehicle Bookings)', 'rw': 'Avansi z\'abakiriya (imodoka zafashwe)', 'fr': 'Acomptes clients (réservations)', 'sw': 'Amana za wateja (magari)', 'zh': '客户订金（车辆预订）'}),
  LedgerAccount('2100', 'liability', {'en': 'Rental Security Deposits', 'rw': 'Kosiyo z\'ubukode', 'fr': 'Cautions de location', 'sw': 'Amana za kukodisha', 'zh': '租车押金'}),
  LedgerAccount('3000', 'equity', {'en': 'Opening Balance Equity', 'rw': 'Imari y\'itangiriro', 'fr': 'Capitaux d\'ouverture', 'sw': 'Mtaji wa salio la mwanzo', 'zh': '期初余额权益'}),
  LedgerAccount('4000', 'income', {'en': 'Vehicle Sales', 'rw': 'Imodoka zagurishijwe', 'fr': 'Ventes de véhicules', 'sw': 'Mauzo ya magari', 'zh': '车辆销售收入'}),
  LedgerAccount('4100', 'income', {'en': 'Rental Income', 'rw': 'Amafaranga y\'ubukode', 'fr': 'Revenus de location', 'sw': 'Mapato ya kukodisha', 'zh': '租赁收入'}),
  LedgerAccount('4200', 'income', {'en': 'Service Income', 'rw': 'Amafaranga ya serivisi', 'fr': 'Revenus de services', 'sw': 'Mapato ya huduma', 'zh': '服务收入'}),
  LedgerAccount('4300', 'income', {'en': 'Commission Income', 'rw': 'Komisiyo', 'fr': 'Commissions reçues', 'sw': 'Mapato ya kamisheni', 'zh': '佣金收入'}),
  LedgerAccount('4400', 'income', {'en': 'Transport Income', 'rw': 'Amafaranga y\'ubwikorezi', 'fr': 'Revenus de transport', 'sw': 'Mapato ya usafiri', 'zh': '运输收入'}),
  LedgerAccount('4500', 'income', {'en': 'Interest Income', 'rw': 'Inyungu ku mafaranga', 'fr': 'Intérêts reçus', 'sw': 'Mapato ya riba', 'zh': '利息收入'}),
  LedgerAccount('4800', 'income', {'en': 'Other Income', 'rw': 'Andi mafaranga yinjiye', 'fr': 'Autres revenus', 'sw': 'Mapato mengine', 'zh': '其他收入'}),
  LedgerAccount('5100', 'cogs', {'en': 'Vehicle Import Costs', 'rw': 'Ibyatanzwe ku gutumiza imodoka', 'fr': 'Coûts d\'importation des véhicules', 'sw': 'Gharama za kuagiza magari', 'zh': '车辆进口成本'}),
  LedgerAccount('6010', 'expense', {'en': 'Rent Expense', 'rw': 'Ubukode bw\'inzu', 'fr': 'Loyer', 'sw': 'Kodi ya pango', 'zh': '租金'}),
  LedgerAccount('6020', 'expense', {'en': 'Utilities', 'rw': 'Amazi, amashanyarazi, interineti', 'fr': 'Eau, électricité, internet', 'sw': 'Huduma (maji, umeme)', 'zh': '水电网费'}),
  LedgerAccount('6030', 'expense', {'en': 'Salaries & Wages', 'rw': 'Imishahara', 'fr': 'Salaires', 'sw': 'Mishahara', 'zh': '工资薪金'}),
  LedgerAccount('6040', 'expense', {'en': 'Office Supplies', 'rw': 'Ibikoresho', 'fr': 'Fournitures', 'sw': 'Vifaa vya ofisi', 'zh': '办公用品'}),
  LedgerAccount('6050', 'expense', {'en': 'Repairs & Maintenance', 'rw': 'Gusana no kwita ku bikoresho', 'fr': 'Entretien et réparations', 'sw': 'Matengenezo', 'zh': '维修保养'}),
  LedgerAccount('6060', 'expense', {'en': 'Advertising & Marketing', 'rw': 'Kwamamaza', 'fr': 'Publicité et marketing', 'sw': 'Matangazo', 'zh': '广告营销'}),
  LedgerAccount('6070', 'expense', {'en': 'Transport & Travel', 'rw': 'Ingendo n\'ubwikorezi', 'fr': 'Transport et déplacements', 'sw': 'Usafiri', 'zh': '交通差旅'}),
  LedgerAccount('6080', 'expense', {'en': 'Taxes & Licenses', 'rw': 'Imisoro n\'impushya', 'fr': 'Impôts et licences', 'sw': 'Kodi na leseni', 'zh': '税费及执照'}),
  LedgerAccount('6090', 'expense', {'en': 'Other Expenses', 'rw': 'Ibindi byasohotse', 'fr': 'Autres charges', 'sw': 'Matumizi mengine', 'zh': '其他费用'}),
];

final _byCode = {for (final a in ledgerAccounts) a.code: a};
LedgerAccount accountOf(String code) => _byCode[code] ?? LedgerAccount(code, 'expense', const {'en': 'Account'});
