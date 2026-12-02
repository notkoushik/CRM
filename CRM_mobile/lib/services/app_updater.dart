import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';

class AppUpdateInfo {
  const AppUpdateInfo({
    required this.currentVersion,
    required this.latestVersion,
    required this.tagName,
    required this.releaseNotes,
    required this.apkUrl,
  });

  final String currentVersion;
  final String latestVersion;
  final String tagName;
  final String releaseNotes;
  final String apkUrl;
}

({List<int> parts, int build}) _parseVersion(String raw) {
  var cleaned = raw.trim();
  if (cleaned.startsWith('mobile-v')) {
    cleaned = cleaned.substring('mobile-v'.length);
  } else if (cleaned.startsWith('v')) {
    cleaned = cleaned.substring(1);
  }

  final plusIdx = cleaned.indexOf('+');
  final verPart = plusIdx >= 0 ? cleaned.substring(0, plusIdx) : cleaned;
  final buildPart = plusIdx >= 0 ? cleaned.substring(plusIdx + 1) : '';

  final parts = verPart
      .split('.')
      .map((s) => int.tryParse(s.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0)
      .toList();
  while (parts.length < 3) {
    parts.add(0);
  }
  final build = int.tryParse(buildPart.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;
  return (parts: parts.take(3).toList(), build: build);
}

bool isRemoteVersionNewer(
  String currentVersion,
  String currentBuild,
  String remoteTag,
) {
  final cur = _parseVersion('$currentVersion+$currentBuild');
  final rem = _parseVersion(remoteTag);

  for (var i = 0; i < 3; i++) {
    if (rem.parts[i] > cur.parts[i]) return true;
    if (rem.parts[i] < cur.parts[i]) return false;
  }
  return rem.build > cur.build;
}

class AppUpdater {
  static const _latestReleaseUrl =
      'https://api.github.com/repos/notkoushik/CRM/releases/latest';
  static const _releasesUrl =
      'https://api.github.com/repos/notkoushik/CRM/releases?per_page=10';

  static const _headers = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'Skylance-CRM-Mobile',
    'Cache-Control': 'no-cache',
  };

  static AppUpdateInfo? _parseReleaseForUpdate(
    Map<String, dynamic> data,
    PackageInfo pkg,
    String currentLabel,
  ) {
    if (data['draft'] == true || data['prerelease'] == true) return null;
    final tagName = (data['tag_name'] ?? '').toString();
    if (tagName.isEmpty) return null;

    final assets = (data['assets'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();
    final apkAsset = assets.cast<Map<String, dynamic>?>().firstWhere(
          (a) => (a?['name'] ?? '').toString().toLowerCase().endsWith('.apk'),
          orElse: () => null,
        );
    final apkUrl = (apkAsset?['browser_download_url'] ?? '').toString();
    if (apkUrl.isEmpty) return null;

    if (!isRemoteVersionNewer(pkg.version, pkg.buildNumber, tagName)) {
      return null;
    }

    final cleanLatest = tagName.replaceFirst(RegExp(r'^(mobile-v|v)'), '');
    return AppUpdateInfo(
      currentVersion: currentLabel,
      latestVersion: cleanLatest,
      tagName: tagName,
      releaseNotes: (data['body'] ?? '').toString().trim(),
      apkUrl: apkUrl,
    );
  }

  static Future<({AppUpdateInfo? update, String currentVersion})>
      checkForUpdate() async {
    final pkg = await PackageInfo.fromPlatform();
    final currentLabel = '${pkg.version}+${pkg.buildNumber}';

    // 1. Check /releases/latest first (always freshest on GitHub CDN).
    final latestRes = await http
        .get(Uri.parse(_latestReleaseUrl), headers: _headers)
        .timeout(const Duration(seconds: 12));

    if (latestRes.statusCode == 403 || latestRes.statusCode == 429) {
      throw Exception('GitHub API rate limit reached. Try again in a few minutes.');
    }
    if (latestRes.statusCode == 200) {
      final latestData = jsonDecode(latestRes.body) as Map<String, dynamic>;
      final update = _parseReleaseForUpdate(latestData, pkg, currentLabel);
      if (update != null) {
        return (update: update, currentVersion: currentLabel);
      }
      // If /releases/latest has an APK and it's not newer, we're up to date.
      final hasApk = (latestData['assets'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .any((a) => (a['name'] ?? '').toString().toLowerCase().endsWith('.apk'));
      if (hasApk) {
        return (update: null, currentVersion: currentLabel);
      }
    }

    // 2. Fallback to /releases?per_page=10 (e.g. if no releases yet or latest wasn't an APK).
    final res = await http
        .get(Uri.parse(_releasesUrl), headers: _headers)
        .timeout(const Duration(seconds: 12));

    if (res.statusCode == 404) {
      return (update: null, currentVersion: currentLabel);
    }
    if (res.statusCode == 403 || res.statusCode == 429) {
      throw Exception('GitHub API rate limit reached. Try again in a few minutes.');
    }
    if (res.statusCode != 200) {
      throw Exception('GitHub returned HTTP ${res.statusCode}');
    }

    final releases = (jsonDecode(res.body) as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>();

    for (final data in releases) {
      final update = _parseReleaseForUpdate(data, pkg, currentLabel);
      if (update != null) {
        return (update: update, currentVersion: currentLabel);
      }
    }

    return (update: null, currentVersion: currentLabel);
  }

  static Future<void> downloadAndInstall(
    String apkUrl, {
    required void Function(double? progress) onProgress,
  }) async {
    final client = http.Client();
    try {
      final request = http.Request('GET', Uri.parse(apkUrl));
      final response = await client.send(request);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('Download failed (HTTP ${response.statusCode})');
      }

      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/skylance_crm_update.apk');
      if (await file.exists()) {
        await file.delete();
      }
      final sink = file.openWrite();

      final total = response.contentLength ?? 0;
      var received = 0;

      await for (final chunk in response.stream) {
        sink.add(chunk);
        received += chunk.length;
        if (total > 0) {
          onProgress((received / total).clamp(0.0, 1.0));
        } else {
          onProgress(null);
        }
      }

      await sink.flush();
      await sink.close();

      final result = await OpenFilex.open(
        file.path,
        type: 'application/vnd.android.package-archive',
      );
      if (result.type != ResultType.done) {
        throw Exception(result.message);
      }
    } finally {
      client.close();
    }
  }
}
