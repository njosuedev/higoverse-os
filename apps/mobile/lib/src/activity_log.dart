import 'dart:async';

import 'config.dart';
import 'session.dart';

/// What people do in the app, for the system log (auth-service
/// /api/v1/activity) — the same as the website records: the screens opened
/// and the documents printed or shared. Sign-ins and every change saved are
/// recorded by the server itself, whatever app was used.
///
/// Events wait a few seconds and go in small batches; a failed send drops
/// them (the work itself is never held up). The platform admin, who has no
/// business, records nothing here.
class ActivityLog {
  ActivityLog._();
  static final instance = ActivityLog._();

  Session? _session;
  final _queue = <Map<String, Object?>>[];
  Timer? _timer;
  String? _lastPage;

  bool get _on {
    final u = _session?.user;
    return u != null && u.role != 'admin' && u.shopId != null;
  }

  /// Starts recording for this signed-in account.
  void start(Session session) {
    _session = session;
    _lastPage = null;
  }

  /// Sends what is waiting, then stops (signing out, another account).
  Future<void> stop() async {
    await flush();
    _session = null;
    _queue.clear();
  }

  /// A screen was opened: "/expenses", "/sales"…
  void page(String path) {
    if (path == _lastPage) return; // the same screen again is one visit
    _lastPage = path;
    _add('page', {'path': path});
  }

  /// A screen by its widget: ExpensesScreen → "/expenses".
  void screen(Object widget) {
    final p = pathOf(widget.runtimeType.toString());
    if (p != null) page(p);
  }

  /// "/expenses" for ExpensesScreen, "/member-activity" for _MemberActivityScreen.
  static String? pathOf(String typeName) {
    final name = typeName.replaceAll(RegExp(r'^_+'), '').replaceAll(RegExp(r'(Screen|Page)$'), '');
    if (name.isEmpty) return null;
    return '/${name.replaceAllMapped(RegExp(r'(?<=[a-z0-9])([A-Z])'), (m) => '-${m[1]}').toLowerCase()}';
  }

  /// A document sent to the printer.
  void printed(String title) => _add('print', {'title': title});

  /// A document saved or shared from the phone.
  void downloaded(String file) => _add('download', {'file': file});

  void _add(String action, Map<String, Object?> detail) {
    if (!_on) return;
    _queue.add({'action': action, 'at': DateTime.now().toUtc().toIso8601String(), 'detail': detail});
    if (_queue.length >= 20) {
      unawaited(flush());
    } else {
      _timer ??= Timer(const Duration(seconds: 5), () => unawaited(flush()));
    }
  }

  Future<void> flush() async {
    _timer?.cancel();
    _timer = null;
    final s = _session;
    if (s == null || _queue.isEmpty || !_on) return;
    final events = List.of(_queue.take(50));
    _queue.removeRange(0, events.length);
    try {
      await s.api.post('${Svc.auth}/api/v1/activity', {'events': events});
    } catch (_) {/* offline: these few events are lost, the work is not */}
  }
}
