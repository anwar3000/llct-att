import 'package:flutter/material.dart';

import '../../core/theme.dart';
import '../../core/utils.dart';
import '../../models/models.dart';
import '../../services/app_update.dart';
import '../../services/auth_service.dart';
import '../../widgets/common.dart';
import '../../widgets/service_alerts.dart';
import '../reports/reports_screen.dart';
import 'admin_live.dart';
import 'attendance_sheet_screen.dart';
import 'live_map_tab.dart';
import 'home_cards.dart';
import 'petty_admin_tab.dart';
import 'accounts_tab.dart';
import 'sites_tab.dart';
import 'team_tab.dart';
import 'trips_tab.dart';

/// Management dashboard. Uses a side rail on tablets/desktop and a bottom bar on phones.
class AdminShell extends StatefulWidget {
  final AppUser me;
  const AdminShell({super.key, required this.me});

  @override
  State<AdminShell> createState() => _AdminShellState();
}

class _AdminShellState extends State<AdminShell> {
  int _index = 0;
  late final _live = AdminLive(canSeeAccounts: widget.me.isAdmin);

  @override
  void initState() {
    super.initState();
    _live.start();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) AppUpdate.checkOnStart(context);
    });
  }

  @override
  void dispose() {
    _live.dispose();
    super.dispose();
  }

  static const _allItems = [
    (icon: Icons.space_dashboard_outlined, active: Icons.space_dashboard_rounded, label: 'Overview'),
    (icon: Icons.map_outlined, active: Icons.map_rounded, label: 'Map'),
    (icon: Icons.groups_outlined, active: Icons.groups_rounded, label: 'Team'),
    (icon: Icons.apartment_outlined, active: Icons.apartment_rounded, label: 'Sites'),
    (icon: Icons.directions_car_outlined, active: Icons.directions_car_filled_rounded, label: 'Trips'),
    (icon: Icons.account_balance_wallet_outlined, active: Icons.account_balance_wallet_rounded, label: 'Petty cash'),
    (icon: Icons.menu_book_outlined, active: Icons.menu_book_rounded, label: 'Accounts'),
  ];

  /// Managers don't see petty cash; they see Accounts only when admin gave them the Accounts permission.
  List<({IconData icon, IconData active, String label})> get _items => widget.me.isAdmin
      ? _allItems
      : [..._allItems.sublist(0, 5), if (widget.me.seesAccounts) _allItems[6]];

  void go(int i) => setState(() => _index = i.clamp(0, _items.length - 1));

  // Screens opened on a phone live in this inner navigator (under the fixed bottom bar).
  final _nav = GlobalKey<NavigatorState>();
  late final _obs = _NavObserver(() {
    if (mounted) setState(() {});
  });
  bool get _innerCanPop => _nav.currentState?.canPop() ?? false;
  bool get _canBack => _innerCanPop || _index != 0;

  void _home() {
    _nav.currentState?.popUntil((r) => r.isFirst);
    go(0);
  }

  void _back() {
    if (_innerCanPop) {
      _nav.currentState!.maybePop();
    } else if (_index != 0) {
      go(0);
    }
  }

  /// Push a screen in the area above the bottom bar (phones) or normally (big screens).
  void _push(Widget page) {
    final n = _nav.currentState ?? Navigator.of(context);
    n.push(MaterialPageRoute(builder: (_) => page));
  }

  Future<void> _signOut() async {
    if (await confirm(context, 'Sign out', 'Sign out of the management dashboard?', ok: 'Sign out')) {
      await AuthService.signOut();
    }
  }

  /// Full menu: every section of the dashboard plus reports, updates and sign out.
  Future<void> _openMenu() async {
    final v = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      builder: (ctx) {
        const tones = [Color(0xFF2E6BE6), Color(0xFF0E9AA7), Color(0xFF1FA463), Color(0xFFF08C1A), Color(0xFF7B4FC9), Color(0xFFD9A10B), Color(0xFF2E6BE6)];
        Widget tile(String value, IconData ic, String label, Color c, {bool selected = false}) => ListTile(
              leading: Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(color: c.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(10)),
                child: Icon(ic, color: c, size: 20),
              ),
              title: Text(label, style: TextStyle(fontWeight: selected ? FontWeight.w800 : FontWeight.w600)),
              trailing: selected ? const Icon(Icons.check_rounded, color: AppColors.success) : const Icon(Icons.chevron_right_rounded),
              onTap: () => Navigator.of(ctx).pop(value),
            );
        return SafeArea(
          child: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.85),
            child: ListView(shrinkWrap: true, padding: const EdgeInsets.only(bottom: 12), children: [
              for (var i = 0; i < _items.length; i++)
                tile('tab$i', _items[i].active, _items[i].label, i == 0 ? const Color(0xFFD6457F) : tones[(i - 1) % tones.length], selected: i == _index),
              const Divider(),
              tile('att', Icons.summarize_rounded, 'Attendance reports', const Color(0xFF1FA463)),
              tile('reports', Icons.description_rounded, 'Service & delivery reports', const Color(0xFF7B4FC9)),
              tile('update', Icons.system_update_rounded, 'Check for updates (v$kAppVersion)', const Color(0xFF0E9AA7)),
              tile('out', Icons.logout_rounded, 'Sign out', AppColors.danger),
            ]),
          ),
        );
      },
    );
    if (v == null || !mounted) return;
    if (v.startsWith('tab')) {
      _nav.currentState?.popUntil((r) => r.isFirst);
      go(int.parse(v.substring(3)));
      return;
    }
    if (v == 'out') {
      await _signOut();
      return;
    }
    if (v == 'update') {
      AppUpdate.checkNow(context);
      return;
    }
    if (v == 'att') {
      _push(AttendanceSheetScreen(me: widget.me, live: _live));
    }
    if (v == 'reports') _push(ReportsScreen(me: widget.me));
  }

  @override
  Widget build(BuildContext context) => ServiceAlerts(
        me: widget.me,
        // Phone Back button: from any tab go to the Overview first.
        child: PopScope(
          canPop: _index == 0 && !_innerCanPop,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _back();
          },
          child: _shell(context),
        ),
      );

  Widget _shell(BuildContext context) {
    // Side rail on big screens (unfolded Galaxy Fold, tablets); labels beside icons when there is room.
    final width = MediaQuery.of(context).size.width;
    final wide = width >= 600;
    final extended = width >= 1000;
    final pages = [
      HomeCards(me: widget.me, live: _live, onNavigate: go),
      LiveMapTab(me: widget.me, live: _live),
      TeamTab(me: widget.me, live: _live),
      SitesTab(me: widget.me, live: _live),
      TripsTab(me: widget.me, live: _live),
      if (widget.me.isAdmin) PettyAdminTab(me: widget.me, live: _live),
      if (widget.me.seesAccounts) AccountsTab(me: widget.me, live: _live),
    ];
    final body = IndexedStack(index: _index, children: pages);

    final appBar = AppBar(
      // Back to the Overview from any other tab.
      leading: _index == 0
          ? null
          : IconButton(tooltip: 'Back to Overview', icon: const Icon(Icons.arrow_back_rounded), onPressed: () => go(0)),
      automaticallyImplyLeading: false,
      titleSpacing: _index == 0 ? null : 0,
      title: Row(children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: Image.asset('assets/icon.png', width: 32, height: 32),
        ),
        const SizedBox(width: 10),
        Text(_items[_index].label),
      ]),
      actions: [
        if (_index != 0)
          IconButton(tooltip: 'Home', icon: const Icon(Icons.home_rounded), onPressed: () => go(0)),
        ServiceJobsButton(me: widget.me),
        Padding(
          padding: const EdgeInsets.only(right: 4),
          child: Center(
            child: Text(fmtDateShort(DateTime.now()),
                style: const TextStyle(color: AppColors.muted)),
          ),
        ),
        PopupMenuButton<String>(
          icon: Avatar(widget.me.name, size: 32),
          onSelected: (v) {
            if (v == 'out') _signOut();
            if (v == 'update') AppUpdate.checkNow(context);
            if (v == 'att') Navigator.of(context).push(MaterialPageRoute(builder: (_) => AttendanceSheetScreen(me: widget.me, live: _live)));
            if (v == 'reports') Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReportsScreen(me: widget.me)));
          },
          itemBuilder: (_) => [
            PopupMenuItem(
              enabled: false,
              child: Text('${widget.me.name}\n${widget.me.isAdmin ? 'Admin' : 'Manager'}',
                  style: const TextStyle(color: AppColors.ink)),
            ),
            const PopupMenuDivider(),
            PopupMenuItem(
              value: 'update',
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.system_update),
                title: Text('Check for updates (v$kAppVersion)'),
              ),
            ),
            const PopupMenuItem(
              value: 'att',
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.summarize_outlined),
                title: Text('Attendance reports'),
              ),
            ),
            const PopupMenuItem(
              value: 'reports',
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.description_outlined),
                title: Text('Service & delivery reports'),
              ),
            ),
            const PopupMenuItem(
              value: 'out',
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.logout),
                title: Text('Sign out'),
              ),
            ),
          ],
        ),
        const SizedBox(width: 8),
      ],
    );

    if (wide) {
      return Scaffold(
        appBar: appBar,
        body: Row(children: [
          NavigationRail(
            selectedIndex: _index,
            onDestinationSelected: go,
            extended: extended,
            labelType: extended ? NavigationRailLabelType.none : NavigationRailLabelType.all,
            backgroundColor: Colors.white,
            indicatorColor: AppColors.accent,
            selectedIconTheme: const IconThemeData(color: AppColors.primaryDark),
            unselectedIconTheme: const IconThemeData(color: AppColors.muted),
            selectedLabelTextStyle: const TextStyle(color: AppColors.primaryDark, fontWeight: FontWeight.w700, fontSize: 12.5),
            unselectedLabelTextStyle: const TextStyle(color: AppColors.muted, fontWeight: FontWeight.w500, fontSize: 12.5),
            destinations: _items
                .map((e) => NavigationRailDestination(
                    icon: Icon(e.icon), selectedIcon: Icon(e.active), label: Text(e.label)))
                .toList(),
          ),
          const VerticalDivider(width: 1),
          Expanded(child: body),
        ]),
      );
    }
    // Phones: every screen opens inside this area, so the Home · Menu · Back bar stays fixed at the bottom.
    return Scaffold(
      body: _ShellScope(
        page: Scaffold(appBar: appBar, body: body),
        child: Navigator(
          key: _nav,
          observers: [_obs],
          onGenerateRoute: (_) => MaterialPageRoute(builder: (_) => const _RootHolder()),
        ),
      ),
      bottomNavigationBar: _BottomBar(
        onHome: _home,
        onMenu: _openMenu,
        onBack: _back,
        backEnabled: _canBack,
        homeSelected: _index == 0 && !_innerCanPop,
      ),
    );
  }
}


