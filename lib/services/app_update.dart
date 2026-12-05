import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

import '../core/theme.dart';
import '../core/utils.dart';

/// In-app update: checks the published APK's version, shows a pop-up when a newer one is out, and downloads it
/// inside the app; Android's installer then asks the person to install it (they decide).
class AppUpdate {
  static const _api = 'https://api.github.com/repos/anwar3000/llct-att/releases/tags/apk-latest';
  static bool _askedThisRun = false;

  /// Newer version than this app, or null. {version, url, size, notes}
  static Future<({String version, String url, int size, String notes})?> latest() async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
    try {
      final req = await client.getUrl(Uri.parse(_api));
      req.headers.set(HttpHeaders.userAgentHeader, 'LLCT-Attendance-App');
      req.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');
      final res = await req.close().timeout(const Duration(seconds: 15));
      if (res.statusCode != 200) return null;
      final j = jsonDecode(await res.transform(utf8.decoder).join()) as Map<String, dynamic>;
      final v = RegExp(r'v(\d+\.\d+\.\d+)').firstMatch('${j['name'] ?? ''}')?.group(1);
      final assets = (j['assets'] as List? ?? const []).cast<Map>();
      final apk = assets.where((a) => '${a['name']}'.endsWith('.apk')).firstOrNull;
      if (v == null || apk == null || !isNewer(v, kAppVersion)) return null;
      final notes = '${j['body'] ?? ''}'.split('\n').where((l) => l.startsWith('Latest change:')).join().replaceFirst('Latest change:', '').trim();
      return (version: v, url: '${apk['browser_download_url']}', size: (apk['size'] as num?)?.toInt() ?? 0, notes: notes);
    } catch (_) {
      return null;
    } finally {
      client.close(force: true);
    }
  }

  static bool isNewer(String a, String b) {
    List<int> p(String s) => s.split('.').map((x) => int.tryParse(x) ?? 0).toList();
    final x = p(a), y = p(b);
    for (var i = 0; i < 3; i++) {
      final d = (i < x.length ? x[i] : 0) - (i < y.length ? y[i] : 0);
      if (d != 0) return d > 0;
    }
    return false;
  }

  /// Called when the app opens: once per run, quietly does nothing when up to date or offline.
  static Future<void> checkOnStart(BuildContext context) async {
    if (_askedThisRun || !Platform.isAndroid) return;
    _askedThisRun = true;
    final u = await latest();
    if (u == null || !context.mounted) return;
    await _offer(context, u);
  }

  /// "Check for updates" from the menu: says so when already up to date.
  static Future<void> checkNow(BuildContext context) async {
    final u = await latest();
    if (!context.mounted) return;
    if (u == null) {
      showSnack(context, 'You have the latest version (v$kAppVersion)');
      return;
    }
    await _offer(context, u);
  }

  static Future<void> _offer(BuildContext context, ({String version, String url, int size, String notes}) u) async {
    final go = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        icon: const Icon(Icons.system_update, color: AppColors.accentDark, size: 38),
        title: const Text('New version available'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('v${u.version} is ready (you have v$kAppVersion).', style: const TextStyle(fontWeight: FontWeight.w700)),
          if (u.notes.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('What\'s new: ${u.notes}', style: const TextStyle(fontSize: 13)),
          ],
          const SizedBox(height: 8),
          Text('Download ${u.size > 0 ? '${(u.size / 1048576).toStringAsFixed(0)} MB ' : ''}and install now? Your data and login stay.',
              style: const TextStyle(fontSize: 13, color: AppColors.muted)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Later')),
          FilledButton.icon(
            onPressed: () => Navigator.pop(c, true),
            icon: const Icon(Icons.download),
            label: const Text('UPDATE'),
          ),
        ],
      ),
    );
    if (go == true && context.mounted) await _download(context, u);
  }

  static Future<void> _download(BuildContext context, ({String version, String url, int size, String notes}) u) async {
    final progress = ValueNotifier<double?>(null);
    var cancelled = false;
    HttpClient? client;
    // Progress pop-up (can be cancelled).
    unawaited(showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (c) => AlertDialog(
        title: Text('Downloading v${u.version}'),
        content: ValueListenableBuilder<double?>(
          valueListenable: progress,
          builder: (_, p, __) => Column(mainAxisSize: MainAxisSize.min, children: [
            LinearProgressIndicator(value: p),
            const SizedBox(height: 10),
            Text(p == null ? 'Starting…' : '${(p * 100).round()} %'),
          ]),
        ),
        actions: [
          TextButton(
            onPressed: () {
              cancelled = true;
              client?.close(force: true);
              Navigator.pop(c);
            },
            child: const Text('Cancel'),
          ),
        ],
      ),
    ));
    File? file;
    try {
      final dir = await getTemporaryDirectory();
      file = File('${dir.path}/LLCT-Attendance-${u.version}.apk');
      client = HttpClient()..connectionTimeout = const Duration(seconds: 20);
      final req = await client.getUrl(Uri.parse(u.url));
      req.headers.set(HttpHeaders.userAgentHeader, 'LLCT-Attendance-App');
      final res = await req.close();
      if (res.statusCode != 200) throw 'Download failed (${res.statusCode})';
      final total = res.contentLength > 0 ? res.contentLength : u.size;
      final sink = file.openWrite();
      var got = 0;
      await for (final chunk in res) {
        if (cancelled) break;
        sink.add(chunk);
        got += chunk.length;
        if (total > 0) progress.value = got / total;
      }
      await sink.close();
      if (cancelled) return;
      if (total > 0 && got < total) throw 'Download was interrupted — try again';
      if (context.mounted) Navigator.of(context, rootNavigator: true).pop(); // close progress
      // Android's installer takes over: the person taps Install (first time: allow "install unknown apps").
      final r = await OpenFilex.open(file.path, type: 'application/vnd.android.package-archive');
      if (r.type != ResultType.done && context.mounted) {
        showSnack(context, 'Could not open the installer: ${r.message}. Allow "Install unknown apps" for LLCT Attendance and try again.',
            error: true);
      }
    } catch (e) {
      if (!cancelled && context.mounted) {
        Navigator.of(context, rootNavigator: true).pop();
        showSnack(context, 'Update failed: $e', error: true);
      }
    } finally {
      client?.close(force: true);
    }
  }
}
