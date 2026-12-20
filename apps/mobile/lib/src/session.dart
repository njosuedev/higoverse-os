import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

import 'api.dart';
import 'config.dart';
import 'activity_log.dart';

class User {
  User({required this.id, required this.name, required this.email, required this.role, this.shopId});

  factory User.fromJson(Map<String, dynamic> j) => User(
        id: '${j['id'] ?? ''}',
        name: '${j['name'] ?? ''}',
        email: '${j['email'] ?? ''}',
        role: '${j['role'] ?? ''}',
        shopId: j['shop_id']?.toString(),
      );

  final String id, name, email, role;
  final String? shopId;

  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'email': email, 'role': role, 'shop_id': shopId};
}

class Shop {
  Shop({required this.id, required this.name, required this.layout, this.logoUrl, this.phone = '', this.email = '', this.address = '', String tin = ''})
      // Older shops kept their TIN in the address text ("TIN:123456789|…").
      : tin = tin.isNotEmpty ? tin : (RegExp(r'^TIN:(\d{9})').firstMatch(address)?.group(1) ?? '');

  factory Shop.fromJson(Map<String, dynamic> j) => Shop(
        id: '${j['id'] ?? ''}',
        name: '${j['name'] ?? ''}',
        layout: '${j['layout'] ?? 'retail'}',
        logoUrl: (j['logo_url'] as String?)?.trim().isNotEmpty == true ? j['logo_url'] as String : null,
        phone: '${j['phone'] ?? ''}'.trim(),
        email: '${j['email'] ?? ''}'.trim(),
        address: '${j['address'] ?? ''}'.trim(),
        tin: '${j['tin'] ?? ''}'.trim(),
      );

  final String id, name, layout;

  /// The business logo: an https URL or a data: URL (set on the website).
  final String? logoUrl;

  /// Contact details (on proforma invoices).
  final String phone, email, address;

  /// RRA TIN, 9 digits (on proforma invoices); empty when not recorded.
  final String tin;
}

/// The signed-in account: tokens, user, shop and shop settings.
/// Same rules as the website — see apps/web/lib/session.ts and permissions.ts.
class Session extends ChangeNotifier implements TokenSource {
  Session({FlutterSecureStorage? storage, http.Client? client})
      : _store = storage ?? const FlutterSecureStorage(),
        _client = client;

  final FlutterSecureStorage _store;
  final http.Client? _client;
  late final Api api = Api(this, client: _client);

  /// Bumped when the app comes back to the foreground: screens reload their data.
  final refreshTick = ValueNotifier<int>(0);

  @override
  String? accessToken;
  String? _refreshToken;
  User? user;
  Shop? shop;
  String currency = 'RWF';
  int lowStock = 10;

  /// Tax rate (%) from the website's settings, for proforma invoices.
  num taxRate = 0;

  /// The company's bank account (website Settings → Bank account), printed
  /// on proformas; car companies can't make one without it.
  String bankName = '', bankAccount = '', bankHolder = '';

  /// Every account (Settings → Bank accounts): {id, bank_name, bank_account,
  /// bank_holder, is_default}. A proforma ticks which ones to print.
  List<Map<String, dynamic>> bankAccounts = const [];

  /// Car companies: the car names a vehicle's name is picked from
  /// (website Settings → Car names, managed by the owner).
  List<String> carNames = const [];
  List<String> carColors = const [];
  bool get hasBank => bankAccounts.isNotEmpty || (bankName.isNotEmpty && bankAccount.isNotEmpty && bankHolder.isNotEmpty);

  /// Language saved on the account (website settings); used until a language
  /// is picked on this phone.
  String? accountLanguage;

  bool get signedIn => accessToken != null && user != null;
  bool get isCar => shop?.layout == 'car';

  /// Product photos: car companies only for now. The server hides and ignores
  /// everyone else's (SHOP_PHOTOS in product-service).
  bool get showsPhotos => isCar;

  /// The business's layout from the last time the app was open, kept on the
  /// phone so the starting skeleton can be drawn before the shop loads.
  String? _savedLayout;

  /// Car company or shop as best known right now: the loaded shop, else the
  /// one remembered on this phone (car until either is known).
  bool get looksCar => shop != null ? isCar : (_savedLayout ?? 'car') == 'car';

