import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'trip_detail_screen.dart';

class HomeScreen extends StatefulWidget {
  final CafaasApiClient api;
  final PublicAppConfig? config;
  final UserProfile? user;
  final ValueChanged<UserProfile> onUserChanged;
  final VoidCallback onOpenJoin;
  final VoidCallback onOpenTickets;
  final Future<void> Function()? onRefreshConfig;

  const HomeScreen({
    super.key,
    required this.api,
    this.config,
    this.user,
    required this.onUserChanged,
    required this.onOpenJoin,
    required this.onOpenTickets,
    this.onRefreshConfig,
  });

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final _origin = TextEditingController();
  final _dest = TextEditingController();
  List<RouteItem> _routes = [];
  List<TripItem> _trips = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _origin.dispose();
    _dest.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        widget.api.getRoutes(),
        widget.api.searchTrips(origin: _origin.text, destination: _dest.text),
        if (widget.onRefreshConfig != null) widget.onRefreshConfig!(),
      ]);
      if (mounted) {
        setState(() {
          _routes = results[0] as List<RouteItem>;
          _trips = results[1] as List<TripItem>;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final penaltyPct = widget.config?.noShowPenaltyPercent.toInt() ?? 20;

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: _load,
        child: CustomScrollView(
          slivers: [
            SliverToBoxAdapter(
              child: Container(
                padding: const EdgeInsets.fromLTRB(20, 50, 20, 24),
                decoration: const BoxDecoration(
                  gradient: LinearGradient(
                    colors: [CafaasTheme.primaryDark, CafaasTheme.primary],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                  ),
                  borderRadius: BorderRadius.vertical(bottom: Radius.circular(26)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const CafaasLogo(height: 44, horizontal: false),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                widget.config?.appName ?? 'CAFAAS',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 22,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 1.2,
                                ),
                              ),
                              const Text(
                                'Tikidyada Gobollada Soomaaliya',
                                style: TextStyle(color: Color(0xFFA7F3D0), fontSize: 12.5),
                              ),
                            ],
                          ),
                        ),
                        ActionChip(
                          backgroundColor: CafaasTheme.accent,
                          side: BorderSide.none,
                          label: const Text(
                            'Darawal?',
                            style: TextStyle(color: CafaasTheme.ink, fontWeight: FontWeight.w800, fontSize: 12),
                          ),
                          onPressed: widget.onOpenJoin,
                        ),
                      ],
                    ),
                    const SizedBox(height: 18),
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Column(
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _origin,
                                  decoration: const InputDecoration(
                                    labelText: 'Laga Baxayo',
                                    hintText: 'Muqdisho',
                                    isDense: true,
                                    prefixIcon: Icon(Icons.my_location, size: 18),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: TextField(
                                  controller: _dest,
                                  decoration: const InputDecoration(
                                    labelText: 'Loo Socdo',
                                    hintText: 'Baydhabo',
                                    isDense: true,
                                    prefixIcon: Icon(Icons.location_on_outlined, size: 18),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          SizedBox(
                            width: double.infinity,
                            child: ElevatedButton.icon(
                              onPressed: _load,
                              icon: const Icon(Icons.search, size: 20),
                              label: const Text('Raadi Safarro Diyaar ah'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // Quick route chips
            if (_routes.isNotEmpty)
              SliverToBoxAdapter(
                child: SizedBox(
                  height: 50,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                    itemCount: _routes.length + 1,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (_, i) {
                      if (i == 0) {
                        return ActionChip(
                          label: const Text('Dhammaan'),
                          onPressed: () {
                            _origin.clear();
                            _dest.clear();
                            _load();
                          },
                        );
                      }
                      final r = _routes[i - 1];
                      return ActionChip(
                        backgroundColor: CafaasTheme.primarySoft,
                        side: const BorderSide(color: Color(0xFFA7F3D0)),
                        label: Text(
                          '${r.originCity} → ${r.destinationCity}',
                          style: const TextStyle(color: CafaasTheme.primaryDark, fontWeight: FontWeight.w600, fontSize: 12),
                        ),
                        onPressed: () {
                          _origin.text = r.originCity;
                          _dest.text = r.destinationCity;
                          _load();
                        },
                      );
                    },
                  ),
                ),
              ),

            // Rebooking protection highlight banner
            SliverToBoxAdapter(
              child: Container(
                margin: const EdgeInsets.fromLTRB(16, 14, 16, 6),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: CafaasTheme.accentSoft,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: const Color(0xFFFCD34D)),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.verified_user, color: Color(0xFFB45309)),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Markaad tikid goosanayso ku darso "Badalaadda Hore" si haddii gaarigu kaa tago looguugu beddelo BILAASH (0% ganaax)! Haddii kale ganaaxu waa $penaltyPct%.',
                        style: const TextStyle(fontSize: 12, color: Color(0xFF78350F), fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
              ),
            ),

            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                child: Text(
                  'Safarada Diyaarka ah (${_trips.length})',
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                ),
              ),
            ),

            if (_loading)
              const SliverFillRemaining(
                hasScrollBody: false,
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_error != null)
              SliverFillRemaining(
                hasScrollBody: false,
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: CafaasTheme.danger)),
                        const SizedBox(height: 12),
                        ElevatedButton(onPressed: _load, child: const Text('Isku day mar kale')),
                      ],
                    ),
                  ),
                ),
              )
            else if (_trips.isEmpty)
              const SliverFillRemaining(
                hasScrollBody: false,
                child: Center(
                  child: Text('Safarro lagama helin raadintaada. Isku day magaalo kale.'),
                ),
              )
            else
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                sliver: SliverList.separated(
                  itemCount: _trips.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 12),
                  itemBuilder: (_, i) {
                    final tr = _trips[i];
                    return _TripCard(
                      trip: tr,
                      onTap: () async {
                        final booked = await Navigator.of(context).push<bool>(
                          MaterialPageRoute(
                            builder: (_) => TripDetailScreen(
                              api: widget.api,
                              tripId: tr.id,
                              user: widget.user,
                              config: widget.config,
                              onUserChanged: widget.onUserChanged,
                            ),
                          ),
                        );
                        if (booked == true) widget.onOpenTickets();
                        _load();
                      },
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _TripCard extends StatelessWidget {
  final TripItem trip;
  final VoidCallback onTap;
  const _TripCard({required this.trip, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(15),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${trip.originCity} → ${trip.destinationCity}',
                      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                    ),
                  ),
                  Text(
                    CafaasConfig.fmtMoney(trip.priceUsd),
                    style: const TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.w800,
                      color: CafaasTheme.primaryDark,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  const Icon(Icons.schedule, size: 15, color: CafaasTheme.muted),
                  const SizedBox(width: 5),
                  Text(
                    CafaasConfig.fmtDateTime(trip.departureAt),
                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: CafaasTheme.muted),
                  ),
                  const Spacer(),
                  CafaasStatusBadge(status: trip.status),
                ],
              ),
              const Divider(height: 20),
              Row(
                children: [
                  const CircleAvatar(
                    radius: 18,
                    backgroundColor: CafaasTheme.primarySoft,
                    child: Icon(Icons.person, color: CafaasTheme.primaryDark, size: 20),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                trip.driverName,
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            const SizedBox(width: 4),
                            const Icon(Icons.verified, size: 15, color: CafaasTheme.primary),
                          ],
                        ),
                        Text(
                          '${trip.makeModel} • ${trip.plateNumber}',
                          style: const TextStyle(fontSize: 12, color: CafaasTheme.muted),
                        ),
                      ],
                    ),
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Row(
                        children: [
                          const Icon(Icons.star, size: 14, color: CafaasTheme.accent),
                          Text(
                            ' ${trip.driverRating.toStringAsFixed(1)}',
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                          ),
                        ],
                      ),
                      Text(
                        '${trip.availableSeats} kursi bannaan',
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: CafaasTheme.primary,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
