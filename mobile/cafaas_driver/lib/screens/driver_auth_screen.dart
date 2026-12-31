import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'package:url_launcher/url_launcher.dart';

/// Video-inspired minimalist white Login / Driver Onboarding screen.
/// Connected strictly to CAFAAS's single official server (cafaas.page.gd).
class DriverAuthScreen extends StatefulWidget {
  final CafaasApiClient api;
  final PublicAppConfig? config;
  final VoidCallback onAuthenticated;
  final VoidCallback? onServerChanged;

  const DriverAuthScreen({
    super.key,
    required this.api,
    this.config,
    required this.onAuthenticated,
    this.onServerChanged,
  });

  @override
  State<DriverAuthScreen> createState() => _DriverAuthScreenState();
}

class _DriverAuthScreenState extends State<DriverAuthScreen> {
  bool _isApply = false;
  bool _isForgot = false;
  bool _forgotSent = false;
  String _otpChannel = 'whatsapp'; // whatsapp | email
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _confirmPassword = TextEditingController();
  final _otp = TextEditingController();
  final _name = TextEditingController();
  final _nationalId = TextEditingController();
  final _license = TextEditingController();
  final _city = TextEditingController(text: 'Muqdisho');
  final _plate = TextEditingController();
  final _model = TextEditingController();
  final _seats = TextEditingController(text: '14');
  final _msg = TextEditingController();
  String _vehicleType = 'Hiace';
  bool _obscurePass = true;
  bool _loading = false;
  String? _error;
  String? _successMsg;

