import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/api_client.dart';
import '../providers/pre_leads_controller.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.controller});
  final PreLeadsController controller;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  static const _kSavedUrlsKey = 'crm_saved_server_urls';
  static final _serverPresets = [
    if (Uri.tryParse(CrmApiClient.defaultBaseUrl)?.scheme == 'https')
      ('Hosted CRM', CrmApiClient.defaultBaseUrl),
    ('Android Emulator', 'http://10.0.2.2:4000'),
    ('Localhost', 'http://127.0.0.1:4000'),
  ];

  final _emailCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  late String _activeUrl;
  List<String> _savedCustomUrls = [];
  String? _selectedAccountRole;

  @override
  void initState() {
    super.initState();
    _activeUrl = widget.controller.api.baseUrl;
    _loadSavedUrls();
  }

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadSavedUrls() async {
    final prefs = await SharedPreferences.getInstance();
    final list = prefs.getStringList(_kSavedUrlsKey) ?? [];
    if (!mounted) return;
    setState(() => _savedCustomUrls = list);
  }

  Future<void> _saveServerUrl(String rawUrl) async {
    final cleaned = rawUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (cleaned.isEmpty) return;
    await widget.controller.api.setBaseUrl(cleaned);

    final isPreset = _serverPresets.any((p) => p.$2 == cleaned);
    if (!isPreset && !_savedCustomUrls.contains(cleaned)) {
      final next = [cleaned, ..._savedCustomUrls].take(5).toList();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(_kSavedUrlsKey, next);
      if (mounted) setState(() => _savedCustomUrls = next);
    }
    if (!mounted || _activeUrl == cleaned) return;
    _emailCtrl.clear();
    _passCtrl.clear();
    setState(() {
      _activeUrl = cleaned;
      _selectedAccountRole = null;
    });
  }

  Future<void> _selectAccount(String role) async {
    final serverUrl = _activeUrl;
    _emailCtrl.clear();
    _passCtrl.clear();
    setState(() => _selectedAccountRole = role);
    final email = await widget.controller.api.rememberedAccountEmail(role);
    if (mounted &&
        _activeUrl == serverUrl &&
        _selectedAccountRole == role &&
        _emailCtrl.text.isEmpty &&
        email != null) {
      _emailCtrl.text = email;
    }
  }

  Future<void> _openServerSettings() async {
    final urlCtrl = TextEditingController(text: _activeUrl);
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          20,
          20,
          20 + MediaQuery.of(ctx).viewInsets.bottom,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Server Settings',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 4),
              const Text(
                'Save your CRM backend URL here so you never need --dart-define.',
                style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: urlCtrl,
                keyboardType: TextInputType.url,
                decoration: const InputDecoration(
                  labelText: 'API Base URL',
                  hintText: 'https://your-crm.vercel.app',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 12),
              const Text(
                'Saved & Quick Presets',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFF64748B),
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  ..._savedCustomUrls.map(
                    (u) => ActionChip(
                      avatar: const Icon(Icons.cloud_done_rounded, size: 16),
                      label: Text(u, style: const TextStyle(fontSize: 11)),
                      onPressed: () => urlCtrl.text = u,
                    ),
                  ),
                  ..._serverPresets.map(
                    (p) => ActionChip(
                      label: Text(p.$1, style: const TextStyle(fontSize: 11)),
                      tooltip: p.$2,
                      onPressed: () => urlCtrl.text = p.$2,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: () async {
                  await _saveServerUrl(urlCtrl.text);
                  if (ctx.mounted) Navigator.pop(ctx);
                },
                style: FilledButton.styleFrom(
                  backgroundColor: const Color(0xFF0D9488),
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
                child: const Text(
                  'Save Server URL',
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _submit() async {
    await widget.controller.login(
      email: _emailCtrl.text,
      password: _passCtrl.text,
      serverUrl: _activeUrl,
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Card(
                elevation: 0,
                color: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(20),
                  side: const BorderSide(color: Color(0xFFE2E8F0)),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(22),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              color: const Color(0xFF0D9488),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            alignment: Alignment.center,
                            child: const Text(
                              'SL',
                              style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                                fontSize: 15,
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          const Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Skylance Pre-Leads',
                                  style: TextStyle(
                                    fontSize: 17,
                                    fontWeight: FontWeight.w800,
                                    color: Color(0xFF0F172A),
                                  ),
                                ),
                                Text(
                                  'Mobile WhatsApp & Voice Queue',
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: Color(0xFF64748B),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          IconButton(
                            tooltip: 'Server Settings',
                            icon: const Icon(
                              Icons.settings_rounded,
                              color: Color(0xFF475569),
                            ),
                            onPressed: c.authLoading
                                ? null
                                : _openServerSettings,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      InkWell(
                        onTap: c.authLoading ? null : _openServerSettings,
                        borderRadius: BorderRadius.circular(8),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 6,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF1F5F9),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            children: [
                              const Icon(
                                Icons.dns_rounded,
                                size: 14,
                                color: Color(0xFF0D9488),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  _activeUrl,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: Color(0xFF334155),
                                  ),
                                ),
                              ),
                              const Text(
                                'Change',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFF0D9488),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 18),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          for (final role in PreLeadsController.accountRoles)
                            ChoiceChip(
                              label: Text(role),
                              selected: _selectedAccountRole == role,
                              onSelected: c.authLoading
                                  ? null
                                  : (_) => _selectAccount(role),
                            ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _emailCtrl,
                        keyboardType: TextInputType.emailAddress,
                        decoration: InputDecoration(
                          labelText: 'Email',
                          helperText: _selectedAccountRole == null
                              ? null
                              : 'Sign in with your $_selectedAccountRole account',
                          border: const OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: _passCtrl,
                        obscureText: true,
                        onSubmitted: (_) => _submit(),
                        decoration: const InputDecoration(
                          labelText: 'Password',
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 16),
                      if (c.authError != null) ...[
                        Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFFF1F2),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: const Color(0xFFFECDD3)),
                          ),
                          child: Text(
                            c.authError!,
                            style: const TextStyle(
                              color: Color(0xFFBE123C),
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        const SizedBox(height: 12),
                      ],
                      FilledButton(
                        onPressed: c.authLoading ? null : _submit,
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xFF0D9488),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: Text(
                          c.authLoading ? 'Signing in…' : 'Sign In',
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
