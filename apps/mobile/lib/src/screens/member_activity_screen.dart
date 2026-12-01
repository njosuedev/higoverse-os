import 'package:flutter/material.dart';
import 'package:phosphor_icons/phosphor_icons.dart';

import '../config.dart';
import '../format.dart';
import '../i18n.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// One employee's activity (the accountant's), for the business's owner and
/// admins — the same as the website's Team → Activity: sign-ins, screens
/// opened, documents downloaded or printed, every change saved or refused,
/// from the website or the app.
class MemberActivityScreen extends StatefulWidget {
  const MemberActivityScreen({super.key, required this.userId, required this.name});
  final String userId, name;

  @override
  State<MemberActivityScreen> createState() => _MemberActivityScreenState();
}

/// The filters, and the action each asks the server for.
const _filters = <(String key, String? action)>[
  ('actlog.all', null),
  ('actlog.f_access', 'login'),
  ('actlog.f_changes', 'write'),
  ('actlog.f_files', 'download'),
  ('actlog.f_pages', 'page'),
];

class _MemberActivityScreenState extends State<MemberActivityScreen> {
  final _items = <Map<String, dynamic>>[];
  bool _loading = true, _more = false;
  String? _error;
  int _filter = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool next = false}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final q = {'user_id': widget.userId, 'limit': '100'};
      final action = _filters[_filter].$2;
      if (action != null) q['action'] = action;
      if (next && _items.isNotEmpty) q['before'] = '${_items.last['at']}';
      final res = await SessionScope.of(context).api.get('${Svc.auth}/api/v1/activity', query: q);
      final data = (res is Map ? res['data'] : null) as Map? ?? const {};
      final list = [for (final x in (data['items'] as List? ?? const [])) Map<String, dynamic>.from(x as Map)];
      if (!mounted) return;
      setState(() {
        if (!next) _items.clear();
        _items.addAll(list);
        _more = data['more'] == true;
      });
    } catch (e) {
      if (mounted) setState(() => _error = errorText(T.of(context), e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// A screen or a record ("expenses/…") by its name in the menu.
  String _place(T t, String? p) {
    final seg = (p ?? '').replaceAll(RegExp(r'^/+'), '').split(RegExp(r'[/?]')).first;
    if (seg.isEmpty) return t('nav.home');
    for (final k in ['nav.$seg', 'nav.${seg.replaceAll('-', '_')}']) {
      final v = t(k);
      if (v != k) return v;
    }
    return seg;
  }

  (IconData, Color, String, String?) _describe(T t, Hgv c, Map<String, dynamic> a) {
    final d = (a['detail'] as Map?)?.cast<String, dynamic>() ?? const {};
    final method = '${d['method'] ?? ''}'.toUpperCase();
    final label = ((d['label'] as Map?)?.values ?? const []).take(3).join(' · ');
    final fields = (d['fields'] as List?)?.take(12).join(', ');
    final sub = [if ((fields ?? '').isNotEmpty) '${t('actlog.fields')}: $fields'].join();
    String verb() => method == 'POST'
        ? t('actlog.added')
        : method == 'DELETE'
            ? t('actlog.deleted')
            : t('actlog.changed');
    String withLabel(String s) => label.isEmpty ? s : '$s · $label';
    switch (a['action']) {
      case 'login':
        return (PhosphorIconsRegular.signIn, c.ink, t('actlog.login'), null);
      case 'login_failed':
        return (PhosphorIconsRegular.warning, c.danger, t('actlog.login_failed'), null);
      case 'logout':
        return (PhosphorIconsRegular.signOut, c.ink, t('actlog.logout'), null);
      case 'password':
        return (PhosphorIconsRegular.key, c.ink, t('actlog.password'), null);
      case 'page':
        return (PhosphorIconsRegular.eye, c.faint, '${t('actlog.page')} · ${_place(t, d['path'] as String?)}', null);
      case 'print':
        return (PhosphorIconsRegular.printer, c.faint, '${t('actlog.print')}${d['title'] != null ? ' · ${d['title']}' : ''}', null);
      case 'download':
        return (
          PhosphorIconsRegular.downloadSimple,
          c.faint,
          d['file'] != null ? '${t('actlog.download')} · ${d['file']}' : withLabel('${t('actlog.download')} · ${_place(t, d['what'] as String?)}'),
          null
        );
      case 'denied':
        return (PhosphorIconsRegular.prohibit, c.danger, '${t('actlog.denied')} · ${verb()} · ${_place(t, d['what'] as String?)}', null);
      case 'write':
        final icon = method == 'POST'
            ? PhosphorIconsRegular.plus
            : method == 'DELETE'
                ? PhosphorIconsRegular.trash
                : PhosphorIconsRegular.pencilSimple;
        return (icon, method == 'DELETE' ? c.danger : c.warning, withLabel('${verb()} · ${_place(t, d['what'] as String?)}'), sub.isEmpty ? null : sub);
      default:
        return (PhosphorIconsRegular.eye, c.faint, '${a['action']}', null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final c = Hgv.of(context);
    // Grouped by day, newest first.
    final rows = <Widget>[];
    String? day;
    for (final a in _items) {
      final at = parseTimestamp(a['at']);
      if (at == null) continue;
      final d = t.date(at);
      if (d != day) {
        day = d;
        rows.add(Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
          child: Text(d.toUpperCase(), style: TextStyle(color: c.faint, fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: .6)),
        ));
      }
      final (icon, color, text, sub) = _describe(t, c, a);
      final time = '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
      rows.add(ListTile(
        dense: true,
        leading: SizedBox(width: 44, child: Text(time, style: TextStyle(color: c.faint, fontFeatures: const [FontFeature.tabularFigures()]))),
        minLeadingWidth: 44,
        title: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(padding: const EdgeInsets.only(top: 2), child: Icon(icon, size: 16, color: color)),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: const TextStyle(fontSize: 14))),
        ]),
        subtitle: sub == null ? null : Padding(padding: const EdgeInsets.only(left: 24), child: Text(sub, style: TextStyle(color: c.faint, fontSize: 12))),
      ));
    }

    return Scaffold(
      appBar: AppBar(title: Text(t('actlog.title', {'name': widget.name}))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: Text(t('actlog.hint'), style: TextStyle(color: c.muted, fontSize: 13, height: 1.35)),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(children: [
              for (var i = 0; i < _filters.length; i++)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: ChoiceChip(
                    label: Text(t(_filters[i].$1)),
                    selected: _filter == i,
                    onSelected: (_) {
                      setState(() => _filter = i);
                      _load();
                    },
                  ),
                ),
            ]),
          ),
          if (_error != null)
            EmptyState(icon: PhosphorIconsRegular.warning, message: _error!, onRetry: _load)
          else if (_loading && _items.isEmpty)
            const ListSkeleton()
          else if (_items.isEmpty)
            EmptyState(icon: PhosphorIconsRegular.clockCounterClockwise, message: t('actlog.empty'))
          else ...[
            ...rows,
            if (_more)
              Padding(
                padding: const EdgeInsets.all(16),
                child: OutlinedButton(onPressed: _loading ? null : () => _load(next: true), child: Text(t('actlog.more'))),
              ),
          ],
          const SizedBox(height: 24),
        ]),
      ),
    );
  }
}
