import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../theme/cafaas_theme.dart';
import 'status_badge.dart';

/// Admin Mobile Console & Personal WhatsApp OTP Dispatcher (+252619232487).
/// Polls the live server queue every 6 seconds and opens WhatsApp directly with the
/// pre-filled OTP message so the Admin can dispatch personally with one tap.
class AdminWhatsappScreen extends StatefulWidget {
  final CafaasApiClient api;
  final PublicAppConfig? config;
  final VoidCallback? onLogout;
  final VoidCallback? onRefreshConfig;

  const AdminWhatsappScreen({
    super.key,
    required this.api,
    this.config,
    this.onLogout,
    this.onRefreshConfig,
  });

  @override
  State<AdminWhatsappScreen> createState() => _AdminWhatsappScreenState();
}

class _AdminWhatsappScreenState extends State<AdminWhatsappScreen> {
  Timer? _poller;
  bool _loading = true;
  bool _refreshing = false;
  String? _error;

  String _senderPhone = '+252619232487';
  String _mode = 'admin_queue';
  bool _cloudConfigured = false;
  bool _ultramsgConfigured = false;
  bool _greenConfigured = false;
  bool _evolutionConfigured = false;
  bool _webhookConfigured = false;
  bool _testingGateway = false;
  List<WhatsappOutboxItem> _items = [];
  Map<String, dynamic> _metrics = {};
  int _lastPendingCount = 0;

  @override
  void initState() {
    super.initState();
    _load(initial: true);
    _poller = Timer.periodic(const Duration(seconds: 6), (_) {
      if (mounted && !_refreshing) _load();
    });
  }

  @override
  void dispose() {
    _poller?.cancel();
    super.dispose();
  }

  Future<void> _load({bool initial = false}) async {
    if (initial) {
      setState(() {
        _loading = true;
        _error = null;
      });
    } else {
      _refreshing = true;
    }

    try {
      final results = await Future.wait([
        widget.api.getWhatsappOutbox(),
        widget.api.getAdminOverview(),
      ]);
      final wa = results[0];
      final ov = results[1];
      final rawItems = ((wa['items'] as List?) ?? [])
          .whereType<Map<String, dynamic>>()
          .map(WhatsappOutboxItem.fromJson)
          .toList();
      final pendingCount = rawItems.where((i) => i.status == 'PENDING').length;

      if (!mounted) return;
      final hasNewPending = !initial && pendingCount > _lastPendingCount;
      setState(() {
        _items = rawItems;
        _senderPhone = (wa['senderPhone'] ?? '+252619232487').toString();
        _mode = (wa['mode'] ?? 'admin_queue').toString();
        _cloudConfigured = wa['cloudApiConfigured'] == true;
        _ultramsgConfigured = wa['ultramsgConfigured'] == true;
        _greenConfigured = wa['greenApiConfigured'] == true;
        _evolutionConfigured = wa['evolutionConfigured'] == true;
        _webhookConfigured = wa['webhookConfigured'] == true;
        _metrics = (ov['metrics'] as Map<String, dynamic>?) ?? {};
        _lastPendingCount = pendingCount;
        _error = null;
      });

      if (hasNewPending) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Color(0xFF15803D),
            content: Text('Codsi WhatsApp OTP cusub ayaa soo dhacay!'),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      _refreshing = false;
      if (mounted && _loading) setState(() => _loading = false);
    }
  }

