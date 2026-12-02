import 'dart:convert';
import 'dart:typed_data';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class ApiException implements Exception {
  ApiException(this.statusCode, this.message, [this.body]);
  final int statusCode;
  final String message;
  final Map<String, dynamic>? body;

  @override
  String toString() => message;
}

/// Lightweight HTTP client for the CRM Express/Supabase backend.
/// Automatically persists `token` + `csrfToken` cookies and sends `X-CSRF-Token`
/// on all mutating requests.
class CrmApiClient {
  CrmApiClient({http.Client? httpClient})
    : _http = httpClient ?? http.Client();

  static const defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://crm-nine-virid-71.vercel.app',
  );

  static const _kBaseUrlKey = 'crm_base_url';
  static const _kCookiesKey = 'crm_cookies';
  static const _kCsrfKey = 'crm_csrf';

  final http.Client _http;
  String _baseUrl = defaultBaseUrl;
  final Map<String, String> _cookies = {};
  String? _csrfToken;

  String get baseUrl => _baseUrl;

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    final savedUrl = prefs.getString(_kBaseUrlKey);
    if (savedUrl != null && savedUrl.isNotEmpty) {
      _baseUrl = savedUrl;
    }
    final rawCookies = prefs.getString(_kCookiesKey);
    if (rawCookies != null && rawCookies.isNotEmpty) {
      final decoded = jsonDecode(rawCookies) as Map<String, dynamic>;
      _cookies.clear();
      decoded.forEach((k, v) => _cookies[k] = v.toString());
    }
    _csrfToken = prefs.getString(_kCsrfKey);
  }

  Future<void> setBaseUrl(String url) async {
    final cleaned = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (cleaned.isEmpty) return;
    _baseUrl = cleaned;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kBaseUrlKey, cleaned);
  }

  Future<void> clearSession() async {
    _cookies.clear();
    _csrfToken = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kCookiesKey);
    await prefs.remove(_kCsrfKey);
  }

  Future<void> _saveCookiesFromResponse(http.Response res) async {
    final setCookieHeader = res.headers['set-cookie'];
    if (setCookieHeader == null || setCookieHeader.isEmpty) return;

    // Split multiple Set-Cookie headers safely (ignoring Expires=Day, ... commas)
    final parts = setCookieHeader.split(RegExp(r',(?=[^;]+=[^;]+)'));
    for (final part in parts) {
      final firstSegment = part.split(';').first.trim();
      final eqIdx = firstSegment.indexOf('=');
      if (eqIdx <= 0) continue;
      final name = firstSegment.substring(0, eqIdx).trim();
      final value = firstSegment.substring(eqIdx + 1).trim();
      if (value.isEmpty) {
        _cookies.remove(name);
      } else {
        _cookies[name] = value;
      }
      if (name == 'csrfToken') {
        _csrfToken = Uri.decodeComponent(value);
      }
    }

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kCookiesKey, jsonEncode(_cookies));
    if (_csrfToken != null) {
      await prefs.setString(_kCsrfKey, _csrfToken!);
    }
  }

  Map<String, String> _buildHeaders({bool isMutation = false}) {
    final headers = <String, String>{'Content-Type': 'application/json'};
    if (_cookies.isNotEmpty) {
      headers['Cookie'] = _cookies.entries
          .map((e) => '${e.key}=${e.value}')
          .join('; ');
    }
    if (isMutation && _csrfToken != null && _csrfToken!.isNotEmpty) {
      headers['X-CSRF-Token'] = _csrfToken!;
    }
    return headers;
  }

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final uri = Uri.parse('$_baseUrl$path');
    final isMutation = method != 'GET' && method != 'HEAD';
    final headers = _buildHeaders(isMutation: isMutation);
    final encoded = body != null ? jsonEncode(body) : null;

    late http.Response res;
    switch (method) {
      case 'POST':
        res = await _http.post(uri, headers: headers, body: encoded);
        break;
      case 'PATCH':
        res = await _http.patch(uri, headers: headers, body: encoded);
        break;
      case 'DELETE':
        res = await _http.delete(uri, headers: headers, body: encoded);
        break;
      default:
        res = await _http.get(uri, headers: headers);
    }

    await _saveCookiesFromResponse(res);

    if (res.statusCode == 204 || res.body.isEmpty) {
      if (res.statusCode >= 400) {
        throw ApiException(res.statusCode, 'Request failed (${res.statusCode})');
      }
      return {};
    }

    final decoded = jsonDecode(res.body);
    final map = decoded is Map<String, dynamic>
        ? decoded
        : <String, dynamic>{'data': decoded};

    if (res.statusCode >= 400) {
      throw ApiException(
        res.statusCode,
        (map['error'] ?? 'Request failed (${res.statusCode})').toString(),
        map,
      );
    }
    return map;
  }

  Future<Uint8List> downloadBytes(String urlOrPath) async {
    final uri = urlOrPath.startsWith('http')
        ? Uri.parse(urlOrPath)
        : Uri.parse(_baseUrl).resolve(urlOrPath);
    final headers = <String, String>{};
    if (_cookies.isNotEmpty) {
      headers['Cookie'] = _cookies.entries
          .map((e) => '${e.key}=${e.value}')
          .join('; ');
    }
    final res = await _http.get(uri, headers: headers).timeout(
          const Duration(seconds: 20),
        );
    if (res.statusCode >= 400) {
      throw ApiException(res.statusCode, 'Download failed (${res.statusCode})');
    }
    return res.bodyBytes;
  }
}