/// Phone bottom bar with three big buttons.
class _BottomBar extends StatelessWidget {
  final VoidCallback onHome, onMenu, onBack;
  final bool backEnabled, homeSelected;
  const _BottomBar({required this.onHome, required this.onMenu, required this.onBack, required this.backEnabled, required this.homeSelected});

  @override
  Widget build(BuildContext context) {
    Widget btn(IconData ic, String label, VoidCallback? onTap, {bool on = false, Color color = AppColors.ink}) => Expanded(
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 4),
                  decoration: BoxDecoration(
                    color: on ? color.withValues(alpha: 0.14) : Colors.transparent,
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Icon(ic, size: 24, color: onTap == null ? AppColors.muted.withValues(alpha: 0.45) : color),
                ),
                const SizedBox(height: 2),
                Text(label,
                    style: TextStyle(
                        fontSize: 12,
                        fontWeight: on ? FontWeight.w800 : FontWeight.w600,
                        color: onTap == null ? AppColors.muted.withValues(alpha: 0.6) : color)),
              ]),
            ),
          ),
        );
    return Material(
      color: Colors.white,
      elevation: 8,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
          child: Row(children: [
            btn(Icons.home_rounded, 'Home', onHome, on: homeSelected, color: const Color(0xFF2E6BE6)),
            btn(Icons.apps_rounded, 'Menu', onMenu, color: const Color(0xFF7B4FC9)),
            btn(Icons.arrow_back_rounded, 'Back', backEnabled ? onBack : null, color: const Color(0xFF1FA463)),
          ]),
        ),
      ),
    );
  }
}


/// Root page of the phone's inner navigator: the shell's current tab with its top bar.
class _RootHolder extends StatelessWidget {
  const _RootHolder();
  @override
  Widget build(BuildContext context) => context.dependOnInheritedWidgetOfExactType<_ShellScope>()!.page;
}

/// Hands the shell's current page down into the inner navigator, so it rebuilds with the shell.
class _ShellScope extends InheritedWidget {
  final Widget page;
  const _ShellScope({required this.page, required super.child});
  @override
  bool updateShouldNotify(_ShellScope old) => true;
}

/// Rebuilds the shell when screens open or close (to enable/disable Back).
class _NavObserver extends NavigatorObserver {
  final VoidCallback onChange;
  _NavObserver(this.onChange);
  void _later() => WidgetsBinding.instance.addPostFrameCallback((_) => onChange());
  @override
  void didPush(Route route, Route? previousRoute) => _later();
  @override
  void didPop(Route route, Route? previousRoute) => _later();
  @override
  void didRemove(Route route, Route? previousRoute) => _later();
}
