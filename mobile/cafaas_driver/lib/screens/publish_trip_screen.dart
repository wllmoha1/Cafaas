import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';

class PublishTripScreen extends StatefulWidget {
  final CafaasApiClient api;
  final List<Map<String, dynamic>> vehicles;
  const PublishTripScreen({super.key, required this.api, required this.vehicles});

  @override
  State<PublishTripScreen> createState() => _PublishTripScreenState();
}

class _PublishTripScreenState extends State<PublishTripScreen> {
  List<RouteItem> _routes = [];
  String? _selectedRouteId;
  String? _selectedVehicleId;
  DateTime _departure = DateTime.now().add(const Duration(hours: 6));
  final _price = TextEditingController(text: '15');
  final _pickup = TextEditingController();
  final _terms = TextEditingController();
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    if (widget.vehicles.isNotEmpty) {
      _selectedVehicleId = widget.vehicles.first['id']?.toString();
    }
    _loadRoutes();
  }

  @override
  void dispose() {
    _price.dispose();
    _pickup.dispose();
    _terms.dispose();
    super.dispose();
  }

  Future<void> _loadRoutes() async {
    final routes = await widget.api.getRoutes();
    if (mounted) {
      setState(() {
        _routes = routes;
        if (routes.isNotEmpty) _selectedRouteId = routes.first.id;
      });
    }
  }

  Future<void> _pickDateTime() async {
    final d = await showDatePicker(
      context: context,
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 90)),
      initialDate: _departure,
    );
    if (d == null || !mounted) return;
    final t = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_departure),
    );
    if (t == null) return;
    setState(() {
      _departure = DateTime(d.year, d.month, d.day, t.hour, t.minute);
    });
  }

  Future<void> _publish() async {
    if (_selectedRouteId == null || _selectedVehicleId == null) return;
    setState(() => _saving = true);
    try {
      await widget.api.publishTrip({
        'routeId': _selectedRouteId,
        'vehicleId': _selectedVehicleId,
        'departureAt': _departure.toUtc().toIso8601String(),
        'priceUsd': double.tryParse(_price.text) ?? 15,
        if (_pickup.text.trim().isNotEmpty) 'pickupDetails': _pickup.text.trim(),
        if (_terms.text.trim().isNotEmpty) 'termsText': _terms.text.trim(),
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Safarkaagii si guul ah ayaa loo shaaciyay!')),
        );
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString()), backgroundColor: CafaasTheme.danger),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Soo Gudbi Safar Cusub ("Diyaar baan ahay")')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          DropdownButtonFormField<String>(
            initialValue: _selectedRouteId,
            decoration: const InputDecoration(labelText: 'Waddada (Magaalada -> Magaalada)'),
            items: _routes
                .map((r) => DropdownMenuItem(value: r.id, child: Text('${r.originCity} → ${r.destinationCity}')))
                .toList(),
            onChanged: (v) => setState(() => _selectedRouteId = v),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _selectedVehicleId,
            decoration: const InputDecoration(labelText: 'Gaarigaaga'),
            items: widget.vehicles
                .map((v) => DropdownMenuItem(value: v['id'].toString(), child: Text('${v['make_model']} (${v['plate_number']})')))
                .toList(),
            onChanged: (v) => setState(() => _selectedVehicleId = v),
          ),
          const SizedBox(height: 12),
          Card(
            child: ListTile(
              leading: const Icon(Icons.schedule, color: CafaasTheme.primaryDark),
              title: const Text('Waqtiga Dhaqaaqa'),
              subtitle: Text(CafaasConfig.fmtDateTime(_departure.toIso8601String())),
              trailing: const Icon(Icons.edit),
              onTap: _pickDateTime,
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _price,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(labelText: 'Qiimaha Qofkiiba (\$USD)'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _pickup,
            decoration: const InputDecoration(labelText: 'Goobta Rasmiga ah ee laga Raacayo'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _terms,
            maxLines: 3,
            decoration: const InputDecoration(labelText: 'Shuruudo Gaar ah (ikhtiyaari — haddii kale kuwa CAFAAS ayaa la adeegsanayaa)'),
          ),
          const SizedBox(height: 20),
          ElevatedButton.icon(
            onPressed: _saving ? null : _publish,
            icon: const Icon(Icons.publish),
            label: Text(_saving ? 'Waa la daabacayaa...' : 'Shaacii Safarka (Diyaar baan ahay)'),
          ),
        ],
      ),
    );
  }
}
