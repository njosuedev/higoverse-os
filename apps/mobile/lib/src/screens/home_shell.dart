import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:phosphor_icons/phosphor_icons.dart';

import '../app_settings.dart';
import '../covers.dart';
import '../holder.dart';
import '../format.dart';
import '../i18n.dart';
import '../live/activity.dart';
import '../live/live.dart';
import '../live/notifier.dart';
import '../live/scoped_route.dart';
import '../session.dart';
import '../nav_bar.dart';
import '../quick_add.dart';
import '../sheets.dart';
import '../theme.dart';
import '../updates/update_controller.dart';
import 'activity_screen.dart';
import '../chat/chat_service.dart';
import 'dashboard_screen.dart';
import 'messages_screen.dart';
import 'more_screen.dart';
import 'products_screen.dart';
import 'sales_screen.dart';
import 'search_screen.dart';
import '../activity_log.dart';

/// Signed-in app: four tabs, each keeping its place when you switch, with
/// search and notifications at the top of Home. Owns the live connection,
/// the activity feed and phone notifications for this account.
/// The tabs, in order (Instagram-style bar, five at most).
abstract final class Tabs {
  static const home = 0, stock = 1, messages = 2, sales = 3, business = 4;
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tab = 0;

  /// Whether the notifications page is open (no banners over it).
  bool _activityOpen = false;

  /// Home → Vehicles/Stock with a filter already picked.
  final _productFilter = ValueNotifier<String?>(null);

  /// Home's scroll: the logo brings it back to the top.
  final _homeScroll = ScrollController();
  late final AppLifecycleListener _life;
  Live? _live;
  ActivityFeed? _feed;
  StreamSubscription<ActivityItem>? _freshSub;
  ActivityItem? _banner;
  Timer? _bannerTimer;

  bool _foreground = true;

  /// New since the tab was last opened: sales (Sales tab), fines,
  /// transfers and stock alerts (Vehicles/Stock tab).
  int _newSales = 0, _newStock = 0;

  /// Something happened while another tab was open: a red dot on Home.
  bool _newHome = false;

  /// A context below the live/feed scopes, for pages opened from a
  /// notification tap.
  BuildContext? _scoped;

  @override
  void initState() {
    super.initState();
    _life = AppLifecycleListener(
      // Coming back: reconnect if needed, and every screen reloads its data.
      onResume: () {
        _foreground = true;
        _live?.start();
        AppNotifier.instance.recheck();
        _keepAlive();
        SessionScope.of(context).refreshTick.value++;
      },
      // In the background the connection stays (LiveService keeps the app
      // awake), so alerts ring and count as they happen.
      onPause: () {
        _foreground = false;
        ActivityLog.instance.flush();
      },
    );
    AppNotifier.instance
      ..onOpen = _openFromNotification
      ..onMarkRead = (() => _feed?.markAllRead())
      ..init();
    WidgetsBinding.instance.addPostFrameCallback((_) => _keepAlive());
  }

