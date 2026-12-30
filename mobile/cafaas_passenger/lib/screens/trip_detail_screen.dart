import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'auth_screen.dart';
import 'payment_pin_screen.dart';
import 'ticket_detail_screen.dart';

class TripDetailScreen extends StatefulWidget {
  final CafaasApiClient api;
  final String tripId;
  final UserProfile? user;
  final PublicAppConfig? config;
  final ValueChanged<UserProfile> onUserChanged;

  const TripDetailScreen({
    super.key,
    required this.api,
    required this.tripId,
    this.user,
    this.config,
    required this.onUserChanged,
  });

  @override
  State<TripDetailScreen> createState() => _TripDetailScreenState();
}

class _TripDetailScreenState extends State<TripDetailScreen> {
  TripItem? _trip;
  bool _loading = true;
  String? _error;
  int? _selectedSeat;
  bool _addonSelected = false;
  bool _useCredit = false;
  String _provider = 'EVC_PLUS';
  late final TextEditingController _paxName;
  late final TextEditingController _paxPhone;
  late final TextEditingController _payPhone;
  bool _booking = false;

  @override
  void initState() {
    super.initState();
    _paxName = TextEditingController(text: widget.user?.fullName ?? '');
    _paxPhone = TextEditingController(text: widget.user?.phone ?? '');
    _payPhone = TextEditingController(text: widget.user?.phone ?? '');
    if (_payPhone.text.trim().isNotEmpty) {
      _provider = CafaasConfig.detectProviderFromPhone(_payPhone.text);
    }
    _load();
  }

  @override
  void dispose() {
    _paxName.dispose();
    _paxPhone.dispose();
    _payPhone.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final t = await widget.api.getTripDetail(widget.tripId);
      if (mounted) setState(() => _trip = t);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _book() async {
    final trip = _trip;
    if (trip == null) return;

    if (!widget.api.isAuthenticated || widget.user == null) {
      await Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => AuthScreen(
            api: widget.api,
            config: widget.config,
            onAuthenticated: (u) {
              widget.onUserChanged(u);
              _paxName.text = u.fullName;
              _paxPhone.text = u.phone;
              _payPhone.text = u.phone;
              Navigator.of(context).pop();
            },
          ),
        ),
      );
      return;
    }

