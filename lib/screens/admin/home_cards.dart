import 'package:flutter/material.dart';

import '../../core/theme.dart';
import '../../core/utils.dart';
import '../../models/models.dart';
import '../../services/db.dart';
import 'accounts_tab.dart';
import 'admin_live.dart';
import 'company_documents_screen.dart';
import 'live_map_tab.dart';
import 'overview_tab.dart';
import 'petty_admin_tab.dart';
import 'sites_tab.dart';
import 'staff_status.dart';
import 'team_tab.dart';
import 'trips_tab.dart';

/// Petty cash balance at or below this counts as "near zero".
const kPettyLowAed = 50.0;

/// A detail screen opened from an Overview card: Back (←) on the left, Home on the right.
class AdminDetailPage extends StatelessWidget {
  final String title;
  final Widget child;
  final VoidCallback? onHome;
  const AdminDetailPage({super.key, required this.title, required this.child, this.onHome});

  static Future<void> open(BuildContext context, String title, Widget child, {VoidCallback? onHome}) =>
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => AdminDetailPage(title: title, onHome: onHome, child: child)));

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          leading: IconButton(
            tooltip: 'Back',
            icon: const Icon(Icons.arrow_back_rounded),
            onPressed: () => Navigator.of(context).maybePop(),
          ),
          titleSpacing: 0,
          title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Overview ›', style: TextStyle(fontSize: 12, color: AppColors.muted, fontWeight: FontWeight.w600)),
            Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
          ]),
          actions: [
            IconButton(
              tooltip: 'Home',
              icon: const Icon(Icons.home_rounded),
              onPressed: () {
                Navigator.of(context).popUntil((r) => r.isFirst);
                onHome?.call();
              },
            ),
            const SizedBox(width: 6),
          ],
        ),
        body: child,
      );
}

/// Colours of one card: main colour + soft background tint.
class _Tone {
  final Color main, tint, ink;
  const _Tone(this.main, this.tint, this.ink);
}

const _blue = _Tone(Color(0xFF2E6BE6), Color(0xFFE6EEFF), Color(0xFF1A3F8F));
const _red = _Tone(Color(0xFFE5484D), Color(0xFFFFE9EA), Color(0xFF9E2329));
const _green = _Tone(Color(0xFF1FA463), Color(0xFFE2F7EC), Color(0xFF13693F));
const _teal = _Tone(Color(0xFF0E9AA7), Color(0xFFDFF6F8), Color(0xFF09626B));
const _purple = _Tone(Color(0xFF7B4FC9), Color(0xFFF0E9FC), Color(0xFF4B2D86));
const _orange = _Tone(Color(0xFFF08C1A), Color(0xFFFFF0DE), Color(0xFF94520A));
const _rose = _Tone(Color(0xFFD6457F), Color(0xFFFCE7F0), Color(0xFF8C2452));
const _amber = _Tone(Color(0xFFD9A10B), Color(0xFFFFF6D9), Color(0xFF7A5900));

/// Management Overview: brief cards, two per row on a phone (four on big screens).
/// Each card shows the key number; tap it for the details screen.
class HomeCards extends StatefulWidget {
  final AppUser me;
  final AdminLive live;
  final void Function(int tab) onNavigate;
  const HomeCards({super.key, required this.me, required this.live, required this.onNavigate});

  @override
  State<HomeCards> createState() => _HomeCardsState();
}

class _HomeCardsState extends State<HomeCards> {
  late Future<({double inc, double exp, int nIn, int nOut, double cash, double bank})> _pos = Db.acctPosition();
  late final Stream<List<PendingPay>> _pending = Db.pendingStream();
  late final Future<({String date, double cash, double bank})> _opening = Db.acctOpening();
  bool _noOpening = false;
  late final Stream<List<CompanyDoc>> _docs = Db.companyDocsStream();

  AppUser get me => widget.me;
  AdminLive get live => widget.live;

  void _home() => widget.onNavigate(0);

  Future<void> _open(String title, Widget child) async {
    await AdminDetailPage.open(context, title, child, onHome: _home);
    if (mounted && me.seesAccounts) setState(() => _pos = Db.acctPosition());
  }