  @override
  void dispose() {
    for (final c in [_phone, _password, _confirmPassword, _otp, _name, _nationalId, _license, _city, _plate, _model, _seats, _msg]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final rawId = _phone.text.trim();
    final isEmailChannel = _isForgot && _otpChannel == 'email';
    if (isEmailChannel) {
      if (!rawId.contains('@') && rawId.replaceAll(RegExp(r'\D'), '').length < 7) {
        setState(() => _error = 'Fadlan geli email sax ah ama lambar taleefan.');
        return;
      }
    } else if (rawId.replaceAll(RegExp(r'\D'), '').length < 7) {
      setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
      return;
    }
    if (_isForgot) {
      if (_forgotSent) {
        if (_otp.text.trim().length != 6) {
          setState(() => _error = isEmailChannel
              ? 'Fadlan geli koodka Email OTP (6 lambar).'
              : 'Fadlan geli koodka WhatsApp OTP (6 lambar).');
          return;
        }
        if (_password.text.length < 6) {
          setState(() => _error = 'Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.');
          return;
        }
        if (_password.text != _confirmPassword.text) {
          setState(() => _error = 'Labada furaha cusub isma laha.');
          return;
        }
      }
    } else if (_isApply &&
        (_name.text.trim().length < 2 ||
            _password.text.length < 6 ||
            _nationalId.text.trim().isEmpty ||
            _license.text.trim().isEmpty)) {
      setState(() => _error = 'Fadlan buuxi magaca, furaha sirta ah (min 6), aqoonsiga (ID), iyo laysinka.');
      return;
    } else if (!_isApply && _password.text.isEmpty) {
      setState(() => _error = 'Fadlan geli furahaaga sirta ah.');
      return;
    }

    setState(() {
      _loading = true;
      _error = null;
      _successMsg = null;
    });
    try {
      if (_isForgot) {
        if (!_forgotSent) {
          final res = await widget.api.forgotPassword(_phone.text.trim(), channel: _otpChannel);
          setState(() {
            _forgotSent = true;
            _successMsg = (res['message'] ??
                    (_otpChannel == 'email'
                        ? 'Koodka OTP waxaa loogu diray email-kaaga.'
                        : 'Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka (+252619232487).'))
                .toString();
            final sbx = res['sandboxOtp']?.toString();
            if (sbx != null) _otp.text = sbx;
          });
        } else {
          final msg = await widget.api.resetPassword(
            phone: _phone.text.trim(),
            code: _otp.text.trim(),
            newPassword: _password.text,
          );
          if (!mounted) return;
          setState(() {
            _isForgot = false;
            _forgotSent = false;
            _otp.clear();
            _password.clear();
            _confirmPassword.clear();
            _successMsg = msg;
          });
        }
      } else if (!_isApply) {
        final user = await widget.api.login(_phone.text.trim(), _password.text);
        if (user.role != 'driver' && user.role != 'admin') {
          await widget.api.setToken(null);
          throw ApiException('Akoonkan ma aha akoon darawal.', 403);
        }
        widget.onAuthenticated();
      } else {
        await widget.api.applyAsDriver({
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
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              backgroundColor: CafaasTheme.primaryDark,
              content: Text('Codsigaaga waa la diray! Kooxda CAFAAS way kula soo xiriiri doontaa.'),
            ),
          );
        }
        widget.onAuthenticated();
      }
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _callCafaas() async {
    final phone = widget.config?.supportPhone ?? '+252619232487';
    final u = Uri.parse('tel:$phone');
    if (await canLaunchUrl(u)) await launchUrl(u);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 26, vertical: 20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 6),
                  const Center(child: CafaasLogo(height: 50, horizontal: true)),
                  const SizedBox(height: 28),
                  Text(
                    _isForgot
                        ? 'Dib u deji furaha'
                        : _isApply
                            ? 'Ku biir Darawalada'
                            : 'Ku soo dhawoow',
                    style: const TextStyle(
                      fontSize: 27,
                      fontWeight: FontWeight.w900,
                      color: CafaasTheme.ink,
                      letterSpacing: -0.4,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    _isForgot
                        ? (_otpChannel == 'email'
                            ? 'Koodka OTP waxaa loogu dirayaa email-ka ku diiwaangashan akoonkaaga'
                            : 'Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka CAFAAS (${widget.config?.whatsappSenderPhone ?? '+252619232487'})')
                        : _isApply
                            ? 'Is-diiwaangeli si kooxda CAFAAS kuugu ansixiso'
                            : 'Soo gal app-ka Darawalka ama Admin-ka',
                    style: const TextStyle(fontSize: 14, color: CafaasTheme.muted),
                  ),
                  const SizedBox(height: 22),

                  if (_isForgot && !_forgotSent) ...[
                    Row(
                      children: [
                        Expanded(
                          child: _DriverChannelPill(
                            label: 'WhatsApp',
                            icon: Icons.chat_outlined,
                            selected: _otpChannel == 'whatsapp',
                            onTap: () => setState(() {
                              _otpChannel = 'whatsapp';
                              _error = null;
                            }),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: _DriverChannelPill(
                            label: 'Email',
                            icon: Icons.email_outlined,
                            selected: _otpChannel == 'email',
                            onTap: () => setState(() {
                              _otpChannel = 'email';
                              _error = null;
                            }),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                  ],

                  if (_isApply && !_isForgot) ...[
                    TextField(
                      controller: _name,
                      textCapitalization: TextCapitalization.words,
                      decoration: _fieldDeco('Magacaaga oo Buuxa', Icons.person_outline_rounded),
                    ),
                    const SizedBox(height: 12),
                  ],

                  TextField(
                    controller: _phone,
                    keyboardType: (_isForgot && _otpChannel == 'email')
                        ? TextInputType.emailAddress
                        : TextInputType.phone,
                    decoration: _fieldDeco(
                      (_isForgot && _otpChannel == 'email')
                          ? 'Email ama Lambarka Taleefanka'
                          : 'Lambarka Taleefanka',
                      (_isForgot && _otpChannel == 'email')
                          ? Icons.email_outlined
                          : Icons.phone_outlined,
                    ),
                  ),
                  const SizedBox(height: 12),

                  if (_isForgot && _forgotSent) ...[
                    TextField(
                      controller: _otp,
                      keyboardType: TextInputType.number,
                      maxLength: 6,
                      decoration: _fieldDeco(
                        _otpChannel == 'email'
                            ? 'Koodka Email OTP (6 lambar)'
                            : 'Koodka WhatsApp OTP (6 lambar)',
                        _otpChannel == 'email'
                            ? Icons.mark_email_read_outlined
                            : Icons.chat_outlined,
                      ).copyWith(counterText: ''),
                    ),
                    const SizedBox(height: 12),
                  ],

                  if (!_isForgot || _forgotSent) ...[
                    TextField(
                      controller: _password,
                      obscureText: _obscurePass,
                      decoration: _fieldDeco(_isForgot ? 'Furaha Sirta ah ee Cusub' : 'Furaha Sirta ah', Icons.lock_outline_rounded).copyWith(
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscurePass = !_obscurePass),
                          icon: Icon(
                            _obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                            size: 20,
                          ),
                        ),
                      ),
                    ),
                  ],

                  if (_isForgot && _forgotSent) ...[
                    const SizedBox(height: 12),
                    TextField(
                      controller: _confirmPassword,
                      obscureText: _obscurePass,
                      decoration: _fieldDeco('Xaqiiji Furaha Cusub', Icons.verified_user_outlined),
                    ),
                  ],

                  if (!_isApply && !_isForgot)
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => setState(() {
                          _isForgot = true;
                          _forgotSent = false;
                          _error = null;
                          _successMsg = null;
                        }),
                        style: TextButton.styleFrom(foregroundColor: CafaasTheme.primary),
                        child: const Text('Ma ilowday furaha?', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                      ),
                    ),

                  if (_isApply && !_isForgot) ...[
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _nationalId,
                            decoration: _fieldDeco('Aqoonsiga (ID)', Icons.badge_outlined),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: _license,
                            decoration: _fieldDeco('Laysinka', Icons.card_membership_outlined),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _city,
                      decoration: _fieldDeco('Magaalada Xarunta', Icons.location_city_rounded),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _plate,
                            decoration: _fieldDeco('Taargada', Icons.pin_outlined),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: _seats,
                            keyboardType: TextInputType.number,
                            decoration: _fieldDeco('Kuraasta', Icons.event_seat_outlined),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      initialValue: _vehicleType,
                      decoration: _fieldDeco('Nooca Gaariga', Icons.directions_bus_outlined),
                      items: const [
                        DropdownMenuItem(value: 'Hiace', child: Text('Hiace')),
                        DropdownMenuItem(value: 'Bus', child: Text('Bus / Coaster')),
                        DropdownMenuItem(value: 'Noah', child: Text('Noah')),
                        DropdownMenuItem(value: 'Probox', child: Text('Probox')),
                        DropdownMenuItem(value: 'Land Cruiser', child: Text('Land Cruiser')),
                      ],
                      onChanged: (v) => setState(() => _vehicleType = v ?? 'Hiace'),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _model,
                      decoration: _fieldDeco('Nooca/Moodalka Gaariga', Icons.local_shipping_outlined),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _msg,
                      maxLines: 2,
                      decoration: _fieldDeco('Fariin ku socota CAFAAS', Icons.message_outlined),
                    ),
                  ],

                  if (_successMsg != null) ...[
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: CafaasTheme.primarySoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: CafaasTheme.primary.withValues(alpha: 0.25)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.check_circle_rounded, color: CafaasTheme.primaryDark, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              _successMsg!,
                              style: const TextStyle(fontSize: 12.5, height: 1.35, fontWeight: FontWeight.w600, color: CafaasTheme.primaryDark),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

                  if (_error != null) ...[
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: CafaasTheme.dangerSoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: CafaasTheme.danger.withValues(alpha: 0.28)),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.error_outline_rounded, color: CafaasTheme.danger, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              _error!,
                              style: const TextStyle(fontSize: 12.5, height: 1.35, fontWeight: FontWeight.w600, color: CafaasTheme.danger),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

                  const SizedBox(height: 20),
                  SizedBox(
                    height: 52,
                    child: ElevatedButton(
                      onPressed: _loading ? null : _submit,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: CafaasTheme.primaryDark,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      child: _loading
                          ? const Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                SizedBox(
                                  width: 18,
                                  height: 18,
                                  child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white),
                                ),
                                SizedBox(width: 10),
                                Text('Sug wax yar...'),
                              ],
                            )
                          : Text(_isForgot
                              ? (_forgotSent
                                  ? 'Beddel Furaha Sirta ah'
                                  : (_otpChannel == 'email'
                                      ? 'Ii Soo Dir Email OTP'
                                      : 'Ii Soo Dir WhatsApp OTP'))
                              : _isApply
                                  ? 'Dir Codsiga Darawalka'
                                  : 'Soo Gal'),
                    ),
                  ),

                  const SizedBox(height: 20),
                  Row(
                    children: [
                      const Expanded(child: Divider(color: CafaasTheme.border)),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        child: Text('ama', style: TextStyle(fontSize: 13, color: CafaasTheme.muted.withValues(alpha: 0.9), fontWeight: FontWeight.w600)),
                      ),
                      const Expanded(child: Divider(color: CafaasTheme.border)),
                    ],
                  ),
                  const SizedBox(height: 16),

                  SizedBox(
                    height: 49,
                    child: OutlinedButton.icon(
                      onPressed: () => setState(() {
                        if (_isForgot) {
                          _isForgot = false;
                          _forgotSent = false;
                        } else {
                          _isApply = !_isApply;
                        }
                        _error = null;
                        _successMsg = null;
                      }),
                      style: OutlinedButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: CafaasTheme.ink,
                        side: const BorderSide(color: Color(0xFFE2E8F0)),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      icon: Icon((_isApply || _isForgot) ? Icons.login_rounded : Icons.person_add_outlined, size: 19, color: CafaasTheme.primaryDark),
                      label: Text((_isApply || _isForgot) ? 'Ku laabo Soo Gal' : 'Codso Darawalnimo CAFAAS'),
                    ),
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 49,
                    child: OutlinedButton.icon(
                      onPressed: _callCafaas,
                      style: OutlinedButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: CafaasTheme.ink,
                        side: const BorderSide(color: Color(0xFFE2E8F0)),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      icon: const Icon(Icons.call_rounded, size: 19, color: CafaasTheme.primaryDark),
                      label: Text('La xiriir CAFAAS (${widget.config?.supportPhone ?? '+252619232487'})'),
                    ),
                  ),

                  const SizedBox(height: 22),
                  const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.lock_rounded, size: 12, color: CafaasTheme.muted),
                      SizedBox(width: 5),
                      Text('cafaas-api-production.up.railway.app', style: TextStyle(fontSize: 11.5, color: CafaasTheme.muted, fontWeight: FontWeight.w600)),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  InputDecoration _fieldDeco(String label, IconData icon) => InputDecoration(
        labelText: label,
        filled: true,
        fillColor: const Color(0xFFF8FAFC),
        prefixIcon: Icon(icon, size: 20, color: CafaasTheme.muted),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 15),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: CafaasTheme.primaryDark, width: 1.6),
        ),
      );
}

class _DriverChannelPill extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _DriverChannelPill({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(11),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 12),
        decoration: BoxDecoration(
          color: selected ? CafaasTheme.primarySoft : const Color(0xFFF8FAFC),
          borderRadius: BorderRadius.circular(11),
          border: Border.all(
            color: selected ? CafaasTheme.primaryDark : const Color(0xFFE2E8F0),
            width: selected ? 1.5 : 1.0,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              size: 17,
              color: selected ? CafaasTheme.primaryDark : CafaasTheme.muted,
            ),
            const SizedBox(width: 7),
            Text(
              label,
              style: TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w700,
                color: selected ? CafaasTheme.primaryDark : CafaasTheme.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
