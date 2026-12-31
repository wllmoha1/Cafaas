import 'dart:async';
import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'screens/driver_auth_screen.dart';
import 'screens/driver_home_screen.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final api = CafaasApiClient();
  await api.init();
  runApp(CafaasDriverApp(api: api));
}

class CafaasDriverApp extends StatefulWidget {
  final CafaasApiClient api;
  const CafaasDriverApp({super.key, required this.api});

  @override
  State<CafaasDriverApp> createState() => _CafaasDriverAppState();
}

class _CafaasDriverAppState extends State<CafaasDriverApp> with WidgetsBindingObserver {
  PublicAppConfig? _config;
  bool _ready = false;
  bool _signedIn = false;
  bool _isAdmin = false;
  Timer? _configTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _init();
    _configTimer = Timer.periodic(const Duration(seconds: 45), (_) {
      _refreshConfig();
    });
  }

  @override
  void dispose() {
    _configTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    widget.api.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refreshConfig();
    }
  }

  Future<void> _refreshConfig() async {
    try {
      final cfg = await widget.api.getPublicConfig();
      if (mounted) setState(() => _config = cfg);
    } catch (_) {}
  }

  Future<void> _init() async {
    final cached = await widget.api.loadCachedConfig();
    if (cached != null && mounted) {
      setState(() => _config = cached);
    }
    // Wake the server and refresh live config in the background so slow/offline
    // networks never freeze app launch on the splash screen.
    unawaited(widget.api.warmUp());
    unawaited(_refreshConfig());
    if (widget.api.isAuthenticated) {
      try {
        final me = await widget.api.getMe();
        _signedIn = me.role == 'driver' || me.role == 'admin';
        _isAdmin = me.role == 'admin';
      } on ApiException catch (e) {
        if (e.statusCode == 401 || e.statusCode == 403) {
          await widget.api.setToken(null);
          _signedIn = false;
          _isAdmin = false;
        }
      } catch (_) {}
    }
    if (mounted) setState(() => _ready = true);
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CAFAAS Darawal',
      debugShowCheckedModeBanner: false,
      theme: CafaasTheme.light(),
      home: CafaasSplashGate(
        subtitle: 'App-ka Darawalada CAFAAS',
        child: !_ready
            ? const Scaffold(
                backgroundColor: Colors.white,
                body: Center(child: CircularProgressIndicator(color: CafaasTheme.primaryDark)),
              )
            : _signedIn
                ? (_isAdmin
                    ? AdminWhatsappScreen(
                        api: widget.api,
                        config: _config,
                        onRefreshConfig: _refreshConfig,
                        onLogout: () async {
                          await widget.api.setToken(null);
                          if (mounted) {
                            setState(() {
                              _signedIn = false;
                              _isAdmin = false;
                            });
                          }
                        },
                      )
                    : DriverHomeScreen(
                        api: widget.api,
                        config: _config,
                        onRefreshConfig: _refreshConfig,
                        onLogout: () async {
                          await widget.api.setToken(null);
                          if (mounted) setState(() => _signedIn = false);
                        },
                      ))
                : DriverAuthScreen(
                    api: widget.api,
                    config: _config,
                    onAuthenticated: () => _init(),
                  ),
      ),
    );
  }
}
