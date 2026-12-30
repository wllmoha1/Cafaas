import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'rebook_screen.dart';

class TicketDetailScreen extends StatefulWidget {
  final CafaasApiClient api;
  final TicketItem ticket;
  final PublicAppConfig? config;

  const TicketDetailScreen({
    super.key,
    required this.api,
    required this.ticket,
    this.config,
  });

  @override
  State<TicketDetailScreen> createState() => _TicketDetailScreenState();
}

class _TicketDetailScreenState extends State<TicketDetailScreen> {
  late TicketItem _ticket;

  @override
  void initState() {
    super.initState();
    _ticket = widget.ticket;
  }

  Future<void> _refresh() async {
    try {
      final fresh = await widget.api.getTicket(_ticket.id);
      if (mounted) setState(() => _ticket = fresh);
    } catch (_) {}
  }

  Future<void> _rateDriver() async {
    int stars = 5;
    final ctl = TextEditingController();
    final sent = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Qiimee Darawalka'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(
                  5,
                  (i) => IconButton(
                    onPressed: () => setModalState(() => stars = i + 1),
                    icon: Icon(
                      i < stars ? Icons.star : Icons.star_border,
                      color: CafaasTheme.accent,
                      size: 30,
                    ),
                  ),
                ),
              ),
              TextField(controller: ctl, decoration: const InputDecoration(labelText: 'Faallo kooban (ikhtiyaari)')),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Jooji')),
            ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Dir')),
          ],
        ),
      ),
    );
    if (sent == true) {
      try {
        await widget.api.reviewTicket(_ticket.id, stars, ctl.text.trim());
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Waad ku mahadsan tahay qiimeyntaada!')),
          );
        }
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = _ticket;
    return Scaffold(
      appBar: AppBar(
        title: Text('Tikid: ${t.pnrCode}'),
        actions: [
          IconButton(onPressed: _refresh, icon: const Icon(Icons.refresh)),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Column(
              children: [
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(18),
                  decoration: const BoxDecoration(
                    gradient: LinearGradient(colors: [CafaasTheme.primaryDark, CafaasTheme.primary]),
                    borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
                  ),
                  child: Column(
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const CafaasLogo(height: 32, horizontal: false),
                          CafaasStatusBadge(status: t.status),
                        ],
                      ),
                      const SizedBox(height: 14),
                      Text(
                        '${t.originCity}  →  ${t.destinationCity}',
                        style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Bixitaan: ${CafaasConfig.fmtDateTime(t.departureAt)}',
                        style: const TextStyle(color: Color(0xFFA7F3D0), fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          border: Border.all(color: CafaasTheme.border),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: QrImageView(
                          data: t.qrToken,
                          size: 180,
                          eyeStyle: const QrEyeStyle(eyeShape: QrEyeShape.square, color: CafaasTheme.primaryDark),
                          dataModuleStyle: const QrDataModuleStyle(dataModuleShape: QrDataModuleShape.square, color: CafaasTheme.ink),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(t.pnrCode, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: 1.5)),
                      const Text('Tus QR-kan darawalka marka aad gaariga fuulayso', style: TextStyle(fontSize: 12, color: CafaasTheme.muted)),
                      const Divider(height: 26),
                      _row('Rakaabka', t.passengerName),
                      _row('Taleefanka', t.passengerPhone),
                      _row('Kursiga', '#${t.seatNumber}'),
                      _row('Goobta Bixitaanka', t.pickupPoint),
                      _row('Darawalka', '${t.driverName} (${t.driverPhone})'),
                      _row('Gaariga', '${t.makeModel} • ${t.plateNumber}'),
                      _row('Qiimaha Guud', CafaasConfig.fmtMoney(t.totalPriceUsd)),
                      _row(
                        'Badalaadda Hore',
                        t.rebookingAddonSelected ? 'HAA — 0% Ganaax' : 'MAYA — Ganaaxa nidaamka',
                      ),
                      if (t.penaltyAppliedUsd > 0)
                        _row('Ganaax la Jaray', '${t.penaltyPercentUsed.toInt()}% (${CafaasConfig.fmtMoney(t.penaltyAppliedUsd)})'),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // Mandatory Preparation Conditions / Terms Box
          Card(
            color: CafaasTheme.primarySoft,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Row(
                    children: [
                      Icon(Icons.checklist_rounded, color: CafaasTheme.primaryDark),
                      SizedBox(width: 8),
                      Text(
                        'Shuruudaha & Diyaar-garowga Safarka',
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: CafaasTheme.primaryDark),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(t.termsSnapshot, style: const TextStyle(fontSize: 12.8, height: 1.55)),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          if (t.canRebook)
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(backgroundColor: CafaasTheme.accent, foregroundColor: CafaasTheme.ink),
              onPressed: () async {
                final newTicket = await Navigator.of(context).push<TicketItem>(
                  MaterialPageRoute(
                    builder: (_) => RebookScreen(api: widget.api, ticket: t),
                  ),
                );
                if (newTicket != null && mounted) {
                  setState(() => _ticket = newTicket);
                }
              },
              icon: const Icon(Icons.swap_horiz),
              label: const Text('U Beddel Gaari Kale (Rebook)'),
            ),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: _rateDriver,
            icon: const Icon(Icons.star_outline),
            label: const Text('Qiimee Darawalka'),
          ),
        ],
      ),
    );
  }

  Widget _row(String k, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(width: 126, child: Text(k, style: const TextStyle(fontSize: 12.5, color: CafaasTheme.muted))),
            Expanded(child: Text(v, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700))),
          ],
        ),
      );
}
