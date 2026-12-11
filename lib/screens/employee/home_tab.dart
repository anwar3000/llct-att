import 'dart:async';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';

import '../../core/theme.dart';
import '../../core/utils.dart';
import '../../models/models.dart';
import '../../services/db.dart';
import '../../services/location_service.dart';
import '../../services/reports_link.dart';
import '../../services/tracking_service.dart';
import '../../services/violation_service.dart';
import '../../widgets/gps_check.dart';
import '../../widgets/common.dart';
import '../../widgets/tiles.dart';
import '../../widgets/ride_card.dart';
import '../../widgets/service_calls_card.dart';
import '../../services/inv_reports.dart';
import '../reports/report_editor.dart';
import '../reports/reports_screen.dart';
import '../reports/boq_screen.dart';
import 'worker_picker_screen.dart';

class HomeTab extends StatefulWidget {
  final AppUser me;
  final AttendanceSession? open;
  final ValueChanged<int>? onNavigate;
  const HomeTab({super.key, required this.me, required this.open, this.onNavigate});

  @override
  State<HomeTab> createState() => _HomeTabState();
}

class _HomeTabState extends State<HomeTab> {
  String _today = dateKey(DateTime.now());
  final List<StreamSubscription> _subs = [];
  Timer? _dayWatcher;

  List<Schedule> _schedules = [];
  List<AttendanceSession> _sessions = [];
  List<Site> _sites = [];
  List<OffDay> _offDays = [];
  bool _loaded = false;
  bool _busy = false;
  // Service report / delivery note link (only for people allowed in LLCT Invoicing)
  bool _canReport = false;
  int _reportsToday = 0;
  String? _reportsFor;
  StreamSubscription? _reportsSub;
  int _workerCount = -1; // -1 = not loaded yet / could not load
  List<WorkerEntry> _sessionWorkers = [];
  List<WorkerEntry> _myWorkers = []; // every external worker I still have on site
  StreamSubscription? _sessionWorkersSub;
  String? _sessionWorkersFor;
  String _busyText = '';
  List<GeoAlert> _alertsToday = [];
  int _shownViolations = -1; // -1 = not loaded yet (no popup for what was already there)

  @override
  void initState() {
    super.initState();
    ReportsLink.allowed(widget.me).then((v) {
      if (mounted && v != _canReport) setState(() => _canReport = v);
    });
    _subscribe();
    _dayWatcher = Timer.periodic(const Duration(minutes: 1), (_) {
      final k = dateKey(DateTime.now());
      if (k != _today) {
        _today = k;
        _subscribe();
      }
    });
  }

  void _subscribe() {
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
    final uid = widget.me.id;
    _subs.add(Db.schedulesForEmployee(uid, _today).listen((l) {
      if (mounted) setState(() => _schedules = l);
    }));
    _subs.add(Db.sessionsForEmployeeDay(uid, _today).listen((l) {
      if (mounted) setState(() {
        _sessions = l;
        _loaded = true;
      });
    }));
    _subs.add(Db.sitesStream(activeOnly: true).listen((l) {
      if (mounted) setState(() => _sites = l);
    }));
    _subs.add(Db.offDaysForEmployeeMonth(uid, monthKey(DateTime.now())).listen((l) {
      if (mounted) setState(() => _offDays = l);
    }));
    _subs.add(Db.myOpenWorkers(uid).listen((l) {
      if (mounted) setState(() => _myWorkers = l);
    }, onError: (_) {}));
    _subs.add(Db.alertsForEmployeeDay(uid, _today).listen((l) {
      if (!mounted) return;
      final n = l.where((a) => a.isGpsViolation).length;
      final first = _shownViolations < 0;
      setState(() => _alertsToday = l);
      if (!first && n > _shownViolations) _noActivityPopup(n);
      _shownViolations = n;
    }, onError: (_) {}));
    _subs.add(Db.activeWorkersStream().listen((l) {
      if (mounted) setState(() => _workerCount = l.length);
    }, onError: (_) {}));
  }

  /// Keeps the "workers with you" list in sync with the open check-in.
  void _watchSessionWorkers() {
    final id = widget.open?.id;
    if (id == _sessionWorkersFor) return;
    _sessionWorkersFor = id;
    _sessionWorkersSub?.cancel();
    _sessionWorkers = [];
    if (id == null) return;
    _sessionWorkersSub = Db.workersForSession(id, widget.me.id).listen((l) {
      if (mounted) setState(() => _sessionWorkers = l);
    }, onError: (_) {});
  }

  @override
  void dispose() {
    _reportsSub?.cancel();
    for (final s in _subs) {
      s.cancel();
    }
    _dayWatcher?.cancel();
    _sessionWorkersSub?.cancel();
    super.dispose();
  }

  bool get _isOffToday =>
      widget.me.isWeeklyOff(DateTime.now()) ||
      _offDays.any((o) => o.date == _today && o.status == 'approved');

