import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'package:url_launcher/url_launcher.dart';

/// Video-inspired minimalist white Login / Register / OTP screen.
/// Uses CAFAAS's single official server (cafaas.page.gd) with zero server-picker clutter.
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
  String _otpChannel = 'whatsapp'; // whatsapp | email
  final _phone = TextEditingController();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirmPassword = TextEditingController();
  final _otp = TextEditingController();

  bool _otpSent = false;
  bool _forgotSent = false;
  bool _obscurePass = true;
  bool _obscureConfirm = true;
  String? _sandboxOtp;
  bool _loading = false;
  String? _error;
  String? _successMsg;

  @override
  void dispose() {
    _phone.dispose();
    _name.dispose();
    _email.dispose();
    _password.dispose();
    _confirmPassword.dispose();
    _otp.dispose();
    super.dispose();
  }

  String _digitsOnly(String raw) => raw.replaceAll(RegExp(r'\D'), '');

  void _switchMode(String next) {
    if (_mode == next) return;
    setState(() {
      _mode = next;
      _otpSent = false;
      _forgotSent = false;
      _sandboxOtp = null;
      _error = null;
      _successMsg = null;
    });
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final phone = _phone.text.trim();
    final name = _name.text.trim();
    final email = _email.text.trim();
    final pass = _password.text;
    final confirmPass = _confirmPassword.text;

    final isEmailChannel = (_mode == 'otp' || _mode == 'forgot') && _otpChannel == 'email';
    if (isEmailChannel) {
      if (!phone.contains('@') && _digitsOnly(phone).length < 7) {
        setState(() => _error = 'Fadlan geli email sax ah ama lambar taleefan.');
        return;
      }
    } else if (_digitsOnly(phone).length < 7) {
      setState(() => _error = 'Fadlan geli lambar taleefan oo sax ah.');
      return;
    }

    if (_mode == 'register') {
      if (name.length < 2) {
        setState(() => _error = 'Fadlan geli magacaaga oo buuxa.');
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
    } else if (_mode == 'login' && pass.isEmpty) {
      setState(() => _error = 'Fadlan geli furahaaga sirta ah.');
      return;
    } else if (_mode == 'otp' && _otpSent && _otp.text.trim().length != 6) {
      setState(() => _error = 'Fadlan geli koodka OTP ee 6-da lambar ah.');
      return;
    } else if (_mode == 'forgot' && _forgotSent) {
      if (_otp.text.trim().length != 6) {
        setState(() => _error = 'Fadlan geli koodka OTP ee WhatsApp-ka (6 lambar).');
        return;
      }
      if (pass.length < 6) {
        setState(() => _error = 'Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.');
        return;
      }
      if (pass != confirmPass) {
        setState(() => _error = 'Labada furaha cusub isma laha.');
        return;
      }
    }

    setState(() {
      _loading = true;
      _error = null;
      _successMsg = null;
    });

    try {
      if (_mode == 'forgot') {
        if (!_forgotSent) {
          final res = await widget.api.forgotPassword(phone, channel: _otpChannel);
          final sender = (res['senderPhone'] ?? widget.config?.whatsappSenderPhone ?? '+252619232487').toString();
          final maskedEmail = res['maskedEmail']?.toString();
          setState(() {
            _forgotSent = true;
            _sandboxOtp = res['sandboxOtp']?.toString();
            if (_sandboxOtp != null) _otp.text = _sandboxOtp!;
            _successMsg = (res['message'] ??
                    (_otpChannel == 'email'
                        ? 'Koodka OTP waxaa loogu diray email-kaaga${maskedEmail != null ? ' ($maskedEmail)' : ''}.'
                        : 'Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka ($sender).'))
                .toString();
          });
        } else {
          final msg = await widget.api.resetPassword(
            phone: phone,
            code: _otp.text.trim(),
            newPassword: pass,
          );
          if (!mounted) return;
          setState(() {
            _mode = 'login';
            _forgotSent = false;
            _otp.clear();
            _confirmPassword.clear();
            _password.clear();
            _sandboxOtp = null;
            _successMsg = msg;
          });
        }
      } else if (_mode == 'otp') {
        if (!_otpSent) {
          final res = await widget.api.requestOtp(phone, channel: _otpChannel, purpose: 'login');
          setState(() {
            _otpSent = true;
            _sandboxOtp = res['sandboxOtp']?.toString();
            if (_sandboxOtp != null) _otp.text = _sandboxOtp!;
            _successMsg = (res['message'] ??
                    (_otpChannel == 'email'
                        ? 'Koodka OTP waxaa laguu soo diray Email ahaan.'
                        : 'Koodka OTP waxaa laguu soo diray WhatsApp ahaan.'))
                .toString();
          });
        } else {
          final user = await widget.api.verifyOtp(
            phone,
            _otp.text.trim(),
            fullName: name.isNotEmpty ? name : null,
          );
          if (!mounted) return;
          widget.onAuthenticated(user);
        }
      } else if (_mode == 'login') {
        final user = await widget.api.login(phone, pass);
        if (!mounted) return;
        widget.onAuthenticated(user);
      } else {
        final user = await widget.api.registerPassenger(
          fullName: name,
          phone: phone,
          password: pass,
          email: email.isNotEmpty ? email : null,
        );
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: CafaasTheme.primaryDark,
            content: Text('Akoonkaaga waa la abuuray! Ku soo dhawoow ${user.fullName}.'),
          ),
        );
        widget.onAuthenticated(user);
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

  Future<void> _contactSupport() async {
    final phone = widget.config?.supportPhone ?? '+252619232487';
    final uri = Uri.parse('tel:$phone');
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isLogin = _mode == 'login';
    final isRegister = _mode == 'register';
    final isOtp = _mode == 'otp';
    final isForgot = _mode == 'forgot';
    final waSender = widget.config?.whatsappSenderPhone ?? '+252619232487';

    final isEmailChannel = (isOtp || isForgot) && _otpChannel == 'email';
    final heading = isLogin
        ? 'Ku soo dhawoow'
        : isRegister
            ? 'Abuur akoon cusub'
            : isForgot
                ? 'Dib u deji furaha'
                : (isEmailChannel ? 'Email OTP' : 'WhatsApp OTP');
    final subtitle = isLogin
        ? 'Soo gal si aad u sii wadato'
        : isRegister
            ? 'Is-diiwaangeli si aad u goosato tikidkaaga'
            : isForgot
                ? (isEmailChannel
                    ? 'Koodka OTP waxaa loogu dirayaa email-ka ku diiwaangashan akoonkaaga'
                    : 'Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka CAFAAS ($waSender)')
                : (isEmailChannel
                    ? 'Ku soo gal kood 6-lambar ah oo email-kaaga laguugu soo diray'
                    : 'Ku soo gal kood 6-lambar ah oo WhatsApp ($waSender) laguugu soo diray');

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
                  // Centered Brand Logo (matching video launch header)
                  const Center(
                    child: CafaasLogo(height: 52, horizontal: true),
                  ),
                  const SizedBox(height: 30),

                  // Crisp left-aligned title & subtitle
                  AnimatedSwitcher(
                    duration: const Duration(milliseconds: 200),
                    child: Align(
                      key: ValueKey(_mode),
                      alignment: Alignment.centerLeft,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            heading,
                            style: const TextStyle(
                              fontSize: 28,
                              fontWeight: FontWeight.w900,
                              color: CafaasTheme.ink,
                              letterSpacing: -0.4,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            subtitle,
                            style: const TextStyle(
                              fontSize: 14.5,
                              color: CafaasTheme.muted,
                              height: 1.35,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 24),

                  // Form Fields
                  if (isRegister || (isOtp && _otpSent)) ...[
                    _CleanField(
                      controller: _name,
                      label: 'Magacaaga oo Buuxa',
                      hint: 'Tusaale: Mohamed Ali',
                      icon: Icons.person_outline_rounded,
                      capitalization: TextCapitalization.words,
                    ),
                    const SizedBox(height: 13),
                  ],

                  if ((isOtp && !_otpSent) || (isForgot && !_forgotSent)) ...[
                    Row(
                      children: [
                        Expanded(
                          child: _ChannelPill(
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
                          child: _ChannelPill(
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
                  const SizedBox(height: 13),

                  if (isRegister) ...[
                    _CleanField(
                      controller: _email,
                      label: 'Email (Ikhtiyaari)',
                      hint: 'magac@gmail.com',
                      icon: Icons.email_outlined,
                      keyboardType: TextInputType.emailAddress,
                    ),
                    const SizedBox(height: 13),
                  ],

                  if ((isOtp && _otpSent) || (isForgot && _forgotSent)) ...[
                    _CleanField(
                      controller: _otp,
                      label: isEmailChannel
                          ? 'Koodka Email OTP (6 lambar)'
                          : 'Koodka WhatsApp OTP (6 lambar)',
                      hint: '123456',
                      icon: isEmailChannel ? Icons.mark_email_read_outlined : Icons.chat_outlined,
                      keyboardType: TextInputType.number,
                      maxLength: 6,
                    ),
                    if (_sandboxOtp != null) ...[
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.all(11),
                        decoration: BoxDecoration(
                          color: CafaasTheme.accentSoft,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          'WhatsApp OTP Tijaabo: $_sandboxOtp',
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF78350F),
                          ),
                        ),
                      ),
                    ],
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: _loading
                            ? null
                            : () => setState(() {
                                  _otpSent = false;
                                  _forgotSent = false;
                                  _sandboxOtp = null;
                                  _otp.clear();
                                }),
                        child: const Text('Beddel lambarka / Dib u dir'),
                      ),
                    ),
                  ],

                  if (isLogin || isRegister || (isForgot && _forgotSent)) ...[
                    _CleanField(
                      controller: _password,
                      label: isForgot ? 'Furaha Sirta ah ee Cusub' : 'Furaha Sirta ah',
                      hint: '••••••••',
                      icon: Icons.lock_outline_rounded,
                      obscureText: _obscurePass,
                      onSubmitted: (_) {
                        if (isLogin && !_loading) _submit();
                      },
                      suffix: IconButton(
                        onPressed: () => setState(() => _obscurePass = !_obscurePass),
                        icon: Icon(
                          _obscurePass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 20,
                        ),
                      ),
                    ),
                  ],

                  if (isRegister || (isForgot && _forgotSent)) ...[
                    const SizedBox(height: 13),
                    _CleanField(
                      controller: _confirmPassword,
                      label: 'Xaqiiji Furaha Sirta ah',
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
                  ],

                  // Right-aligned "Forgot password?" link (triggers WhatsApp OTP reset!)
                  if (isLogin)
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
                    )
                  else
                    const SizedBox(height: 14),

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
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: CafaasTheme.primaryDark),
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
                              style: const TextStyle(fontSize: 12.5, height: 1.35, fontWeight: FontWeight.w600, color: CafaasTheme.danger),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

                  // Primary full-width emerald CTA button (matches video!)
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
                              isForgot
                                  ? (_forgotSent
                                      ? 'Beddel Furaha Sirta ah'
                                      : (isEmailChannel
                                          ? 'Ii Soo Dir Email OTP'
                                          : 'Ii Soo Dir WhatsApp OTP'))
                                  : isOtp
                                      ? (_otpSent
                                          ? 'Xaqiiji & Soo Gal'
                                          : (isEmailChannel
                                              ? 'Ii Soo Dir Email OTP'
                                              : 'Ii Soo Dir WhatsApp OTP'))
                                      : isLogin
                                          ? 'Soo Gal'
                                          : 'Abuur Akoon',
                              style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800),
                            ),
                    ),
                  ),

                  const SizedBox(height: 22),

                  // "AMA" divider (matches video "or"!)
                  Row(
                    children: [
                      const Expanded(child: Divider(color: CafaasTheme.border)),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        child: Text(
                          'ama',
                          style: TextStyle(fontSize: 13, color: CafaasTheme.muted.withValues(alpha: 0.9), fontWeight: FontWeight.w600),
                        ),
                      ),
                      const Expanded(child: Divider(color: CafaasTheme.border)),
                    ],
                  ),
                  const SizedBox(height: 18),

                  // Two clean outlined quick action buttons (matches video!)
                  _OutlineQuickButton(
                    icon: (isOtp || isForgot) ? Icons.lock_outline_rounded : Icons.verified_user_outlined,
                    label: (isOtp || isForgot) ? 'Ku soo gal Password' : 'Ku soo gal OTP (WhatsApp / Email)',
                    onTap: () => _switchMode((isOtp || isForgot) ? 'login' : 'otp'),
                  ),
                  const SizedBox(height: 11),
                  _OutlineQuickButton(
                    icon: Icons.support_agent_rounded,
                    label: 'La xiriir CAFAAS',
                    onTap: _contactSupport,
                  ),

                  const SizedBox(height: 28),

                  // Bottom create account / sign in prompt (matches video!)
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
                  const SizedBox(height: 18),
                  const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.lock_rounded, size: 12, color: CafaasTheme.muted),
                      SizedBox(width: 5),
                      Text(
                        'cafaas-api-production.up.railway.app',
                        style: TextStyle(fontSize: 11.5, color: CafaasTheme.muted, fontWeight: FontWeight.w600),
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

class _ChannelPill extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _ChannelPill({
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

class _CleanField extends StatelessWidget {
  final TextEditingController controller;
  final String label;
  final String hint;
  final IconData icon;
  final TextInputType? keyboardType;
  final bool obscureText;
  final int? maxLength;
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
    this.maxLength,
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
      maxLength: maxLength,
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
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
        ),
        icon: Icon(icon, size: 19, color: CafaasTheme.primaryDark),
        label: Text(label),
      ),
    );
  }
}
