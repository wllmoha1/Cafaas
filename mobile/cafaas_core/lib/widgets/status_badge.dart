import 'package:flutter/material.dart';
import '../theme/cafaas_theme.dart';

class CafaasStatusBadge extends StatelessWidget {
  final String status;
  const CafaasStatusBadge({super.key, required this.status});

  @override
  Widget build(BuildContext context) {
    final s = status.toUpperCase();
    Color bg = const Color(0xFFF1F5F9);
    Color fg = const Color(0xFF475569);
    String label = status;

    switch (s) {
      case 'CONFIRMED':
        bg = const Color(0xFFDCFCE7);
        fg = const Color(0xFF166534);
        label = 'La Xaqiijiyay';
        break;
      case 'CHECKED_IN':
        bg = const Color(0xFFDCFCE7);
        fg = const Color(0xFF166534);
        label = 'Waad Fuushay';
        break;
      case 'COMPLETED':
        bg = const Color(0xFFDCFCE7);
        fg = const Color(0xFF166534);
        label = 'Dhammaaday';
        break;
      case 'APPROVED':
        bg = const Color(0xFFDCFCE7);
        fg = const Color(0xFF166534);
        label = 'La Ansixiyay';
        break;
      case 'SCHEDULED':
        bg = CafaasTheme.primarySoft;
        fg = CafaasTheme.primaryDark;
        label = 'Diyaar ah';
        break;
      case 'BOARDING':
        bg = CafaasTheme.accentSoft;
        fg = const Color(0xFF92400E);
        label = 'Waa la Fuulayaa';
        break;
      case 'DELAYED':
        bg = CafaasTheme.accentSoft;
        fg = const Color(0xFF92400E);
        label = 'Daahay';
        break;
      case 'PENDING':
      case 'PENDING_PAYMENT':
        bg = CafaasTheme.accentSoft;
        fg = const Color(0xFF92400E);
        label = 'Sugaya';
        break;
      case 'REBOOK_ELIGIBLE':
        bg = CafaasTheme.accentSoft;
        fg = const Color(0xFF92400E);
        label = 'Gaari Kale U Wareeg';
        break;
      case 'TRANSFERRED':
        bg = CafaasTheme.infoSoft;
        fg = const Color(0xFF075985);
        label = 'La Beddelay';
        break;
      case 'DEPARTED':
        bg = CafaasTheme.infoSoft;
        fg = const Color(0xFF075985);
        label = 'Wuu Dhaqaaqay';
        break;
      case 'CANCELLED':
      case 'REJECTED':
      case 'SUSPENDED':
        bg = CafaasTheme.dangerSoft;
        fg = CafaasTheme.danger;
        label = s == 'CANCELLED' ? 'La Joojiyay' : status;
        break;
      case 'REFUNDED':
        bg = CafaasTheme.infoSoft;
        fg = const Color(0xFF075985);
        label = 'Lacag La Celiyay';
        break;
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(color: fg, fontSize: 11.5, fontWeight: FontWeight.w700),
      ),
    );
  }
}
