import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'package:url_launcher/url_launcher.dart';

class JoinContactScreen extends StatefulWidget {
  final CafaasApiClient api;
  final PublicAppConfig? config;
  final ValueChanged<UserProfile>? onDriverApplied;
  final Future<void> Function()? onRefreshConfig;

  const JoinContactScreen({
    super.key,
    required this.api,
    this.config,
    this.onDriverApplied,
    this.onRefreshConfig,
  });

  @override
  State<JoinContactScreen> createState() => _JoinContactScreenState();
}

class _JoinContactScreenState extends State<JoinContactScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _nationalId = TextEditingController();
  final _license = TextEditingController();
  final _city = TextEditingController(text: 'Muqdisho');
  final _plate = TextEditingController();
  final _model = TextEditingController();
  final _seats = TextEditingController(text: '14');
  final _msg = TextEditingController();
  String _vehicleType = 'Hiace';
  bool _loading = false;
  String? _statusMsg;

  @override
  void dispose() {
    for (final c in [_name, _phone, _password, _nationalId, _license, _city, _plate, _model, _seats, _msg]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submitDriverApplication() async {
    setState(() {
      _loading = true;
      _statusMsg = null;
    });
    try {
      final res = await widget.api.applyAsDriver({
        'fullName': _name.text.trim(),
        'phone': _phone.text.trim(),
        'password': _password.text,
        'nationalId': _nationalId.text.trim(),
        'licenseNo': _license.text.trim(),
        'city': _city.text.trim(),
        'plateNumber': _plate.text.trim(),
        'vehicleType': _vehicleType,
        'makeModel': _model.text.trim(),
        'totalSeats': int.tryParse(_seats.text) ?? 14,
        'contactMessage': _msg.text.trim(),
      });
      setState(() => _statusMsg = res['message']?.toString());
    } catch (e) {
      setState(() => _statusMsg = 'Khalad: $e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _launch(String uri) async {
    final u = Uri.parse(uri);
    if (await canLaunchUrl(u)) await launchUrl(u, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    final phone = widget.config?.supportPhone ?? '+252619232487';
    final waRaw = widget.config?.supportWhatsapp ?? phone;
    final wa = waRaw.replaceAll(RegExp(r'[^\d]'), '');

    return Scaffold(
      appBar: AppBar(
        title: const Text('Ku Biir Darawalada & La Xiriir CAFAAS'),
        actions: [
          IconButton(
            onPressed: () => widget.onRefreshConfig?.call(),
            icon: const Icon(Icons.refresh_rounded),
            tooltip: 'Cusbooneysii xogta server-ka',
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          if (widget.onRefreshConfig != null) await widget.onRefreshConfig!();
        },
        child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            color: CafaasTheme.primarySoft,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Row(
                    children: [
                      CafaasLogo(height: 36, horizontal: false),
                      SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Xarunta Xiriirka CAFAAS',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: CafaasTheme.primaryDark),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Text(
                    widget.config?.driverOnboardingMessage ??
                        'Haddii aad tahay darawal u kala goosha gobollada Soomaaliya, iska soo diiwaangeli halkan oo la xiriir CAFAAS.',
                    style: const TextStyle(fontSize: 13),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: ElevatedButton.icon(
                          onPressed: () => _launch('tel:$phone'),
                          icon: const Icon(Icons.call, size: 18),
                          label: const Text('Wac CAFAAS'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () => _launch('https://wa.me/$wa'),
                          icon: const Icon(Icons.chat, size: 18),
                          label: const Text('WhatsApp'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Tel: $phone  •  WhatsApp: $waRaw\nEmail: ${widget.config?.supportEmail ?? 'support@cafaas.so'}',
                    style: const TextStyle(fontSize: 12, color: CafaasTheme.muted, height: 1.4),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Foomka Is-diiwaangelinta Darawalka',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 12),
                  TextField(controller: _name, decoration: const InputDecoration(labelText: 'Magaca Darawalka')),
                  const SizedBox(height: 10),
                  TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Taleefanka (+252...)')),
                  const SizedBox(height: 10),
                  TextField(controller: _password, obscureText: true, decoration: const InputDecoration(labelText: 'Abuur Fure Sir ah (Password)')),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(child: TextField(controller: _nationalId, decoration: const InputDecoration(labelText: 'Aqoonsiga (ID)'))),
                      const SizedBox(width: 10),
                      Expanded(child: TextField(controller: _license, decoration: const InputDecoration(labelText: 'Laysinka Wadista'))),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _city, decoration: const InputDecoration(labelText: 'Magaalada Xarunta u ah')),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(child: TextField(controller: _plate, decoration: const InputDecoration(labelText: 'Taargada Gaariga'))),
                      const SizedBox(width: 10),
                      Expanded(child: TextField(controller: _seats, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Kuraasta'))),
                    ],
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: _vehicleType,
                    decoration: const InputDecoration(labelText: 'Nooca Gaariga'),
                    items: const [
                      DropdownMenuItem(value: 'Hiace', child: Text('Hiace')),
                      DropdownMenuItem(value: 'Bus', child: Text('Bus / Coaster')),
                      DropdownMenuItem(value: 'Noah', child: Text('Noah')),
                      DropdownMenuItem(value: 'Probox', child: Text('Probox')),
                      DropdownMenuItem(value: 'Land Cruiser', child: Text('Land Cruiser')),
                    ],
                    onChanged: (v) => setState(() => _vehicleType = v ?? 'Hiace'),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _model, decoration: const InputDecoration(labelText: 'Magaca Gaariga (tusaale: Toyota Hiace 2021)')),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _msg,
                    maxLines: 3,
                    decoration: const InputDecoration(labelText: 'Fariin ku socota CAFAAS (waddooyinka aad ka shaqeyso, iwm.)'),
                  ),
                  const SizedBox(height: 14),
                  if (_statusMsg != null) ...[
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: _statusMsg!.startsWith('Khalad') ? CafaasTheme.dangerSoft : CafaasTheme.primarySoft,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(_statusMsg!, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                    ),
                    const SizedBox(height: 12),
                  ],
                  ElevatedButton.icon(
                    onPressed: _loading ? null : _submitDriverApplication,
                    icon: const Icon(Icons.send),
                    label: Text(_loading ? 'Waa la dirayaa...' : 'Dir Codsiga & La Xiriir CAFAAS'),
                  ),
                ],
              ),
            ),
          ),
        ],
        ),
      ),
    );
  }
}
