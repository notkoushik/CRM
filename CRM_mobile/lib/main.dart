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
          if (controller.user == null) {
            return LoginScreen(controller: controller);
          }
          return PreLeadsScreen(controller: controller);
        },
      ),
    );
  }
}
