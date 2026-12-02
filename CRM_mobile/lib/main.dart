import 'package:flutter/material.dart';
import 'core/api_client.dart';
import 'providers/pre_leads_controller.dart';
import 'ui/login_screen.dart';
import 'ui/pre_leads_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final controller = PreLeadsController(CrmApiClient());
  controller.bootstrapAuth();
  runApp(CrmMobileApp(controller: controller));
}

class CrmMobileApp extends StatelessWidget {
  const CrmMobileApp({super.key, required this.controller});
  final PreLeadsController controller;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Skylance Pre-Leads',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorSchemeSeed: const Color(0xFF0D9488),
      ),
      home: AnimatedBuilder(
        animation: controller,
        builder: (context, _) {
          if (!controller.authReady) {
            return const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            );
          }
          final account = controller.user;
          if (account == null) {
            return LoginScreen(controller: controller);
          }
          if (account.role == 'developer') {
            return Scaffold(
              appBar: AppBar(
                title: Text('${account.name} (Developer)'),
                actions: [
                  IconButton(
                    tooltip: 'Switch account',
                    icon: const Icon(Icons.switch_account_outlined),
                    onPressed: controller.authLoading
                        ? null
                        : controller.logout,
                  ),
                ],
              ),
              body: const Center(
                child: Padding(
                  padding: EdgeInsets.all(24),
                  child: Text(
                    'Developer accounts can open Assigned Projects in the web CRM.',
                    textAlign: TextAlign.center,
                  ),
                ),
              ),
            );
          }
          return PreLeadsScreen(controller: controller);
        },
      ),
    );
  }
}
