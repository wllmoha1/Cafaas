import 'dart:async';
import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'package:url_launcher/url_launcher.dart';

/// Professional minimalist CAFAAS Driver Auth Screen:
/// - Login (Password or OTP via WhatsApp / Email / SMS)
/// - Mandatory OTP-Verified Driver Onboarding (NO account created before OTP verification!)
/// - Strict 3-Step Forgot Password:
///     Step 1: Choose channel (WhatsApp / Email / SMS) & request OTP
///     Step 2: Verify 6-digit OTP ONLY (no new password field yet!)
///     Step 3: Enter New Password ONLY after OTP is verified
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
  String _mode = 'login'; // login | apply | otp | forgot
  String _otpChannel = 'whatsapp'; // whatsapp | email | sms

  int _applyStep = 0; // 0 = form, 1 = verify OTP
  int _otpStep = 0; // 0 = request, 1 = verify OTP
  int _forgotStep = 0; // 0 = request, 1 = verify OTP, 2 = new password

  String? _registrationId;
  String? _resetToken;
  String? _maskedTarget;
  String? _sandboxOtp;
  int _resendCooldown = 0;
  Timer? _cooldownTimer;

  final _phone = TextEditingController();
  final _email = TextEditingController();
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
  bool _obscureConfirm = true;
  bool _loading = false;
  String? _error;
  String? _successMsg;

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    for (final c in [
      _phone,
      _email,
      _password,
      _confirmPassword,
      _otp,
      _name,
      _nationalId,
      _license,
      _city,
      _plate,
      _model,
      _seats,
      _msg,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  String _digitsOnly(String raw) => raw.replaceAll(RegExp(r'\D'), '');

  String _channelLabel(String ch) {
    switch (ch) {
      case 'email':
        return 'Email';
      case 'sms':
        return 'SMS';
      default:
        return 'WhatsApp';
    }
  }

  void _startCooldown([int seconds = 30]) {
    _cooldownTimer?.cancel();
    setState(() => _resendCooldown = seconds);
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) {
        t.cancel();
        return;
      }
      if (_resendCooldown <= 1) {
        t.cancel();
        setState(() => _resendCooldown = 0);
      } else {
        setState(() => _resendCooldown -= 1);
      }
    });
  }

  void _switchMode(String next) {
    if (_mode == next) return;
    _cooldownTimer?.cancel();
    setState(() {
      _mode = next;
      _applyStep = 0;
      _otpStep = 0;
      _forgotStep = 0;
      _registrationId = null;
      _resetToken = null;
      _maskedTarget = null;
      _sandboxOtp = null;
      _resendCooldown = 0;
      _otp.clear();
      _error = null;
      _successMsg = null;
    });
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final rawId = _phone.text.trim();
    final email = _email.text.trim();
    final pass = _password.text;
    final confirm = _confirmPassword.text;
    final code = _otp.text.trim();

    if (_mode == 'login') {
      if (_digitsOnly(rawId).length < 7) {
        setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
        return;
      }
      if (pass.isEmpty) {
        setState(() => _error = 'Fadlan geli furahaaga sirta ah.');
        return;
      }
    } else if (_mode == 'apply') {
      if (_applyStep == 0) {
        if (_name.text.trim().length < 2 ||
            _digitsOnly(rawId).length < 7 ||
            pass.length < 6 ||
            _nationalId.text.trim().isEmpty ||
            _license.text.trim().isEmpty ||
            _city.text.trim().isEmpty) {
          setState(() => _error = 'Fadlan buuxi magaca, lambarka, furaha (min 6), aqoonsiga (ID), laysinka, iyo magaalada.');
          return;
        }
        if (pass != confirm) {
          setState(() => _error = 'Labada furaha sirta ah isma laha.');
          return;
        }
        if (_otpChannel == 'email' && (email.isEmpty || !email.contains('@'))) {
          setState(() => _error = 'Fadlan geli email sax ah si koodka xaqiijinta loogu diro email-kaaga.');
          return;
        }
        if (email.isNotEmpty && !email.contains('@')) {
          setState(() => _error = 'Cinwaanka email-ku ma saxna.');
          return;
        }
      } else if (code.length != 6) {
        setState(() => _error = 'Fadlan geli koodka xaqiijinta (6 lambar).');
        return;
      }
    } else if (_mode == 'otp') {
      if (_otpStep == 0) {
        if (_otpChannel == 'email') {
          if (!rawId.contains('@') && _digitsOnly(rawId).length < 7) {
            setState(() => _error = 'Fadlan geli email sax ah ama lambar taleefan.');
            return;
          }
        } else if (_digitsOnly(rawId).length < 7) {
          setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
          return;
        }
      } else if (code.length != 6) {
        setState(() => _error = 'Fadlan geli koodka OTP (6 lambar).');
        return;
      }
    } else if (_mode == 'forgot') {
      if (_forgotStep == 0) {
        if (_otpChannel == 'email') {
          if (!rawId.contains('@') && _digitsOnly(rawId).length < 7) {
            setState(() => _error = 'Fadlan geli email sax ah ama lambar taleefan.');
            return;
          }
        } else if (_digitsOnly(rawId).length < 7) {
          setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
          return;
        }
      } else if (_forgotStep == 1) {
        if (code.length != 6) {
          setState(() => _error = 'Fadlan geli koodka OTP (6 lambar).');
          return;
        }
      } else {
        if (pass.length < 6) {
          setState(() => _error = 'Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.');
          return;
        }
        if (pass != confirm) {
          setState(() => _error = 'Labada furaha cusub isma laha.');
          return;
        }
      }
    }

    setState(() {
      _loading = true;
      _error = null;
      _successMsg = null;
    });

    try {
      if (_mode == 'login') {
        final user = await widget.api.login(rawId, pass);
        if (user.role != 'driver' && user.role != 'admin') {
          await widget.api.setToken(null);
          throw ApiException('Akoonkan ma aha akoon darawal.', 403);
        }
        widget.onAuthenticated();
      } else if (_mode == 'apply') {
        if (_applyStep == 0) {
          final res = await widget.api.requestRegistrationOtp({
            'role': 'driver',
            'channel': _otpChannel,
            'fullName': _name.text.trim(),
            'phone': rawId,
            if (email.isNotEmpty) 'email': email,
            'password': pass,
            'nationalId': _nationalId.text.trim(),
            'licenseNo': _license.text.trim(),
            'city': _city.text.trim(),
            'plateNumber': _plate.text.trim(),
            'vehicleType': _vehicleType,
            'makeModel': _model.text.trim(),
            'totalSeats': int.tryParse(_seats.text) ?? 14,
            'contactMessage': _msg.text.trim(),
          });
          if (!mounted) return;
          setState(() {
            _applyStep = 1;
            _registrationId = res['registrationId']?.toString();
            _maskedTarget = (res['maskedTarget'] ?? res['maskedEmail'] ?? rawId).toString();
            _sandboxOtp = res['sandboxOtp']?.toString();
            _otp.text = _sandboxOtp ?? '';
            _successMsg = (res['message'] ??
                    'Koodka xaqiijinta waxaa loogu diray ${_channelLabel(_otpChannel)} ($_maskedTarget).')
                .toString();
          });
          _startCooldown(30);
        } else {
          await widget.api.verifyRegistrationOtp(
            registrationId: _registrationId ?? '',
            code: code,
          );
          if (!mounted) return;
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              backgroundColor: CafaasTheme.primaryDark,
              content: Text('Codsigaaga darawalnimada waa la xaqiijiyay! Kooxda CAFAAS way kula soo xiriiri doontaa.'),
            ),
          );
          widget.onAuthenticated();
        }
      } else if (_mode == 'otp') {
        if (_otpStep == 0) {
          final res = await widget.api.requestOtp(rawId, channel: _otpChannel, purpose: 'login');
          if (!mounted) return;
          setState(() {
            _otpStep = 1;
            _maskedTarget = (res['maskedTarget'] ?? res['maskedEmail'] ?? rawId).toString();
            _sandboxOtp = res['sandboxOtp']?.toString();
            _otp.text = _sandboxOtp ?? '';
            _successMsg = (res['message'] ?? 'Koodka OTP waxaa loogu diray ${_channelLabel(_otpChannel)}.').toString();
          });
          _startCooldown(30);
        } else {
          final user = await widget.api.verifyOtp(rawId, code);
          if (user.role != 'driver' && user.role != 'admin') {
            await widget.api.setToken(null);
            throw ApiException('Akoonkan ma aha akoon darawal.', 403);
          }
          if (!mounted) return;
          widget.onAuthenticated();
        }
      } else if (_mode == 'forgot') {
        if (_forgotStep == 0) {
          final res = await widget.api.forgotPassword(rawId, channel: _otpChannel);
          if (!mounted) return;
          setState(() {
            _forgotStep = 1;
            _maskedTarget = (res['maskedTarget'] ?? res['maskedEmail'] ?? rawId).toString();
            _sandboxOtp = res['sandboxOtp']?.toString();
            _otp.text = _sandboxOtp ?? '';
            _successMsg = (res['message'] ?? 'Koodka OTP waxaa loogu diray ${_channelLabel(_otpChannel)}.').toString();
          });
          _startCooldown(30);
        } else if (_forgotStep == 1) {
          final tok = await widget.api.verifyResetOtp(identifier: rawId, code: code);
          if (!mounted) return;
          _cooldownTimer?.cancel();
          setState(() {
            _resetToken = tok;
            _forgotStep = 2;
            _password.clear();
            _confirmPassword.clear();
            _sandboxOtp = null;
            _resendCooldown = 0;
            _successMsg = 'Koodka OTP waa la xaqiijiyay! Hadda geli furahaaga sirta ah ee cusub.';
          });
        } else {
          final msg = await widget.api.resetPassword(
            resetToken: _resetToken,
            newPassword: pass,
          );
          if (!mounted) return;
          setState(() {
            _mode = 'login';
            _forgotStep = 0;
            _resetToken = null;
            _otp.clear();
            _password.clear();
            _confirmPassword.clear();
            _successMsg = msg;
          });
        }
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _resendOrSwitch(String channel) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
      _successMsg = null;
    });
    try {
      if (_mode == 'apply' && _registrationId != null) {
        final email = _email.text.trim();
        if (channel == 'email' && (email.isEmpty || !email.contains('@'))) {
          setState(() => _error = 'Dib ugu noqo oo ku dar cinwaan email sax ah si aad ugu hesho Email OTP.');
          return;
        }
        final res = await widget.api.resendRegistrationOtp(
          registrationId: _registrationId!,
          channel: channel,
          email: email.isNotEmpty ? email : null,
        );
        if (!mounted) return;
        setState(() {
          _otpChannel = channel;
          _maskedTarget = (res['maskedTarget'] ?? _maskedTarget).toString();
          _sandboxOtp = res['sandboxOtp']?.toString();
          _otp.text = _sandboxOtp ?? '';
          _successMsg = (res['message'] ?? 'Kood cusub ayaa loo diray ${_channelLabel(channel)}.').toString();
        });
        _startCooldown(30);
      } else if (_mode == 'forgot') {
        final res = await widget.api.forgotPassword(_phone.text.trim(), channel: channel);
        if (!mounted) return;
        setState(() {
          _otpChannel = channel;
          _maskedTarget = (res['maskedTarget'] ?? _maskedTarget).toString();
          _sandboxOtp = res['sandboxOtp']?.toString();
          _otp.text = _sandboxOtp ?? '';
          _successMsg = (res['message'] ?? 'Kood cusub ayaa loo diray ${_channelLabel(channel)}.').toString();
        });
        _startCooldown(30);
      } else if (_mode == 'otp') {
        final res = await widget.api.requestOtp(_phone.text.trim(), channel: channel, purpose: 'login');
        if (!mounted) return;
        setState(() {
          _otpChannel = channel;
          _maskedTarget = (res['maskedTarget'] ?? _maskedTarget).toString();
          _sandboxOtp = res['sandboxOtp']?.toString();
          _otp.text = _sandboxOtp ?? '';
          _successMsg = (res['message'] ?? 'Kood cusub ayaa loo diray ${_channelLabel(channel)}.').toString();
        });
        _startCooldown(30);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _callCafaas() async {
    final phone = widget.config?.supportPhone ?? '+252619232487';
    final u = Uri.parse('tel:$phone');
    if (await canLaunchUrl(u)) await launchUrl(u);
  }

  Widget _buildResendBar() {
    final waOn = widget.config?.whatsappOtpEnabled ?? true;
    final emOn = widget.config?.emailOtpEnabled ?? true;
    final smsOn = widget.config?.smsOtpEnabled ?? true;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 12),
        if (_resendCooldown > 0)
          Text(
            'Dib u diris waxaad heli kartaa ${_resendCooldown}s gudahood',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 12.2, color: CafaasTheme.muted, fontWeight: FontWeight.w600),
          )
        else ...[
          const Text(
            'Ma helin koodka? Dib ugu dir qaab kale:',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, color: CafaasTheme.muted, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Wrap(
            alignment: WrapAlignment.center,
            spacing: 8,
            runSpacing: 6,
            children: [
              if (waOn)
                ActionChip(
                  label: const Text('WhatsApp'),
                  avatar: const Icon(Icons.chat_rounded, size: 15, color: CafaasTheme.primaryDark),
                  onPressed: _loading ? null : () => _resendOrSwitch('whatsapp'),
                ),
              if (emOn)
                ActionChip(
                  label: const Text('Email'),
                  avatar: const Icon(Icons.email_rounded, size: 15, color: CafaasTheme.primaryDark),
                  onPressed: _loading ? null : () => _resendOrSwitch('email'),
                ),
              if (smsOn)
                ActionChip(
                  label: const Text('SMS'),
                  avatar: const Icon(Icons.sms_rounded, size: 15, color: CafaasTheme.primaryDark),
                  onPressed: _loading ? null : () => _resendOrSwitch('sms'),
                ),
            ],
          ),
        ],
        Align(
          alignment: Alignment.center,
          child: TextButton.icon(
            onPressed: _loading
                ? null
                : () {
                    _cooldownTimer?.cancel();
                    setState(() {
                      if (_mode == 'apply') _applyStep = 0;
                      if (_mode == 'otp') _otpStep = 0;
                      if (_mode == 'forgot') _forgotStep = 0;
                      _resendCooldown = 0;
                      _sandboxOtp = null;
                      _otp.clear();
                      _error = null;
                      _successMsg = null;
                    });
                  },
            icon: const Icon(Icons.arrow_back_rounded, size: 16),
            label: const Text('Dib u noqo / Beddel xogta'),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final isLogin = _mode == 'login';
    final isApply = _mode == 'apply';
    final isOtp = _mode == 'otp';
    final isForgot = _mode == 'forgot';

    final waOn = widget.config?.whatsappOtpEnabled ?? true;
    final emOn = widget.config?.emailOtpEnabled ?? true;
    final smsOn = widget.config?.smsOtpEnabled ?? true;
    final isEmailChannel = (isOtp || isForgot) && _otpChannel == 'email';

    final heading = isLogin
        ? 'Ku soo dhawoow'
        : isApply
            ? (_applyStep == 0 ? 'Ku biir Darawalada' : 'Xaqiiji akoonka darawalka')
            : isForgot
                ? (_forgotStep == 0
                    ? 'Dib u deji furaha'
                    : _forgotStep == 1
                        ? 'Geli koodka OTP'
                        : 'Fure cusub sameyso')
                : (_otpStep == 0 ? 'Ku soo gal OTP' : 'Geli koodka OTP');

    final subtitle = isLogin
        ? 'Soo gal app-ka Darawalka ama Admin-ka'
        : isApply
            ? (_applyStep == 0
                ? 'Akoonkaaga lama abuurayo ilaa aad xaqiijiso koodka OTP'
                : 'Geli koodka 6-da lambar ah ee ${_channelLabel(_otpChannel)} (${_maskedTarget ?? ''}) laguugu diray')
            : isForgot
                ? (_forgotStep == 0
                    ? 'Dooro WhatsApp, Email, ama SMS si laguu soo diro koodka OTP'
                    : _forgotStep == 1
                        ? 'Markaad koodka xaqiijiso ayaad geli kartaa furahaaga cusub'
                        : 'Koodka waa la xaqiijiyay — sameyso fure cusub oo ammaan ah')
                : (_otpStep == 0
                    ? 'Dooro WhatsApp, Email, ama SMS si aad kood ku soo gasho'
                    : 'Geli koodka 6-da lambar ah ee ${_channelLabel(_otpChannel)} (${_maskedTarget ?? ''})');

    final buttonText = isForgot
        ? (_forgotStep == 0
            ? 'Ii Soo Dir ${_channelLabel(_otpChannel)} OTP'
            : _forgotStep == 1
                ? 'Xaqiiji Koodka'
                : 'Kaydi Furaha Cusub')
        : isOtp
            ? (_otpStep == 0 ? 'Ii Soo Dir ${_channelLabel(_otpChannel)} OTP' : 'Xaqiiji & Soo Gal')
            : isApply
                ? (_applyStep == 0 ? 'Dir Koodka Xaqiijinta' : 'Xaqiiji & Dir Codsiga')
                : 'Soo Gal';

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
                  const SizedBox(height: 22),

                  if (isForgot) ...[
                    AuthStepIndicator(
                      currentStep: _forgotStep,
                      labels: const ['Codso OTP', 'Xaqiiji', 'Fure Cusub'],
                    ),
                    const SizedBox(height: 16),
                  ] else if (isApply) ...[
                    AuthStepIndicator(
                      currentStep: _applyStep,
                      labels: const ['Xogta Darawalka', 'Xaqiiji OTP'],
                    ),
                    const SizedBox(height: 16),
                  ],

                  Text(
                    heading,
                    style: const TextStyle(
                      fontSize: 26,
                      fontWeight: FontWeight.w900,
                      color: CafaasTheme.ink,
                      letterSpacing: -0.4,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(subtitle, style: const TextStyle(fontSize: 13.8, color: CafaasTheme.muted, height: 1.35)),
                  const SizedBox(height: 20),

                  if (isLogin) ...[
                    TextField(
                      controller: _phone,
                      keyboardType: TextInputType.phone,
                      decoration: _fieldDeco('Lambarka Taleefanka', Icons.phone_outlined),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _password,
                      obscureText: _obscurePass,
                      decoration: _fieldDeco('Furaha Sirta ah', Icons.lock_outline_rounded).copyWith(
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscurePass = !_obscurePass),
                          icon: Icon(_obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                        ),
                      ),
                    ),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => _switchMode('forgot'),
                        style: TextButton.styleFrom(foregroundColor: CafaasTheme.primary),
                        child: const Text('Ma ilowday furaha?', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                      ),
                    ),
                  ] else if (isApply && _applyStep == 0) ...[
                    TextField(
                      controller: _name,
                      textCapitalization: TextCapitalization.words,
                      decoration: _fieldDeco('Magacaaga oo Buuxa', Icons.person_outline_rounded),
                    ),
                    const SizedBox(height: 11),
                    TextField(
                      controller: _phone,
                      keyboardType: TextInputType.phone,
                      decoration: _fieldDeco('Lambarka Taleefanka', Icons.phone_outlined),
                    ),
                    const SizedBox(height: 11),
                    TextField(
                      controller: _email,
                      keyboardType: TextInputType.emailAddress,
                      decoration: _fieldDeco(
                        _otpChannel == 'email' ? 'Email (Waa qasab)' : 'Email (Ikhtiyaari)',
                        Icons.email_outlined,
                      ),
                    ),
                    const SizedBox(height: 11),
                    TextField(
                      controller: _password,
                      obscureText: _obscurePass,
                      decoration: _fieldDeco('Furaha Sirta ah (min 6 xaraf)', Icons.lock_outline_rounded).copyWith(
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscurePass = !_obscurePass),
                          icon: Icon(_obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                        ),
                      ),
                    ),
                    const SizedBox(height: 11),
                    TextField(
                      controller: _confirmPassword,
                      obscureText: _obscureConfirm,
                      decoration: _fieldDeco('Xaqiiji Furaha Sirta ah', Icons.verified_user_outlined).copyWith(
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscureConfirm = !_obscureConfirm),
                          icon: Icon(_obscureConfirm ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                        ),
                      ),
                    ),
                    const SizedBox(height: 11),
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
                    const SizedBox(height: 11),
                    TextField(
                      controller: _city,
                      decoration: _fieldDeco('Magaalada Xarunta', Icons.location_city_rounded),
                    ),
                    const SizedBox(height: 11),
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
                    const SizedBox(height: 11),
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
                    const SizedBox(height: 11),
                    TextField(
                      controller: _model,
                      decoration: _fieldDeco('Nooca/Moodalka Gaariga', Icons.local_shipping_outlined),
                    ),
                    const SizedBox(height: 11),
                    TextField(
                      controller: _msg,
                      maxLines: 2,
                      decoration: _fieldDeco('Fariin ku socota CAFAAS', Icons.message_outlined),
                    ),
                    const SizedBox(height: 14),
                    OtpChannelSelector(
                      selected: _otpChannel,
                      whatsappEnabled: waOn,
                      emailEnabled: emOn,
                      smsEnabled: smsOn,
                      onChanged: (ch) => setState(() {
                        _otpChannel = ch;
                        _error = null;
                      }),
                    ),
                  ] else if (isApply && _applyStep == 1) ...[
                    OtpCodeBox(
                      controller: _otp,
                      label: 'Koodka ${_channelLabel(_otpChannel)} OTP (6 lambar)',
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      _DriverSandboxBanner(code: _sandboxOtp!),
                    ],
                    _buildResendBar(),
                  ] else if (isOtp && _otpStep == 0) ...[
                    OtpChannelSelector(
                      selected: _otpChannel,
                      whatsappEnabled: waOn,
                      emailEnabled: emOn,
                      smsEnabled: smsOn,
                      onChanged: (ch) => setState(() {
                        _otpChannel = ch;
                        _error = null;
                      }),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: _phone,
                      keyboardType: isEmailChannel ? TextInputType.emailAddress : TextInputType.phone,
                      decoration: _fieldDeco(
                        isEmailChannel ? 'Email ama Lambarka Taleefanka' : 'Lambarka Taleefanka',
                        isEmailChannel ? Icons.email_outlined : Icons.phone_outlined,
                      ),
                    ),
                  ] else if (isOtp && _otpStep == 1) ...[
                    OtpCodeBox(
                      controller: _otp,
                      label: 'Koodka ${_channelLabel(_otpChannel)} OTP (6 lambar)',
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      _DriverSandboxBanner(code: _sandboxOtp!),
                    ],
                    _buildResendBar(),
                  ] else if (isForgot && _forgotStep == 0) ...[
                    OtpChannelSelector(
                      selected: _otpChannel,
                      whatsappEnabled: waOn,
                      emailEnabled: emOn,
                      smsEnabled: smsOn,
                      onChanged: (ch) => setState(() {
                        _otpChannel = ch;
                        _error = null;
                      }),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: _phone,
                      keyboardType: isEmailChannel ? TextInputType.emailAddress : TextInputType.phone,
                      decoration: _fieldDeco(
                        isEmailChannel ? 'Email ama Lambarka Taleefanka' : 'Lambarka Taleefanka',
                        isEmailChannel ? Icons.email_outlined : Icons.phone_outlined,
                      ),
                    ),
                  ] else if (isForgot && _forgotStep == 1) ...[
                    // STRICT OTP VERIFICATION PAGE ONLY — no new password fields yet!
                    OtpCodeBox(
                      controller: _otp,
                      label: 'Koodka ${_channelLabel(_otpChannel)} OTP (6 lambar)',
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      _DriverSandboxBanner(code: _sandboxOtp!),
                    ],
                    _buildResendBar(),
                  ] else if (isForgot && _forgotStep == 2) ...[
                    // STRICT NEW PASSWORD PAGE — shown ONLY after OTP verified!
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      margin: const EdgeInsets.only(bottom: 14),
                      decoration: BoxDecoration(
                        color: CafaasTheme.primarySoft,
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: const Row(
                        children: [
                          Icon(Icons.verified_rounded, color: CafaasTheme.primaryDark, size: 19),
                          SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Koodka OTP waa la xaqiijiyay — geli furahaaga cusub.',
                              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: CafaasTheme.primaryDark),
                            ),
                          ),
                        ],
                      ),
                    ),
                    TextField(
                      controller: _password,
                      obscureText: _obscurePass,
                      decoration: _fieldDeco('Furaha Sirta ah ee Cusub', Icons.lock_outline_rounded).copyWith(
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscurePass = !_obscurePass),
                          icon: Icon(_obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _confirmPassword,
                      obscureText: _obscureConfirm,
                      decoration: _fieldDeco('Xaqiiji Furaha Cusub', Icons.verified_user_outlined).copyWith(
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscureConfirm = !_obscureConfirm),
                          icon: Icon(_obscureConfirm ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                        ),
                      ),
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

                  const SizedBox(height: 18),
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
                          : Text(buttonText, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)),
                    ),
                  ),

                  const SizedBox(height: 18),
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
                  const SizedBox(height: 14),

                  SizedBox(
                    height: 49,
                    child: OutlinedButton.icon(
                      onPressed: () => _switchMode((isOtp || isForgot) ? 'login' : 'otp'),
                      style: OutlinedButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: CafaasTheme.ink,
                        side: const BorderSide(color: Color(0xFFE2E8F0)),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      icon: Icon((isOtp || isForgot) ? Icons.lock_outline_rounded : Icons.verified_user_outlined, size: 19, color: CafaasTheme.primaryDark),
                      label: Text(
                        (isOtp || isForgot) ? 'Ku soo gal Password' : 'Ku soo gal OTP (WhatsApp / Email / SMS)',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 49,
                    child: OutlinedButton.icon(
                      onPressed: () => _switchMode(isApply ? 'login' : 'apply'),
                      style: OutlinedButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: CafaasTheme.ink,
                        side: const BorderSide(color: Color(0xFFE2E8F0)),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      icon: Icon(isApply ? Icons.login_rounded : Icons.person_add_outlined, size: 19, color: CafaasTheme.primaryDark),
                      label: Text(isApply ? 'Ku laabo Soo Gal' : 'Codso Darawalnimo CAFAAS'),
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

                  const SizedBox(height: 20),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      const Icon(Icons.lock_rounded, size: 12, color: CafaasTheme.muted),
                      const SizedBox(width: 5),
                      Flexible(
                        child: Text(
                          Uri.tryParse(widget.api.baseUrl)?.host ?? widget.api.baseUrl,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 11.5, color: CafaasTheme.muted, fontWeight: FontWeight.w600),
                        ),
                      ),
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

class _DriverSandboxBanner extends StatelessWidget {
  final String code;
  const _DriverSandboxBanner({required this.code});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: CafaasTheme.accentSoft,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(
        'Koodka Tijaabada (Sandbox OTP): $code',
        textAlign: TextAlign.center,
        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: Color(0xFF78350F)),
      ),
    );
  }
}
