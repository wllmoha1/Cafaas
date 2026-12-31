import 'dart:async';
import 'package:flutter/material.dart';
import 'package:cafaas_core/cafaas_core.dart';
import 'screens/home_screen.dart';
import 'screens/my_tickets_screen.dart';
import 'screens/join_contact_screen.dart';
import 'screens/auth_screen.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final api = CafaasApiClient();
  await api.init();
  runApp(CafaasPassengerApp(api: api));
}

class CafaasPassengerApp extends StatefulWidget {
  final CafaasApiClient api;
  const CafaasPassengerApp({super.key, required this.api});

  @override
  State<CafaasPassengerApp> createState() => _CafaasPassengerAppState();
}

class _CafaasPassengerAppState extends State<CafaasPassengerApp> with WidgetsBindingObserver {
  PublicAppConfig? _config;
  UserProfile? _user;
  bool _checkingSession = true;
  int _tab = 0;
  Timer? _configTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _bootstrap();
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

  Future<void> _bootstrap() async {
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
        if (mounted) setState(() => _user = me);
      } on ApiException catch (e) {
        if (e.statusCode == 401 || e.statusCode == 403) {
          await widget.api.setToken(null);
          if (mounted) setState(() => _user = null);
        }
      } catch (_) {}
    }

    if (mounted) setState(() => _checkingSession = false);
  }

  void _onAuthed(UserProfile user) {
    setState(() {
      _user = user;
      _tab = user.role == 'admin' ? 3 : 0;
    });
  }

  Future<void> _logout() async {
    await widget.api.setToken(null);
    setState(() {
      _user = null;
      _tab = 0;
    });
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: _config?.appName ?? 'CAFAAS',
      debugShowCheckedModeBanner: false,
      theme: CafaasTheme.light(),
      home: CafaasSplashGate(
        subtitle: _config?.tagline.isNotEmpty == true
            ? _config!.tagline
            : 'Safarkaaga Gobollada Soomaaliya',
        child: _checkingSession
            ? const Scaffold(
                backgroundColor: Colors.white,
                body: Center(child: CircularProgressIndicator(color: CafaasTheme.primaryDark)),
              )
            // MANDATORY LOGIN GATE: User MUST sign in or register before seeing any app screens or tabs.
            : _user == null
                ? AuthScreen(
                    api: widget.api,
                    config: _config,
                    onAuthenticated: _onAuthed,
                  )
                : Scaffold(
                    body: IndexedStack(
                      index: _tab,
                      children: [
                        HomeScreen(
                          api: widget.api,
                          config: _config,
                          user: _user,
                          onUserChanged: _onAuthed,
                          onOpenJoin: () => setState(() => _tab = 2),
                          onOpenTickets: () => setState(() => _tab = 1),
                          onRefreshConfig: _refreshConfig,
                        ),
                        MyTicketsScreen(
                          api: widget.api,
                          user: _user,
                          config: _config,
                          onRequireAuth: _onAuthed,
                        ),
                        JoinContactScreen(
                          api: widget.api,
                          config: _config,
                          onDriverApplied: _onAuthed,
                          onRefreshConfig: _refreshConfig,
                        ),
                        if (_user!.role == 'admin')
                          AdminWhatsappScreen(
                            api: widget.api,
                            config: _config,
                            onLogout: _logout,
                            onRefreshConfig: _refreshConfig,
                          ),
                        _AccountTab(
                          api: widget.api,
                          user: _user!,
                          config: _config,
                          onAuthed: _onAuthed,
                          onLogout: _logout,
                          onRefreshConfig: _refreshConfig,
                        ),
                      ],
                    ),
                    bottomNavigationBar: Container(
                      decoration: const BoxDecoration(
                        border: Border(top: BorderSide(color: CafaasTheme.border)),
                      ),
                      child: NavigationBar(
                        selectedIndex: _tab,
                        onDestinationSelected: (i) {
                          setState(() => _tab = i);
                          _refreshConfig();
                        },
                        destinations: [
                          const NavigationDestination(
                            icon: Icon(Icons.directions_bus_outlined),
                            selectedIcon: Icon(Icons.directions_bus_rounded),
                            label: 'Safarro',
                          ),
                          const NavigationDestination(
                            icon: Icon(Icons.confirmation_number_outlined),
                            selectedIcon: Icon(Icons.confirmation_number_rounded),
                            label: 'Tikidyo',
                          ),
                          const NavigationDestination(
                            icon: Icon(Icons.support_agent_outlined),
                            selectedIcon: Icon(Icons.support_agent_rounded),
                            label: 'Darawal',
                          ),
                          if (_user!.role == 'admin')
                            const NavigationDestination(
                              icon: Icon(Icons.chat_outlined),
                              selectedIcon: Icon(Icons.chat_rounded),
                              label: 'OTP',
                            ),
                          const NavigationDestination(
                            icon: Icon(Icons.person_outline_rounded),
                            selectedIcon: Icon(Icons.person_rounded),
                            label: 'Akoon',
                          ),
                        ],
                      ),
                    ),
                  ),
      ),
    );
  }
}