  /// Car companies keep money figures from their staff; owners and admins
  /// (and every other kind of business) see them. Mirrors hides_financials().
  /// Until the shop is known (it failed to load), staff see none.
  bool get canSeeFinancials => const {'owner', 'admin'}.contains(user?.role) || (shop != null && !isCar);

  /// Profit and margins: never at car companies. Mirrors useShowsProfit().
  bool get showsProfit => canSeeFinancials && !isCar;

  /// Who keeps the expense book (view, add, edit, delete): the owner, the
  /// manager and the accountant (expense-service's EXPENSE_ROLES).
  bool get canUseExpenses => const {'owner', 'admin', 'manager', 'accountant'}.contains(user?.role);

  /// A car company's General Ledger: its owner and admins (require_ledger
  /// in sale-service and expense-service).
  bool get canUseLedger => isCar && const {'owner', 'admin'}.contains(user?.role);

  /// Car rentals: whoever works with the cars; the accountant only keeps the books.
  bool get canUseRentals => isCar && user?.role != 'accountant';

  static const _kAccess = 'hgv_access', _kRefresh = 'hgv_refresh', _kUser = 'hgv_user', _kLayout = 'hgv_layout';

  /// Picks up a session saved on this phone. Returns false when there is none
  /// or it can no longer be renewed.
  Future<bool> restore() async {
    try {
      accessToken = await _store.read(key: _kAccess);
      _refreshToken = await _store.read(key: _kRefresh);
      final u = await _store.read(key: _kUser);
      user = u == null ? null : User.fromJson(jsonDecode(u) as Map<String, dynamic>);
      _savedLayout = await _store.read(key: _kLayout);
    } catch (_) {
      await _clear();
      return false;
    }
    if (!signedIn) return false;
    // The starting skeleton takes the remembered layout while the shop loads.
    if (_savedLayout != null) notifyListeners();
    try {
      await loadAccount();
      return signedIn;
    } catch (_) {
      return signedIn;
    }
  }

