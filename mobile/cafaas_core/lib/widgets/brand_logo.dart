import 'package:flutter/material.dart';
import '../theme/cafaas_theme.dart';

class CafaasLogo extends StatelessWidget {
  final double height;
  final bool horizontal;

  const CafaasLogo({
    super.key,
    this.height = 48,
    this.horizontal = true,
  });

  @override
  Widget build(BuildContext context) {
    final asset = horizontal
        ? 'assets/brand/cafaas_logo_horizontal.jpg'
        : 'assets/brand/cafaas_icon.jpg';
    return ClipRRect(
      borderRadius: BorderRadius.circular(horizontal ? 8 : height * 0.24),
      child: Image.asset(
        asset,
        height: height,
        fit: BoxFit.contain,
        errorBuilder: (_, __, ___) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: CafaasTheme.primaryDark,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Text(
            'CAFAAS',
            style: TextStyle(
              color: Colors.white,
              fontWeight: FontWeight.w800,
              fontSize: height * 0.45,
              letterSpacing: 1.5,
            ),
          ),
        ),
      ),
    );
  }
}
