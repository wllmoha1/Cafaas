import 'dart:async';
import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'package:url_launcher/url_launcher.dart';

/// Professional minimalist CAFAAS Auth Screen:
/// - Login (Password or OTP via WhatsApp / Email / SMS)
/// - Mandatory OTP-Verified Registration (NO account created before OTP verification!)
/// - Strict 3-Step Forgot Password:
///     Step 1: Choose channel (WhatsApp / Email / SMS) & request OTP
///     Step 2: Verify 6-digit OTP ONLY (no new password field yet!)
///     Step 3: Enter New Password ONLY after OTP is verified
class AuthScreen extends StatefulWidget {
  final CafaasApiClient api;
  final PublicAppConfig? config;
  final ValueChanged<UserProfile> onAuthenticated;
  final VoidCallback? onServerChanged;

  const AuthScreen({
    super.key,
    required this.api,
    this.config,
    required this.onAuthenticated,
    this.onServerChanged,
  });

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  String _mode = 'login'; // login | register | otp | forgot
  String _otpChannel = 'whatsapp'; // whatsapp | email | sms

  // Step state
  int _registerStep = 0; // 0 = form, 1 = verify OTP
  int _otpStep = 0; // 0 = request, 1 = verify OTP
  int _forgotStep = 0; // 0 = request, 1 = verify OTP, 2 = new password

  String? _registrationId;
  String? _resetToken;
  String? _maskedTarget;
  String? _sandboxOtp;

  int _resendCooldown = 0;
  Timer? _cooldownTimer;

  final _phone = TextEditingController();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirmPassword = TextEditingController();
  final _otp = TextEditingController();

