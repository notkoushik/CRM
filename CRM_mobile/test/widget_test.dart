import 'package:flutter_test/flutter_test.dart';
import 'package:crm_mobile/models/pre_lead.dart';
import 'package:crm_mobile/services/app_updater.dart';

void main() {
  test('extractWhatsAppPhone cleans pasted WhatsApp strings', () {
    expect(extractWhatsAppPhone('+91 98765 43210'), '+919876543210');
    expect(
      extractWhatsAppPhone('https://wa.me/919876543210'),
      '919876543210',
    );
    expect(
      extractWhatsAppPhone('[14:32, 12/2/2026] +91 98765 43210: hi'),
      '+919876543210',
    );
  });

  test('cleanSpokenTranscript formats voice-to-text sentences', () {
    final first = cleanSpokenTranscript('', 'client wants demo tomorrow');
    expect(first, 'Client wants demo tomorrow.');
    final second = cleanSpokenTranscript(first, 'call after 4 pm');
    expect(second, 'Client wants demo tomorrow. Call after 4 pm.');
  });

  test('buildWhatsAppUri builds wa.me links', () {
    expect(
      buildWhatsAppUri('9876543210').toString(),
      'https://wa.me/919876543210',
    );
    expect(buildWhatsAppUri('123'), isNull);
  });

  test('isRemoteVersionNewer compares GitHub release tags and build numbers', () {
    expect(isRemoteVersionNewer('1.0.0', '1', 'mobile-v1.0.1+2'), isTrue);
    expect(isRemoteVersionNewer('1.0.0', '1', 'mobile-v1.0.0+2'), isTrue);
    expect(isRemoteVersionNewer('1.0.0', '1', 'v1.1.0'), isTrue);
    expect(isRemoteVersionNewer('1.0.1', '2', 'mobile-v1.0.1+2'), isFalse);
    expect(isRemoteVersionNewer('1.0.2', '1', 'mobile-v1.0.1+9'), isFalse);
  });
}
