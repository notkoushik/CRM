import { describe, expect, it } from 'vitest';
import {
  CRM_SOURCE_PRESETS,
  normalizeSourceLabel,
  sourceBadgeStyle,
  sourceDisplayLabel,
} from '../../src/lib/sources';
import { noteTypeLabel, noteTypeStyle } from '../../src/lib/notepad';

describe('CRM sources normalization', () => {
  it('normalizes shorthand and campaign variants to standard CRM sources', () => {
    expect(normalizeSourceLabel('ig')).toBe('Instagram Ad');
    expect(normalizeSourceLabel('Instagram ad campaign')).toBe('Instagram Ad');
    expect(normalizeSourceLabel('FB Leads')).toBe('Facebook Ad');
    expect(normalizeSourceLabel('google search')).toBe('Google Search');
    expect(normalizeSourceLabel('LinkedIn')).toBe('LinkedIn');
    expect(normalizeSourceLabel('referral')).toBe('Referral');
    expect(normalizeSourceLabel('WA inbound')).toBe('WhatsApp');
    expect(normalizeSourceLabel('website form')).toBe('Website / Inbound');
    expect(normalizeSourceLabel('CSV import')).toBe('Cold Outreach / Import');
  });

  it('preserves custom source labels and handles blanks cleanly', () => {
    expect(normalizeSourceLabel('TechCrunch Event')).toBe('TechCrunch Event');
    expect(normalizeSourceLabel('   ')).toBe('');
    expect(normalizeSourceLabel(null)).toBe('');
    expect(sourceDisplayLabel('')).toBe('Direct / Unspecified');
    expect(sourceDisplayLabel('ig')).toBe('Instagram Ad');
  });

  it('provides deterministic badge styles for presets and custom sources', () => {
    for (const preset of CRM_SOURCE_PRESETS) {
      expect(sourceBadgeStyle(preset)).toContain('bg-');
    }
    expect(sourceBadgeStyle('')).toContain('bg-slate-100');
    expect(sourceBadgeStyle('Partner Expo')).toContain('bg-violet-50');
  });
});

describe('Notepad helpers', () => {
  it('formats note types and styles', () => {
    expect(noteTypeLabel('admin_instruction')).toBe('Admin Update');
    expect(noteTypeLabel('caller_update')).toBe('Caller Update');
    expect(noteTypeLabel('call_summary')).toBe('Call Note');
    expect(noteTypeLabel('follow_up')).toBe('Follow-up');
    expect(noteTypeLabel('handoff')).toBe('Handoff');
    expect(noteTypeLabel('general')).toBe('Note');

    expect(noteTypeStyle('admin_instruction')).toContain('purple');
    expect(noteTypeStyle('caller_update')).toContain('teal');
  });
});