  void _keepAlive() {
    if (!mounted) return;
    final s = SessionScope.of(context);
    AppNotifier.keepAlive(s.shop?.name ?? 'Higoverse', T.of(context)('notif.live'));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_live == null) {
      final s = SessionScope.of(context);
      ActivityLog.instance
        ..start(s)
        ..page(_tabPaths[_tab]);
      _live = Live(s)..start();
      _feed = ActivityFeed(s, live: _live)..seed();
      _freshSub = _feed!.fresh.listen(_onFresh);
    }
  }

  @override
  void dispose() {
    _life.dispose();
    _freshSub?.cancel();
    _bannerTimer?.cancel();
    AppNotifier.letGo();
    AppNotifier.instance
      ..onOpen = null
      ..onMarkRead = null;
    _feed?.dispose();
    _live?.dispose();
    _productFilter.dispose();
    _homeScroll.dispose();
    super.dispose();
  }

  /// The logo: Home, or the top of Home when already there.
  void _goHome() {
    if (_tab != Tabs.home) return _openTab(Tabs.home);
    if (_homeScroll.hasClients && _homeScroll.offset > 0) {
      _homeScroll.animateTo(0, duration: const Duration(milliseconds: 380), curve: Curves.easeOutCubic);
    }
  }

  /// Each tab as the system log names it (the website's paths).
  static const _tabPaths = ['/', '/products', '/messages', '/sales', '/more'];

  void _openTab(int i) => setState(() {
        ActivityLog.instance.page(_tabPaths[i]);
        _tab = i;
        if (i == Tabs.home) _newHome = false;
        if (i == Tabs.stock) _newStock = 0;
        if (i == Tabs.sales) _newSales = 0;
      });

  void _openProducts(String filter) {
    _productFilter.value = filter;
    _openTab(Tabs.stock);
  }

  Future<void> _openActivity(BuildContext context) async {
    setState(() {
      _activityOpen = true;
      _banner = null;
    });
    AppNotifier.instance.clear();
    await pushScoped<void>(context, const ActivityScreen(visible: true));
    if (mounted) setState(() => _activityOpen = false);
  }

  void _openFromNotification() {
    final ctx = _scoped;
    if (ctx != null && !_activityOpen) _openActivity(ctx);
  }

  void _openSearch(BuildContext context) => pushScoped<void>(context, const SearchScreen());

  /// Something happened: count it on its tab and, unless that alert is
  /// turned off, notify: a phone notification (sound, count) and, with the
  /// app on screen, a banner.
  Future<void> _onFresh(ActivityItem item) async {
    if (!mounted || item.read) return;
    final session = SessionScope.of(context);
    // A fine on a car that is paid and transferred is the owner's business.
    if (item.kind == ActivityKind.fineRecorded) {
      final holder = await carHolder(session, item.data);
      if (!mounted || isReleased(item.data, holder)) return;
    }
    setState(() {
      // Red counts: sales and money owed on Sales; fines, transfers and
      // stock alerts on Vehicles/Stock.
      if ((item.kind == ActivityKind.sale || item.kind == ActivityKind.debtNew) && _tab != Tabs.sales) _newSales++;
      if ((item.kind.isStockAlert || item.kind.isVehicleAlert) && _tab != Tabs.stock) _newStock++;
      if (_tab != Tabs.home) _newHome = true;
    });
    final settings = AppSettingsScope.of(context);
    if (_activityOpen || !AppNotifier.wanted(item, settings)) return;
    final productId = '${item.data['product_id'] ?? item.data['id'] ?? ''}';
    AppNotifier.instance.show(
      item,
      t: T.of(context),
      session: session,
      sound: settings.sound,
      unread: _feed?.unread ?? 1,
      photo: productId.isEmpty ? null : CoverStore.of(session).cover(productId),
    );
    // Like WhatsApp, the phone's own pop-up shows (with sound) even while
    // the app is open; the in-app banner is only for phones that block
    // notifications.
    if (!_foreground || AppNotifier.instance.allowed) return;
    HapticFeedback.mediumImpact();
    setState(() => _banner = item);
    _bannerTimer?.cancel();
    _bannerTimer = Timer(const Duration(seconds: 4), () {
      if (mounted) setState(() => _banner = null);
    });
  }

  void _openBanner() {
    final item = _banner;
    _bannerTimer?.cancel();
    setState(() => _banner = null);
    if (item == null) return;
    if (item.kind == ActivityKind.sale) {
      showSaleSheet(context, item.data);
    } else {
      openItem(context, item.data);
    }
  }

  /// Messages are for car companies only (as on the website): the chat
  /// starts once the business is known to be one.
  bool _chatStarted = false;

  /// The tabs this business has, in order: shops have no Messages.
  List<int> _visible(Session s) =>
      s.isCar ? const [Tabs.home, Tabs.stock, Tabs.messages, Tabs.sales, Tabs.business] : const [Tabs.home, Tabs.stock, Tabs.sales, Tabs.business];

  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    final t = T.of(context);
    if (s.isCar && !_chatStarted) {
      _chatStarted = true;
      // Messages: this device's keys, the team and unread counts from the start.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) ChatService.of(s).start(_live);
      });
    }
    final visible = _visible(s);
    // A shop found to be one after Messages was open: back Home.
    if (!visible.contains(_tab)) _tab = Tabs.home;
    return LiveScope(
      live: _live!,
      child: FeedScope(
        feed: _feed!,
        child: Builder(builder: (context) {
          _scoped = context;
          return Scaffold(
            // Fixed like Instagram's: the keyboard covers the tabs instead of
            // pushing them up over the page.
            bottomNavigationBar: ListenableBuilder(
              listenable: Listenable.merge([AppUpdates.instance, ChatService.of(s)]),
              builder: (context, _) => BottomBar(
                index: visible.indexOf(_tab),
                onTap: (i) => _openTab(visible[i]),
                items: [
                  NavItem(
                      label: t('nav.home'), icon: PhosphorIconsRegular.house, activeIcon: PhosphorIconsFill.house, dot: _newHome && _tab != Tabs.home),
                  NavItem(
                    label: s.isCar ? t('nav.vehicles') : t('nav.stock'),
                    icon: s.isCar ? PhosphorIconsRegular.car : PhosphorIconsRegular.package,
                    activeIcon: s.isCar ? PhosphorIconsFill.car : PhosphorIconsFill.package,
                    badge: _newStock,
                  ),
                  if (s.isCar)
                    NavItem(
                      label: t('nav.messages'),
                      icon: PhosphorIconsRegular.chatCircleDots,
                      activeIcon: PhosphorIconsFill.chatCircleDots,
                      badge: ChatService.of(s).unreadTotal,
                    ),
                  NavItem(
                      label: t('nav.sales'), icon: PhosphorIconsRegular.receipt, activeIcon: PhosphorIconsFill.receipt, badge: _newSales),
                  // The business profile: same size and style as the other icons;
                  // a red dot while a new version of the app waits.
                  NavItem(
                    label: t('nav.business'),
                    icon: PhosphorIconsRegular.storefront,
                    activeIcon: PhosphorIconsFill.storefront,
                    dot: AppUpdates.instance.updateAvailable,
                  ),
                ],
              ),
            ),
            body: Stack(children: [
              Column(children: [
                TopBar(
                  onHome: _goHome,
                  onSearch: () => _openSearch(context),
                  onAdd: () => showQuickAdd(context),
                  onNotifications: () => _openActivity(context),
                  unread: FeedScope.of(context)?.unread ?? 0,
                ),
                Expanded(
                  child: MediaQuery.removePadding(
                    context: context,
                    removeBottom: true,
                    child: IndexedStack(index: _tab, children: [
                      DashboardScreen(onOpenTab: _openTab, onOpenProducts: _openProducts, scroll: _homeScroll),
                      ProductsScreen(filter: _productFilter),
                      if (s.isCar) const MessagesScreen() else const SizedBox.shrink(),
                      const SalesScreen(),
                      const MoreScreen(),
                    ]),
                  ),
                ),
              ]),
              _BannerHost(item: _banner, onTap: _openBanner, onDismiss: () => setState(() => _banner = null)),
            ]),
          );
        }),
      ),
    );
  }
}

