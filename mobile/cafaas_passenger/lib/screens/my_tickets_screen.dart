import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'auth_screen.dart';
import 'ticket_detail_screen.dart';

class MyTicketsScreen extends StatefulWidget {
  final CafaasApiClient api;
  final UserProfile? user;
  final PublicAppConfig? config;
  final ValueChanged<UserProfile> onRequireAuth;

  const MyTicketsScreen({
    super.key,
    required this.api,
    this.user,
    this.config,
    required this.onRequireAuth,
  });

  @override
  State<MyTicketsScreen> createState() => _MyTicketsScreenState();
}

class _MyTicketsScreenState extends State<MyTicketsScreen> {
  List<TicketItem> _tickets = [];
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    if (widget.user != null) _load();
  }

  @override
  void didUpdateWidget(covariant MyTicketsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.user?.id != widget.user?.id && widget.user != null) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final list = await widget.api.getMyTickets();
      if (mounted) setState(() => _tickets = list);
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.user == null) {
      return AuthScreen(
        api: widget.api,
        config: widget.config,
        onAuthenticated: widget.onRequireAuth,
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('Tikidyadayda'),
        actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _tickets.isEmpty
                ? ListView(
                    children: const [
                      SizedBox(height: 120),
                      Center(child: Text('Wali ma goosan wax tikid ah.')),
                    ],
                  )
                : ListView.separated(
                    padding: const EdgeInsets.all(16),
                    itemCount: _tickets.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 12),
                    itemBuilder: (_, i) {
                      final t = _tickets[i];
                      return Card(
                        child: ListTile(
                          contentPadding: const EdgeInsets.all(14),
                          onTap: () async {
                            await Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => TicketDetailScreen(
                                  api: widget.api,
                                  ticket: t,
                                  config: widget.config,
                                ),
                              ),
                            );
                            _load();
                          },
                          title: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  '${t.originCity} → ${t.destinationCity}',
                                  style: const TextStyle(fontWeight: FontWeight.w800),
                                ),
                              ),
                              CafaasStatusBadge(status: t.status),
                            ],
                          ),
                          subtitle: Padding(
                            padding: const EdgeInsets.only(top: 6),
                            child: Text(
                              'PNR: ${t.pnrCode}  •  Kursi #${t.seatNumber}\n${CafaasConfig.fmtDateTime(t.departureAt)} • ${t.plateNumber}',
                              style: const TextStyle(fontSize: 12.5, height: 1.4),
                            ),
                          ),
                          trailing: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Text(
                                CafaasConfig.fmtMoney(t.totalPriceUsd),
                                style: const TextStyle(fontWeight: FontWeight.w800, color: CafaasTheme.primaryDark),
                              ),
                              if (t.rebookingAddonSelected)
                                const Text('0% Flex', style: TextStyle(fontSize: 10.5, color: CafaasTheme.primary, fontWeight: FontWeight.w700)),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
      ),
    );
  }
}
