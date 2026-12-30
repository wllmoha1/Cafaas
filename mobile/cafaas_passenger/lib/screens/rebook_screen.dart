import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'payment_pin_screen.dart';

class RebookScreen extends StatefulWidget {
  final CafaasApiClient api;
  final TicketItem ticket;
  const RebookScreen({super.key, required this.api, required this.ticket});

  @override
  State<RebookScreen> createState() => _RebookScreenState();
}

class _RebookScreenState extends State<RebookScreen> {
  RebookQuote? _quote;
  List<TripItem> _alternatives = [];
  TripItem? _selectedTrip;
  int _seatNumber = 1;
  String _provider = 'EVC_PLUS';
  bool _loading = true;
  bool _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({String? newTripId}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.getRebookQuote(widget.ticket.id, newTripId: newTripId);
      final q = RebookQuote.fromJson(res['quote'] as Map<String, dynamic>);
      final alts = ((res['alternativeTrips'] as List?) ?? [])
          .map((e) => TripItem.fromJson(e as Map<String, dynamic>))
          .toList();
      if (mounted) {
        setState(() {
          _quote = q;
          _alternatives = alts;
          if (newTripId == null && alts.isNotEmpty) {
            _selectedTrip = alts.first;
          }
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _confirm() async {
    final trip = _selectedTrip;
    if (trip == null) return;
    setState(() => _submitting = true);
    try {
      final res = await widget.api.rebookTicketWithPayment(
        ticketId: widget.ticket.id,
        newTripId: trip.id,
        newSeatNumber: _seatNumber,
        autoPayProvider: (_quote?.amountDueUsd ?? 0) > 0 ? _provider : null,
        paymentPhone: widget.ticket.passengerPhone,
      );
      TicketItem newTicket = res.ticket;
      if (newTicket.status == 'PENDING_PAYMENT' && res.payment != null && mounted) {
        final confirmed = await Navigator.of(context).push<TicketItem>(
          MaterialPageRoute(
            builder: (_) => PaymentPinScreen(
              api: widget.api,
              ticket: newTicket,
              launch: res.payment!,
            ),
          ),
        );
        if (confirmed != null) newTicket = confirmed;
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Safarkaagii si guul ah ayaa loogu beddelay gaariga cusub!')),
        );
        Navigator.of(context).pop(newTicket);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString()), backgroundColor: CafaasTheme.danger),
        );
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _quote;
    return Scaffold(
      appBar: AppBar(title: const Text('U Beddel Gaari Kale')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    if (q != null)
                      Card(
                        color: q.penaltyPercent == 0 ? CafaasTheme.primarySoft : CafaasTheme.accentSoft,
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                q.penaltyPercent == 0
                                    ? 'Beddelaad Bilaash ah (0% Ganaax)'
                                    : 'Ganaaxa Beddelaadda: ${q.penaltyPercent.toInt()}%',
                                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                              ),
                              const SizedBox(height: 6),
                              Text(q.messageSo, style: const TextStyle(fontSize: 13)),
                              const Divider(height: 18),
                              Text('Qiimihii Hore: ${CafaasConfig.fmtMoney(q.originalFareUsd)}'),
                              Text('Ganaax: ${CafaasConfig.fmtMoney(q.penaltyUsd)} (${q.penaltyPercent.toInt()}%)'),
                              Text(
                                'Credit la isticmaalayo: ${CafaasConfig.fmtMoney(q.creditUsd)}',
                                style: const TextStyle(fontWeight: FontWeight.w800),
                              ),
                              if (q.amountDueUsd != null && q.amountDueUsd! > 0)
                                Text(
                                  'Faraqa la bixinayo: ${CafaasConfig.fmtMoney(q.amountDueUsd!)}',
                                  style: const TextStyle(color: CafaasTheme.danger, fontWeight: FontWeight.w800),
                                ),
                              if (q.excessCreditUsd != null && q.excessCreditUsd! > 0)
                                Text(
                                  'Baaqiga jeebkaaga ku soo noqonaya: ${CafaasConfig.fmtMoney(q.excessCreditUsd!)}',
                                  style: const TextStyle(color: CafaasTheme.primaryDark, fontWeight: FontWeight.w800),
                                ),
                            ],
                          ),
                        ),
                      ),
                    const SizedBox(height: 16),
                    const Text('Dooro Gaariga Beddelka ah', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                    const SizedBox(height: 10),
                    if (_alternatives.isEmpty)
                      const Card(
                        child: Padding(
                          padding: EdgeInsets.all(16),
                          child: Text('Hadda ma jiraan gaadiid kale oo bannaan isla waddadan. Fadlan la xiriir maamulka CAFAAS.'),
                        ),
                      )
                    else
                      ..._alternatives.map((a) {
                        final selected = _selectedTrip?.id == a.id;
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Card(
                            color: selected ? CafaasTheme.primarySoft : Colors.white,
                            child: ListTile(
                              onTap: () {
                                setState(() => _selectedTrip = a);
                                _load(newTripId: a.id);
                              },
                              leading: Icon(
                                selected ? Icons.radio_button_checked : Icons.radio_button_off,
                                color: CafaasTheme.primaryDark,
                              ),
                              title: Text('${a.makeModel} (${a.plateNumber})', style: const TextStyle(fontWeight: FontWeight.w700)),
                              subtitle: Text('${CafaasConfig.fmtDateTime(a.departureAt)}\nDarawal: ${a.driverName} • ${a.availableSeats} kursi bannaan'),
                              trailing: Text(CafaasConfig.fmtMoney(a.priceUsd), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                            ),
                          ),
                        );
                      }),
                    if (_selectedTrip != null) ...[
                      const SizedBox(height: 10),
                      TextField(
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Lambarka Kursiga Cusub (1..N)'),
                        onChanged: (v) => setState(() => _seatNumber = int.tryParse(v) ?? 1),
                      ),
                      if ((q?.amountDueUsd ?? 0) > 0) ...[
                        const SizedBox(height: 10),
                        DropdownButtonFormField<String>(
                          initialValue: _provider,
                          decoration: const InputDecoration(labelText: 'Ku bixi faraqa'),
                          items: CafaasConfig.paymentProviders
                              .map((p) => DropdownMenuItem(value: p['id'], child: Text(p['label']!)))
                              .toList(),
                          onChanged: (v) => setState(() => _provider = v ?? 'EVC_PLUS'),
                        ),
                      ],
                      const SizedBox(height: 16),
                      ElevatedButton(
                        onPressed: _submitting ? null : _confirm,
                        child: Text(_submitting ? 'Waa la wareejinayaa...' : 'Xaqiiji Beddelaadda Safarka'),
                      ),
                    ],
                  ],
                ),
    );
  }
}