/// The in-app notification: slides down from the top, swipe up to dismiss.
class _BannerHost extends StatelessWidget {
  const _BannerHost({required this.item, required this.onTap, required this.onDismiss});
  final ActivityItem? item;
  final VoidCallback onTap, onDismiss;

  @override
  Widget build(BuildContext context) {
    final it = item;
    return Positioned(
      left: 10,
      right: 10,
      top: 0,
      child: SafeArea(
        bottom: false,
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 280),
          switchInCurve: Curves.easeOutCubic,
          switchOutCurve: Curves.easeInCubic,
          transitionBuilder: (child, a) => SlideTransition(
            position: Tween(begin: const Offset(0, -1.3), end: Offset.zero).animate(a),
            child: FadeTransition(opacity: a, child: child),
          ),
          child: it == null
              ? const SizedBox.shrink()
              : Dismissible(
                  key: ValueKey(it),
                  direction: DismissDirection.up,
                  onDismissed: (_) => onDismiss(),
                  child: Padding(padding: const EdgeInsets.only(top: 8), child: _Banner(item: it, onTap: onTap)),
                ),
        ),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.item, required this.onTap});
  final ActivityItem item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = Hgv.of(context);
    final t = T.of(context);
    final s = SessionScope.of(context);
    final amount = item.args['amount'];
    return Material(
      color: c.surface,
      elevation: 8,
      shadowColor: Colors.black26,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 12, 14, 12),
          child: Row(children: [
            ActivityIcon(item: item, size: 42),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(activityText(t, item), maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600)),
                if (item.kind == ActivityKind.sale && amount is num) ...[
                  const SizedBox(height: 2),
                  Text(money(amount, s.currency), style: TextStyle(color: c.success, fontWeight: FontWeight.w800)),
                ],
              ]),
            ),
            const SizedBox(width: 6),
            Text(t('time.now'), style: TextStyle(color: c.faint, fontSize: 12)),
          ]),
        ),
      ),
    );
  }
}