  Future<void> _testGateway() async {
    setState(() => _testingGateway = true);
    try {
      final res = await widget.api.testWhatsappGateway(toPhone: _senderPhone);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: res['ok'] == true ? const Color(0xFF15803D) : CafaasTheme.ink,
          content: Text((res['message'] ?? 'Tijaabada way dhammaatay.').toString()),
        ),
      );
      _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(backgroundColor: CafaasTheme.danger, content: Text(e.toString())),
        );
      }
    } finally {
      if (mounted) setState(() => _testingGateway = false);
    }
  }

  String _modePillLabel() {
    switch (_mode) {
      case 'ultramsg':
        return 'UltraMsg (${_ultramsgConfigured ? 'Auto ✓' : 'Missing Key'})';
      case 'greenapi':
        return 'Green API (${_greenConfigured ? 'Auto ✓' : 'Missing Key'})';
      case 'evolution':
        return 'Evolution (${_evolutionConfigured ? 'Auto ✓' : 'Missing Key'})';
      case 'cloud_api':
        return 'Cloud API (${_cloudConfigured ? 'Auto ✓' : 'Missing Key'})';
      case 'webhook':
        return 'Webhook (${_webhookConfigured ? 'Auto ✓' : 'Missing URL'})';
      default:
        return 'Admin Queue (6s)';
    }
  }

  Future<void> _openWhatsapp(WhatsappOutboxItem item) async {
    final digits = item.toPhone.replaceAll(RegExp(r'\D'), '');
    final encoded = Uri.encodeComponent(item.message);
    final nativeUri = Uri.parse('whatsapp://send?phone=$digits&text=$encoded');
    final webUri = Uri.parse(item.waLink ?? 'https://wa.me/$digits?text=$encoded');

    final messenger = ScaffoldMessenger.of(context);
    bool opened = false;
    try {
      if (await canLaunchUrl(nativeUri)) {
        opened = await launchUrl(nativeUri, mode: LaunchMode.externalApplication);
      }
    } catch (_) {}
    if (!opened) {
      try {
        opened = await launchUrl(webUri, mode: LaunchMode.externalApplication);
      } catch (_) {}
    }

    if (!opened) {
      await Clipboard.setData(ClipboardData(text: item.message));
      messenger.showSnackBar(
        const SnackBar(
          content: Text('WhatsApp lama furi karin — fariintii clipboard-ka ayaa lagu koobiyay.'),
        ),
      );
      return;
    }

    if (!mounted) return;
    final markNow = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        title: const Text('Ma u dirtay fariinta?', style: TextStyle(fontWeight: FontWeight.w800)),
        content: Text(
          'Haddii aad ${item.toPhone} ugu dirtay OTP-ga WhatsApp-kaaga ($_senderPhone), taabo "Haa, La Diray" si koodka loo qariyo amni ahaan.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Maya')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(minimumSize: const Size(120, 44)),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Haa, La Diray'),
          ),
        ],
      ),
    );
    if (markNow == true) {
      await _markSent(item.id);
    }
  }

  Future<void> _markSent(String id) async {
    try {
      await widget.api.markWhatsappSent(id);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: CafaasTheme.primaryDark,
            content: Text('OTP-ga waa la calaamadeeyay LA DIRAY (koodka waa la qariyay).'),
          ),
        );
      }
      _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(backgroundColor: CafaasTheme.danger, content: Text(e.toString())),
        );
      }
    }
  }

  Future<void> _cancelItem(String id) async {
    try {
      await widget.api.cancelWhatsappItem(id);
      _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(backgroundColor: CafaasTheme.danger, content: Text(e.toString())),
        );
      }
    }
  }

  String _purposeLabel(String p) {
    switch (p) {
      case 'reset_password':
        return 'Forgot Password OTP';
      case 'driver_register':
        return 'Diiwaangelin Darawal';
      case 'password_changed_notice':
        return 'Ogeysiis Beddel Password';
      default:
        return 'Login OTP';
    }
  }

  @override
  Widget build(BuildContext context) {
    final pending = _items.where((i) => i.status == 'PENDING').toList();
    final history = _items.where((i) => i.status != 'PENDING').toList();

    return Scaffold(
      backgroundColor: CafaasTheme.surface,
      body: RefreshIndicator(
        onRefresh: () => _load(),
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(20, 48, 12, 22),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  colors: [CafaasTheme.primaryDark, CafaasTheme.primary],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Admin • WhatsApp OTP',
                              style: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w900),
                            ),
                            SizedBox(height: 2),
                            Text(
                              'Toos ula xiran codsiyada Forgot Password & OTP',
                              style: TextStyle(color: Color(0xFFD1FAE5), fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        onPressed: () => _load(),
                        icon: const Icon(Icons.refresh_rounded, color: Colors.white),
                        tooltip: 'Cusbooneysii',
                      ),
                      if (widget.onLogout != null)
                        IconButton(
                          onPressed: widget.onLogout,
                          icon: const Icon(Icons.logout_rounded, color: Colors.white),
                          tooltip: 'Ka bax',
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      _HeaderPill(icon: Icons.chat_rounded, label: 'WhatsApp: $_senderPhone'),
                      _HeaderPill(
                        icon: Icons.sync_rounded,
                        label: _modePillLabel(),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 36,
                    child: OutlinedButton.icon(
                      onPressed: _testingGateway ? null : _testGateway,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: BorderSide(color: Colors.white.withValues(alpha: 0.45)),
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                      ),
                      icon: _testingGateway
                          ? const SizedBox(
                              width: 14,
                              height: 14,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : const Icon(Icons.bolt_rounded, size: 16),
                      label: Text(_testingGateway ? 'Tijaabinayaa...' : 'Tijaabi Auto-Send'),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      _KpiMini(label: 'OTP Sugaya', value: '${pending.length}', highlight: pending.isNotEmpty),
                      const SizedBox(width: 8),
                      _KpiMini(label: 'Users', value: '${_metrics['totalUsers'] ?? 0}'),
                      const SizedBox(width: 8),
                      _KpiMini(label: 'Darawalo', value: '${_metrics['pendingDrivers'] ?? 0}'),
                      const SizedBox(width: 8),
                      _KpiMini(label: 'Safarro', value: '${_metrics['activeTrips'] ?? 0}'),
                    ],
                  ),
                ],
              ),
            ),

            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_error != null)
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(
                        color: CafaasTheme.dangerSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(_error!, style: const TextStyle(color: CafaasTheme.danger, fontSize: 12.5)),
                    ),

                  if (_loading)
                    const Padding(
                      padding: EdgeInsets.all(40),
                      child: Center(child: CircularProgressIndicator(color: CafaasTheme.primaryDark)),
                    )
                  else ...[
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'Codsiyada Sugaya Dirista (${pending.length})',
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: CafaasTheme.ink),
                        ),
                        if (pending.isNotEmpty)
                          const CafaasStatusBadge(status: 'PENDING'),
                      ],
                    ),
                    const SizedBox(height: 10),
                    if (pending.isEmpty)
                      Container(
                        padding: const EdgeInsets.all(20),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: CafaasTheme.border),
                        ),
                        child: const Column(
                          children: [
                            Icon(Icons.mark_chat_read_outlined, size: 36, color: CafaasTheme.primary),
                            SizedBox(height: 8),
                            Text(
                              'Ma jiraan codsiyo OTP ah oo sugaya.',
                              style: TextStyle(fontWeight: FontWeight.w700, color: CafaasTheme.ink),
                            ),
                            SizedBox(height: 3),
                            Text(
                              'Isla marka qof taabto "Ma ilowday furaha?", halkan ayuu si toos ah uga soo baxayaa.',
                              textAlign: TextAlign.center,
                              style: TextStyle(fontSize: 12.2, color: CafaasTheme.muted),
                            ),
                          ],
                        ),
                      )
                    else
                      ...pending.map(
                        (item) => Container(
                          margin: const EdgeInsets.only(bottom: 12),
                          padding: const EdgeInsets.all(15),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(18),
                            border: Border.all(color: CafaasTheme.accent.withValues(alpha: 0.7), width: 1.4),
                            boxShadow: [
                              BoxShadow(
                                color: CafaasTheme.accent.withValues(alpha: 0.1),
                                blurRadius: 12,
                                offset: const Offset(0, 4),
                              ),
                            ],
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Row(
                                children: [
                                  const CircleAvatar(
                                    radius: 19,
                                    backgroundColor: Color(0xFFDCFCE7),
                                    child: Icon(Icons.chat_rounded, color: Color(0xFF15803D), size: 20),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          item.recipientName?.isNotEmpty == true
                                              ? item.recipientName!
                                              : 'Rakaab CAFAAS',
                                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                                        ),
                                        Text(
                                          '${item.toPhone} • ${_purposeLabel(item.purpose)}',
                                          style: const TextStyle(fontSize: 12, color: CafaasTheme.muted),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const CafaasStatusBadge(status: 'PENDING'),
                                ],
                              ),
                              const SizedBox(height: 10),
                              Container(
                                padding: const EdgeInsets.all(11),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFF8FAFC),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(color: CafaasTheme.border),
                                ),
                                child: Text(
                                  item.message,
                                  style: const TextStyle(fontSize: 12.5, height: 1.4, color: CafaasTheme.ink),
                                ),
                              ),
                              const SizedBox(height: 12),
                              ElevatedButton.icon(
                                onPressed: () => _openWhatsapp(item),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFF16A34A),
                                  minimumSize: const Size.fromHeight(46),
                                ),
                                icon: const Icon(Icons.send_rounded, size: 18),
                                label: Text('U dir WhatsApp ($_senderPhone)'),
                              ),
                              const SizedBox(height: 8),
                              Row(
                                children: [
                                  Expanded(
                                    child: OutlinedButton.icon(
                                      onPressed: () => _markSent(item.id),
                                      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(42)),
                                      icon: const Icon(Icons.check_rounded, size: 17),
                                      label: const Text('La Diray ✓'),
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  TextButton(
                                    onPressed: () => _cancelItem(item.id),
                                    child: const Text('Jooji', style: TextStyle(color: CafaasTheme.danger)),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),

                    if (history.isNotEmpty) ...[
                      const SizedBox(height: 18),
                      const Text(
                        'Taariikhda Fariimaha WhatsApp',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: CafaasTheme.ink),
                      ),
                      const SizedBox(height: 10),
                      ...history.take(25).map(
                        (item) => Card(
                          margin: const EdgeInsets.only(bottom: 8),
                          child: ListTile(
                            dense: true,
                            leading: Icon(
                              item.status == 'SENT'
                                  ? Icons.done_all_rounded
                                  : item.status == 'FAILED'
                                      ? Icons.error_outline_rounded
                                      : Icons.schedule_rounded,
                              color: item.status == 'SENT'
                                  ? const Color(0xFF16A34A)
                                  : item.status == 'FAILED'
                                      ? CafaasTheme.danger
                                      : CafaasTheme.muted,
                            ),
                            title: Text(
                              '${item.recipientName ?? item.toPhone} (${_purposeLabel(item.purpose)})',
                              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                            ),
                            subtitle: Text(
                              '${item.toPhone} • ${CafaasConfig.fmtDateTime(item.createdAt)}',
                              style: const TextStyle(fontSize: 11.5),
                            ),
                            trailing: CafaasStatusBadge(status: item.status),
                          ),
                        ),
                      ),
                    ],
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _HeaderPill extends StatelessWidget {
  final IconData icon;
  final String label;
  const _HeaderPill({required this.icon, required this.label});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13.5, color: Colors.white),
          const SizedBox(width: 5),
          Text(
            label,
            style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.w700),
          ),
        ],
      ),
    );
  }
}

class _KpiMini extends StatelessWidget {
  final String label;
  final String value;
  final bool highlight;
  const _KpiMini({required this.label, required this.value, this.highlight = false});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
        decoration: BoxDecoration(
          color: highlight ? CafaasTheme.accent : Colors.white.withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          children: [
            Text(
              value,
              style: TextStyle(
                color: highlight ? CafaasTheme.ink : Colors.white,
                fontSize: 18,
                fontWeight: FontWeight.w900,
              ),
            ),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: highlight ? CafaasTheme.ink : const Color(0xFFD1FAE5),
                fontSize: 10.5,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
