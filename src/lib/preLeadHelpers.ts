import type { PreLeadNoteKind, PreLeadStatus } from '../types.js';

export interface ParsedWhatsAppPhone {
  /** Clean human-readable phone string to display and store. */
  displayPhone: string;
  /** Digits-only normalized phone for duplicate matching and wa.me links. */
  normalizedPhone: string;
  /** Last 10 digits (when >= 10 digits) to match +91 9876543210 vs 09876543210 vs 9876543210. */
  matchKey: string;
}

/**
 * Extracts and cleans a pasted WhatsApp number, even if copied with a `wa.me/` URL,
 * WhatsApp Web chat header timestamp (`[14:32, 12/2/2026] +91 98765 43210:`), or spaces/dashes.
 */
export function extractWhatsAppPhone(raw: string): ParsedWhatsAppPhone {
  let text = raw.trim();
  if (!text) {
    return { displayPhone: '', normalizedPhone: '', matchKey: '' };
  }

  // Strip common WhatsApp Web copy-paste timestamp prefix like "[14:32, 12/2/2026] "
  text = text.replace(/^\[[^\]]+\]\s*/g, '');

  // Extract phone from wa.me/<digits> or api.whatsapp.com/send?phone=<digits>
  const waUrlMatch = /(?:wa\.me\/|phone=)(\+?\d[\d\s-]{5,})/i.exec(text);
  if (waUrlMatch?.[1]) {
    text = waUrlMatch[1];
  }

  // Prefer an explicit +<country> <number> or long digit sequence inside pasted text
  const phoneTokenMatch = /(\+?\d[\d\s\-().]{5,}\d)/.exec(text);
  const candidate = phoneTokenMatch ? phoneTokenMatch[1] : text;

  const hasPlus = candidate.trim().startsWith('+');
  const digits = candidate.replace(/\D/g, '');
  if (!digits) {
    return { displayPhone: '', normalizedPhone: '', matchKey: '' };
  }

  const displayPhone = hasPlus ? `+${digits}` : digits;
  const matchKey = digits.length > 10 ? digits.slice(-10) : digits;

  return {
    displayPhone,
    normalizedPhone: digits,
    matchKey,
  };
}

/**
 * Builds a clean `https://wa.me/...` link from a stored phone string.
 * For bare 10-digit Indian mobile numbers (starting with 6-9), prepends `91`.
 */
export function buildWhatsAppUrl(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 6) return null;
  const waDigits = digits.length === 10 && /^[6-9]/.test(digits) ? `91${digits}` : digits;
  return `https://wa.me/${waDigits}`;
}

/**
 * Cleans up raw Web Speech API output into readable sentences so callers can read it at a glance.
 */
export function cleanSpokenTranscript(existing: string, spokenChunk: string): string {
  const raw = spokenChunk.replace(/\s+/g, ' ').trim();
  if (!raw) return existing;

  const capitalized = raw.charAt(0).toUpperCase() + raw.slice(1);
  const withEnding = /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;

  const prev = existing.trimEnd();
  if (!prev) return withEnding;

  const needsPeriod = !/[.!?:\n]$/.test(prev);
  return `${prev}${needsPeriod ? '.' : ''} ${withEnding}`;
}

export const PRE_LEAD_STATUS_META: Record<
  PreLeadStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  new: {
    label: 'New / To Call',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  in_progress: {
    label: 'Calling',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    dotClass: 'bg-teal-500',
  },
  follow_up: {
    label: 'Follow-up',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  converted: {
    label: 'Converted to Lead',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  not_interested: {
    label: 'Not Interested',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    dotClass: 'bg-rose-500',
  },
  other: {
    label: 'Other / Closed',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    dotClass: 'bg-slate-400',
  },
};

export function preLeadNoteKindLabel(kind: PreLeadNoteKind): string {
  switch (kind) {
    case 'voice_transcript':
      return 'Voice → Text';
    case 'voice_audio':
      return 'Voice Note';
    case 'call_attempt':
      return 'Call Logged';
    case 'acknowledgement':
      return 'Acknowledged';
    case 'status_change':
      return 'Status';
    default:
      return 'Note';
  }
}

export const ACTIVE_PRE_LEAD_STATUSES: PreLeadStatus[] = ['new', 'in_progress', 'follow_up'];
export const CLOSED_PRE_LEAD_STATUSES: PreLeadStatus[] = ['not_interested', 'other'];
