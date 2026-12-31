class CafaasConfig {
  CafaasConfig._();

  /// Primary production server for CAFAAS (Railway EU West — fast on all Somali networks).
  static const String singleServerUrl = 'https://cafaas-api-production.up.railway.app';

  /// Automatic fallback server(s) tried if primary ever has an outage or ISP block.
  static const List<String> defaultFallbackUrls = [
    'https://cafaas-api.onrender.com',
  ];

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