  Duration get _closedToday =>
      totalWorked(_sessions.where((s) => !s.isOpen));

  Site? _siteById(String id) {
    for (final s in _sites) {
      if (s.id == id) return s;
    }
    return null;
  }

  // ------------------------------------------------------------ actions

  Future<Position?> _locate(String text) async {
    setState(() {
      _busy = true;
      _busyText = text;
    });
    try {
      return await LocationService.current();
    } on LocationException catch (e) {
      if (!mounted) return null;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(e.message),
        behavior: SnackBarBehavior.floating,
        action: e.openSettings
            ? SnackBarAction(label: 'Settings', onPressed: LocationService.openSettings)
            : null,
      ));
      return null;
    } catch (e) {
      if (mounted) showSnack(context, 'Location error: $e', error: true);
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  int get _violationsToday => _alertsToday.where((a) => a.isGpsViolation).length;

  /// Popup when the app marks "no activity" (no GPS location for an hour or more).
  Future<void> _noActivityPopup(int n) => showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          icon: const Icon(Icons.location_disabled, color: AppColors.danger, size: 40),
          title: const Text('No activity marked'),
          content: Text(
            'Your location was not received for an hour or more while you were checked in '
            '(GPS off, app closed or phone off).\n\n'
            'GPS violations today: $n\n'
            'More than ${ViolationService.kMaxDailyViolations} in a day: your next check-in is marked. '
            'If it happens again, check-in is blocked until management allows it.\n\n'
            'Keep Location ON and the app running while on duty.',
          ),
          actions: [
            FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(96, 44)), onPressed: () => Navigator.pop(c), child: const Text('OK')),
          ],
        ),
      );

  Future<void> _startCheckIn([Site? preselected]) async {
    if (widget.open != null) {
      showSnack(context, 'Check out from ${widget.open!.siteName} first.');
      return;
    }
    // GPS violation rules: previous working day(s) with too many "no activity" marks.
    setState(() {
      _busy = true;
      _busyText = 'Checking…';
    });
    ({bool blocked, bool mark, int lastCount, String lastDate})? gate;
    try {
      gate = await ViolationService.gate(widget.me);
    } catch (_) {
      gate = null; // offline / rules not published — don't stop the check-in
    }
    if (mounted) setState(() => _busy = false);
    if (!mounted) return;
    if (gate != null && gate.blocked) {
      await ViolationService.recordBlocked(widget.me, gate.lastCount, gate.lastDate);
      if (!mounted) return;
      await _blocked('Check-in blocked',
          'Your last working days had more than ${ViolationService.kMaxDailyViolations} GPS violations each '
          '(no location for an hour or more).\n\nManagement has been notified. Ask them to allow your check-in.');
      return;
    }
    if (gate != null && gate.mark) {
      final ok = await confirm(
        context,
        'Check-in with violation mark',
        'Your last working day (${gate.lastDate}) had ${gate.lastCount} GPS violations.\n\n'
            'Today\'s check-in will be marked and management will see it. '
            'If it happens again, check-in will be blocked.',
        ok: 'Check in',
      );
      if (!ok || !mounted) return;
    }
    final pos = await _locate('Getting your GPS location…');
    if (pos == null || !mounted) return;

    // No site anywhere near (or none exist yet) → offer to create one here.
    if (pos.isMocked) {
      await _blocked('Fake GPS detected',
          'A mock-location app is active on this phone. Turn it off to check in.');
      return;
    }
    final tol = TrackingService.tolerance(pos.accuracy);
    final nearby = _visibleSites.any((s) =>
        LocationService.distance(pos.latitude, pos.longitude, s.lat, s.lng) <= s.radius + tol);
    Site? site = preselected;
    if (site == null) {
      site = (!nearby && _visibleSites.isEmpty)
          ? _newSiteMarker
          : await _pickSite(pos, offerNew: !nearby);
    }
    if (site == null || !mounted) return;
    if (identical(site, _newSiteMarker)) {
      site = await _createSiteHere(pos);
      if (site == null || !mounted) return;
    }

    final dist = LocationService.distance(pos.latitude, pos.longitude, site.lat, site.lng);
    // Outside the site area: never blocked — the employee writes why, and can report a wrong site pin.
    ({String reason, bool pin})? outside;
    if (dist > site.radius + tol) {
      outside = await _outsideDialog(site, dist, pos.accuracy);
      if (outside == null || !mounted) return;
    }

    setState(() {
      _busy = true;
      _busyText = 'Checking in…';
    });
    final picked = site;
    String? sessionId;
    final start = DateTime.now();
    try {
      sessionId = await Db.checkIn(
        user: widget.me,
        site: site,
        lat: pos.latitude,
        lng: pos.longitude,
        accuracy: pos.accuracy,
        distance: dist,
        mocked: pos.isMocked,
        at: start,
        violationMark: gate?.mark == true,
        violationNote: gate?.mark == true ? '${gate!.lastCount} GPS violations on ${gate.lastDate}' : '',
        outsideReason: outside?.reason ?? '',
        pinRequest: outside?.pin ?? false,
      );
      await TrackingService.instance
          .pushOnce(widget.me.id, pos, checkedIn: true, siteName: site.name);
      if (mounted) showSnack(context, 'Checked in at ${site.name} · ${fmtTime(start)}');
    } catch (e) {
      if (mounted) showSnack(context, 'Check-in failed: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    // Next step: pick the external workers who are with you (skippable).
    final sid = sessionId;
    if (sid != null && mounted && await _askAboutWorkers(picked.name) && mounted) {
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => WorkerPickerScreen(
          me: widget.me,
          sessionId: sid,
          siteId: picked.id,
          siteName: picked.name,
          sessionStart: start,
          afterCheckIn: true,
        ),
      ));
    }
  }

  /// Away from the site pin: check in anyway with a reason. Within 2 km the pin is probably wrong — offer to report it.
  Future<({String reason, bool pin})?> _outsideDialog(Site site, double dist, double accuracy) async {
    final reason = TextEditingController();
    final near = dist <= 2000;
    var pin = near;
    String? err;
    return showDialog<({String reason, bool pin})>(
      context: context,
      barrierDismissible: false,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          icon: Icon(Icons.wrong_location_outlined, color: near ? AppColors.warning : AppColors.danger, size: 36),
          title: Text('${fmtDistance(dist)} from ${site.name}'),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(
                  'Your GPS shows you outside the site area (${site.radius.round()} m, GPS ±${accuracy.round()} m). '
                  'You can still check in — write the reason. Management will see it.'
                  '${near ? '' : '\n\nThis is more than 2 km away: the check-in will be marked as far from the site.'}',
                  style: const TextStyle(fontSize: 13.5)),
              const SizedBox(height: 12),
              TextField(
                controller: reason,
                autofocus: true,
                maxLines: 2,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                    labelText: 'Reason *', hintText: 'e.g. I am at the site — the pin is wrong / other building gate', errorText: err),
              ),
              CheckboxListTile(
                value: pin,
                onChanged: (v) => set(() => pin = v ?? false),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                title: const Text('I am at the site — the site location (pin) is wrong'),
                subtitle: const Text('The office can move the site pin to here'),
              ),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(120, 44)),
              onPressed: () {
                final r = reason.text.trim();
                if (r.length < 3) {
                  set(() => err = 'Write the reason');
                  return;
                }
                Navigator.pop(c, (reason: r, pin: pin));
              },
              child: const Text('CHECK IN'),
            ),
          ],
        ),
      ),
    );
  }

  /// "Any external workers with you?" — one tap for No, or Yes to pick names.
  Future<bool> _askAboutWorkers(String siteName) async {
    final yes = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (c) => AlertDialog(
        icon: Container(
          width: 56,
          height: 56,
          decoration: const BoxDecoration(color: AppColors.accentSoft, shape: BoxShape.circle),
          child: const Icon(Icons.engineering, color: AppColors.accentDark, size: 30),
        ),
        title: const Text('Any external workers with you?'),
        content: Text('Checked in at $siteName.\nSelect the labour working with you today, if any.',
            textAlign: TextAlign.center),
        actionsAlignment: MainAxisAlignment.center,
        actionsPadding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        actions: [
          Row(children: [
            Expanded(
              child: SizedBox(
                height: 54,
                child: OutlinedButton(
                  onPressed: () => Navigator.pop(c, false),
                  style: OutlinedButton.styleFrom(
                      textStyle: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                  child: const Text('NO'),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: SizedBox(
                height: 54,
                child: FilledButton(
                  onPressed: () => Navigator.pop(c, true),
                  style: FilledButton.styleFrom(
                      backgroundColor: AppColors.accent,
                      foregroundColor: AppColors.primaryDark,
                      textStyle: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                  child: const Text('YES, SELECT'),
                ),
              ),
            ),
          ]),
        ],
      ),
    );
    return yes == true;
  }

  void _openWorkers(AttendanceSession open) {
    Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => WorkerPickerScreen(
        me: widget.me,
        sessionId: open.id,
        siteId: open.siteId,
        siteName: open.siteName,
        sessionStart: open.checkIn,
      ),
    ));
  }

  int get _onSiteWorkers => _sessionWorkers.where((e) => e.open).length;

  Future<void> _checkOut() async {
    final open = widget.open;
    if (open == null) return;
    var closeWorkers = true;
    if (_onSiteWorkers == 0) {
      final ok = await confirm(
        context,
        'Check out?',
        'Check out from ${open.siteName}.\nTime on this site: ${fmtDuration(open.worked())}'
            '${_violationText()}',
        ok: 'Check out',
      );
      if (!ok || !mounted) return;
    } else {
      final r = await showDialog<String>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Check out?'),
          content: Text('Check out from ${open.siteName} (${fmtDuration(open.worked())}).${_violationText()}\n\n'
              '$_onSiteWorkers external worker${_onSiteWorkers == 1 ? ' is' : 's are'} still on site with you. '
              'Punch them out now too, or keep them on site and punch them out later?'),
          actionsOverflowDirection: VerticalDirection.down,
          actions: [
            TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
            OutlinedButton(onPressed: () => Navigator.pop(c, 'keep'), child: const Text('Keep workers on site')),
            FilledButton(onPressed: () => Navigator.pop(c, 'all'), child: const Text('Punch out workers too')),
          ],
        ),
      );
      if (r == null || !mounted) return;
      closeWorkers = r == 'all';
    }

    final pos = await _locate('Getting your GPS location…');
    if (pos == null || !mounted) return;

    final site = _siteById(open.siteId);
    final dist = site == null
        ? null
        : LocationService.distance(pos.latitude, pos.longitude, site.lat, site.lng);

    setState(() {
      _busy = true;
      _busyText = 'Checking out…';
    });
    try {
      await Db.checkOut(
        session: open,
        lat: pos.latitude,
        lng: pos.longitude,
        accuracy: pos.accuracy,
        distance: dist,
        radius: site?.radius ?? kDefaultSiteRadius,
        mocked: pos.isMocked,
        closeWorkers: closeWorkers,
      );
      await TrackingService.instance
          .pushOnce(widget.me.id, pos, checkedIn: false, siteName: '');
      if (mounted) {
        showSnack(context,
            'Checked out · ${fmtDuration(DateTime.now().difference(open.checkIn))} at ${open.siteName}');
      }
    } catch (e) {
      if (mounted) showSnack(context, 'Check-out failed: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _violationText() {
    final n = _violationsToday;
    if (n == 0) return '\n\nGPS violations today: 0 ✓';
    return '\n\n⚑ GPS violations today: $n (no location for an hour or more)'
        '${n > ViolationService.kMaxDailyViolations ? '\nMore than ${ViolationService.kMaxDailyViolations}: your next check-in will be marked.' : ''}';
  }

  static final _newSiteMarker = Site(id: '__new__', name: '', lat: 0, lng: 0);

  /// Approved sites, plus any site this employee added that is still awaiting approval.
  List<Site> get _visibleSites => _sites.where((s) => s.status != 'rejected').toList();

  Future<void> _blocked(String title, String message) => showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          icon: const Icon(Icons.wrong_location_outlined, color: AppColors.danger, size: 36),
          title: Text(title),
          content: Text(message),
          actions: [
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(100, 42)),
              onPressed: () => Navigator.pop(c),
              child: const Text('OK'),
            ),
          ],
        ),
      );

  /// Asks for a name and saves the employee's current GPS position as a new site.
  Future<Site?> _createSiteHere(Position pos) async {
    final name = TextEditingController();
    final address = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        icon: const Icon(Icons.add_location_alt, color: AppColors.accentDark, size: 36),
        title: const Text('New site at your location'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('No registered site was found here. Give this place a name and it will be '
              'added as a new site (management will see it).'),
          const SizedBox(height: 14),
          TextField(
            controller: name,
            autofocus: true,
            textCapitalization: TextCapitalization.words,
            decoration: const InputDecoration(labelText: 'Site name *', hintText: 'e.g. Marina Tower Block B'),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: address,
            decoration: const InputDecoration(labelText: 'Landmark / address (optional)'),
          ),
          const SizedBox(height: 8),
          Text('GPS ${pos.latitude.toStringAsFixed(5)}, ${pos.longitude.toStringAsFixed(5)} · ±${pos.accuracy.round()} m',
              style: const TextStyle(fontSize: 12, color: AppColors.muted)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(120, 42)),
            onPressed: () {
              if (name.text.trim().isEmpty) return;
              Navigator.pop(c, true);
            },
            child: const Text('Add & check in'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return null;
    setState(() {
      _busy = true;
      _busyText = 'Adding site…';
    });
    try {
      final r = await Db.createSiteByEmployee(
        user: widget.me,
        name: name.text.trim(),
        address: address.text.trim(),
        lat: pos.latitude,
        lng: pos.longitude,
      );
      if (!r.existing) return r.site;
      if (!mounted) return null;
      setState(() => _busy = false);
      final use = await confirm(
        context,
        'Same name already added',
        '“${r.site.name}” already exists${r.site.createdByName.isNotEmpty ? ' (added by ${r.site.createdByName})' : ''}'
            '${r.site.approved ? '' : ' and is awaiting approval'}.\n\nCheck in to it? If this is a different place, cancel and add it with a different name (e.g. add the block, floor or shop).',
        ok: 'Use this site',
      );
      return use ? r.site : null;
    } catch (e) {
      if (mounted) showSnack(context, 'Could not add site: $e', error: true);
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<Site?> _pickSite(Position pos, {bool offerNew = true}) {
    final scheduledIds = _schedules.map((s) => s.siteId).toSet();
    final doneIds = _sessions.where((s) => !s.isOpen).map((s) => s.siteId).toSet();
    final items = _visibleSites
        .map((s) => (
              site: s,
              dist: LocationService.distance(pos.latitude, pos.longitude, s.lat, s.lng),
            ))
        .toList()
      ..sort((a, b) {
        final sa = scheduledIds.contains(a.site.id) ? 0 : 1;
        final sb = scheduledIds.contains(b.site.id) ? 0 : 1;
        if (sa != sb) return sa - sb;
        return a.dist.compareTo(b.dist);
      });

    return showModalBottomSheet<Site>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (c) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.6,
        maxChildSize: 0.9,
        builder: (c, scroll) => Column(children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('Select site to check in',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            ),
          ),
          Expanded(
            child: ListView.separated(
              controller: scroll,
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 24),
              itemCount: items.length + 1,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (c, i) {
                if (i == 0) {
                  return Card(
                    color: offerNew ? AppColors.accentSoft : null,
                    child: ListTile(
                      onTap: () => Navigator.pop(c, _newSiteMarker),
                      leading: const CircleAvatar(
                        backgroundColor: AppColors.accent,
                        child: Icon(Icons.add_location_alt, color: AppColors.primaryDark),
                      ),
                      title: const Text('Add this place as a new site',
                          style: TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(offerNew
                          ? 'No registered site is near you'
                          : 'Use if your site is not in the list'),
                      trailing: const Icon(Icons.chevron_right),
                    ),
                  );
                }
                final it = items[i - 1];
                final inside = it.dist <= it.site.radius + TrackingService.tolerance(pos.accuracy);
                final scheduled = scheduledIds.contains(it.site.id);
                return Card(
                  child: ListTile(
                    onTap: () => Navigator.pop(c, it.site),
                    leading: CircleAvatar(
                      backgroundColor: (inside ? AppColors.success : AppColors.muted)
                          .withValues(alpha: 0.12),
                      child: Icon(inside ? Icons.where_to_vote : Icons.location_on_outlined,
                          color: inside ? AppColors.success : AppColors.muted),
                    ),
                    title: Text(it.site.name,
                        style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(
                          '${fmtDistance(it.dist)} away${it.site.address.isEmpty ? '' : ' · ${it.site.address}'}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis),
                      const SizedBox(height: 4),
                      Wrap(spacing: 4, runSpacing: 4, children: [
                        inside
                            ? const Pill('Inside', color: AppColors.success)
                            : const Pill('Away — allowed with a reason', color: AppColors.warning),
                        if (scheduled) const Pill('Scheduled', color: AppColors.info),
                        if (doneIds.contains(it.site.id))
                          const Pill('Visited', color: AppColors.muted),
                        if (!it.site.approved)
                          const Pill('Awaiting approval', color: AppColors.warning),
                      ]),
                    ]),
                    trailing: const Icon(Icons.chevron_right),
                  ),
                );
              },
            ),
          ),
        ]),
      ),
    );
  }

  // ------------------------------------------------------------ UI

  void _watchReports() {
    final open = widget.open;
    final key = open == null || !_canReport ? null : open.id;
    if (key == _reportsFor) return;
    _reportsFor = key;
    _reportsSub?.cancel();
    _reportsSub = null;
    _reportsToday = 0;
    if (open == null || !_canReport) return;
    _reportsSub = ReportsLink.madeToday(widget.me, open).listen((n) {
      if (mounted) setState(() => _reportsToday = n);
    });
  }

  Future<void> _openReport(AttendanceSession? open) async {
    // One document for every report — the type (service / call-out / delivery) is picked inside it.
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReportEditor(me: widget.me, kind: kindService, session: open)));
  }

  /// Shown with or without check-in, so reports can be prepared before going to site.
  Widget _reportCard(AttendanceSession? open) {
    final done = open != null && _reportsToday > 0;
    final color = done ? AppColors.success : (open != null ? AppColors.warning : AppColors.primary);
    final bg = done ? const Color(0xFFE6F4EC) : (open != null ? const Color(0xFFFFF4E2) : const Color(0xFFEFF4FB));
    final title = done
        ? 'Report done · $_reportsToday today'
        : open != null
            ? 'Report for ${open.siteName}'
            : 'Service / delivery report';
    final sub = open != null ? null : 'Prepare it before you go — copy from an old report';
    final btn = const TextStyle(fontSize: 13, fontWeight: FontWeight.w600);
    return Card(
      margin: EdgeInsets.zero,
      color: bg,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: color.withValues(alpha: 0.45))),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Icon(done ? Icons.task_alt : (open != null ? Icons.assignment_late_outlined : Icons.description_outlined), color: color, size: 20),
            const SizedBox(width: 8),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                if (sub != null) Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11.5, color: AppColors.muted)),
              ]),
            ),
          ]),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: FilledButton.icon(
                style: FilledButton.styleFrom(
                    backgroundColor: done ? AppColors.success : AppColors.primary,
                    minimumSize: const Size(0, 38),
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    textStyle: btn),
                onPressed: () => _openReport(open),
                icon: const Icon(Icons.note_add_outlined, size: 18),
                label: const Text('New report'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 38), padding: const EdgeInsets.symmetric(horizontal: 8), textStyle: btn),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReportsScreen(me: widget.me, session: open))),
                icon: const Icon(Icons.history, size: 18),
                label: const Text('Old reports'),
              ),
            ),
          ]),
          const SizedBox(height: 6),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 38),
                backgroundColor: Colors.white.withValues(alpha: 0.6),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                textStyle: btn),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => BoqListScreen(me: widget.me, session: open))),
            icon: const Icon(Icons.checklist_rtl, size: 18),
            label: Text(open != null ? 'Project BOQ for this site — print / make report' : 'Project BOQ — print / make report'),
          ),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final open = widget.open;
    _watchSessionWorkers();
    _watchReports();
    return Stack(children: [
      LayoutBuilder(builder: (context, c) {
        // Unfolded Fold / tablet: check-in side on the left, today's plan and history on the right.
        final wide = c.maxWidth >= 700;
        final left = <Widget>[
            const GpsCheckBanner(),
            _statusCard(open),
            if (_violationsToday > 0) ...[
              const SizedBox(height: 10),
              Card(
                color: const Color(0xFFFBE6E6),
                child: ListTile(
                  leading: const Icon(Icons.flag, color: AppColors.danger),
                  title: Text('No activity marked · $_violationsToday today',
                      style: const TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF8F2A2A))),
                  subtitle: Text(
                      'No GPS location for an hour or more. Keep Location ON while on duty. '
                      'Over ${ViolationService.kMaxDailyViolations} in a day marks your next check-in.',
                      style: const TextStyle(fontSize: 12.5)),
                ),
              ),
            ],
            const SizedBox(height: 14),
            _actionButton(open),
            const SizedBox(height: 12),
            RideCard(me: widget.me, sites: _sites),
            const SizedBox(height: 12),
            ServiceCallsCard(me: widget.me),
            const SizedBox(height: 12),
            open != null || _myWorkers.isNotEmpty ? _workersCard(open) : _workersHint(),
            const SizedBox(height: 12),
            _quickActions(open),
            if (_canReport) ...[
              const SizedBox(height: 10),
              _reportCard(open),
            ],
            if (_isOffToday) ...[
              const SizedBox(height: 12),
              Card(
                color: const Color(0xFFFFF6E8),
                child: const ListTile(
                  leading: Icon(Icons.beach_access, color: AppColors.warning),
                  title: Text('Today is your off day'),
                  subtitle: Text('You can still check in if you are working today.'),
                ),
              ),
            ],
        ];
        final right = <Widget>[
            SectionTitle("Today's schedule",
                trailing: Text('${_schedules.length} site${_schedules.length == 1 ? '' : 's'}',
                    style: const TextStyle(color: AppColors.muted))),
            if (_schedules.isEmpty)
              const Card(
                child: EmptyState(
                  icon: Icons.event_available_outlined,
                  title: 'No sites scheduled for today',
                  message: 'You can still check in at any active site.',
                ),
              )
            else
              ..._schedules.map(_scheduleCard),
            SectionTitle('Check-ins today',
                trailing: Text(fmtDuration(totalWorked(_sessions)),
                    style: const TextStyle(fontWeight: FontWeight.w700))),
            Card(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                child: !_loaded
                    ? const Padding(
                        padding: EdgeInsets.all(16),
                        child: Center(child: CircularProgressIndicator()))
                    : _sessions.isEmpty
                        ? const EmptyState(
                            icon: Icons.fingerprint, title: 'No check-ins yet today')
                        : Column(
                            children: [
                              for (var i = 0; i < _sessions.length; i++) ...[
                                if (i > 0) const Divider(height: 1),
                                SessionTile(_sessions[i]),
                              ]
                            ],
                          ),
              ),
            ),
        ];
        if (!wide) {
          return RefreshIndicator(
            onRefresh: () async => _subscribe(),
            child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 32), children: [...left, ...right]),
          );
        }
        // One scroll for the whole page (two columns side by side) so it scrolls like a normal page.
        return RefreshIndicator(
          onRefresh: () async => _subscribe(),
          child: SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: left)),
              const SizedBox(width: 16),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: right)),
            ]),
          ),
        );
      }),
      if (_busy)
        Positioned.fill(
          child: Container(
            color: Colors.black26,
            alignment: Alignment.center,
            child: Card(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 22),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const SizedBox(
                      width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)),
                  const SizedBox(width: 16),
                  Text(_busyText),
                ]),
              ),
            ),
          ),
        ),
    ]);
  }

  Widget _statusCard(AttendanceSession? open) {
    final now = DateTime.now();
    final greeting = now.hour < 12 ? 'Good morning' : (now.hour < 17 ? 'Good afternoon' : 'Good evening');
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [AppColors.primaryDark, AppColors.primary],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(22),
        border: Border(
          bottom: BorderSide(
              color: open != null ? AppColors.success : AppColors.accent, width: 4),
        ),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('$greeting, ${widget.me.name.split(' ').first}',
            style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700)),
        Text(fmtDate(now), style: TextStyle(color: Colors.white.withValues(alpha: 0.75))),
        const SizedBox(height: 18),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          decoration: BoxDecoration(
            color: (open != null ? AppColors.success : AppColors.accent).withValues(alpha: 0.18),
            borderRadius: BorderRadius.circular(20),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.circle, color: open != null ? const Color(0xFF5FD49A) : AppColors.accent, size: 10),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                open != null ? 'On duty · ${open.siteName}' : 'Not checked in',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
              ),
            ),
          ]),
        ),
        if (open != null)
          Padding(
            padding: const EdgeInsets.only(top: 6, left: 4),
            child: Text('Since ${fmtTime(open.inLocal)}',
                style: TextStyle(color: Colors.white.withValues(alpha: 0.75), fontSize: 12.5)),
          ),
        const SizedBox(height: 14),
        Text('Total work time today',
            style: TextStyle(color: Colors.white.withValues(alpha: 0.75), fontSize: 12.5)),
        open != null
            ? LiveTimer(
                // Open sessions that started before midnight still count fully.
                since: open.checkIn,
                base: _closedToday,
                style: const TextStyle(
                    color: AppColors.accent,
                    fontSize: 40,
                    fontWeight: FontWeight.w800,
                    fontFeatures: [FontFeature.tabularFigures()]),
              )
            : Text(fmtClock(_closedToday),
                style: const TextStyle(
                    color: Colors.white,
                    fontSize: 38,
                    fontWeight: FontWeight.w800,
                    fontFeatures: [FontFeature.tabularFigures()])),
      ]),
    );
  }

  Widget _quickActions(AttendanceSession? open) {
    Widget tile(IconData icon, String label, VoidCallback onTap) => Expanded(
          child: Card(
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Column(children: [
                  Container(
                    width: 38,
                    height: 38,
                    decoration: BoxDecoration(
                        color: AppColors.accentSoft, borderRadius: BorderRadius.circular(11)),
                    child: Icon(icon, color: AppColors.accentDark, size: 21),
                  ),
                  const SizedBox(height: 6),
                  Text(label,
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
          ),
        );
    return Row(children: [
      tile(Icons.engineering_outlined, 'Workers', () {
        if (open != null) {
          _openWorkers(open);
        } else {
          showSnack(context, 'Check in first, then add the workers with you.');
        }
      }),
      const SizedBox(width: 8),
      tile(Icons.add_a_photo_outlined, 'Site update', () => widget.onNavigate?.call(2)),
      const SizedBox(width: 8),
      tile(Icons.calendar_month_outlined, 'History', () => widget.onNavigate?.call(1)),
      const SizedBox(width: 8),
      tile(Icons.receipt_long_outlined, 'Expense', () => widget.onNavigate?.call(3)),
    ]);
  }

  Widget _workersHint() => Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
            color: AppColors.accentSoft, borderRadius: BorderRadius.circular(14)),
        child: const Row(children: [
          Icon(Icons.engineering, color: AppColors.accentDark, size: 20),
          SizedBox(width: 10),
          Expanded(
            child: Text('External workers: check in first, then tick the labour working with you.',
                style: TextStyle(fontSize: 12.5, color: AppColors.primary)),
          ),
        ]),
      );

  Widget _workersCard(AttendanceSession? open) {
    final onSite = _myWorkers;
    return Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 12, 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(color: AppColors.accentSoft, borderRadius: BorderRadius.circular(12)),
              child: const Icon(Icons.engineering, color: AppColors.accentDark),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(
                    onSite.isEmpty
                        ? 'No external workers added'
                        : '${onSite.length} external worker${onSite.length == 1 ? '' : 's'} on site',
                    style: const TextStyle(fontWeight: FontWeight.w700)),
                Text(
                    open == null
                        ? 'You are checked out — punch them out when they leave'
                        : 'Add labour to your check-in, punch each out when they leave',
                    style: const TextStyle(color: AppColors.muted, fontSize: 12.5)),
              ]),
            ),
            if (open != null)
              TextButton(onPressed: () => _openWorkers(open), child: Text(onSite.isEmpty ? 'Add' : 'Add more')),
          ]),
          for (final e in onSite)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Row(children: [
                Avatar(e.workerName, size: 30, ring: AppColors.accentDark),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(e.workerName, style: const TextStyle(fontWeight: FontWeight.w600)),
                    Text('${e.siteName} · in ${fmtTime(e.inLocal)} · ${fmtDuration(e.worked())}',
                        style: const TextStyle(fontSize: 12, color: AppColors.muted)),
                  ]),
                ),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 36),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    foregroundColor: AppColors.danger,
                  ),
                  onPressed: () => _punchOut([e]),
                  child: const Text('Punch out'),
                ),
              ]),
            ),
          if (onSite.length > 1)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(onPressed: () => _punchOut(onSite), child: const Text('Punch out all')),
            ),
        ]),
      ),
    );
  }

  /// Punch out one or more external workers (now, or at a time you pick).
  Future<void> _punchOut(List<WorkerEntry> list) async {
    final names = list.map((e) => e.workerName).join(', ');
    final choice = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Punch out ${list.length == 1 ? list.first.workerName : '${list.length} workers'}'),
        content: Text(list.length == 1 ? 'When did they leave the site?' : '$names\n\nWhen did they leave the site?'),
        actionsOverflowDirection: VerticalDirection.down,
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(c, 'pick'), child: const Text('Earlier time…')),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(90, 42)),
            onPressed: () => Navigator.pop(c, 'now'),
            child: Text('Now ${fmtTime(DateTime.now())}'),
          ),
        ],
      ),
    );
    if (choice == null || !mounted) return;
    var at = DateTime.now();
    if (choice == 'pick') {
      final t = await showTimePicker(context: context, initialTime: TimeOfDay.now(), helpText: 'Time they left');
      if (t == null || !mounted) return;
      final n = DateTime.now();
      at = DateTime(n.year, n.month, n.day, t.hour, t.minute);
      if (at.isAfter(n)) at = at.subtract(const Duration(days: 1));
    }
    var done = 0;
    try {
      for (final e in list) {
        if (!at.isAfter(e.checkIn)) {
          if (mounted) showSnack(context, '${e.workerName}: time must be after ${fmtTime(e.inLocal)}', error: true);
          continue;
        }
        await Db.endWorkerEntry(e, at);
        done++;
      }
      if (mounted && done > 0) showSnack(context, '$done punched out at ${fmtTime(at)}');
    } catch (e) {
      if (mounted) showSnack(context, 'Could not punch out: $e', error: true);
    }
  }

  Widget _actionButton(AttendanceSession? open) {
    final checkedIn = open != null;
    return SizedBox(
      height: 64,
      child: FilledButton.icon(
        style: FilledButton.styleFrom(
          backgroundColor: checkedIn ? AppColors.danger : AppColors.accent,
          foregroundColor: checkedIn ? Colors.white : AppColors.primaryDark,
          elevation: 2,
          shadowColor: (checkedIn ? AppColors.danger : AppColors.accentDark).withValues(alpha: 0.4),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          textStyle: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, letterSpacing: 1),
        ),
        onPressed: _busy ? null : (checkedIn ? _checkOut : () => _startCheckIn()),
        icon: Icon(checkedIn ? Icons.logout : Icons.fingerprint, size: 28),
        label: Text(checkedIn ? 'CHECK OUT' : 'CHECK IN'),
      ),
    );
  }

  Widget _scheduleCard(Schedule s) {
    final sessions = _sessions.where((x) => x.siteId == s.siteId).toList();
    final isOpenHere = widget.open?.siteId == s.siteId;
    final done = sessions.isNotEmpty && !isOpenHere;
    final site = _siteById(s.siteId);
    final color = isOpenHere ? AppColors.success : (done ? AppColors.primary : AppColors.muted);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Card(
        child: ListTile(
          leading: CircleAvatar(
            backgroundColor: color.withValues(alpha: 0.12),
            child: Icon(
                isOpenHere ? Icons.timelapse : (done ? Icons.check : Icons.location_on_outlined),
                color: color),
          ),
          title: Text(s.siteName, style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text([
            s.timeLabel,
            if (s.note.isNotEmpty) s.note,
            if (sessions.isNotEmpty) 'Worked ${fmtDuration(totalWorked(sessions))}',
          ].join(' · ')),
          trailing: isOpenHere
              ? const Pill('Now', color: AppColors.success)
              : (widget.open == null && site != null
                  ? TextButton(
                      onPressed: _busy ? null : () => _startCheckIn(site),
                      child: Text(done ? 'Again' : 'Check in'),
                    )
                  : (done ? const Pill('Done', color: AppColors.primary) : null)),
        ),
      ),
    );
  }
}
