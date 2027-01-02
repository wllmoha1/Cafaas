import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../config/app_config.dart';
import '../models/models.dart';

class ApiException implements Exception {
  final String message;
  final int statusCode;
  final bool isHtmlChallenge;
  final bool isNetworkError;

  ApiException(
    this.message,
    this.statusCode, {
    this.isHtmlChallenge = false,
    this.isNetworkError = false,
  });

  @override
  String toString() => message;
}

class CafaasApiClient {
  static const _tokenKey = 'cafaas_jwt_token';
  static const _baseUrlKey = 'cafaas_base_url';
  static const _cachedConfigKey = 'cafaas_cached_config';
  static const Duration requestTimeout = Duration(seconds: 45);

  String baseUrl;
  final List<String> _candidateUrls;
  final http.Client _httpClient = http.Client();
  String? _token;
  DateTime? _lastDiscoveryAt;
  Future<String?>? _activeDiscovery;

  CafaasApiClient({String? baseUrl, List<String>? fallbackUrls})
      : baseUrl = _normalizeBaseUrl(baseUrl ?? CafaasConfig.defaultBaseUrl),
        _candidateUrls = _buildCandidates(
          baseUrl ?? CafaasConfig.defaultBaseUrl,
          fallbackUrls ?? CafaasConfig.fallbackBaseUrls,
        );

  static List<String> _buildCandidates(String primary, List<String> fallbacks) {
    final seen = <String>{};
    final list = <String>[];
    for (final u in [primary, ...fallbacks]) {
      final norm = _normalizeBaseUrl(u);
      if (seen.add(norm)) list.add(norm);
    }
    return list;
  }

  void dispose() {
    _httpClient.close();
  }

