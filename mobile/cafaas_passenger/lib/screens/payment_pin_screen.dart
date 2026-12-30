import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:cafaas_core/cafaas_core.dart';

/// Auto-launches the carrier USSD PIN dialog (e.g. `tel:*812*619232487*15%23`)
/// immediately so the passenger goes straight to "Fadlan Geli PIN-kaaga"
/// without manually typing the receiver number or amount.
/// Polls payment status every 3s and returns the CONFIRMED [TicketItem].
class PaymentPinScreen extends StatefulWidget {
  final CafaasApiClient api;
  final TicketItem ticket;
  final PaymentLaunchResult launch;

  const PaymentPinScreen({
    super.key,
    required this.api,
    required this.ticket,
    required this.launch,
  });

  @override
  State<PaymentPinScreen> createState() => _PaymentPinScreenState();
}

class _PaymentPinScreenState extends State<PaymentPinScreen> {
  static const MethodChannel _ussdChannel = MethodChannel('so.cafaas/ussd');

  Timer? _pollTimer;
  bool _dialLaunched = false;
  bool _checking = false;
  bool _confirmingSandbox = false;
  String? _statusMessage;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _launchPinDialog());
    _startPolling();
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> _launchPinDialog() async {
    final code = widget.launch.ussdCode;
    final uriStr = widget.launch.dialUri;

    // On Android APK, use native ACTION_CALL channel so it jumps straight into
    // "USSD code running..." -> "Fadlan Geli PIN-kaaga" automatically!
    if (code != null && code.isNotEmpty) {
      try {
        final mode = await _ussdChannel.invokeMethod<String>('callUssd', {
          'code': code,
        });
        if (mounted && (mode == 'called' || mode == 'dialed')) {
          setState(() {
            _dialLaunched = true;
            _statusMessage = mode == 'called'
                ? 'Shaashadda PIN-ka si otomaatig ah ayaa laguu furay! Geli PIN-kaaga kadibna taabo Send.'
                : 'Koodka waa la diyaariyay — taabo wicitaanka (Call) si shaashadda PIN-ku u soo baxdo.';
          });
          return;
        }
      } on MissingPluginException {
        // Non-Android platform (iOS/Web): fall through to url_launcher
      } catch (_) {
        // Fall through to url_launcher fallback
      }
    }

    if (uriStr == null || uriStr.isEmpty) return;
    final uri = Uri.parse(uriStr);
    try {
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (mounted) {
        setState(() {
          _dialLaunched = ok;
          _statusMessage = ok
              ? 'Shaashadda PIN-ka waa laguugu furay! Geli PIN-kaaga kadibna taabo Send.'
              : 'Taabo badhanka hoose si aad u furto shaashadda PIN-ka.';
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _statusMessage = 'Taabo badhanka "Fur Shaashadda PIN-ka" si aad lacagta u dirto.';
        });
      }
    }
  }

  void _startPolling() {
    final pid = widget.launch.paymentId;
    if (pid == null) return;
    _pollTimer = Timer.periodic(const Duration(seconds: 3), (_) => _checkStatus());
  }

  Future<void> _checkStatus() async {
    final pid = widget.launch.paymentId;
    if (pid == null || _checking || !mounted) return;
    _checking = true;
    try {
      final res = await widget.api.getPaymentStatus(pid);
      if (res['ticketStatus'] == 'CONFIRMED' && res['ticket'] != null) {
        _pollTimer?.cancel();
        final confirmedTicket = TicketItem.fromJson(res['ticket'] as Map<String, dynamic>);
        if (mounted) Navigator.of(context).pop(confirmedTicket);
      }
    } catch (_) {
      // Silent retry on transient network drop while user finishes USSD
    } finally {
      _checking = false;
    }
  }

  Future<void> _confirmSandbox() async {
    final pid = widget.launch.paymentId;
    if (pid == null) return;
    setState(() => _confirmingSandbox = true);
    try {
      final confirmed = await widget.api.confirmPaymentSandbox(pid);
      _pollTimer?.cancel();
      if (mounted) Navigator.of(context).pop(confirmed);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString()), backgroundColor: CafaasTheme.danger),
        );
      }
    } finally {
      if (mounted) setState(() => _confirmingSandbox = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final code = widget.launch.ussdCode ?? '';
    return Scaffold(
      appBar: AppBar(title: const Text('Xaqiijinta Lacag-bixinta (PIN)')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Card(
            color: CafaasTheme.primaryDark,
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  const CafaasLogo(height: 44, horizontal: false),
                  const SizedBox(height: 12),
                  const Text(
                    'Lacagta La Dirayo',
                    style: TextStyle(color: Color(0xFFA7F3D0), fontSize: 13),
                  ),
                  Text(
                    CafaasConfig.fmtMoney(widget.launch.amountUsd),
                    style: const TextStyle(color: Colors.white, fontSize: 34, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '${widget.launch.receiverName}  (${widget.launch.receiverPhone})',
                    style: const TextStyle(color: CafaasTheme.accent, fontWeight: FontWeight.w700, fontSize: 14),
                    textAlign: TextAlign.center,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          Card(
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: CafaasTheme.primary),
                      ),
                      SizedBox(width: 10),
                      Flexible(
                        child: Text(
                          'Waxaan sugeynaa xaqiijinta PIN-kaaga...',
                          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Text(
                    _statusMessage ??
                        'Markaad PIN-ka geliso oo Send taabato, tikidkaagu si otomaatig ah ayuu u xaqiijismayaa QR Code & SMS-na waa laguu soo dirayaa.',
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontSize: 13, color: CafaasTheme.muted, height: 1.45),
                  ),
                  const SizedBox(height: 14),
                  // Clean receiver confirmation badge (no raw USSD clutter needed!)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                    decoration: BoxDecoration(
                      color: const Color(0xFF0F172A),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Shaashadda PIN-ka ee shirkadda:',
                          style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Uwareeji ${CafaasConfig.fmtMoney(widget.launch.amountUsd)}  ${widget.launch.receiverName}(${widget.launch.receiverPhone}),\nFadlan Geli PIN-kaaga',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 13.5,
                            fontWeight: FontWeight.w700,
                            height: 1.4,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (code.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    ExpansionTile(
                      tilePadding: EdgeInsets.zero,
                      title: const Text(
                        'Koodka gurmadka (haddii shaashaddu soo bixi weydo)',
                        style: TextStyle(fontSize: 12, color: CafaasTheme.muted),
                      ),
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: CafaasTheme.primarySoft,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  code,
                                  style: const TextStyle(
                                    fontFamily: 'monospace',
                                    fontWeight: FontWeight.w700,
                                    fontSize: 14,
                                    color: CafaasTheme.primaryDark,
                                  ),
                                ),
                              ),
                              IconButton(
                                tooltip: 'Koobiyeey',
                                icon: const Icon(Icons.copy, size: 18, color: CafaasTheme.primaryDark),
                                onPressed: () {
                                  Clipboard.setData(ClipboardData(text: code));
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(content: Text('Waa la koobiyeeyay!')),
                                  );
                                },
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          ElevatedButton.icon(
            onPressed: _launchPinDialog,
            icon: const Icon(Icons.dialpad),
            label: Text(_dialLaunched ? 'Dib u Fur Shaashadda PIN-ka' : 'Fur Shaashadda PIN-ka Hadda'),
          ),
          const SizedBox(height: 10),

          OutlinedButton.icon(
            onPressed: _checkStatus,
            icon: const Icon(Icons.refresh),
            label: const Text('Hubi Xaaladda Lacag-bixinta'),
          ),
          const SizedBox(height: 18),

          // Helpful sandbox shortcut for testing before live telecom bridge/WaafiPay is linked
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: CafaasTheme.accentSoft,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFFCD34D)),
            ),
            child: Column(
              children: [
                const Text(
                  'Tijaabada Nidaamka (Sandbox):',
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: Color(0xFF78350F)),
                ),
                const SizedBox(height: 6),
                TextButton.icon(
                  onPressed: _confirmingSandbox ? null : _confirmSandbox,
                  icon: const Icon(Icons.verified, color: CafaasTheme.primaryDark),
                  label: Text(_confirmingSandbox ? 'Waa la xaqiijinayaa...' : 'Xaqiiji Lacagta (Tijaabo)'),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