  bool _obscurePass = true;
  bool _obscureConfirm = true;
  bool _loading = false;
  String? _error;
  String? _successMsg;

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    _phone.dispose();
    _name.dispose();
    _email.dispose();
    _password.dispose();
    _confirmPassword.dispose();
    _otp.dispose();
    super.dispose();
  }

  String _digitsOnly(String raw) => raw.replaceAll(RegExp(r'\D'), '');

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
      _registerStep = 0;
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

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final phone = _phone.text.trim();
    final name = _name.text.trim();
    final email = _email.text.trim();
    final pass = _password.text;
    final confirmPass = _confirmPassword.text;
    final code = _otp.text.trim();

    if (_mode == 'login') {
      if (_digitsOnly(phone).length < 7) {
        setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
        return;
      }
      if (pass.isEmpty) {
        setState(() => _error = 'Fadlan geli furahaaga sirta ah.');
        return;
      }
    } else if (_mode == 'register') {
      if (_registerStep == 0) {
        if (name.length < 2) {
          setState(() => _error = 'Fadlan geli magacaaga oo buuxa.');
          return;
        }
        if (_digitsOnly(phone).length < 7) {
          setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
          return;
        }
        if (_otpChannel == 'email' && (email.isEmpty || !email.contains('@'))) {
          setState(() => _error = 'Fadlan geli email sax ah si koodka loogu diro email-kaaga.');
          return;
        }
        if (email.isNotEmpty && !email.contains('@')) {
          setState(() => _error = 'Cinwaanka email-ku ma saxna.');
          return;
        }
        if (pass.length < 6) {
          setState(() => _error = 'Furaha sirta ah waa inuu ugu yaraan 6 xaraf noqdaa.');
          return;
        }
        if (pass != confirmPass) {
          setState(() => _error = 'Labada furaha sirta ah isma laha.');
          return;
        }
      } else {
        if (code.length != 6) {
          setState(() => _error = 'Fadlan geli koodka xaqiijinta (6 lambar).');
          return;
        }
      }
    } else if (_mode == 'otp') {
      if (_otpStep == 0) {
        if (_otpChannel == 'email') {
          if (!phone.contains('@') && _digitsOnly(phone).length < 7) {
            setState(() => _error = 'Fadlan geli email sax ah ama lambar taleefan.');
            return;
          }
        } else if (_digitsOnly(phone).length < 7) {
          setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
          return;
        }
      } else if (code.length != 6) {
        setState(() => _error = 'Fadlan geli koodka OTP ee 6-da lambar ah.');
        return;
      }
    } else if (_mode == 'forgot') {
      if (_forgotStep == 0) {
        if (_otpChannel == 'email') {
          if (!phone.contains('@') && _digitsOnly(phone).length < 7) {
            setState(() => _error = 'Fadlan geli email sax ah ama lambar taleefan.');
            return;
          }
        } else if (_digitsOnly(phone).length < 7) {
          setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
          return;
        }
      } else if (_forgotStep == 1) {
        if (code.length != 6) {
          setState(() => _error = 'Fadlan geli koodka OTP ee 6-da lambar ah.');
          return;
        }
      } else {
        if (pass.length < 6) {
          setState(() => _error = 'Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.');
          return;
        }
        if (pass != confirmPass) {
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
        final user = await widget.api.login(phone, pass);
        if (!mounted) return;
        widget.onAuthenticated(user);
      } else if (_mode == 'register') {
        if (_registerStep == 0) {
          final res = await widget.api.requestRegistrationOtp({
            'role': 'passenger',
            'fullName': name,
            'phone': phone,
            'password': pass,
            if (email.isNotEmpty) 'email': email,
            'channel': _otpChannel,
          });
          if (!mounted) return;
          setState(() {
            _registerStep = 1;
            _registrationId = res['registrationId']?.toString();
            _maskedTarget = (res['maskedTarget'] ?? res['maskedEmail'] ?? phone).toString();
            _sandboxOtp = res['sandboxOtp']?.toString();
            _otp.text = _sandboxOtp ?? '';
            _successMsg = (res['message'] ??
                    'Koodka xaqiijinta waxaa loogu diray ${_channelLabel(_otpChannel)} ($_maskedTarget).')
                .toString();
          });
          _startCooldown(30);
        } else {
          final json = await widget.api.verifyRegistrationOtp(
            registrationId: _registrationId ?? '',
            code: code,
          );
          final userMap = json['user'] as Map<String, dynamic>;
          final user = UserProfile.fromJson(userMap);
          if (!mounted) return;
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: CafaasTheme.primaryDark,
              content: Text('Akoonkaaga waa la xaqiijiyay! Ku soo dhawoow ${user.fullName}.'),
            ),
          );
          widget.onAuthenticated(user);
        }
      } else if (_mode == 'otp') {
        if (_otpStep == 0) {
          final res = await widget.api.requestOtp(phone, channel: _otpChannel, purpose: 'login');
          if (!mounted) return;
          setState(() {
            _otpStep = 1;
            _maskedTarget = (res['maskedTarget'] ?? res['maskedEmail'] ?? phone).toString();
            _sandboxOtp = res['sandboxOtp']?.toString();
            _otp.text = _sandboxOtp ?? '';
            _successMsg = (res['message'] ??
                    'Koodka OTP waxaa loogu diray ${_channelLabel(_otpChannel)}.')
                .toString();
          });
          _startCooldown(30);
        } else {
          final user = await widget.api.verifyOtp(
            phone,
            code,
            fullName: name.isNotEmpty ? name : null,
          );
          if (!mounted) return;
          widget.onAuthenticated(user);
        }
      } else if (_mode == 'forgot') {
        if (_forgotStep == 0) {
          final res = await widget.api.forgotPassword(phone, channel: _otpChannel);
          if (!mounted) return;
          setState(() {
            _forgotStep = 1;
            _maskedTarget = (res['maskedTarget'] ?? res['maskedEmail'] ?? phone).toString();
            _sandboxOtp = res['sandboxOtp']?.toString();
            _otp.text = _sandboxOtp ?? '';
            _successMsg = (res['message'] ??
                    'Koodka OTP waxaa loogu diray ${_channelLabel(_otpChannel)}.')
                .toString();
          });
          _startCooldown(30);
        } else if (_forgotStep == 1) {
          final token = await widget.api.verifyResetOtp(identifier: phone, code: code);
          if (!mounted) return;
          _cooldownTimer?.cancel();
          setState(() {
            _resetToken = token;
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
      if (!mounted) return;
      setState(() => _error = e.message);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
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
      if (_mode == 'register' && _registrationId != null) {
        final email = _email.text.trim();
        if (channel == 'email' && (email.isEmpty || !email.contains('@'))) {
          setState(() {
            _error = 'Dib ugu noqo oo ku dar cinwaan email sax ah si aad ugu hesho Email OTP.';
          });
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

  Future<void> _contactSupport() async {
    final phone = widget.config?.supportPhone ?? '+252619232487';
    final uri = Uri.parse('tel:$phone');
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    }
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
                      if (_mode == 'register') _registerStep = 0;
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
    final isRegister = _mode == 'register';
    final isOtp = _mode == 'otp';
    final isForgot = _mode == 'forgot';

    final waOn = widget.config?.whatsappOtpEnabled ?? true;
    final emOn = widget.config?.emailOtpEnabled ?? true;
    final smsOn = widget.config?.smsOtpEnabled ?? true;
    final isEmailChannel = (isOtp || isForgot) && _otpChannel == 'email';

    final heading = isLogin
        ? 'Ku soo dhawoow'
        : isRegister
            ? (_registerStep == 0 ? 'Abuur akoon cusub' : 'Xaqiiji akoonkaaga')
            : isForgot
                ? (_forgotStep == 0
                    ? 'Dib u deji furaha'
                    : _forgotStep == 1
                        ? 'Geli koodka OTP'
                        : 'Fure cusub sameyso')
                : (_otpStep == 0 ? 'Ku soo gal OTP' : 'Geli koodka OTP');

    final subtitle = isLogin
        ? 'Soo gal si aad u sii wadato'
        : isRegister
            ? (_registerStep == 0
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
            : isRegister
                ? (_registerStep == 0 ? 'Dir Koodka Xaqiijinta' : 'Xaqiiji & Abuur Akoon')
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
                  const SizedBox(height: 8),
                  const Center(child: CafaasLogo(height: 52, horizontal: true)),
                  const SizedBox(height: 24),

                  // Step indicator for multi-step flows
                  if (isForgot) ...[
                    AuthStepIndicator(
                      currentStep: _forgotStep,
                      labels: const ['Codso OTP', 'Xaqiiji', 'Fure Cusub'],
                    ),
                    const SizedBox(height: 18),
                  ] else if (isRegister) ...[
                    AuthStepIndicator(
                      currentStep: _registerStep,
                      labels: const ['Xogtaada', 'Xaqiiji OTP'],
                    ),
                    const SizedBox(height: 18),
                  ],

                  AnimatedSwitcher(
                    duration: const Duration(milliseconds: 200),
                    child: Align(
                      key: ValueKey('$_mode-$_registerStep-$_otpStep-$_forgotStep'),
                      alignment: Alignment.centerLeft,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            heading,
                            style: const TextStyle(
                              fontSize: 27,
                              fontWeight: FontWeight.w900,
                              color: CafaasTheme.ink,
                              letterSpacing: -0.4,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            subtitle,
                            style: const TextStyle(
                              fontSize: 14,
                              color: CafaasTheme.muted,
                              height: 1.35,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 22),

                  // ── STEP 1 FORMS ────────────────────────────────────────
                  if (isLogin) ...[
                    _CleanField(
                      controller: _phone,
                      label: 'Lambarka Taleefanka',
                      hint: '+252 61xxxxxxx',
                      icon: Icons.phone_outlined,
                      keyboardType: TextInputType.phone,
                    ),
                    const SizedBox(height: 13),
                    _CleanField(
                      controller: _password,
                      label: 'Furaha Sirta ah',
                      hint: '••••••••',
                      icon: Icons.lock_outline_rounded,
                      obscureText: _obscurePass,
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                      suffix: IconButton(
                        onPressed: () => setState(() => _obscurePass = !_obscurePass),
                        icon: Icon(
                          _obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 20,
                        ),
                      ),
                    ),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => _switchMode('forgot'),
                        style: TextButton.styleFrom(
                          foregroundColor: CafaasTheme.primary,
                          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 2),
                        ),
                        child: const Text(
                          'Ma ilowday furaha?',
                          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ),
                  ] else if (isRegister && _registerStep == 0) ...[
                    _CleanField(
                      controller: _name,
                      label: 'Magacaaga oo Buuxa',
                      hint: 'Tusaale: Mohamed Ali',
                      icon: Icons.person_outline_rounded,
                      capitalization: TextCapitalization.words,
                    ),
                    const SizedBox(height: 12),
                    _CleanField(
                      controller: _phone,
                      label: 'Lambarka Taleefanka',
                      hint: '+252 61xxxxxxx',
                      icon: Icons.phone_outlined,
                      keyboardType: TextInputType.phone,
                    ),
                    const SizedBox(height: 12),
                    _CleanField(
                      controller: _email,
                      label: _otpChannel == 'email' ? 'Email (Waa qasab)' : 'Email (Ikhtiyaari)',
                      hint: 'magac@gmail.com',
                      icon: Icons.email_outlined,
                      keyboardType: TextInputType.emailAddress,
                    ),
                    const SizedBox(height: 12),
                    _CleanField(
                      controller: _password,
                      label: 'Furaha Sirta ah (min 6 xaraf)',
                      hint: '••••••••',
                      icon: Icons.lock_outline_rounded,
                      obscureText: _obscurePass,
                      suffix: IconButton(
                        onPressed: () => setState(() => _obscurePass = !_obscurePass),
                        icon: Icon(
                          _obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 20,
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    _CleanField(
                      controller: _confirmPassword,
                      label: 'Xaqiiji Furaha Sirta ah',
                      hint: '••••••••',
                      icon: Icons.verified_user_outlined,
                      obscureText: _obscureConfirm,
                      suffix: IconButton(
                        onPressed: () => setState(() => _obscureConfirm = !_obscureConfirm),
                        icon: Icon(
                          _obscureConfirm ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 20,
                        ),
                      ),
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
                    const SizedBox(height: 14),
                  ] else if (isRegister && _registerStep == 1) ...[
                    OtpCodeBox(
                      controller: _otp,
                      label: 'Koodka ${_channelLabel(_otpChannel)} OTP (6 lambar)',
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      _SandboxOtpBanner(code: _sandboxOtp!),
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
                    _CleanField(
                      controller: _phone,
                      label: isEmailChannel
                          ? 'Email ama Lambarka Taleefanka'
                          : 'Lambarka Taleefanka',
                      hint: isEmailChannel ? 'magac@gmail.com ama +252...' : '+252 61xxxxxxx',
                      icon: isEmailChannel ? Icons.email_outlined : Icons.phone_outlined,
                      keyboardType:
                          isEmailChannel ? TextInputType.emailAddress : TextInputType.phone,
                    ),
                    const SizedBox(height: 14),
                  ] else if (isOtp && _otpStep == 1) ...[
                    _CleanField(
                      controller: _name,
                      label: 'Magacaaga (Haddii aad cusub tahay)',
                      hint: 'Tusaale: Aamina Ali',
                      icon: Icons.person_outline_rounded,
                      capitalization: TextCapitalization.words,
                    ),
                    const SizedBox(height: 14),
                    OtpCodeBox(
                      controller: _otp,
                      label: 'Koodka ${_channelLabel(_otpChannel)} OTP (6 lambar)',
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      _SandboxOtpBanner(code: _sandboxOtp!),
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
                    _CleanField(
                      controller: _phone,
                      label: isEmailChannel
                          ? 'Email ama Lambarka Taleefanka'
                          : 'Lambarka Taleefanka',
                      hint: isEmailChannel ? 'magac@gmail.com ama +252...' : '+252 61xxxxxxx',
                      icon: isEmailChannel ? Icons.email_outlined : Icons.phone_outlined,
                      keyboardType:
                          isEmailChannel ? TextInputType.emailAddress : TextInputType.phone,
                    ),
                    const SizedBox(height: 14),
                  ] else if (isForgot && _forgotStep == 1) ...[
                    // STRICT OTP PAGE ONLY — New Password fields are NOT rendered until verified!
                    OtpCodeBox(
                      controller: _otp,
                      label: 'Koodka ${_channelLabel(_otpChannel)} OTP (6 lambar)',
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      _SandboxOtpBanner(code: _sandboxOtp!),
                    ],
                    _buildResendBar(),
                  ] else if (isForgot && _forgotStep == 2) ...[
                    // STRICT NEW PASSWORD PAGE — Shown ONLY after OTP succeeded!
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
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w700,
                                color: CafaasTheme.primaryDark,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    _CleanField(
                      controller: _password,
                      label: 'Furaha Sirta ah ee Cusub',
                      hint: '••••••••',
                      icon: Icons.lock_outline_rounded,
                      obscureText: _obscurePass,
                      suffix: IconButton(
                        onPressed: () => setState(() => _obscurePass = !_obscurePass),
                        icon: Icon(
                          _obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 20,
                        ),
                      ),
                    ),
                    const SizedBox(height: 13),
                    _CleanField(
                      controller: _confirmPassword,
                      label: 'Xaqiiji Furaha Cusub',
                      hint: '••••••••',
                      icon: Icons.verified_user_outlined,
                      obscureText: _obscureConfirm,
                      onSubmitted: (_) {
                        if (!_loading) _submit();
                      },
                      suffix: IconButton(
                        onPressed: () => setState(() => _obscureConfirm = !_obscureConfirm),
                        icon: Icon(
                          _obscureConfirm ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 20,
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                  ],

                  if (_successMsg != null) ...[
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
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
                              style: const TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: CafaasTheme.primaryDark,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

                  if (_error != null) ...[
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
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
                              style: const TextStyle(
                                fontSize: 12.5,
                                height: 1.35,
                                fontWeight: FontWeight.w600,
                                color: CafaasTheme.danger,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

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
                          : Text(
                              buttonText,
                              style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800),
                            ),
                    ),
                  ),

                  const SizedBox(height: 20),
                  Row(
                    children: [
                      const Expanded(child: Divider(color: CafaasTheme.border)),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        child: Text(
                          'ama',
                          style: TextStyle(
                            fontSize: 13,
                            color: CafaasTheme.muted.withValues(alpha: 0.9),
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const Expanded(child: Divider(color: CafaasTheme.border)),
                    ],
                  ),
                  const SizedBox(height: 16),

                  _OutlineQuickButton(
                    icon: (isOtp || isForgot) ? Icons.lock_outline_rounded : Icons.verified_user_outlined,
                    label: (isOtp || isForgot)
                        ? 'Ku soo gal Password'
                        : 'Ku soo gal OTP (WhatsApp / Email / SMS)',
                    onTap: () => _switchMode((isOtp || isForgot) ? 'login' : 'otp'),
                  ),
                  const SizedBox(height: 11),
                  _OutlineQuickButton(
                    icon: Icons.support_agent_rounded,
                    label: 'La xiriir CAFAAS',
                    onTap: _contactSupport,
                  ),

                  const SizedBox(height: 26),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text(
                        isLogin ? 'Cusub miyaad tahay? ' : 'Hore ma u lahayd akoon? ',
                        style: const TextStyle(fontSize: 13.5, color: CafaasTheme.muted),
                      ),
                      GestureDetector(
                        onTap: () => _switchMode(isLogin ? 'register' : 'login'),
                        child: Text(
                          isLogin ? 'Abuur akoon' : 'Soo Gal',
                          style: const TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: CafaasTheme.primaryDark,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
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
}

class _SandboxOtpBanner extends StatelessWidget {
  final String code;
  const _SandboxOtpBanner({required this.code});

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
        style: const TextStyle(
          fontSize: 12.5,
          fontWeight: FontWeight.w700,
          color: Color(0xFF78350F),
        ),
      ),
    );
  }
}

class _CleanField extends StatelessWidget {
  final TextEditingController controller;
  final String label;
  final String hint;
  final IconData icon;
  final TextInputType? keyboardType;
  final bool obscureText;
  final Widget? suffix;
  final TextCapitalization capitalization;
  final ValueChanged<String>? onSubmitted;

  const _CleanField({
    required this.controller,
    required this.label,
    required this.hint,
    required this.icon,
    this.keyboardType,
    this.obscureText = false,
    this.suffix,
    this.capitalization = TextCapitalization.none,
    this.onSubmitted,
  });

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: controller,
      keyboardType: keyboardType,
      obscureText: obscureText,
      textCapitalization: capitalization,
      onSubmitted: onSubmitted,
      style: const TextStyle(fontSize: 15, color: CafaasTheme.ink, fontWeight: FontWeight.w500),
      decoration: InputDecoration(
        labelText: label,
        hintText: hint,
        counterText: '',
        filled: true,
        fillColor: const Color(0xFFF8FAFC),
        prefixIcon: Icon(icon, size: 20, color: CafaasTheme.muted),
        suffixIcon: suffix,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 15),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: CafaasTheme.primaryDark, width: 1.6),
        ),
      ),
    );
  }
}

class _OutlineQuickButton extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  const _OutlineQuickButton({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 49,
      child: OutlinedButton.icon(
        onPressed: onTap,
        style: OutlinedButton.styleFrom(
          backgroundColor: Colors.white,
          foregroundColor: CafaasTheme.ink,
          side: const BorderSide(color: Color(0xFFE2E8F0), width: 1.2),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
        ),
        icon: Icon(icon, size: 19, color: CafaasTheme.primaryDark),
        label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
      ),
    );
  }
}
