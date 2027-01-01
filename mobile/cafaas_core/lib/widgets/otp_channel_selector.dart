import 'package:flutter/material.dart';
import '../theme/cafaas_theme.dart';

/// Professional 3-channel OTP delivery selector: WhatsApp | Email | SMS (Number).
class OtpChannelSelector extends StatelessWidget {
  final String selected;
  final ValueChanged<String> onChanged;
  final bool whatsappEnabled;
  final bool emailEnabled;
  final bool smsEnabled;

  const OtpChannelSelector({
    super.key,
    required this.selected,
    required this.onChanged,
    this.whatsappEnabled = true,
    this.emailEnabled = true,
    this.smsEnabled = true,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Dooro halka koodka laguugu soo dirayo',
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
            color: CafaasTheme.muted,
          ),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: _OtpChannelOption(
                label: 'WhatsApp',
                icon: Icons.chat_rounded,
                selected: selected == 'whatsapp',
                enabled: whatsappEnabled,
                onTap: () => onChanged('whatsapp'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _OtpChannelOption(
                label: 'Email',
                icon: Icons.email_rounded,
                selected: selected == 'email',
                enabled: emailEnabled,
                onTap: () => onChanged('email'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _OtpChannelOption(
                label: 'SMS',
                icon: Icons.sms_rounded,
                selected: selected == 'sms',
                enabled: smsEnabled,
                onTap: () => onChanged('sms'),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _OtpChannelOption extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  const _OtpChannelOption({
    required this.label,
    required this.icon,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Opacity(
      opacity: enabled ? 1.0 : 0.45,
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: BorderRadius.circular(11),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 6),
          decoration: BoxDecoration(
            color: selected ? CafaasTheme.primarySoft : const Color(0xFFF8FAFC),
            borderRadius: BorderRadius.circular(11),
            border: Border.all(
              color: selected ? CafaasTheme.primaryDark : const Color(0xFFE2E8F0),
              width: selected ? 1.6 : 1.0,
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 19,
                color: selected ? CafaasTheme.primaryDark : CafaasTheme.muted,
              ),
              const SizedBox(height: 4),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w800,
                  color: selected ? CafaasTheme.primaryDark : CafaasTheme.muted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Crisp horizontal step indicator (e.g., 1/2/3 steps for Forgot Password or Registration).
class AuthStepIndicator extends StatelessWidget {
  final int currentStep; // 0-indexed
  final List<String> labels;

  const AuthStepIndicator({
    super.key,
    required this.currentStep,
    required this.labels,
  });

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (int i = 0; i < labels.length; i++) ...[
          if (i > 0)
            Container(
              width: 18,
              height: 2,
              margin: const EdgeInsets.symmetric(horizontal: 4),
              color: i <= currentStep ? CafaasTheme.primaryDark : const Color(0xFFE2E8F0),
            ),
          Expanded(
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 6),
              decoration: BoxDecoration(
                color: i == currentStep
                    ? CafaasTheme.primaryDark
                    : i < currentStep
                        ? CafaasTheme.primarySoft
                        : const Color(0xFFF1F5F9),
                borderRadius: BorderRadius.circular(20),
              ),
              child: Text(
                '${i + 1}. ${labels[i]}',
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 10.8,
                  fontWeight: FontWeight.w800,
                  color: i == currentStep
                      ? Colors.white
                      : i < currentStep
                          ? CafaasTheme.primaryDark
                          : CafaasTheme.muted,
                ),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

/// Large, centered 6-digit OTP entry box with crisp letter spacing.
class OtpCodeBox extends StatelessWidget {
  final TextEditingController controller;
  final String label;
  final ValueChanged<String>? onSubmitted;

  const OtpCodeBox({
    super.key,
    required this.controller,
    required this.label,
    this.onSubmitted,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          label,
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
            color: CafaasTheme.muted,
          ),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: controller,
          keyboardType: TextInputType.number,
          maxLength: 6,
          textAlign: TextAlign.center,
          onSubmitted: onSubmitted,
          style: const TextStyle(
            fontSize: 28,
            fontWeight: FontWeight.w900,
            letterSpacing: 10,
            color: CafaasTheme.ink,
          ),
          decoration: InputDecoration(
            hintText: '••••••',
            counterText: '',
            filled: true,
            fillColor: const Color(0xFFF8FAFC),
            contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: Color(0xFFCBD5E1), width: 1.4),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: CafaasTheme.primaryDark, width: 2.0),
            ),
          ),
        ),
      ],
    );
  }
}