  /// From a detail page, links like "All sites" go back home and switch tab.
  void _goTab(int i) {
    Navigator.of(context).popUntil((r) => r.isFirst);
    widget.onNavigate(i);
  }

  static String _m(double v) => '${v < 0 ? '−' : ''}${fmtMoney((v.abs() * 100).round() / 100)}';

  @override
  void initState() {
    super.initState();
    if (me.seesAccounts) {
      _opening.then((o) {
        if (mounted && o.date.isEmpty) setState(() => _noOpening = true);
      }).catchError((_) {});
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: live,
        builder: (context, _) {
          if (live.error != null && !live.loaded) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text('Could not load data:\n${live.error}',
                    textAlign: TextAlign.center, style: const TextStyle(color: AppColors.danger)),
              ),
            );
          }
          if (!live.loaded) return const Center(child: CircularProgressIndicator());
          return LayoutBuilder(builder: (context, c) {
            final cols = c.maxWidth >= 900 ? 4 : (c.maxWidth >= 600 ? 3 : 2);
            final cards = _cards();
            return RefreshIndicator(
              onRefresh: () async => setState(() => _pos = Db.acctPosition()),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(14, 6, 14, 28),
                children: [
                  _greeting(),
                  const SizedBox(height: 10),
                  for (var i = 0; i < cards.length; i += cols)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: SizedBox(
                        height: _Card.height,
                        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                          for (var j = 0; j < cols; j++) ...[
                            if (j > 0) const SizedBox(width: 10),
                            Expanded(child: i + j < cards.length ? cards[i + j] : const SizedBox()),
                          ],
                        ]),
                      ),
                    ),
                  const SizedBox(height: 4),
                  Center(
                    child: TextButton.icon(
                      onPressed: () => _open('Today in full',
                          OverviewTab(me: me, live: live, onNavigate: _goTab)),
                      icon: const Icon(Icons.view_agenda_outlined, size: 18),
                      label: const Text('Open the full day view'),
                    ),
                  ),
                ],
              ),
            );
          });
        },
      );

  Widget _greeting() {
    final h = DateTime.now().hour;
    final hi = h < 12 ? 'Good morning' : (h < 17 ? 'Good afternoon' : 'Good evening');
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 10, 14, 10),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(18),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF2E6BE6), Color(0xFF7B4FC9), Color(0xFFD6457F)],
        ),
      ),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('$hi, ${me.name.split(' ').first}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800)),
            const SizedBox(height: 1),
            Text(fmtDate(DateTime.now()), style: const TextStyle(color: Color(0xE6FFFFFF), fontSize: 12.5)),
          ]),
        ),
        const Icon(Icons.wb_sunny_rounded, color: Color(0xFFFFE08A), size: 24),
      ]),
    );
  }

  List<Widget> _cards() {
    final st = live.statuses;
    final onDuty = st.where((s) => s.state == StaffState.onDuty).length;
    final notIn = st.where((s) => s.state == StaffState.notIn).length;
    final extOn = live.externalToday.where((x) => x.onSite).length;
    final todayKey = dateKey(DateTime.now());
    final forgotten = live.open.where((s) => s.date != todayKey).length;
    final flagged = live.today.where((s) => s.flagged).length;
    final actions = live.pendingCount + live.alerts.length + forgotten + flagged;

    // Live map: everyone with a last known phone position.
    final located = live.activeEmployees.where((u) => u.lastLocation != null).toList();
    DateTime? newest;
    for (final u in located) {
      final a = u.lastLocation!.at;
      if (a != null && (newest == null || a.isAfter(newest))) newest = a;
    }

    // Trips today.
    final done = live.tripsToday.where((t) => !t.isActive && !t.isRejected).toList();
    double costOf(Trip t) => t.isWithDriver ? (t.costEntered ? (t.cost ?? 0) : 0) : (t.cost ?? 0);
    final tripCost = done.fold<double>(0, (a, t) => a + costOf(t));
    final unapproved = done.where((t) => !t.isApproved).length;

    final activeSites = live.sites.where((s) => s.active && s.approved && s.status != 'completed').length;
    final working = {...live.open.map((s) => s.siteId)}.length;

    final teamCard = _Card(
        tone: _blue,
        icon: Icons.badge_rounded,
        title: 'Team',
        value: '${live.activeEmployees.length} staff',
        sub: 'Profiles, reports, workers',
        onTap: () => _open('Team', TeamTab(me: me, live: live)),
      );
    final list = <Widget>[
      if (me.seesAccounts) _moneyCard(),
      _Card(
        tone: _red,
        icon: Icons.task_alt_rounded,
        title: 'Actions',
        value: actions == 0 ? 'All clear' : '$actions waiting',
        sub: actions == 0 ? 'Nothing to approve' : 'Approve or reject',
        subColor: actions == 0 ? null : _red.ink,
        onTap: () => _open('Action center', OverviewTab(me: me, live: live, onNavigate: _goTab, section: OverviewSection.actions)),
      ),
      _Card(
        tone: _green,
        icon: Icons.groups_rounded,
        title: 'Workforce',
        value: '${onDuty + extOn} online',
        sub: '$onDuty staff · $extOn external',
        foot: notIn > 0 ? ('Not checked in', '$notIn') : null,
        onTap: () => _open('Workforce today', OverviewTab(me: me, live: live, onNavigate: _goTab, section: OverviewSection.team)),
      ),
      _Card(
        tone: _teal,
        icon: Icons.map_rounded,
        title: 'Live map',
        value: '${located.length} on map',
        sub: newest == null ? 'Last updated positions' : 'Newest ${timeAgo(newest)}',
        onTap: () => _open('Live map', LiveMapTab(me: me, live: live)),
      ),
      _Card(
        tone: _purple,
        icon: Icons.directions_car_rounded,
        title: 'Trips',
        value: live.canSeeAccounts ? _m(tripCost) : '${done.length} trips',
        sub: live.canSeeAccounts ? 'Today · ${done.length} trip${done.length == 1 ? '' : 's'}' : 'Today · ${live.activeTrips.length} driving now',
        foot: unapproved > 0 ? ('To approve', '$unapproved') : null,
        onTap: () => _open('Trips', TripsTab(me: me, live: live)),
      ),
      _Card(
        tone: _orange,
        icon: Icons.apartment_rounded,
        title: 'Sites',
        value: '$activeSites active',
        sub: '$working with people now',
        foot: live.pendingSites.isNotEmpty ? ('New to approve', '${live.pendingSites.length}') : null,
        onTap: () => _open('Sites & projects', SitesTab(me: me, live: live)),
      ),
      _docsCard(),
      if (me.isAdmin) _pettyCard(),
    ];
    // Keep rows full: add the Team card when the count is odd.
    if (list.length.isOdd) list.add(teamCard);
    return list;
  }

  Widget _moneyCard() => FutureBuilder<({double inc, double exp, int nIn, int nOut, double cash, double bank})>(
        future: _pos,
        builder: (context, snap) => StreamBuilder<List<PendingPay>>(
          stream: _pending,
          builder: (context, ps) {
            final p = snap.data;
            final open = (ps.data ?? const <PendingPay>[]).where((x) => x.isOpen);
            final toPay = open.where((x) => !x.isReceive).fold<double>(0, (a, x) => a + x.remaining);
            // Accounts balance = cash + bank together (as on the Accounts page); payments due shown below it.
            final bal = p == null ? null : p.cash + p.bank;
            return _Card(
              tone: _blue,
              icon: Icons.account_balance_wallet_rounded,
              title: 'Money',
              value: bal == null ? '…' : _m(bal),
              valueColor: (bal ?? 0) < 0 ? _red.main : null,
              sub: _noOpening ? 'Accounts balance · no opening balance' : 'Accounts balance',
              subColor: _noOpening ? _orange.ink : null,
              foot: p == null ? null : ('After payments due', _m(bal! - toPay)),
              footColor: p != null && bal! - toPay < 0 ? _red.main : null,
              onTap: () => _open('Money & accounts', AccountsTab(me: me, live: live)),
            );
          },
        ),
      );

  Widget _docsCard() => StreamBuilder<List<CompanyDoc>>(
        stream: _docs,
        builder: (context, snap) {
          final docs = snap.data ?? const <CompanyDoc>[];
          var expired = 0, soon = 0;
          for (final d in docs) {
            final n = daysUntilKey(d.expiry);
            if (n == null) continue;
            if (n < 0) {
              expired++;
            } else if (n <= kCompanyRenewDays) {
              soon++;
            }
          }
          return _Card(
            tone: _rose,
            icon: Icons.description_rounded,
            title: 'Documents',
            value: expired > 0 ? '$expired expired' : (soon > 0 ? '$soon to renew' : 'All valid'),
            valueColor: expired > 0 ? _red.main : null,
            sub: expired > 0 && soon > 0
                ? '$soon expire in $kCompanyRenewDays days'
                : (snap.hasData ? '${docs.length} company documents' : 'Loading…'),
            subColor: soon > 0 ? _orange.ink : null,
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CompanyDocumentsScreen(me: me))),
          );
        },
      );

  Widget _pettyCard() {
    final by = <String, List<PettyTxn>>{};
    for (final t in live.allPetty) {
      by.putIfAbsent(t.employeeId, () => []).add(t);
    }
    final rows = by.entries
        .map((e) => (name: live.userById(e.key)?.name ?? e.value.first.employeeName, bal: PettySummary.of(e.value).balance))
        .toList();
    final minus = rows.where((r) => r.bal < -0.009).toList()..sort((a, b) => a.bal.compareTo(b.bal));
    final low = rows.where((r) => r.bal >= -0.009 && r.bal <= kPettyLowAed).toList()..sort((a, b) => a.bal.compareTo(b.bal));
    final n = minus.length + low.length;
    final worst = [...minus, ...low].firstOrNull;
    return _Card(
      tone: _amber,
      icon: Icons.savings_rounded,
      title: 'Petty cash',
      value: !live.allPettyLoaded ? '…' : (n == 0 ? 'All OK' : '$n alert${n == 1 ? '' : 's'}'),
      valueColor: n > 0 ? _red.main : null,
      sub: n == 0 ? 'No one in minus or near zero' : '${minus.length} in minus · ${low.length} near zero',
      subColor: n > 0 ? _red.ink : null,
      foot: worst == null ? null : (worst.name.split(' ').first, _m(worst.bal)),
      footColor: (worst?.bal ?? 0) < 0 ? _red.main : _orange.ink,
      onTap: () => _open('Petty cash', PettyAdminTab(me: me, live: live)),
    );
  }
}

