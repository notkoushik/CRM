export const CRM_SOURCE_PRESETS = [
  'Instagram Ad',
  'Facebook Ad',
  'Google Search',
  'LinkedIn',
  'Referral',
  'Cold Outreach / Import',
  'Website / Inbound',
  'WhatsApp',
  'Other',
] as const;

export type CrmSourcePreset = (typeof CRM_SOURCE_PRESETS)[number];

/**
 * Normalizes noisy or shorthand lead source strings into clean CRM source names
 * while preserving meaningful custom source labels.
 */
export function normalizeSourceLabel(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();

  if (/\b(ig|insta|instagram)\b/.test(lower)) return 'Instagram Ad';
  if (/\b(fb|facebook|meta)\b/.test(lower)) return 'Facebook Ad';
  if (/\b(google|gads|search|seo|sem)\b/.test(lower)) return 'Google Search';
  if (/\b(linkedin|inmail|li)\b/.test(lower)) return 'LinkedIn';
  if (/\b(refer|referral|word of mouth|wom)\b/.test(lower)) return 'Referral';
  if (/\b(whatsapp|wa)\b/.test(lower)) return 'WhatsApp';
  if (/\b(web|website|inbound|landing|form)\b/.test(lower)) return 'Website / Inbound';
  if (/\b(import|csv|excel|cold|outbound)\b/.test(lower)) return 'Cold Outreach / Import';
  if (lower === 'other') return 'Other';

  return trimmed;
}

export function sourceDisplayLabel(raw?: string | null): string {
  const normalized = normalizeSourceLabel(raw);
  return normalized || 'Direct / Unspecified';
}

export function sourceBadgeStyle(raw?: string | null): string {
  const label = normalizeSourceLabel(raw);
  switch (label) {
    case 'Instagram Ad':
      return 'bg-pink-50 text-pink-800 border-pink-200';
    case 'Facebook Ad':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'Google Search':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'LinkedIn':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'Referral':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'WhatsApp':
      return 'bg-green-50 text-green-800 border-green-200';
    case 'Website / Inbound':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'Cold Outreach / Import':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case '':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-violet-50 text-violet-800 border-violet-200';
  }
}
