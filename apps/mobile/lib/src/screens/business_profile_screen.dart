import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../car_photos.dart';
import '../config.dart';
import '../forms.dart';
import '../i18n.dart';
import '../live/scoped_route.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';
import 'settings_screen.dart';

void openBusinessProfile(BuildContext context) => pushScoped<void>(context, const BusinessProfileScreen());

/// The business as customers know it: logo, name, contacts, TIN, address and
/// where to pay. Everyone in the business can see and share it; the owner
/// and managers change the logo and the details.
class BusinessProfileScreen extends StatefulWidget {
  const BusinessProfileScreen({super.key});

  @override
  State<BusinessProfileScreen> createState() => _BusinessProfileScreenState();
}

class _BusinessProfileScreenState extends State<BusinessProfileScreen> {
  Map<String, dynamic>? _shop;
  Object? _error;
  bool _savingLogo = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_shop == null && _error == null) _load();
  }

  Future<void> _load() async {
    final s = SessionScope.of(context);
    try {
      final res = await s.api.get('${Svc.auth}/api/v1/shop');
      final data = (res as Map)['data'] as Map;
      if (mounted) {
        setState(() {
          _shop = Map<String, dynamic>.from(data);
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _edit() async {
    final saved = await pushScoped<bool>(context, BusinessEditScreen(shop: _shop!));
    if (saved == true && mounted) await _load();
  }

  Future<void> _changeLogo() async {
    final s = SessionScope.of(context);
    String? logo;
    try {
      logo = await pickLogo(context);
    } catch (_) {
      if (mounted) say(context, T.of(context)('photo.unreadable'));
      return;
    }
    if (logo == null || !mounted) return;
    setState(() => _savingLogo = true);
    try {
      await s.api.put('${Svc.auth}/api/v1/shop', {'logo_url': logo});
      await s.loadAccount();
      if (!mounted) return;
      setState(() => _shop = {...?_shop, 'logo_url': logo});
      say(context, T.of(context)('bp.logo_saved'));
    } catch (e) {
      if (mounted) say(context, errorText(T.of(context), e));
    } finally {
      if (mounted) setState(() => _savingLogo = false);
    }
  }

  Future<void> _copy(String text) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (mounted) say(context, T.of(context)('bp.copied'));
  }

  @override
  Widget build(BuildContext context) {
    final t = T.of(context);
    final s = SessionScope.of(context);
    final c = Hgv.of(context);
    final raw = _shop;
    if (raw == null) {
      return Scaffold(
        appBar: AppBar(title: Text(t('bp.title'))),
        body: _error != null
            ? EmptyState(icon: Icons.cloud_off_outlined, message: errorText(t, _error!), onRetry: _load)
            : ListView(children: const [ListSkeleton(count: 7, leading: RowLead.circle)]),
      );
    }
    final shop = Shop.fromJson(raw);
    final canEdit = const {'owner', 'admin', 'manager'}.contains(s.user?.role);
    final address = splitAddress(shop.address);
    final pin = RegExp(r'Lat:\s*(-?[\d.]+)\|Lng:\s*(-?[\d.]+)').firstMatch(address.pin);
    final about = describeShop('${raw['description'] ?? ''}').trim();
    final since = DateTime.tryParse('${raw['created_at'] ?? ''}')?.toLocal();
    final banks = [
      for (final b in s.bankAccounts)
        if ('${b['bank_account'] ?? ''}'.isNotEmpty) ('${b['bank_name'] ?? ''}', '${b['bank_account']}', '${b['bank_holder'] ?? ''}'),
    ];

    final card = [
      shop.name,
      if (shop.phone.isNotEmpty) '${t('form.phone')}: ${shop.phone}',
      if (shop.email.isNotEmpty) '${t('bp.email')}: ${shop.email}',
      if (address.text.isNotEmpty) '${t('m.address')}: ${address.text}',
      if (shop.tin.isNotEmpty) '${t('company.tin')}: ${shop.tin}',
      if (pin != null) _mapUrl(pin),
    ].join('\n');

    Widget row(IconData icon, String label, String value, {IconData? action, String? tip, VoidCallback? onTap}) => ListTile(
          leading: Icon(icon),
          title: Text(label, style: TextStyle(fontSize: 12.5, color: c.muted)),
          subtitle: Text(value.isEmpty ? t('bp.not_set') : value,
              style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: value.isEmpty ? c.faint : c.text)),
          trailing: value.isEmpty || action == null ? null : Icon(action, size: 20, color: c.ink, semanticLabel: tip),
          onTap: value.isEmpty ? null : onTap,
        );
    const line = Divider(indent: 16, endIndent: 16);

    return Scaffold(
      appBar: AppBar(
        title: Text(t('bp.title')),
        actions: [
          IconButton(
            tooltip: t('bp.share'),
            icon: const Icon(Icons.share_outlined),
            onPressed: () => SharePlus.instance.share(ShareParams(text: card, subject: shop.name)),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.fromLTRB(8, 4, 8, 32), children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 16),
              child: Column(children: [
                _Logo(shop: shop, saving: _savingLogo, onChange: canEdit ? _changeLogo : null),
                const SizedBox(height: 12),
                Text(shop.name,
                    textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: -0.3)),
                const SizedBox(height: 2),
                Text(
                  [
                    t(shop.layout == 'car' ? 'acc.car_dealer' : 'acc.shop'),
                    if (since != null) t('bp.since', {'d': t.lang == 'zh' ? '${since.year}年${since.month}月' : '${t.months[since.month - 1]} ${since.year}'}),
                  ].join(' · '),
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 13, color: c.muted),
                ),
                if (canEdit) ...[
                  const SizedBox(height: 14),
                  FilledButton.icon(onPressed: _edit, icon: const Icon(Icons.edit_outlined, size: 18), label: Text(t('app.edit'))),
                ],
              ]),
            ),
          ),
          SectionTitle(t('bp.details')),
          Card(
            child: Column(children: [
              row(Icons.phone_outlined, t('form.phone'), shop.phone,
                  action: Icons.call_outlined, onTap: () => launchUrl(Uri(scheme: 'tel', path: shop.phone))),
              line,
              row(Icons.mail_outline, t('bp.email'), shop.email, action: Icons.copy_outlined, onTap: () => _copy(shop.email)),
              line,
              row(Icons.receipt_long_outlined, t('company.tin'), shop.tin, action: Icons.copy_outlined, onTap: () => _copy(shop.tin)),
              line,
              row(Icons.location_on_outlined, t('m.address'), address.text,
                  action: pin == null ? Icons.copy_outlined : Icons.map_outlined,
                  tip: pin == null ? null : t('bp.open_map'),
                  onTap: () => pin == null
                      ? _copy(address.text)
                      : launchUrl(Uri.parse(_mapUrl(pin)), mode: LaunchMode.externalApplication)),
            ]),
          ),
          if (about.isNotEmpty) ...[
            SectionTitle(t('bp.about')),
            Card(child: Padding(padding: const EdgeInsets.all(16), child: Text(about, style: const TextStyle(fontSize: 14.5, height: 1.4)))),
          ],
          if (banks.isNotEmpty) ...[
            SectionTitle(t('bank.section')),
            Card(
              child: Column(children: [
                for (final (i, b) in banks.indexed) ...[
                  if (i > 0) line,
                  row(Icons.account_balance_outlined, [b.$1, b.$3].where((x) => x.isNotEmpty).join(' · '), b.$2,
                      action: Icons.copy_outlined, onTap: () => _copy(b.$2)),
                ],
              ]),
            ),
          ],
        ]),
      ),
    );
  }

  static String _mapUrl(RegExpMatch pin) => 'https://www.google.com/maps/search/?api=1&query=${pin.group(1)},${pin.group(2)}';
}

/// The logo, large, with a camera button for those who may change it.
class _Logo extends StatelessWidget {
  const _Logo({required this.shop, required this.saving, required this.onChange});
  final Shop shop;
  final bool saving;
  final VoidCallback? onChange;

  @override
  Widget build(BuildContext context) {
    final c = Hgv.of(context);
    final logo = ShopLogo(name: shop.name, url: shop.logoUrl, size: 96);
    if (onChange == null) return logo;
    return Semantics(
      button: true,
      label: T.of(context)('bp.change_logo'),
      child: GestureDetector(
        onTap: saving ? null : onChange,
        child: SizedBox(
          width: 108,
          height: 104,
          child: Stack(children: [
            Positioned(left: 6, top: 0, child: logo),
            Positioned(
              right: 0,
              bottom: 0,
              child: Container(
                width: 34,
                height: 34,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: c.ink, shape: BoxShape.circle, border: Border.all(color: c.elevated, width: 2)),
                child: saving
                    ? const SizedBox(width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                    : const Icon(Icons.photo_camera_outlined, size: 17, color: Colors.white),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}
