import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';

class TripManifestScreen extends StatefulWidget {
  final CafaasApiClient api;
  final Map<String, dynamic> trip;
  const TripManifestScreen({super.key, required this.api, required this.trip});

  @override
  State<TripManifestScreen> createState() => _TripManifestScreenState();
}

class _TripManifestScreenState extends State<TripManifestScreen> {
  List<Map<String, dynamic>> _passengers = [];
  final _pnrCtl = TextEditingController();
  bool _loading = true;

  String get _tripId => widget.trip['id'].toString();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _pnrCtl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final list = await widget.api.getTripPassengers(_tripId);
      if (mounted) setState(() => _passengers = list);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _checkIn(String pnr) async {
    try {
      await widget.api.checkInTicket(_tripId, pnrCode: pnr);
      _pnrCtl.clear();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Rakaabka $pnr waa la xaqiijiyay!')),
        );
      }
      _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString()), backgroundColor: CafaasTheme.danger),
        );
      }
    }
  }

  Future<void> _closeBoarding() async {
    final res = await widget.api.closeBoarding(_tripId);
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text((res['message'] ?? 'Bixitaanka waa la xiray.').toString())),
      );
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('${widget.trip['origin_city']} → ${widget.trip['destination_city']}'),
        actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Xaqiiji Tikidka (PNR / QR Code)', style: TextStyle(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _pnrCtl,
                          decoration: const InputDecoration(hintText: 'CF-XXXXXX', isDense: true),
                        ),
                      ),
                      const SizedBox(width: 8),
                      ElevatedButton(
                        onPressed: () {
                          if (_pnrCtl.text.trim().isNotEmpty) _checkIn(_pnrCtl.text.trim());
                        },
                        child: const Text('Xaqiiji'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ElevatedButton(
                onPressed: () async {
                  final messenger = ScaffoldMessenger.of(context);
                  await widget.api.updateTripStatus(_tripId, 'boarding', message: 'Gaarigu wuu diyaar yahay!');
                  if (mounted) {
                    messenger.showSnackBar(const SnackBar(content: Text('SMS ayaa loo diray rakaabka!')));
                  }
                },
                child: const Text('Fuulitaan (SMS)'),
              ),
              OutlinedButton(
                onPressed: () async {
                  final messenger = ScaffoldMessenger.of(context);
                  await widget.api.updateTripStatus(_tripId, 'delayed', delayMinutes: 20, message: 'Waan raalli gelinaynaa daahitaanka.');
                  if (mounted) {
                    messenger.showSnackBar(const SnackBar(content: Text('Ogeysiis daahitaan SMS ah waa la diray!')));
                  }
                },
                child: const Text('Daahay +20m'),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: CafaasTheme.accent, foregroundColor: CafaasTheme.ink),
                onPressed: _closeBoarding,
                child: const Text('Xir Bixitaanka (No-Show SMS)'),
              ),
              OutlinedButton(
                onPressed: () async {
                  final nav = Navigator.of(context);
                  await widget.api.updateTripStatus(_tripId, 'completed');
                  if (mounted) nav.pop();
                },
                child: const Text('Dhameystir'),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Text('Liiska Rakaabka (${_passengers.length})', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          if (_loading)
            const Center(child: CircularProgressIndicator())
          else
            ..._passengers.map((p) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Card(
                    child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: CafaasTheme.primarySoft,
                        child: Text('#${p['seat_number']}', style: const TextStyle(fontWeight: FontWeight.w800, color: CafaasTheme.primaryDark)),
                      ),
                      title: Text((p['passenger_name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${p['passenger_phone']}  •  ${p['pnr_code']}'),
                      trailing: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          CafaasStatusBadge(status: (p['status'] ?? '').toString()),
                          if (p['status'] == 'CONFIRMED')
                            GestureDetector(
                              onTap: () => _checkIn(p['pnr_code'].toString()),
                              child: const Text('Check-in', style: TextStyle(color: CafaasTheme.primary, fontSize: 11, fontWeight: FontWeight.w700)),
                            ),
                        ],
                      ),
                    ),
                  ),
                )),
        ],
      ),
    );
  }
}
