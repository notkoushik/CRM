import { describe, expect, it } from 'vitest';
import {
  buildWhatsAppUrl,
  cleanSpokenTranscript,
  extractWhatsAppPhone,
} from '../../src/lib/preLeadHelpers';
import { navItemsForRole } from '../../src/lib/nav';

describe('preLeadHelpers', () => {
  it('extracts clean phone numbers from WhatsApp paste formats', () => {
    expect(extractWhatsAppPhone('+91 98765 43210')).toEqual({
      displayPhone: '+919876543210',
      normalizedPhone: '919876543210',
      matchKey: '9876543210',
    });

    expect(extractWhatsAppPhone('https://wa.me/919876543210')).toEqual({
      displayPhone: '919876543210',
      normalizedPhone: '919876543210',
      matchKey: '9876543210',
    });

    expect(extractWhatsAppPhone('[14:32, 12/2/2026] +91 98765 43210: hello')).toEqual({
      displayPhone: '+919876543210',
      normalizedPhone: '919876543210',
      matchKey: '9876543210',
    });

    expect(extractWhatsAppPhone('098765-43210')).toEqual({
      displayPhone: '09876543210',
      normalizedPhone: '9876543210'.padStart(11, '0'),
      matchKey: '9876543210',
    });

    expect(extractWhatsAppPhone('abc')).toEqual({
      displayPhone: '',
      normalizedPhone: '',
      matchKey: '',
    });
  });

  it('builds WhatsApp deep links cleanly', () => {
    expect(buildWhatsAppUrl('9876543210')).toBe('https://wa.me/919876543210');
    expect(buildWhatsAppUrl('+1 555 010 1001')).toBe('https://wa.me/15550101001');
    expect(buildWhatsAppUrl('123')).toBeNull();
  });

  it('formats spoken voice-to-text transcripts into clean sentences', () => {
    const first = cleanSpokenTranscript('', 'client wants demo tomorrow morning');
    expect(first).toBe('Client wants demo tomorrow morning.');

    const second = cleanSpokenTranscript(first, 'budget is around fifty thousand');
    expect(second).toBe('Client wants demo tomorrow morning. Budget is around fifty thousand.');
  });

  it('exposes Pre-Leads in navigation for Admin and Caller but not Developer', () => {
    expect(navItemsForRole('admin').some((i) => i.id === 'pre-leads')).toBe(true);
    expect(navItemsForRole('sdr').some((i) => i.id === 'pre-leads')).toBe(true);
    expect(navItemsForRole('developer').some((i) => i.id === 'pre-leads')).toBe(false);
  });
});