    if (_selectedSeat == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Fadlan marka hore dooro kursi bannaan.')),
      );
      return;
    }

    setState(() => _booking = true);
    try {
      final res = await widget.api.bookTicketWithPayment(
        tripId: trip.id,
        seatNumber: _selectedSeat!,
        passengerName: _paxName.text.trim(),
        passengerPhone: _paxPhone.text.trim(),
        rebookingAddonSelected: _addonSelected,
        autoPayProvider: _provider,
        paymentPhone: _payPhone.text.trim(),
        useWalletCredit: _useCredit,
      );
      if (!mounted) return;

      TicketItem finalTicket = res.ticket;
      if (finalTicket.status == 'PENDING_PAYMENT' && res.payment != null) {
        final confirmed = await Navigator.of(context).push<TicketItem>(
          MaterialPageRoute(
            builder: (_) => PaymentPinScreen(
              api: widget.api,
              ticket: finalTicket,
              launch: res.payment!,
            ),
          ),
        );
        if (confirmed != null) {
          finalTicket = confirmed;
        }
      }

      if (!mounted) return;
      await Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => TicketDetailScreen(
            api: widget.api,
            ticket: finalTicket,
            config: widget.config,
          ),
        ),
      );
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString()), backgroundColor: CafaasTheme.danger),
        );
      }
    } finally {
      if (mounted) setState(() => _booking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final trip = _trip;
    final addonEnabled = widget.config?.addonEnabled ?? true;
    final addonFee = trip?.rebookingAddonFeeUsd ?? 0;
    final penaltyPct = (trip?.noShowPenaltyPercent ?? widget.config?.noShowPenaltyPercent ?? 20).toInt();
    final total = (trip?.priceUsd ?? 0) + (_addonSelected ? addonFee : 0);

    return Scaffold(
      appBar: AppBar(title: const Text('Faahfaahinta Safarka & Tikidka')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null || trip == null
              ? Center(child: Text(_error ?? 'Safarka lama helin'))
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    // Route & departure card
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${trip.originCity} → ${trip.destinationCity}',
                                    style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                                  ),
                                ),
                                CafaasStatusBadge(status: trip.status),
                              ],
                            ),
                            const SizedBox(height: 8),
                            _infoRow(Icons.schedule, 'Waqtiga Dhaqaaqa', CafaasConfig.fmtDateTime(trip.departureAt)),
                            _infoRow(Icons.location_on_outlined, 'Goobta Bixitaanka', trip.pickupDetails.isNotEmpty ? trip.pickupDetails : trip.pickupPoint),
                            _infoRow(Icons.flag_outlined, 'Goobta Gaarista', trip.dropoffPoint),
                            _infoRow(Icons.payments_outlined, 'Qiimaha Kursiga', CafaasConfig.fmtMoney(trip.priceUsd)),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),

                    // Driver & Vehicle info card
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Xogta Darawalka & Gaariga', style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                const CircleAvatar(
                                  radius: 24,
                                  backgroundColor: CafaasTheme.primarySoft,
                                  child: Icon(Icons.person, color: CafaasTheme.primaryDark),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Flexible(
                                            child: Text(trip.driverName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                                          ),
                                          const SizedBox(width: 4),
                                          const Icon(Icons.verified, size: 16, color: CafaasTheme.primary),
                                        ],
                                      ),
                                      Text('${trip.driverPhone} • ★ ${trip.driverRating.toStringAsFixed(1)} (${trip.driverTotalTrips} safar)',
                                          style: const TextStyle(fontSize: 12.5, color: CafaasTheme.muted)),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            const Divider(height: 22),
                            _infoRow(Icons.directions_bus_outlined, 'Gaariga', '${trip.makeModel} (${trip.vehicleType})'),
                            _infoRow(Icons.pin_outlined, 'Taargada (Plate)', trip.plateNumber),
                            if (trip.features.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 6),
                                child: Wrap(
                                  spacing: 6,
                                  runSpacing: 6,
                                  children: trip.features
                                      .map((f) => Chip(
                                            label: Text(f, style: const TextStyle(fontSize: 11.5)),
                                            backgroundColor: CafaasTheme.primarySoft,
                                            side: BorderSide.none,
                                            visualDensity: VisualDensity.compact,
                                          ))
                                      .toList(),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),

                    // Interactive seat picker
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Dooro Kursiga (${trip.availableSeats} bannaan)',
                              style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800),
                            ),
                            const SizedBox(height: 10),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: trip.seats.map((s) {
                                final isAvail = s.status == 'available';
                                final isSel = _selectedSeat == s.seatNumber;
                                return InkWell(
                                  onTap: isAvail ? () => setState(() => _selectedSeat = s.seatNumber) : null,
                                  borderRadius: BorderRadius.circular(10),
                                  child: Container(
                                    width: 50,
                                    height: 46,
                                    alignment: Alignment.center,
                                    decoration: BoxDecoration(
                                      color: isSel
                                          ? CafaasTheme.primaryDark
                                          : isAvail
                                              ? CafaasTheme.primarySoft
                                              : const Color(0xFFE2E8F0),
                                      borderRadius: BorderRadius.circular(10),
                                      border: Border.all(
                                        color: isSel
                                            ? CafaasTheme.primaryDark
                                            : isAvail
                                                ? CafaasTheme.primaryLight
                                                : const Color(0xFFCBD5E1),
                                      ),
                                    ),
                                    child: Text(
                                      '${s.seatNumber}',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        color: isSel
                                            ? Colors.white
                                            : isAvail
                                                ? CafaasTheme.primaryDark
                                                : CafaasTheme.muted,
                                      ),
                                    ),
                                  ),
                                );
                              }).toList(),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),

                    // Optional Rebooking Protection Add-on (CORE CAFAAS REQUIREMENT!)
                    if (addonEnabled)
                      Card(
                        color: _addonSelected ? CafaasTheme.primarySoft : CafaasTheme.accentSoft,
                        child: SwitchListTile(
                          value: _addonSelected,
                          activeThumbColor: CafaasTheme.primaryDark,
                          onChanged: (v) => setState(() => _addonSelected = v),
                          title: Text(
                            'Ku dar "Badalaadda Hore" (+${CafaasConfig.fmtMoney(addonFee)})',
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                          ),
                          subtitle: Text(
                            _addonSelected
                                ? 'WAAD KU DARTAY: Haddii gaarigu kaa tago waxaad u wareegaysaa gaari kale oo BILAASH ah (0% ganaax).'
                                : 'Ikhtiyaari: Haddii aadan ku darin oo gaarigu kaa tago, waxaa lagaa jarayaa ganaax $penaltyPct% ah markaad gaari kale u wareegto.',
                            style: const TextStyle(fontSize: 12.5),
                          ),
                        ),
                      ),
                    const SizedBox(height: 12),

                    // Passenger & Automatic Mobile Money payment form
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Xogta Rakaabka & Lacag-bixinta Otomaatigga ah', style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)),
                            const SizedBox(height: 10),
                            TextField(controller: _paxName, decoration: const InputDecoration(labelText: 'Magaca Rakaabka')),
                            const SizedBox(height: 10),
                            TextField(controller: _paxPhone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Taleefanka Rakaabka (SMS)')),
                            const SizedBox(height: 10),
                            DropdownButtonFormField<String>(
                              initialValue: _provider,
                              decoration: const InputDecoration(labelText: 'Adeegga Lacag-bixinta'),
                              items: CafaasConfig.paymentProviders
                                  .map((p) => DropdownMenuItem(value: p['id'], child: Text(p['label']!)))
                                  .toList(),
                              onChanged: (v) => setState(() => _provider = v ?? 'EVC_PLUS'),
                            ),
                            const SizedBox(height: 10),
                            TextField(
                              controller: _payPhone,
                              keyboardType: TextInputType.phone,
                              decoration: const InputDecoration(
                                labelText: 'Lambarkaaga Lacagta Laga Jarayo',
                                hintText: '61xxxxxxx / 68xxxxxxx / 63xxxxxxx / 90xxxxxxx',
                                prefixIcon: Icon(Icons.phone_android),
                              ),
                              onChanged: (val) {
                                final detected = CafaasConfig.detectProviderFromPhone(val);
                                if (detected != _provider && val.replaceAll(RegExp(r'\D'), '').length >= 2) {
                                  setState(() => _provider = detected);
                                }
                              },
                            ),
                            const SizedBox(height: 10),
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: CafaasTheme.primarySoft,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: CafaasTheme.primaryLight),
                              ),
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Icon(Icons.verified_user_outlined, size: 20, color: CafaasTheme.primaryDark),
                                  const SizedBox(width: 9),
                                  Expanded(
                                    child: Text(
                                      'Shirkadda: ${CafaasConfig.providerLabel(_provider)}\n'
                                      'Loo dirayo: ${widget.config?.paymentReceiverName ?? 'CAFAAS'} (${widget.config?.paymentReceiverPhone ?? '619232487'})\n'
                                      'Markaad taabato "Bixi & Gooso Tikidka", shaashadda madow ee PIN-ka ayaa toos kuugu soo baxaysa adigoon wax lambar ah garaacin!',
                                      style: const TextStyle(
                                        fontSize: 12,
                                        height: 1.45,
                                        fontWeight: FontWeight.w600,
                                        color: CafaasTheme.primaryDark,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            if ((widget.user?.creditBalance ?? 0) > 0)
                              CheckboxListTile(
                                contentPadding: EdgeInsets.zero,
                                value: _useCredit,
                                onChanged: (v) => setState(() => _useCredit = v ?? false),
                                title: Text('Isticmaal CAFAAS Credit (${CafaasConfig.fmtMoney(widget.user!.creditBalance)})'),
                              ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),

                    // Ticket Terms & Preparation Checklist
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Row(
                              children: [
                                Icon(Icons.info_outline, color: CafaasTheme.primaryDark),
                                SizedBox(width: 8),
                                Text('Shuruudaha & Diyaar-garowga', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Text(trip.termsText, style: const TextStyle(fontSize: 12.5, height: 1.5)),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 90),
                  ],
                ),
      bottomNavigationBar: trip == null
          ? null
          : Container(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 18),
              decoration: const BoxDecoration(
                color: Colors.white,
                border: Border(top: BorderSide(color: CafaasTheme.border)),
              ),
              child: SafeArea(
                child: Row(
                  children: [
                    Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Wadarta', style: TextStyle(fontSize: 12, color: CafaasTheme.muted)),
                        Text(
                          CafaasConfig.fmtMoney(total),
                          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: CafaasTheme.primaryDark),
                        ),
                      ],
                    ),
                    const SizedBox(width: 16),
                    Expanded(
                      child: ElevatedButton(
                        onPressed: _booking ? null : _book,
                        child: Text(
                          _booking
                              ? 'Lacagta waa la xaqiijinayaa...'
                              : 'Bixi & Gooso Tikidka',
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
    );
  }

  Widget _infoRow(IconData icon, String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 17, color: CafaasTheme.primary),
          const SizedBox(width: 8),
          SizedBox(
            width: 118,
            child: Text(label, style: const TextStyle(fontSize: 12.5, color: CafaasTheme.muted)),
          ),
          Expanded(
            child: Text(value, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
  }
}
