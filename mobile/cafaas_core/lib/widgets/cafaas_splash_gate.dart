import 'dart:async';
import 'package:flutter/material.dart';
import '../theme/cafaas_theme.dart';
import 'brand_logo.dart';

/// Clean animated splash launch screen inspired by modern Scale+Fade / Ring Reveal launch styles.
/// Seamlessly transitions into [child] (the mandatory Login gate or authenticated app).
class CafaasSplashGate extends StatefulWidget {
  final Widget child;
  final String subtitle;

  const CafaasSplashGate({
    super.key,
    required this.child,
    this.subtitle = 'Safarkaaga Gobollada Soomaaliya',
  });

  @override
  State<CafaasSplashGate> createState() => _CafaasSplashGateState();
}

class _CafaasSplashGateState extends State<CafaasSplashGate> with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;
  late final Animation<double> _logoScale;
  late final Animation<double> _logoFade;
  late final Animation<double> _ringScale;
  late final Animation<double> _textFade;
  late final Animation<Offset> _textSlide;

  bool _done = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1450),
    );

    _logoScale = Tween<double>(begin: 0.62, end: 1.0).animate(
      CurvedAnimation(parent: _ctrl, curve: const Interval(0.0, 0.55, curve: Curves.easeOutBack)),
    );
    _logoFade = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(parent: _ctrl, curve: const Interval(0.0, 0.35, curve: Curves.easeOut)),
    );
    _ringScale = Tween<double>(begin: 0.75, end: 1.18).animate(
      CurvedAnimation(parent: _ctrl, curve: const Interval(0.18, 0.85, curve: Curves.easeOutCubic)),
    );
    _textFade = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(parent: _ctrl, curve: const Interval(0.42, 0.88, curve: Curves.easeOut)),
    );
    _textSlide = Tween<Offset>(begin: const Offset(0, 0.25), end: Offset.zero).animate(
      CurvedAnimation(parent: _ctrl, curve: const Interval(0.42, 0.9, curve: Curves.easeOutCubic)),
    );

    _ctrl.forward();
    _timer = Timer(const Duration(milliseconds: 1750), () {
      if (mounted) setState(() => _done = true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 420),
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      child: _done
          ? KeyedSubtree(key: const ValueKey('app'), child: widget.child)
          : Scaffold(
              key: const ValueKey('splash'),
              backgroundColor: Colors.white,
              body: Center(
                child: AnimatedBuilder(
                  animation: _ctrl,
                  builder: (context, _) => Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Stack(
                        alignment: Alignment.center,
                        children: [
                          Transform.scale(
                            scale: _ringScale.value,
                            child: Container(
                              width: 118,
                              height: 118,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: CafaasTheme.primarySoft.withValues(alpha: 0.9),
                                border: Border.all(
                                  color: CafaasTheme.primaryLight.withValues(alpha: 0.28),
                                  width: 1.5,
                                ),
                              ),
                            ),
                          ),
                          Opacity(
                            opacity: _logoFade.value,
                            child: Transform.scale(
                              scale: _logoScale.value,
                              child: Container(
                                width: 88,
                                height: 88,
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(24),
                                  boxShadow: [
                                    BoxShadow(
                                      color: CafaasTheme.primaryDark.withValues(alpha: 0.16),
                                      blurRadius: 24,
                                      offset: const Offset(0, 10),
                                    ),
                                  ],
                                ),
                                child: const CafaasLogo(height: 88, horizontal: false),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 22),
                      SlideTransition(
                        position: _textSlide,
                        child: Opacity(
                          opacity: _textFade.value,
                          child: Column(
                            children: [
                              const Text(
                                'CAFAAS',
                                style: TextStyle(
                                  fontSize: 28,
                                  fontWeight: FontWeight.w900,
                                  color: CafaasTheme.primaryDark,
                                  letterSpacing: 1.8,
                                ),
                              ),
                              const SizedBox(height: 6),
                              Text(
                                widget.subtitle,
                                style: const TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w500,
                                  color: CafaasTheme.muted,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
    );
  }
}