/// One colourful Overview card.
class _Card extends StatelessWidget {
  final _Tone tone;
  final IconData icon;
  final String title, value, sub;
  final Color? valueColor, subColor, footColor;
  final (String, String)? foot;
  final VoidCallback onTap;
  const _Card({
    required this.tone,
    required this.icon,
    required this.title,
    required this.value,
    required this.sub,
    required this.onTap,
    this.valueColor,
    this.subColor,
    this.foot,
    this.footColor,
  });

  /// Every card is the same compact height.
  static const height = 116.0;

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.transparent,
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [tone.tint, Colors.white],
            ),
            border: Border.all(color: tone.main.withValues(alpha: 0.18)),
            boxShadow: [BoxShadow(color: tone.main.withValues(alpha: 0.10), blurRadius: 10, offset: const Offset(0, 4))],
          ),
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Container(
                    width: 28,
                    height: 28,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(9),
                      gradient: LinearGradient(colors: [tone.main, Color.lerp(tone.main, Colors.black, 0.18)!]),
                    ),
                    child: Icon(icon, color: Colors.white, size: 16),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: tone.ink)),
                  ),
                  Icon(Icons.chevron_right_rounded, color: tone.main.withValues(alpha: 0.7), size: 18),
                ]),
                const SizedBox(height: 8),
                Text(value,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 19, height: 1.15, fontWeight: FontWeight.w800, letterSpacing: -0.3, color: valueColor ?? AppColors.ink)),
                Text(sub,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11.5, color: subColor ?? AppColors.muted, fontWeight: subColor == null ? FontWeight.w500 : FontWeight.w600)),
                if (foot != null) ...[
                  const Spacer(),
                  Divider(height: 1, color: tone.main.withValues(alpha: 0.18)),
                  const SizedBox(height: 5),
                  Row(children: [
                    Expanded(
                      child: Text(foot!.$1,
                          maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11.5, color: AppColors.muted)),
                    ),
                    Text(foot!.$2,
                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: footColor ?? tone.ink)),
                  ]),
                ],
              ]),
            ),
          ),
        ),
      );
}
