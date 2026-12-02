import 'dart:async';
import 'dart:convert';

import 'package:crm_mobile/core/api_client.dart';
import 'package:crm_mobile/main.dart';
import 'package:crm_mobile/providers/pre_leads_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues({}));

  test(
    'changing the API server keeps the previous session on its own host',
    () async {
      final requests = <http.Request>[];
      final api = CrmApiClient(
        httpClient: MockClient((request) async {
          requests.add(request);
          return http.Response(
            '{}',
            200,
            headers: request.url.host == 'first.example'
                ? {'set-cookie': 'token=test-session, csrfToken=test-csrf'}
                : {},
          );
        }),
      );
      await api.setBaseUrl('https://first.example');
      await api.request('GET', '/api/auth/me');
      await api.setBaseUrl('https://second.example');
      await api.request('POST', '/api/auth/login');

      expect(requests.last.url.host, 'second.example');
      expect(requests.last.headers['cookie'], isNull);
      expect(requests.last.headers['x-csrf-token'], isNull);
    },
  );

  testWidgets('production sign-in replaces a saved local server and session', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'crm_base_url': 'http://127.0.0.1:4000',
      'crm_saved_server_urls': ['http://10.0.2.2:4000'],
      'crm_cookies': '{"token":"old-local-session"}',
    });
    final requests = <http.Request>[];
    final controller = PreLeadsController(
      CrmApiClient(
        httpClient: MockClient((request) async {
          requests.add(request);
          return http.Response('{}', 401);
        }),
      ),
    );
    await controller.bootstrapAuth();
    await tester.pumpWidget(CrmMobileApp(controller: controller));
    final configured = CrmApiClient.defaultBaseUrl;
    expect(find.textContaining('127.0.0.1'), findsNothing);
    if (configured.startsWith('https://')) {
      expect(find.text(configured), findsOneWidget);
      expect(requests.single.url.toString(), '$configured/api/auth/me');
      expect(requests.single.headers['cookie'], isNull);
    } else {
      expect(requests, isEmpty);
    }

    await tester.tap(find.byTooltip('Server Settings'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Android Emulator'), findsNothing);
    expect(find.textContaining('Localhost'), findsNothing);
    expect(find.textContaining('10.0.2.2'), findsNothing);
    final restored = CrmApiClient();
    await restored.init();
    expect(
      restored.baseUrl,
      configured.startsWith('https://') ? configured : '',
    );
    if (configured.isEmpty) {
      await tester.enterText(
        find.byType(TextFormField),
        'https://crm.example.test',
      );
      await tester.tap(find.text('Save Server URL'));
      await tester.pumpAndSettle();
      expect(find.text('https://crm.example.test'), findsOneWidget);
    }
  });

  test('a login response from the previous server cannot sign in', () async {
    final response = Completer<http.Response>();
    final started = Completer<void>();
    final controller = PreLeadsController(
      CrmApiClient(
        httpClient: MockClient((_) {
          started.complete();
          return response.future;
        }),
      ),
    );
    await controller.api.setBaseUrl('https://first.example');
    final login = controller.login(
      email: 'dev@example.test',
      password: 'fixture',
    );
    await started.future;
    await controller.api.setBaseUrl('https://second.example');
    response.complete(
      http.Response(
        '{"user":{"id":"1","email":"dev@example.test","name":"Dev","role":"developer"}}',
        200,
      ),
    );

    expect(await login, isFalse);
    expect(controller.user, isNull);
    expect(await controller.api.rememberedAccountEmail('Developer'), isNull);
  });

  test(
    'a request from the previous account is discarded after sign-out',
    () async {
      final response = Completer<http.Response>();
      final started = Completer<void>();
      final api = CrmApiClient(
        httpClient: MockClient((_) {
          started.complete();
          return response.future;
        }),
      );
      await api.setBaseUrl('https://crm.example.test');
      final previous = api.request('GET', '/api/pre-leads/previous-account');
      await started.future;
      await api.clearSession();
      final result = expectLater(previous, throwsA(isA<ApiException>()));
      response.complete(http.Response('{"preLead":{"id":"private"}}', 200));
      await result;
    },
  );

  testWidgets('a developer can switch accounts without loading Pre-Leads', (
    tester,
  ) async {
    final paths = <String>[];
    final controller = PreLeadsController(
      CrmApiClient(
        httpClient: MockClient((request) async {
          paths.add(request.url.path);
          if (request.url.path == '/api/auth/login') {
            return http.Response(
              jsonEncode({
                'user': {
                  'id': 'test-developer',
                  'email': 'dev@example.test',
                  'name': 'Dev',
                  'role': 'developer',
                },
              }),
              200,
            );
          }
          return http.Response('{}', 401);
        }),
      ),
    );
    await controller.bootstrapAuth();
    if (controller.api.baseUrl.isEmpty) {
      await controller.api.setBaseUrl('https://crm.example.test');
    }
    await controller.login(email: 'dev@example.test', password: 'fixture');
    await tester.pumpWidget(CrmMobileApp(controller: controller));

    expect(paths, isNot(contains('/api/pre-leads')));
    expect(find.textContaining('Assigned Projects'), findsOneWidget);
    await tester.tap(find.byTooltip('Switch account'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ChoiceChip, 'Developer'));
    await tester.pumpAndSettle();
    expect(
      tester.widget<TextField>(find.byType(TextField).first).controller!.text,
      'dev@example.test',
    );
    expect(
      tester.widget<TextField>(find.byType(TextField).last).controller!.text,
      isEmpty,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await controller.api.setBaseUrl('https://different.example');
    await tester.pumpWidget(CrmMobileApp(controller: controller));
    await tester.tap(find.widgetWithText(ChoiceChip, 'Developer'));
    await tester.pumpAndSettle();
    expect(
      tester.widget<TextField>(find.byType(TextField).first).controller!.text,
      isEmpty,
    );
  });
}