class _AccountTab extends StatefulWidget {
  final CafaasApiClient api;
  final UserProfile user;
  final PublicAppConfig? config;
  final ValueChanged<UserProfile> onAuthed;
  final VoidCallback onLogout;
  final Future<void> Function()? onRefreshConfig;

  const _AccountTab({
    required this.api,
    required this.user,
    required this.config,
    required this.onAuthed,
    required this.onLogout,
    this.onRefreshConfig,
  });

  @override
  State<_AccountTab> createState() => _AccountTabState();
}

class _AccountTabState extends State<_AccountTab> {
  bool _refreshing = false;
  ServerCheckResult? _serverCheck;

  @override
  void initState() {
    super.initState();
    _checkServer();
  }

  Future<void> _checkServer() async {
    final res = await widget.api.testConnection();
    if (mounted) setState(() => _serverCheck = res);
  }

  Future<void> _refreshProfile() async {
    setState(() => _refreshing = true);
    try {
      final me = await widget.api.getMe();
      widget.onAuthed(me);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Xogta akoonkaaga waa la cusbooneysiiyay.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(backgroundColor: CafaasTheme.danger, content: Text(e.toString())),
        );
      }
    } finally {
      if (mounted) setState(() => _refreshing = false);
    }
  }

  Future<void> _editProfileDialog() async {
    final u = widget.user;
    final nameCtl = TextEditingController(text: u.fullName);
    final emailCtl = TextEditingController(text: u.email ?? '');
    String? err;
    bool saving = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: const Text('Wax ka beddel Profile-ka', style: TextStyle(fontWeight: FontWeight.w800)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nameCtl,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(
                  labelText: 'Magacaaga oo Buuxa',
                  prefixIcon: Icon(Icons.person_outline_rounded),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: emailCtl,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(
                  labelText: 'Email (Ikhtiyaari)',
                  prefixIcon: Icon(Icons.email_outlined),
                ),
              ),
              if (err != null) ...[
                const SizedBox(height: 10),
                Text(err!, style: const TextStyle(color: CafaasTheme.danger, fontSize: 12.5)),
              ],
            ],
          ),
          actions: [
            TextButton(onPressed: saving ? null : () => Navigator.pop(ctx), child: const Text('Jooji')),
            ElevatedButton(
              onPressed: saving
                  ? null
                  : () async {
                      if (nameCtl.text.trim().length < 2) {
                        setLocal(() => err = 'Magacaagu waa inuu ugu yaraan 2 xaraf noqdaa.');
                        return;
                      }
                      setLocal(() {
                        saving = true;
                        err = null;
                      });
                      try {
                        final updated = await widget.api.updateProfile(
                          fullName: nameCtl.text.trim(),
                          email: emailCtl.text.trim(),
                        );
                        widget.onAuthed(updated);
                        if (ctx.mounted) Navigator.pop(ctx);
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              backgroundColor: CafaasTheme.primaryDark,
                              content: Text('Xogtaada server-ka ayaa lagu kaydiyay ✓'),
                            ),
                          );
                        }
                      } catch (e) {
                        setLocal(() {
                          saving = false;
                          err = e.toString();
                        });
                      }
                    },
              style: ElevatedButton.styleFrom(minimumSize: const Size(110, 44)),
              child: Text(saving ? 'Kaydinayaa...' : 'Kaydi'),
            ),
          ],
        ),
      ),
    );
    nameCtl.dispose();
    emailCtl.dispose();
  }

  Future<void> _changePasswordDialog() async {
    final curCtl = TextEditingController();
    final newCtl = TextEditingController();
    final confirmCtl = TextEditingController();
    bool obscure = true;
    bool saving = false;
    String? err;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: const Text('Beddel Furaha Sirta ah', style: TextStyle(fontWeight: FontWeight.w800)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: curCtl,
                obscureText: obscure,
                decoration: InputDecoration(
                  labelText: 'Furaha Sirta ah ee Hadda',
                  prefixIcon: const Icon(Icons.lock_clock_outlined),
                  suffixIcon: IconButton(
                    icon: Icon(obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                    onPressed: () => setLocal(() => obscure = !obscure),
                  ),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: newCtl,
                obscureText: obscure,
                decoration: const InputDecoration(
                  labelText: 'Furaha Cusub (min 6 xaraf)',
                  prefixIcon: Icon(Icons.lock_reset_rounded),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: confirmCtl,
                obscureText: obscure,
                decoration: const InputDecoration(
                  labelText: 'Xaqiiji Furaha Cusub',
                  prefixIcon: Icon(Icons.verified_user_outlined),
                ),
              ),
              if (err != null) ...[
                const SizedBox(height: 10),
                Text(err!, style: const TextStyle(color: CafaasTheme.danger, fontSize: 12.5)),
              ],
            ],
          ),
          actions: [
            TextButton(onPressed: saving ? null : () => Navigator.pop(ctx), child: const Text('Jooji')),
            ElevatedButton(
              onPressed: saving
                  ? null
                  : () async {
                      if (newCtl.text.length < 6) {
                        setLocal(() => err = 'Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.');
                        return;
                      }
                      if (newCtl.text != confirmCtl.text) {
                        setLocal(() => err = 'Labada furaha cusub isma laha.');
                        return;
                      }
                      setLocal(() {
                        saving = true;
                        err = null;
                      });
                      try {
                        final msg = await widget.api.changePassword(
                          currentPassword: curCtl.text,
                          newPassword: newCtl.text,
                        );
                        if (ctx.mounted) Navigator.pop(ctx);
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(backgroundColor: CafaasTheme.primaryDark, content: Text(msg)),
                          );
                        }
                      } catch (e) {
                        setLocal(() {
                          saving = false;
                          err = e.toString();
                        });
                      }
                    },
              style: ElevatedButton.styleFrom(minimumSize: const Size(110, 44)),
              child: Text(saving ? 'Beddelayaa...' : 'Kaydi'),
            ),
          ],
        ),
      ),
    );
    curCtl.dispose();
    newCtl.dispose();
    confirmCtl.dispose();
  }

  Future<void> _confirmLogout() async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Ka bax akoonka?'),
        content: const Text('Waxaad dib ugu soo gali kartaa lambarkaaga iyo furahaaga sirta ah mar kasta.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Maya')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: CafaasTheme.danger, minimumSize: const Size(96, 44)),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Haa, Ka Bax'),
          ),
        ],
      ),
    );
    if (yes == true) widget.onLogout();
  }

  @override
  Widget build(BuildContext context) {
    final user = widget.user;
    final initial = user.fullName.trim().isNotEmpty ? user.fullName.trim()[0].toUpperCase() : 'C';
    final ok = _serverCheck?.ok == true;

    return Scaffold(
      backgroundColor: CafaasTheme.surface,
      body: RefreshIndicator(
        onRefresh: () async {
          await Future.wait([
            _refreshProfile(),
            _checkServer(),
            if (widget.onRefreshConfig != null) widget.onRefreshConfig!(),
          ]);
        },
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(20, 48, 16, 26),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  colors: [CafaasTheme.primaryDark, CafaasTheme.primary],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
              ),
              child: Column(
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Akoonkayga CAFAAS',
                        style: TextStyle(color: Colors.white, fontSize: 19, fontWeight: FontWeight.w800),
                      ),
                      IconButton(
                        onPressed: _refreshing ? null : _refreshProfile,
                        icon: _refreshing
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Icon(Icons.sync_rounded, color: Colors.white),
                        tooltip: 'Cusbooneysii',
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(3),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(color: CafaasTheme.accent, width: 2.5),
                        ),
                        child: CircleAvatar(
                          radius: 30,
                          backgroundColor: Colors.white,
                          child: Text(
                            initial,
                            style: const TextStyle(
                              color: CafaasTheme.primaryDark,
                              fontSize: 25,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              user.fullName,
                              style: const TextStyle(color: Colors.white, fontSize: 19, fontWeight: FontWeight.w800),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              user.phone,
                              style: const TextStyle(color: Color(0xFFD1FAE5), fontSize: 13.5),
                            ),
                            if (user.email != null) ...[
                              const SizedBox(height: 1),
                              Text(
                                user.email!,
                                style: const TextStyle(color: Colors.white70, fontSize: 12),
                              ),
                            ],
                            const SizedBox(height: 7),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.16),
                                borderRadius: BorderRadius.circular(99),
                              ),
                              child: Text(
                                user.role.toUpperCase(),
                                style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w800, letterSpacing: 0.7),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    padding: const EdgeInsets.all(18),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: CafaasTheme.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: CafaasTheme.primarySoft,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: const Icon(Icons.account_balance_wallet_rounded, color: CafaasTheme.primaryDark, size: 26),
                        ),
                        const SizedBox(width: 14),
                        const Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Jeebkaaga CAFAAS', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                              SizedBox(height: 2),
                              Text(
                                'Baaqiga ka soo noqda beddelaadda safarka',
                                style: TextStyle(fontSize: 12, color: CafaasTheme.muted),
                              ),
                            ],
                          ),
                        ),
                        Text(
                          CafaasConfig.fmtMoney(user.creditBalance),
                          style: const TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.w900,
                            color: CafaasTheme.primaryDark,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),

                  Card(
                    child: Column(
                      children: [
                        ListTile(
                          leading: const Icon(Icons.edit_outlined, color: CafaasTheme.primaryDark),
                          title: const Text('Wax ka beddel Xogta', style: TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: const Text('Magaca iyo cinwaanka email-ka'),
                          trailing: const Icon(Icons.chevron_right_rounded),
                          onTap: _editProfileDialog,
                        ),
                        const Divider(height: 1, indent: 56),
                        ListTile(
                          leading: const Icon(Icons.lock_reset_rounded, color: CafaasTheme.primaryDark),
                          title: const Text('Beddel Furaha Sirta ah', style: TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: const Text('Cusbooneysii password-kaaga server-ka'),
                          trailing: const Icon(Icons.chevron_right_rounded),
                          onTap: _changePasswordDialog,
                        ),
                        const Divider(height: 1, indent: 56),
                        ListTile(
                          leading: Icon(
                            Icons.cloud_done_outlined,
                            color: ok ? CafaasTheme.primary : CafaasTheme.muted,
                          ),
                          title: const Text('Server-ka Rasmiga ah', style: TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text(widget.api.baseUrl),
                          trailing: Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: _serverCheck == null
                                  ? CafaasTheme.muted
                                  : ok
                                      ? const Color(0xFF16A34A)
                                      : CafaasTheme.danger,
                            ),
                          ),
                        ),
                        const Divider(height: 1, indent: 56),
                        ListTile(
                          leading: const Icon(Icons.support_agent_rounded, color: CafaasTheme.primary),
                          title: const Text('Xarunta Caawinta CAFAAS', style: TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text(
                            'Tel: ${widget.config?.supportPhone ?? '+252619232487'}\n'
                            'WhatsApp: ${widget.config?.supportWhatsapp ?? '+252619232487'}\n'
                            '${widget.config?.supportEmail ?? 'support@cafaas.so'}',
                          ),
                          isThreeLine: true,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),

                  OutlinedButton.icon(
                    onPressed: _confirmLogout,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: CafaasTheme.danger,
                      side: BorderSide(color: CafaasTheme.danger.withValues(alpha: 0.45)),
                    ),
                    icon: const Icon(Icons.logout_rounded),
                    label: const Text('Ka Bax Akoonka'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
