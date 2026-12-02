import 'dart:convert';

import 'package:crm_mobile/core/api_client.dart';
import 'package:crm_mobile/models/pre_lead.dart';
import 'package:crm_mobile/providers/pre_leads_controller.dart';
import 'package:crm_mobile/ui/pre_lead_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('keyboard leaves the note composer and send action usable', (
    tester,
  ) async {
    await _showLead(tester);
    await tester.enterText(find.byType(TextField), 'Follow up on Tuesday');
    tester.view.viewInsets = const FakeViewPadding(bottom: 470);
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('Follow up on Tuesday'), findsOneWidget);
    expect(find.text('Send Note').hitTestable(), findsOneWidget);

    tester.view.viewInsets = const FakeViewPadding(bottom: 625);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Send Note'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('Send Note').hitTestable(), findsOneWidget);
  });

  testWidgets('lead actions fit on a narrow screen without a sideways swipe', (
    tester,
  ) async {
    await _showLead(tester);

    expect(find.text('Not Interested').hitTestable(), findsOneWidget);
    expect(find.text('Other').hitTestable(), findsOneWidget);
    final action = tester.getRect(
      find.widgetWithText(OutlinedButton, 'Not Interested'),
    );
    expect(action.right, lessThanOrEqualTo(tester.view.physicalSize.width));
  });

  testWidgets('admin and caller notes paint with their message text', (
    tester,
  ) async {
    await _showLead(
      tester,
      notes: [
        _note('admin', 'Admin note fixture'),
        _note('sdr', 'Caller note fixture'),
      ],
    );

    expect(tester.takeException(), isNull);
    expect(find.text('Admin note fixture').hitTestable(), findsOneWidget);
    final author = tester.renderObject<RenderParagraph>(
      find.text('CRM Teammate').first,
    );
    expect(author.didExceedMaxLines, isFalse);
    await tester.scrollUntilVisible(
      find.text('Caller note fixture'),
      100,
      scrollable: find.descendant(
        of: find.byType(CustomScrollView),
        matching: find.byType(Scrollable),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('Caller note fixture').hitTestable(), findsOneWidget);
  });
}

Map<String, dynamic> _note(String role, String content) => {
  'id': role,
  'authorName': 'CRM Teammate',
  'authorRole': role,
  'content': content,
  'createdAt': '2026-11-01T12:00:00Z',
};

Future<void> _showLead(
  WidgetTester tester, {
  List<Map<String, dynamic>> notes = const [],
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = const Size(390, 820);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetViewInsets);

  const lead = {
    'id': 'pre-lead',
    'phone': '5550100',
    'status': 'new',
    'needsCallerAck': true,
  };
  final api = CrmApiClient(
    httpClient: MockClient((_) async {
      return http.Response(jsonEncode({'preLead': lead, 'notes': notes}), 200);
    }),
  );
  await api.setBaseUrl('https://crm.example.test');
  final controller = PreLeadsController(api)
    ..user = const AuthUser(
      id: 'admin',
      name: 'Admin',
      email: 'admin@example.test',
      role: 'admin',
    );
  await tester.pumpWidget(
    MaterialApp(
      home: PreLeadDetailScreen(
        controller: controller,
        initialPreLead: PreLead.fromJson(lead),
      ),
    ),
  );
  await tester.pumpAndSettle();
}