  Future<void> login(String email, String password) async {
    final res = await http
        .post(Uri.parse('$apiBase${Svc.auth}/api/v1/auth/login'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'email': email.trim(), 'password': password}))
        .timeout(const Duration(seconds: 20))
        .catchError((_) => throw ApiException(0, 'No connection to Higoverse. Check your internet and try again.', key: 'err.network'));
    final data = Api.decode(res) as Map<String, dynamic>;
    // A new session starts clean: nothing from a previous account remains.
    await _clear();
    await _save(data);
    await loadAccount();
    notifyListeners();
  }

  /// Shop (for its layout) and shop settings (currency, low-stock level, language).
  Future<void> loadAccount() async {
    // A dropped connection gets one more try: without the shop the app
    // can't tell a car company from a shop (layout, who sees money).
    Future<dynamic> fetch(String path) async {
      for (var attempt = 0;; attempt++) {
        try {
          return await api.get(path);
        } catch (e) {
          // Not after a timeout: opening the app waits on this.
          if (attempt > 0 || e is! ApiException || e.key != 'err.network') return null;
          await Future<void>.delayed(const Duration(seconds: 1));
        }
      }
    }

    final results = await Future.wait([fetch('${Svc.auth}/api/v1/shop'), fetch('${Svc.settings}/settings')]);
    final s = results[0];
    if (s is Map && s['data'] is Map) {
      shop = Shop.fromJson(Map<String, dynamic>.from(s['data'] as Map));
      if (shop!.layout != _savedLayout) {
        _savedLayout = shop!.layout;
        try {
          await _store.write(key: _kLayout, value: _savedLayout);
        } catch (_) {}
      }
    }
    final st = results[1];
    if (st is Map && st['data'] is Map) {
      final d = st['data'] as Map;
      currency = (d['currency'] as String?)?.trim().isNotEmpty == true ? d['currency'] as String : 'RWF';
      lowStock = int.tryParse('${d['low_stock_threshold']}') ?? 10;
      taxRate = num.tryParse('${d['tax_rate']}') ?? 0;
      bankName = '${d['bank_name'] ?? ''}'.trim();
      bankAccount = '${d['bank_account'] ?? ''}'.trim();
      bankHolder = '${d['bank_holder'] ?? ''}'.trim();
      bankAccounts = (d['bank_accounts'] as List? ?? const []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      carNames = (d['car_names'] as List? ?? const []).whereType<String>().toList();
      carColors = (d['car_colors'] as List? ?? const []).whereType<String>().toList();
      accountLanguage = d['language'] as String?;
    }
    notifyListeners();
  }

  Completer<Renewal>? _refreshing;

  /// Bumped on sign-out and sign-in: a renewal answered after either belongs
  /// to the old session and must not bring its tokens back.
  int _generation = 0;

  /// Renews the access token with the rotating refresh token. Concurrent
  /// callers share one renewal. Only the server refusing the refresh token
  /// ends the session — being offline or a server restart never signs out.
  @override
  Future<Renewal> refresh() {
    if (_refreshing != null) return _refreshing!.future;
    final c = _refreshing = Completer<Renewal>();
    final generation = _generation;
    () async {
      try {
        final rt = _refreshToken;
        if (rt == null) return c.complete(Renewal.rejected);
        final res = await http
            .post(Uri.parse('$apiBase${Svc.auth}/api/v1/auth/refresh'),
                headers: {'Content-Type': 'application/json'}, body: jsonEncode({'refresh_token': rt}))
            .timeout(const Duration(seconds: 20));
        // Signed out (or into another account) meanwhile: drop the answer.
        // Not `rejected`, which would end the session that is open now.
        if (generation != _generation) return c.complete(Renewal.unavailable);
        if (res.statusCode == 401 || res.statusCode == 403) return c.complete(Renewal.rejected);
        if (res.statusCode != 200) return c.complete(Renewal.unavailable);
        await _save(Api.decode(res) as Map<String, dynamic>);
        c.complete(Renewal.renewed);
      } catch (_) {
        c.complete(Renewal.unavailable);
      } finally {
        if (identical(_refreshing, c)) _refreshing = null;
      }
    }();
    return c.future;
  }

  /// Takes up a new session the server handed out (after a password change,
  /// which signs out every other device).
  Future<void> adopt(Map<String, dynamic> data) async {
    if (data['access_token'] is! String) return;
    await _save(data);
    notifyListeners();
  }

  /// The roles that keep the payroll and attendance (expense-service's
  /// PAYROLL_ROLES).
  bool get canUsePayroll => const {'owner', 'admin', 'manager', 'accountant'}.contains(user?.role);

  /// Who may change the business's bank accounts (settings-service's BANK_EDITORS).
  bool get canEditBank => const {'owner', 'admin'}.contains(user?.role);

  @override
  Future<void> expire() async {
    await _clear();
    notifyListeners();
  }

  /// Signs out: revokes the refresh token (best effort) and removes this
  /// account's data from the phone.
  Future<void> logout() async {
    await ActivityLog.instance.stop(); // what is waiting goes before the session ends
    final rt = _refreshToken;
    if (rt != null) {
      unawaited(http
          .post(Uri.parse('$apiBase${Svc.auth}/api/v1/auth/logout'),
              headers: {'Content-Type': 'application/json'}, body: jsonEncode({'refresh_token': rt}))
          .timeout(const Duration(seconds: 10))
          .then((_) {}, onError: (_) {}));
    }
    await _clear();
    notifyListeners();
  }

  Future<void> _save(Map<String, dynamic> data) async {
    accessToken = data['access_token'] as String?;
    _refreshToken = (data['refresh_token'] as String?) ?? _refreshToken;
    if (data['user'] is Map) user = User.fromJson(Map<String, dynamic>.from(data['user'] as Map));
    try {
      await _store.write(key: _kAccess, value: accessToken);
      await _store.write(key: _kRefresh, value: _refreshToken);
      await _store.write(key: _kUser, value: user == null ? null : jsonEncode(user!.toJson()));
    } catch (_) {/* storage unavailable: the session still works until the app closes */}
  }

  Future<void> _clear() async {
    _generation++;
    _refreshing = null;
    accessToken = null;
    _refreshToken = null;
    user = null;
    shop = null;
    _savedLayout = null;
    currency = 'RWF';
    lowStock = 10;
    taxRate = 0;
    bankName = bankAccount = bankHolder = '';
    bankAccounts = const [];
    carNames = const [];
    carColors = const [];
    accountLanguage = null;
    try {
      // Only this account's keys: device preferences (appearance) stay.
      for (final k in const [_kAccess, _kRefresh, _kUser, _kLayout]) {
        await _store.delete(key: k);
      }
    } catch (_) {}
  }
}

/// Makes the session available to every screen.
class SessionScope extends InheritedNotifier<Session> {
  const SessionScope({super.key, required Session session, required super.child}) : super(notifier: session);

  static Session of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SessionScope>()!.notifier!;
}