  static String _normalizeBaseUrl(String raw) {
    var trimmed = raw.trim().replaceAll(RegExp(r'/+$'), '');
    if (trimmed.isEmpty) return CafaasConfig.defaultBaseUrl;
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      final isLocalIp = RegExp(r'^(localhost|127\.|10\.|192\.168\.|172\.)').hasMatch(trimmed);
      trimmed = isLocalIp ? 'http://$trimmed' : 'https://$trimmed';
    }
    return trimmed;
  }

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    _token = prefs.getString(_tokenKey);
    final saved = prefs.getString(_baseUrlKey);
    if (saved != null &&
        CafaasConfig.isTrustedServerUrl(saved) &&
        !saved.contains('cafaas-api-production.up.railway.app') &&
        !saved.contains('taught-demographic-raleigh-emphasis.trycloudflare.com')) {
      baseUrl = _normalizeBaseUrl(saved);
    } else {
      baseUrl = _normalizeBaseUrl(CafaasConfig.defaultBaseUrl);
    }
  }

  /// Fetches the latest live server URL from permanent discoveryUrls (server.json).
  /// Validates strict HTTPS + trusted host allowlist + GET /api/health == 200.
  Future<String?> discoverLatestServer({bool force = false}) {
    if (!force && _lastDiscoveryAt != null) {
      final elapsed = DateTime.now().difference(_lastDiscoveryAt!);
      if (elapsed < const Duration(seconds: 25)) return Future<String?>.value(null);
    }
    if (_activeDiscovery != null) return _activeDiscovery!;

    final fut = _runDiscovery();
    _activeDiscovery = fut;
    fut.whenComplete(() => _activeDiscovery = null);
    return fut;
  }

  Future<String?> _runDiscovery() async {
    _lastDiscoveryAt = DateTime.now();
    final ts = DateTime.now().millisecondsSinceEpoch;
    for (final rawPointer in CafaasConfig.discoveryUrls) {
      try {
        final sep = rawPointer.contains('?') ? '&' : '?';
        final ptrUri = Uri.parse('$rawPointer${sep}t=$ts');
        final headers = rawPointer.contains('api.github.com')
            ? {'Accept': 'application/vnd.github.raw', 'Cache-Control': 'no-cache'}
            : {'Accept': 'application/json', 'Cache-Control': 'no-cache'};
        final res = await _httpClient
            .get(ptrUri, headers: headers)
            .timeout(const Duration(seconds: 15));
        if (res.statusCode != 200) continue;
        final cleanBody = res.body.replaceFirst('\uFEFF', '').trimLeft();
        final parsed = jsonDecode(cleanBody);
        if (parsed is! Map<String, dynamic>) continue;
        final candidateRaw = (parsed['apiUrl'] ?? '').toString().trim();
        if (!CafaasConfig.isTrustedServerUrl(candidateRaw)) continue;
        final candidate = _normalizeBaseUrl(candidateRaw);

        // Verify candidate actually answers as CAFAAS API before saving
        final check = await _httpClient
            .get(Uri.parse('$candidate/api/health'), headers: {'Accept': 'application/json'})
            .timeout(const Duration(seconds: 15));
        if (check.statusCode != 200) continue;
        final h = jsonDecode(check.body.replaceFirst('\uFEFF', '').trimLeft());
        if (h is Map<String, dynamic> && h['status'] == 'ok') {
          if (candidate != baseUrl) {
            await setBaseUrl(candidate);
            return candidate;
          }
          await setBaseUrl(candidate);
          return null;
        }
      } catch (_) {
        // Try next discovery pointer silently
      }
    }
    return null;
  }

  String? get token => _token;
  bool get isAuthenticated => _token != null && _token!.isNotEmpty;

  Future<void> setBaseUrl(String url) async {
    baseUrl = _normalizeBaseUrl(url);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_baseUrlKey, baseUrl);
  }

  Future<void> setToken(String? token) async {
    _token = token;
    final prefs = await SharedPreferences.getInstance();
    if (token == null || token.isEmpty) {
      await prefs.remove(_tokenKey);
    } else {
      await prefs.setString(_tokenKey, token);
    }
  }

  bool _looksLikeHtmlChallenge(http.Response res) {
    final ct = (res.headers['content-type'] ?? '').toLowerCase();
    final body = res.body.trimLeft().toLowerCase();
    return ct.contains('text/html') ||
        body.contains('aes.js') ||
        body.contains('__test') ||
        body.startsWith('<!doctype html') ||
        body.startsWith('<html');
  }

  String _htmlChallengeMessage(http.Response res) {
    final lower = res.body.toLowerCase();
    if (lower.contains('aes.js') || lower.contains('__test')) {
      return 'Server-kan wuxuu ku xiran yahay ilaalin browser (aes.js) oo app-ka mobile-ka ka xanibaysa API-ga.';
    }
    return 'Server-ku ($baseUrl) wuxuu soo celiyay bog HTML ah halkii JSON laga sugayay (${res.statusCode}).';
  }

  Map<String, dynamic> _requireMap(dynamic val, String label) {
    if (val is Map<String, dynamic>) return val;
    throw ApiException(
      'Server-ku ma soo celin $label oo sax ah. Fadlan hubi in cinwaanka server-ku sax yahay.',
      502,
    );
  }

  Future<Map<String, dynamic>> _executeHttpOnce({
    required String method,
    required Uri uri,
    required Map<String, String> headers,
    Map<String, dynamic>? body,
    required Duration limit,
  }) async {
    http.Response res;
    switch (method) {
      case 'GET':
        res = await _httpClient.get(uri, headers: headers).timeout(limit);
        break;
      case 'POST':
        res = await _httpClient
            .post(uri, headers: headers, body: jsonEncode(body ?? {}))
            .timeout(limit);
        break;
      case 'PATCH':
        res = await _httpClient
            .patch(uri, headers: headers, body: jsonEncode(body ?? {}))
            .timeout(limit);
        break;
      case 'PUT':
        res = await _httpClient
            .put(uri, headers: headers, body: jsonEncode(body ?? {}))
            .timeout(limit);
        break;
      default:
        throw ApiException('Unsupported HTTP method $method', 500);
    }

    if (_looksLikeHtmlChallenge(res)) {
      throw ApiException(
        _htmlChallengeMessage(res),
        res.statusCode,
        isHtmlChallenge: true,
      );
    }

    Map<String, dynamic> decoded = {};
    final raw = res.body.trim();
    if (raw.isNotEmpty) {
      try {
        final parsed = jsonDecode(raw);
        if (parsed is Map<String, dynamic>) {
          decoded = parsed;
        } else {
          throw const FormatException('Root JSON is not an object');
        }
      } catch (_) {
        if (res.statusCode >= 400) {
          throw ApiException('Khalad server (${res.statusCode}).', res.statusCode);
        }
        throw ApiException(
          'Jawaabta server-ka (${uri.origin}) ma aha JSON sax ah. Fadlan hubi cinwaanka API-ga.',
          res.statusCode,
        );
      }
    }

    if (res.statusCode >= 400) {
      throw ApiException(
        (decoded['error'] ?? 'Khalad xiriirka ah (${res.statusCode})').toString(),
        res.statusCode,
      );
    }
    return decoded;
  }

  bool _isSafeToRetry(String method, String path) {
    if (method == 'GET' || method == 'PUT') return true;
    // Never blindly retry booking, rebooking, or payment mutation endpoints.
    if (path.contains('/tickets/book') ||
        path.contains('/rebook') ||
        path.contains('/payments/')) {
      return false;
    }
    // Safe read/auth/idempotent admin status endpoints may retry once on transient drop.
    return path.startsWith('/api/auth/login') ||
        path.startsWith('/api/auth/verify-otp') ||
        path.startsWith('/api/admin/whatsapp/outbox/') ||
        path.startsWith('/api/admin/email/outbox/');
  }

  bool _isRetryableStatus(int code) => code == 502 || code == 503 || code == 504 || code == 429;

  String _formatNetworkError(Object err, String root) {
    if (err is TimeoutException) {
      return 'Server-ku ($root) waqtigii loogu talagalay kuma soo jawaabin. Hubi xawaaraha internet-kaaga ama sug wax yar oo mar kale isku day.';
    }
    if (err is SocketException) {
      final msg = err.message.toLowerCase();
      if (msg.contains('failed host lookup') || msg.contains('no address associated')) {
        return 'DNS-ka shabakaddaada ma heli karin server-ka ($root). Isku day Wi-Fi/Mobile Data kale ama DNS 1.1.1.1.';
      }
      return 'Lama xiriiri karo server-ka ($root). Hubi in Wi-Fi ama Mobile Data-gu shaqeynayo.';
    }
    if (err is HandshakeException) {
      return 'Xiriirka amniga ah (HTTPS) ee server-ka ($root) wuu go\'ay. Hubi taariikhda/saacadda taleefanka ama shabakadda.';
    }
    return 'Khalad shabakad ah: $err';
  }

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool auth = true,
    String? overrideBaseUrl,
    Duration? timeout,
    bool allowDiscoveryRetry = true,
  }) async {
    final headers = <String, String>{
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Connection': 'keep-alive',
      if (auth && _token != null) 'Authorization': 'Bearer $_token',
    };

    final roots = overrideBaseUrl != null
        ? <String>[_normalizeBaseUrl(overrideBaseUrl)]
        : <String>[
            baseUrl,
            ..._candidateUrls.where((u) => u != baseUrl && !u.contains('applications-customized-diane-timer')),
          ];

    final canRetry = _isSafeToRetry(method, path);
    final maxAttemptsPerRoot = canRetry ? (method == 'GET' ? 3 : 2) : 1;
    final limit = timeout ?? requestTimeout;
    ApiException? lastError;

    for (final root in roots) {
      final Uri uri;
      try {
        uri = Uri.parse('$root$path');
      } catch (_) {
        throw ApiException('Cinwaanka server-ku ma saxna: $root', 400);
      }

      for (var attempt = 1; attempt <= maxAttemptsPerRoot; attempt++) {
        try {
          final decoded = await _executeHttpOnce(
            method: method,
            uri: uri,
            headers: headers,
            body: body,
            limit: limit,
          );
          if (overrideBaseUrl == null && root != baseUrl) {
            baseUrl = root;
          }
          return decoded;
        } on ApiException catch (e) {
          lastError = e;
          final deadTunnel = e.statusCode == 530 || e.isHtmlChallenge;
          final retryStatus = _isRetryableStatus(e.statusCode) || deadTunnel;
          if (!retryStatus) {
            rethrow;
          }
          if (deadTunnel && allowDiscoveryRetry && overrideBaseUrl == null) {
            final discovered = await discoverLatestServer(force: true);
            if (discovered != null && discovered != root) {
              return _request(
                method,
                path,
                body: body,
                auth: auth,
                timeout: timeout,
                allowDiscoveryRetry: false,
              );
            }
          }
          if (!canRetry) {
            if (retryStatus && root != roots.last) break;
            rethrow;
          }
          if (attempt < maxAttemptsPerRoot) {
            final delayMs = 600 * attempt * attempt;
            await Future<void>.delayed(Duration(milliseconds: delayMs));
            continue;
          }
        } on TimeoutException catch (e) {
          lastError = ApiException(
            _formatNetworkError(e, root),
            408,
            isNetworkError: true,
          );
          if (attempt < maxAttemptsPerRoot) {
            await Future<void>.delayed(Duration(milliseconds: 700 * attempt));
            continue;
          }
        } on SocketException catch (e) {
          lastError = ApiException(
            _formatNetworkError(e, root),
            0,
            isNetworkError: true,
          );
          if (attempt < maxAttemptsPerRoot) {
            await Future<void>.delayed(Duration(milliseconds: 600 * attempt));
            continue;
          }
        } on HandshakeException catch (e) {
          lastError = ApiException(
            _formatNetworkError(e, root),
            0,
            isNetworkError: true,
          );
          if (attempt < maxAttemptsPerRoot) {
            await Future<void>.delayed(Duration(milliseconds: 600 * attempt));
            continue;
          }
        } on http.ClientException catch (e) {
          lastError = ApiException(
            _formatNetworkError(e, root),
            0,
            isNetworkError: true,
          );
          if (attempt < maxAttemptsPerRoot) {
            await Future<void>.delayed(Duration(milliseconds: 600 * attempt));
            continue;
          }
        }
      }
    }

    // Automatic self-heal: if current server died (e.g. PC tunnel rotated),
    // fetch latest URL from server.json and retry seamlessly!
    if (allowDiscoveryRetry && overrideBaseUrl == null) {
      final discovered = await discoverLatestServer(force: true);
      if (discovered != null && discovered.isNotEmpty) {
        return _request(
          method,
          path,
          body: body,
          auth: auth,
          timeout: timeout,
          allowDiscoveryRetry: false,
        );
      }
    }

    throw lastError ??
        ApiException(
          'Lama xiriiri karo server-ka ($baseUrl). Hubi Wi-Fi ama Mobile Data-gaaga.',
          0,
          isNetworkError: true,
        );
  }

  /// Lightweight background wake-up & auto-discovery refresh on app open.
  Future<void> warmUp() async {
    try {
      final res = await _httpClient
          .get(Uri.parse('$baseUrl/api/ping'))
          .timeout(const Duration(seconds: 6));
      if (res.statusCode == 200) return;
    } catch (_) {
      // Fall through to discovery
    }
    await discoverLatestServer(force: true);
  }

  /// Checks GET /api/health to diagnose connectivity or InfinityFree aes.js blocks.
  Future<ServerCheckResult> testConnection({String? overrideUrl}) async {
    try {
      final json = await _request(
        'GET',
        '/api/health',
        auth: false,
        overrideBaseUrl: overrideUrl,
        timeout: const Duration(seconds: 10),
      );
      if (json['status'] == 'ok') {
        final svc = (json['service'] ?? 'CAFAAS API').toString();
        return ServerCheckResult(
          ok: true,
          service: svc,
          statusCode: 200,
          message: 'Xiriirku wuu shaqeynayaa ($svc)',
        );
      }
      return const ServerCheckResult(
        ok: false,
        statusCode: 502,
        message: 'Server-ku wuu jawaabay laakiin ma xaqiijin CAFAAS API (/api/health).',
      );
    } on ApiException catch (e) {
      return ServerCheckResult(
        ok: false,
        isHtmlChallenge: e.isHtmlChallenge,
        statusCode: e.statusCode,
        message: e.message,
      );
    } catch (e) {
      return ServerCheckResult(
        ok: false,
        message: 'Lama tijaabin karin server-ka: $e',
      );
    }
  }

  // ── Public Config & Routes ────────────────────────────────────────────
  Future<PublicAppConfig?> loadCachedConfig() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_cachedConfigKey);
      if (raw == null || raw.isEmpty) return null;
      final parsed = jsonDecode(raw);
      if (parsed is Map<String, dynamic>) {
        return PublicAppConfig.fromJson(parsed);
      }
    } catch (_) {}
    return null;
  }

  Future<PublicAppConfig> getPublicConfig() async {
    final json = await _request('GET', '/api/config', auth: false);
    final cfg = PublicAppConfig.fromJson(json);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_cachedConfigKey, jsonEncode(json));
    } catch (_) {}
    return cfg;
  }

  Future<List<RouteItem>> getRoutes() async {
    final json = await _request('GET', '/api/trips/routes', auth: false);
    return ((json['routes'] as List?) ?? [])
        .whereType<Map<String, dynamic>>()
        .map(RouteItem.fromJson)
        .toList();
  }

  // ── Auth ──────────────────────────────────────────────────────────────
  Future<Map<String, dynamic>> requestOtp(
    String identifier, {
    String channel = 'whatsapp',
    String purpose = 'login',
  }) =>
      _request(
        'POST',
        '/api/auth/request-otp',
        body: {
          'identifier': identifier,
          'phone': identifier,
          'channel': channel,
          'purpose': purpose,
        },
        auth: false,
      );

  Future<Map<String, dynamic>> forgotPassword(
    String identifier, {
    String channel = 'whatsapp',
  }) =>
      _request(
        'POST',
        '/api/auth/forgot-password',
        body: {
          'identifier': identifier,
          'phone': identifier,
          'channel': channel,
        },
        auth: false,
      );

  Future<String> verifyResetOtp({
    required String identifier,
    required String code,
  }) async {
    final json = await _request(
      'POST',
      '/api/auth/verify-reset-otp',
      body: {
        'identifier': identifier,
        'phone': identifier,
        'code': code,
      },
      auth: false,
    );
    final tok = json['resetToken']?.toString();
    if (tok == null || tok.isEmpty) {
      throw ApiException('Server-ku ma soo celin xaqiijinta OTP.', 502);
    }
    return tok;
  }

  Future<String> resetPassword({
    String? resetToken,
    String? phone,
    String? code,
    required String newPassword,
  }) async {
    final json = await _request(
      'POST',
      '/api/auth/reset-password',
      body: {
        if (resetToken != null && resetToken.isNotEmpty) 'resetToken': resetToken,
        if (phone != null && phone.isNotEmpty) 'identifier': phone,
        if (phone != null && phone.isNotEmpty) 'phone': phone,
        if (code != null && code.isNotEmpty) 'code': code,
        'newPassword': newPassword,
      },
      auth: false,
    );
    return (json['message'] ?? 'Furahaaga sirta ah si guul ah ayaa loo beddelay!').toString();
  }

  Future<Map<String, dynamic>> requestRegistrationOtp(Map<String, dynamic> payload) =>
      _request(
        'POST',
        '/api/auth/register/request-otp',
        body: payload,
        auth: false,
      );

  Future<Map<String, dynamic>> resendRegistrationOtp({
    required String registrationId,
    String? channel,
    String? email,
  }) =>
      _request(
        'POST',
        '/api/auth/register/resend-otp',
        body: {
          'registrationId': registrationId,
          if (channel != null) 'channel': channel,
          if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
        },
        auth: false,
      );

  Future<Map<String, dynamic>> verifyRegistrationOtp({
    required String registrationId,
    required String code,
  }) async {
    final json = await _request(
      'POST',
      '/api/auth/register/verify',
      body: {
        'registrationId': registrationId,
        'code': code,
      },
      auth: false,
    );
    final tok = json['token']?.toString();
    if (tok == null || tok.isEmpty) {
      throw ApiException('Server-ku ma soo celin token-ka xaqiijinta.', 502);
    }
    await setToken(tok);
    return json;
  }

  Future<UserProfile> verifyOtp(String identifier, String code, {String? fullName}) async {
    final json = await _request(
      'POST',
      '/api/auth/verify-otp',
      body: {
        'identifier': identifier,
        'phone': identifier,
        'code': code,
        if (fullName != null) 'fullName': fullName,
      },
      auth: false,
    );
    final userMap = _requireMap(json['user'], 'xogta akoonka');
    final tok = json['token']?.toString();
    if (tok == null || tok.isEmpty) {
      throw ApiException('Server-ku ma soo celin token-ka gelitaanka.', 502);
    }
    await setToken(tok);
    return UserProfile.fromJson(userMap);
  }

  Future<UserProfile> login(String phone, String password) async {
    final json = await _request(
      'POST',
      '/api/auth/login',
      body: {'phone': phone, 'password': password},
      auth: false,
    );
    final userMap = _requireMap(json['user'], 'xogta akoonka');
    final tok = json['token']?.toString();
    if (tok == null || tok.isEmpty) {
      throw ApiException('Server-ku ma soo celin token-ka gelitaanka.', 502);
    }
    await setToken(tok);
    return UserProfile.fromJson(userMap);
  }

  Future<UserProfile> registerPassenger({
    required String fullName,
    required String phone,
    required String password,
    String? email,
  }) async {
    final json = await _request(
      'POST',
      '/api/auth/register',
      body: {
        'fullName': fullName,
        'phone': phone,
        'password': password,
        if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
      },
      auth: false,
    );
    final userMap = _requireMap(json['user'], 'xogta akoonka');
    final tok = json['token']?.toString();
    if (tok == null || tok.isEmpty) {
      throw ApiException('Server-ku ma soo celin token-ka is-diiwaangelinta.', 502);
    }
    await setToken(tok);
    return UserProfile.fromJson(userMap);
  }

  Future<Map<String, dynamic>> applyAsDriver(Map<String, dynamic> payload) async {
    final json = await _request('POST', '/api/auth/driver-register', body: payload, auth: false);
    final tok = json['token']?.toString();
    if (tok != null && tok.isNotEmpty) {
      await setToken(tok);
    }
    return json;
  }

  Future<void> contactCafaas({
    required String senderName,
    required String senderPhone,
    required String subject,
    required String message,
  }) async {
    await _request(
      'POST',
      '/api/auth/contact-cafaas',
      body: {
        'senderName': senderName,
        'senderPhone': senderPhone,
        'subject': subject,
        'message': message,
      },
      auth: false,
    );
  }

  Future<UserProfile> getMe() async {
    final json = await _request('GET', '/api/auth/me');
    if (json['id'] == null) {
      throw ApiException('Server-ku ma soo celin xogta profile-ka.', 502);
    }
    return UserProfile.fromJson(json);
  }

  Future<UserProfile> updateProfile({
    String? fullName,
    String? email,
    String? language,
  }) async {
    final json = await _request(
      'PATCH',
      '/api/auth/me',
      body: {
        if (fullName != null) 'fullName': fullName.trim(),
        if (email != null) 'email': email.trim(),
        if (language != null) 'language': language,
      },
    );
    if (json['id'] == null) {
      throw ApiException('Server-ku ma xaqiijin cusbooneysiinta profile-ka.', 502);
    }
    return UserProfile.fromJson(json);
  }

  Future<String> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    final json = await _request(
      'POST',
      '/api/auth/change-password',
      body: {
        'currentPassword': currentPassword,
        'newPassword': newPassword,
      },
    );
    return (json['message'] ?? 'Furaha sirta ah si guul ah ayaa loo beddelay.').toString();
  }

  // ── Trips & Seats ─────────────────────────────────────────────────────
  Future<List<TripItem>> searchTrips({String? origin, String? destination}) async {
    final params = <String, String>{};
    if (origin != null && origin.trim().isNotEmpty) params['origin'] = origin.trim();
    if (destination != null && destination.trim().isNotEmpty) params['destination'] = destination.trim();
    final qs = Uri(queryParameters: params).query;
    final json = await _request('GET', '/api/trips${qs.isNotEmpty ? '?$qs' : ''}', auth: false);
    return ((json['trips'] as List?) ?? [])
        .whereType<Map<String, dynamic>>()
        .map(TripItem.fromJson)
        .toList();
  }

  Future<TripItem> getTripDetail(String tripId) async {
    final json = await _request('GET', '/api/trips/$tripId', auth: false);
    return TripItem.fromJson(_requireMap(json['trip'], 'xogta safarka'));
  }

  // ── Tickets & Rebooking ───────────────────────────────────────────────
  Future<BookingResponse> bookTicketWithPayment({
    required String tripId,
    required int seatNumber,
    required String passengerName,
    required String passengerPhone,
    required bool rebookingAddonSelected,
    required String autoPayProvider,
    required String paymentPhone,
    bool useWalletCredit = false,
  }) async {
    final json = await _request(
      'POST',
      '/api/tickets/book',
      body: {
        'tripId': tripId,
        'seatNumber': seatNumber,
        'passengerName': passengerName,
        'passengerPhone': passengerPhone,
        'rebookingAddonSelected': rebookingAddonSelected,
        'autoPayProvider': autoPayProvider,
        'paymentPhone': paymentPhone,
        'useWalletCredit': useWalletCredit,
      },
    );
    final ticket = TicketItem.fromJson(_requireMap(json['ticket'], 'xogta tikidka'));
    final payRaw = json['payment'] is Map<String, dynamic>
        ? json['payment'] as Map<String, dynamic>
        : null;
    return BookingResponse(
      ticket: ticket,
      payment: payRaw != null ? PaymentLaunchResult.fromJson(payRaw) : null,
    );
  }

  Future<Map<String, dynamic>> getPaymentStatus(String paymentId) =>
      _request('GET', '/api/payments/$paymentId/status');

  Future<TicketItem> confirmPaymentSandbox(String paymentId) async {
    final json = await _request('POST', '/api/payments/$paymentId/confirm-sandbox');
    return TicketItem.fromJson(_requireMap(json['ticket'], 'xogta tikidka'));
  }

  Future<TicketItem> bookTicket({
    required String tripId,
    required int seatNumber,
    required String passengerName,
    required String passengerPhone,
    required bool rebookingAddonSelected,
    required String autoPayProvider,
    required String paymentPhone,
    bool useWalletCredit = false,
  }) async {
    final res = await bookTicketWithPayment(
      tripId: tripId,
      seatNumber: seatNumber,
      passengerName: passengerName,
      passengerPhone: passengerPhone,
      rebookingAddonSelected: rebookingAddonSelected,
      autoPayProvider: autoPayProvider,
      paymentPhone: paymentPhone,
      useWalletCredit: useWalletCredit,
    );
    return res.ticket;
  }

  Future<List<TicketItem>> getMyTickets() async {
    final json = await _request('GET', '/api/tickets/mine');
    return ((json['tickets'] as List?) ?? [])
        .whereType<Map<String, dynamic>>()
        .map(TicketItem.fromJson)
        .toList();
  }

  Future<TicketItem> getTicket(String ticketId) async {
    final json = await _request('GET', '/api/tickets/$ticketId');
    return TicketItem.fromJson(_requireMap(json['ticket'], 'xogta tikidka'));
  }

  Future<Map<String, dynamic>> getRebookQuote(String ticketId, {String? newTripId}) async {
    final q = newTripId != null ? '?newTripId=$newTripId' : '';
    return _request('GET', '/api/tickets/$ticketId/rebook-quote$q');
  }

  Future<BookingResponse> rebookTicketWithPayment({
    required String ticketId,
    required String newTripId,
    required int newSeatNumber,
    String? autoPayProvider,
    String? paymentPhone,
  }) async {
    final json = await _request(
      'POST',
      '/api/tickets/$ticketId/rebook',
      body: {
        'newTripId': newTripId,
        'newSeatNumber': newSeatNumber,
        if (autoPayProvider != null) 'autoPayProvider': autoPayProvider,
        if (paymentPhone != null) 'paymentPhone': paymentPhone,
      },
    );
    final ticket = TicketItem.fromJson(_requireMap(json['newTicket'], 'xogta tikidka cusub'));
    final payRaw = json['payment'] is Map<String, dynamic>
        ? json['payment'] as Map<String, dynamic>
        : null;
    return BookingResponse(
      ticket: ticket,
      payment: payRaw != null ? PaymentLaunchResult.fromJson(payRaw) : null,
    );
  }

  Future<TicketItem> rebookTicket({
    required String ticketId,
    required String newTripId,
    required int newSeatNumber,
    String? autoPayProvider,
    String? paymentPhone,
  }) async {
    final res = await rebookTicketWithPayment(
      ticketId: ticketId,
      newTripId: newTripId,
      newSeatNumber: newSeatNumber,
      autoPayProvider: autoPayProvider,
      paymentPhone: paymentPhone,
    );
    return res.ticket;
  }

  Future<void> reviewTicket(String ticketId, int rating, String comment) async {
    await _request('POST', '/api/tickets/$ticketId/review', body: {
      'rating': rating,
      'comment': comment,
    });
  }

  // ── Driver Operations ─────────────────────────────────────────────────
  Future<Map<String, dynamic>> getDriverDashboard() => _request('GET', '/api/driver/me');

  Future<Map<String, dynamic>> addVehicle(Map<String, dynamic> payload) =>
      _request('POST', '/api/driver/vehicles', body: payload);

  Future<Map<String, dynamic>> publishTrip(Map<String, dynamic> payload) =>
      _request('POST', '/api/trips', body: payload);

  Future<List<Map<String, dynamic>>> getTripPassengers(String tripId) async {
    final json = await _request('GET', '/api/trips/$tripId/passengers');
    return ((json['passengers'] as List?) ?? []).whereType<Map<String, dynamic>>().toList();
  }

  Future<Map<String, dynamic>> checkInTicket(String tripId, {String? pnrCode, String? qrToken}) =>
      _request('POST', '/api/trips/$tripId/check-in', body: {
        if (pnrCode != null) 'pnrCode': pnrCode,
        if (qrToken != null) 'qrToken': qrToken,
      });

  Future<void> updateTripStatus(String tripId, String status, {int delayMinutes = 0, String? message}) =>
      _request('PATCH', '/api/trips/$tripId/status', body: {
        'status': status,
        'delayMinutes': delayMinutes,
        if (message != null && message.isNotEmpty) 'message': message,
      });

  Future<Map<String, dynamic>> closeBoarding(String tripId) =>
      _request('POST', '/api/trips/$tripId/close-boarding');

  Future<Map<String, dynamic>> cancelTrip(String tripId, String reason) =>
      _request('POST', '/api/trips/$tripId/cancel', body: {'reason': reason});

  Future<void> sendDriverContact(String subject, String message) =>
      _request('POST', '/api/driver/contact', body: {'subject': subject, 'message': message});

  // ── Admin Mobile WhatsApp OTP Dispatcher ──────────────────────────────
  Future<Map<String, dynamic>> getAdminOverview() => _request('GET', '/api/admin/overview');

  Future<Map<String, dynamic>> getWhatsappOutbox() => _request('GET', '/api/admin/whatsapp/outbox');

  Future<void> markWhatsappSent(String id) async {
    await _request('POST', '/api/admin/whatsapp/outbox/$id/mark-sent');
  }

  Future<void> cancelWhatsappItem(String id) async {
    await _request('POST', '/api/admin/whatsapp/outbox/$id/cancel');
  }

  Future<Map<String, dynamic>> testWhatsappGateway({String? toPhone}) => _request(
        'POST',
        '/api/admin/whatsapp/test',
        body: {if (toPhone != null && toPhone.trim().isNotEmpty) 'toPhone': toPhone.trim()},
      );
}
