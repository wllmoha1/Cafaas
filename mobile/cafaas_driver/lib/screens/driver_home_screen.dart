import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'package:url_launcher/url_launcher.dart';
import 'publish_trip_screen.dart';
import 'trip_manifest_screen.dart';

class DriverHomeScreen extends StatefulWidget {
  final CafaasApiClient api;
  final PublicAppConfig? config;
  final VoidCallback onLogout;
  final Future<void> Function()? onRefreshConfig;

  const DriverHomeScreen({
    super.key,
    required this.api,
    this.config,
    required this.onLogout,
    this.onRefreshConfig,
  });

  @override
  State<DriverHomeScreen> createState() => _DriverHomeScreenState();
}

class _DriverHomeScreenState extends State<DriverHomeScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait([
        widget.api.getDriverDashboard(),
        if (widget.onRefreshConfig != null) widget.onRefreshConfig!(),
      ]);
      if (mounted) setState(() => _data = results[0] as Map<String, dynamic>);
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _sendContact() async {
    final subj = TextEditingController();
    final body = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('La Xiriir Maamulka CAFAAS'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: subj, decoration: const InputDecoration(labelText: 'Mawduuca')),
            const SizedBox(height: 10),
            TextField(controller: body, maxLines: 3, decoration: const InputDecoration(labelText: 'Fariintaada')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Jooji')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Dir')),
        ],
      ),
    );
    if (ok == true) {
      await widget.api.sendDriverContact(subj.text.trim(), body.text.trim());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Fariintaada waa loo diray CAFAAS!')),
        );
      }
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final driver = (_data?['driver'] as Map<String, dynamic>?) ?? {};
    final vehicles = ((_data?['vehicles'] as List?) ?? []).cast<Map<String, dynamic>>();
    final trips = ((_data?['trips'] as List?) ?? []).cast<Map<String, dynamic>>();
    final messages = ((_data?['messages'] as List?) ?? []).cast<Map<String, dynamic>>();
    final status = (driver['status'] ?? 'pending').toString();
    final earnings = (driver['earnings_balance'] is num) ? (driver['earnings_balance'] as num).toDouble() : 0.0;
    final contact = (_data?['cafaasContact'] as Map<String, dynamic>?) ?? {};
    final supportPhone = (contact['phone'] ?? widget.config?.supportPhone ?? '+252619232487').toString();

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const CafaasLogo(height: 30, horizontal: false),
            const SizedBox(width: 10),
            const Text('CAFAAS Darawal'),
          ],
        ),
        actions: [
          IconButton(onPressed: _load, icon: const Icon(Icons.refresh)),
          IconButton(onPressed: widget.onLogout, icon: const Icon(Icons.logout)),
        ],
      ),
      floatingActionButton: status == 'approved'
          ? FloatingActionButton.extended(
              backgroundColor: CafaasTheme.accent,
              foregroundColor: CafaasTheme.ink,
              icon: const Icon(Icons.add_road),
              label: const Text('Safar Cusub', style: TextStyle(fontWeight: FontWeight.w800)),
              onPressed: () async {
                final created = await Navigator.of(context).push<bool>(
                  MaterialPageRoute(
                    builder: (_) => PublishTripScreen(api: widget.api, vehicles: vehicles),
                  ),
                );
                if (created == true) _load();
              },
            )
          : null,
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (status != 'approved')
                    Card(
                      color: CafaasTheme.accentSoft,
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const Icon(Icons.hourglass_top, color: Color(0xFFB45309)),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    'Xaaladda Codsigaaga: ${status.toUpperCase()}',
                                    style: const TextStyle(fontWeight: FontWeight.w800),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            const Text(
                              'Codsigaaga ku-biirista CAFAAS wuxuu ku jiraa dib-u-eegis. Marka maamulku ansixiyo ayaad awoodi doontaa inaad safaradaada soo geliso.',
                              style: TextStyle(fontSize: 13),
                            ),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                Expanded(
                                  child: ElevatedButton.icon(
                                    onPressed: () async {
                                      final u = Uri.parse('tel:$supportPhone');
                                      if (await canLaunchUrl(u)) await launchUrl(u);
                                    },
                                    icon: const Icon(Icons.call, size: 18),
                                    label: const Text('Wac CAFAAS'),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: OutlinedButton.icon(
                                    onPressed: _sendContact,
                                    icon: const Icon(Icons.message, size: 18),
                                    label: const Text('U dir Fariin'),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  const SizedBox(height: 12),

                  // Driver Summary Card
                  Card(
                    color: CafaasTheme.primaryDark,
                    child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  (driver['full_name'] ?? 'Darawal').toString(),
                                  style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800),
                                ),
                                Text(
                                  '${driver['phone'] ?? ''}  •  ★ ${driver['rating_avg'] ?? 5.0}',
                                  style: const TextStyle(color: Color(0xFFA7F3D0), fontSize: 12.5),
                                ),
                              ],
                            ),
                          ),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              const Text('Dakhliga', style: TextStyle(color: Color(0xFFA7F3D0), fontSize: 11.5)),
                              Text(
                                CafaasConfig.fmtMoney(earnings),
                                style: const TextStyle(color: CafaasTheme.accent, fontSize: 22, fontWeight: FontWeight.w800),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),

                  SegmentedButton<int>(
                    segments: [
                      ButtonSegment(value: 0, label: Text('Safarro (${trips.length})')),
                      ButtonSegment(value: 1, label: Text('Gaadiid (${vehicles.length})')),
                      ButtonSegment(value: 2, label: Text('CAFAAS (${messages.length})')),
                    ],
                    selected: {_tab},
                    onSelectionChanged: (v) => setState(() => _tab = v.first),
                  ),
                  const SizedBox(height: 14),

                  if (_tab == 0)
                    ...trips.map((tr) => Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Card(
                            child: ListTile(
                              onTap: () async {
                                await Navigator.of(context).push(
                                  MaterialPageRoute(
                                    builder: (_) => TripManifestScreen(api: widget.api, trip: tr),
                                  ),
                                );
                                _load();
                              },
                              title: Text('${tr['origin_city']} → ${tr['destination_city']}',
                                  style: const TextStyle(fontWeight: FontWeight.w800)),
                              subtitle: Text(
                                '${CafaasConfig.fmtDateTime((tr['departure_at'] ?? '').toString())}\n${tr['plate_number']} • Rakaab: ${tr['booked_seats']}/${tr['total_seats']}',
                              ),
                              trailing: CafaasStatusBadge(status: (tr['status'] ?? 'scheduled').toString()),
                            ),
                          ),
                        )),

                  if (_tab == 1)
                    ...vehicles.map((v) => Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Card(
                            child: ListTile(
                              leading: const Icon(Icons.directions_bus, color: CafaasTheme.primaryDark),
                              title: Text('${v['make_model']} (${v['plate_number']})', style: const TextStyle(fontWeight: FontWeight.w700)),
                              subtitle: Text('${v['vehicle_type']} • ${v['total_seats']} kursi'),
                            ),
                          ),
                        )),

                  if (_tab == 2) ...[
                    ElevatedButton.icon(
                      onPressed: _sendContact,
                      icon: const Icon(Icons.send),
                      label: const Text('Fariin Cusub u Dir CAFAAS'),
                    ),
                    const SizedBox(height: 10),
                    ...messages.map((m) => Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Card(
                            child: ListTile(
                              title: Text((m['subject'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                              subtitle: Text(
                                '${m['message']}${m['admin_reply'] != null ? '\n\nJawaabta CAFAAS: ${m['admin_reply']}' : ''}',
                              ),
                              trailing: CafaasStatusBadge(status: (m['status'] ?? 'open').toString()),
                            ),
                          ),
                        )),
                  ],
                  const SizedBox(height: 80),
                ],
              ),
            ),
    );
  }
}
