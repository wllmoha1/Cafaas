class CafaasConfig {
  CafaasConfig._();

  /// Initial seed server URL (replaced automatically at runtime via discoveryUrls!).
  static const String singleServerUrl = 'https://applications-customized-diane-timer.trycloudflare.com';

  /// Permanent public auto-discovery pointers (never change, zero secrets).
  /// Whenever the PC tunnel restarts, start-cafaas-pc.bat updates server.json
  /// and all installed APKs switch automatically without rebuilding!
  static const List<String> discoveryUrls = [
    'https://raw.githubusercontent.com/wllmoha1/Cafaas/main/server.json',
    'https://api.github.com/repos/wllmoha1/Cafaas/contents/server.json?ref=main',
    'https://cdn.jsdelivr.net/gh/wllmoha1/Cafaas@main/server.json',
  ];

  /// Strict single-database lock: avoid silently writing/reading across mismatched DBs.
  static const List<String> defaultFallbackUrls = [];

  /// Allows ONLY HTTPS URLs on trusted CAFAAS / tunnel hosts.
  static bool isTrustedServerUrl(String raw) {
    final uri = Uri.tryParse(raw.trim());
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) return false;
    final h = uri.host.toLowerCase();
    return h.endsWith('.trycloudflare.com') ||
        h.endsWith('.lhr.life') ||
        h.endsWith('.railway.app') ||
        h.endsWith('.onrender.com') ||
        h.endsWith('.fly.dev') ||
        h == 'cafaas.so' ||
        h.endsWith('.cafaas.so');
  }

  /// Optional compile-time override for automated tests or custom domain deploys.
  static const String _definedUrl = String.fromEnvironment('API_URL');

  /// Optional comma-separated failover server URLs baked in at build time:
  /// --dart-define=FALLBACK_API_URLS=https://backup1.example.com,https://backup2.example.com
  static const String _definedFallbacks = String.fromEnvironment('FALLBACK_API_URLS');

  static String get defaultBaseUrl {
    if (_definedUrl.isNotEmpty) return _definedUrl;
    return singleServerUrl;
  }

  static List<String> get fallbackBaseUrls {
    if (_definedFallbacks.trim().isEmpty) return defaultFallbackUrls;
    return _definedFallbacks
        .split(',')
        .map((s) => s.trim().replaceAll(RegExp(r'/+$'), ''))
        .where((s) => s.isNotEmpty)
        .toList();
  }

  static List<String> get candidateBaseUrls {
    final seen = <String>{};
    final out = <String>[];
    for (final raw in [defaultBaseUrl, ...fallbackBaseUrls]) {
      final norm = raw.trim().replaceAll(RegExp(r'/+$'), '');
      if (norm.isNotEmpty && seen.add(norm)) out.add(norm);
    }
    return out;
  }

  static const List<Map<String, String>> paymentProviders = [
    {'id': 'EVC_PLUS', 'label': 'EVC Plus (Hormuud)'},
    {'id': 'SOMNET', 'label': 'Somnet'},
    {'id': 'ZAAD', 'label': 'ZAAD (Telesom)'},
    {'id': 'SAHAL', 'label': 'Sahal (Golis)'},
    {'id': 'EDAHAB', 'label': 'eDahab (Somtel)'},
    {'id': 'WAAFIPAY', 'label': 'WaafiPay (PIN Push)'},
  ];

  /// Detects Somali carrier wallet automatically from the payer phone prefix.
  static String detectProviderFromPhone(String rawPhone) {
    final digits = rawPhone
        .replaceAll(RegExp(r'\D'), '')
        .replaceFirst(RegExp(r'^252'), '')
        .replaceFirst(RegExp(r'^0'), '');
    if (digits.startsWith('68') || digits.startsWith('66')) return 'SOMNET';
    if (digits.startsWith('63')) return 'ZAAD';
    if (digits.startsWith('90')) return 'SAHAL';
    if (digits.startsWith('62') || digits.startsWith('65')) return 'EDAHAB';
    return 'EVC_PLUS'; // 61, 77, etc. (Hormuud EVC Plus)
  }

  static String providerLabel(String providerId) {
    for (final p in paymentProviders) {
      if (p['id'] == providerId) return p['label']!;
    }
    return providerId;
  }

  static String fmtMoney(num value) => '\$${value.toDouble().toStringAsFixed(2)}';

  static String fmtDateTime(String iso) {
    final dt = DateTime.tryParse(iso)?.toLocal();
    if (dt == null) return iso;
    final mm = dt.month.toString().padLeft(2, '0');
    final dd = dt.day.toString().padLeft(2, '0');
    final hh = dt.hour.toString().padLeft(2, '0');
    final min = dt.minute.toString().padLeft(2, '0');
    return '${dt.year}-$mm-$dd  $hh:$min';
  }
}
