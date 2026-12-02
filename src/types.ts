export {
  DEFAULT_BRAND_NAME,
  DEFAULT_BRAND_TAGLINE,
  DEFAULT_CONTACT_STATUSES,
  DEFAULT_DISCOVERY_QUESTIONS,
  DEFAULT_LOGO_URL,
  DEFAULT_STAGES,
} from './defaults.js';
export type { DiscoveryInputType, DiscoveryQuestion } from './defaults.js';

/** @deprecated Prefer instance settings from GET /api/config — kept as default lists. */
export {
  DEFAULT_STAGES as STAGES,
  DEFAULT_CONTACT_STATUSES as CONTACT_STATUSES,
} from './defaults.js';

export type Stage = string;
export type ContactStatus = string;

export const INTENTS = ['Hot', 'Warm', 'Cold'] as const;
export type Intent = (typeof INTENTS)[number];

export const INDUSTRIES = [
  'BFSI',
  'Healthcare',
  'Retail',
  'EdTech',
  'Telecom',
  'SaaS',
  'Logistics',
  'Research / Biotech',
  'Other',
] as const;
export type Industry = (typeof INDUSTRIES)[number];

export interface Company {
  id: string;
  companyName: string;
  stage: Stage;
  industry: Industry | '';
  location: string;
  estimatedCallVolume: number | null;
  employeeCount: number | null;
  intent: Intent | '';
  offeredPrice: number | null;
  primaryContactId: string | null;
  assignedTo: string;
  assignedToId?: string | null;
  lastContacted: string | null;
  nextFollowUp: string | null;
  notes: string;
  sourceLink: string;
  companyWebsite: string;
  linkedInCompany: string;
  /** questionId → answer string */
  discoveryAnswers: Record<string, string>;
  createdAt: string;
  hasDocument?: boolean;
  hasQuotation?: boolean;
  primaryDocumentId?: string | null;
  primaryDocumentName?: string | null;
  primaryDocumentType?: string | null;
}

export interface Contact {
  id: string;
  contactName: string;
  companyId: string | null;
  role: string;
  phone: string;
  email: string;
  linkedInProfile: string;
  contactStatus: ContactStatus;
  champion: boolean;
  lastContacted: string | null;
  nextFollowUp: string | null;
  notes: string;
  /** When the WhatsApp message was sent to this contact; null/absent means not sent yet. */
  whatsappSentAt?: string | null;
  createdAt: string;
  /** Every status this contact has held (from the activity log), including the current one. */
  statusHistory?: string[];
  /** When the contact first moved off its initial status, i.e. the first logged call. */
  firstContactedAt?: string | null;
}

export type Page =
  | 'dashboard'
  | 'pre-leads'
  | 'calls'
  | 'pipeline'
  | 'contacts'
  | 'import'
  | 'users'
  | 'activity'
  | 'settings'
  | 'handoffs'
  | 'projects';

export type PipelineView =
  | 'All Leads'
  | 'All Companies'
  | 'New Leads'
  | 'Contacted'
  | 'Follow-ups'
  | 'Qualified'
  | 'Handoff Submitted'
  | 'Converted'
  | 'Not Interested'
  | 'Discovery Calls'
  | 'Demo Scheduled'
  | 'Demo Delivered'
  | 'Commercial Proposal Shared'
  | 'POC Running'
  | 'Final Negotiation'
  | 'Closed Won'
  | 'Closed Lost';

/** Smart date-logic queue for the Contacts page — replaces the old "Today" tab group. */
export type ContactQueue =
  'all' | 'to-call-today' | 'follow-up-today' | 'overdue' | 'didnt-pick-yesterday';

export type ContactStatusMatch = 'current' | 'ever';

/**
 * Calling progress for a company, worked out from its contacts and stage (src/lib/progress.ts).
 * Each company is in exactly one bucket.
 */
export type CompanyProgress =
  | 'not_started'
  | 'didnt_pick'
  | 'connected'
  | 'follow_up'
  | 'demo_scheduled'
  | 'demo_delivered'
  | 'later';

/** `pending` = dialed contacts that should get the WhatsApp message but haven't yet. */
export type ContactWhatsAppFilter = 'any' | 'sent' | 'pending';

/** Time window applied to `contact.createdAt` / `contact.lastContacted` for Contacts filters. */
export type ContactDateRange = 'all' | 'this-week' | 'this-month' | 'last-30-days';

export type ContactSortKey =
  | 'contactName'
  | 'companyName'
  | 'contactStatus'
  | 'stage'
  | 'nextFollowUp'
  | 'lastContacted'
  | 'createdAt';

export type SortDirection = 'asc' | 'desc';

/** Composable filter state for the Contacts page (search + dropdowns, replaces the 18-tab system). */
export interface ContactFilters {
  search: string;
  queue: ContactQueue;
  statuses: string[];
  /** `current` matches today's status; `ever` also matches statuses the contact held earlier. */
  statusMatch: ContactStatusMatch;
  companyId: string | null;
  stages: string[];
  championOnly: boolean;
  whatsapp: ContactWhatsAppFilter;
  /** Filters on `contact.createdAt` (Added date). */
  dateRange: ContactDateRange;
  /** Filters on `contact.lastContacted`. Null dates are excluded when not `'all'`. */
  lastContactedRange: ContactDateRange;
}

/** Time window applied to `company.createdAt` for Sales Pipeline board + progress insights. */
export type PipelineDateRange = 'all' | 'this-week' | 'this-month' | 'last-30-days' | 'custom';

export interface PipelineFilters {
  dateRange: PipelineDateRange;
  /** Inclusive YYYY-MM-DD when dateRange === 'custom'. */
  customFrom: string | null;
  /** Inclusive YYYY-MM-DD when dateRange === 'custom'. */
  customTo: string | null;
  /** Calling-progress bucket (see src/lib/progress.ts), or 'all'. */
  progress: CompanyProgress | 'all';
  /** Only companies with at least one dialed contact still waiting for the WhatsApp message. */
  whatsappPending: boolean;
}

/** One row from the daily prospect paste (Excel / Sheets / LinkedIn export). */
export interface ProspectRow {
  company: string;
  prospectName: string;
  jobTitle: string;
  email: string;
  phone: string;
  location: string;
  employees: number | null;
  industry: string;
  sourceLink?: string;
}

export interface ImportResult {
  companiesCreated: number;
  companiesUpdated: number;
  contactsCreated: number;
  contactsSkipped: number;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role?: string;
}

export const USER_ROLES = ['founder', 'sdr', 'developer', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface CrmUser {
  id: string;
  email: string;
  name: string;
  role: UserRole | string;
  createdAt: string;
}

export function canDeleteRecords(role?: string): boolean {
  return role === 'admin' || role === 'founder';
}

export function canManageUsers(role?: string): boolean {
  return role === 'admin' || role === 'founder';
}

export function displayRole(role?: string): string {
  if (role === 'sdr') return 'Caller';
  if (role === 'founder' || role === 'admin') return 'Admin';
  if (role === 'developer') return 'Developer';
  return role ?? 'Unknown';
}

export interface Conversation {
  id: string;
  companyId: string;
  contactId: string;
  companyName: string;
  contactName: string;
  calledBy: string;
  calledByName: string;
  stageAtCall: Stage;
  calledAt: string;
  s3Url: string;
  notes: string;
}

/** Public + authenticated instance config from GET /api/config */
export interface AppConfig {
  brandName: string;
  brandTagline: string;
  logoUrl: string;
  stages: string[];
  contactStatuses: string[];
  championStatusToStage: Record<string, string | null>;
  stageAutoMoveScope: import('./defaults.js').StageAutoMoveScope;
  discoveryQuestions: import('./defaults.js').DiscoveryQuestion[];
  allowedEmailDomain: string | null;
  allowedEmailDomains: string[];
  allowAnyEmailDomain: boolean;
}

export type NoteType =
  | 'general'
  | 'admin_instruction'
  | 'caller_update'
  | 'call_summary'
  | 'follow_up'
  | 'handoff';

export interface ClientNote {
  id: string;
  companyId: string | null;
  contactId: string | null;
  contactName?: string | null;
  authorId: string;
  authorName: string;
  authorRole: string;
  noteType: NoteType;
  content: string;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** True when created by someone else after the current user's lastReadAt. */
  isUnread?: boolean;
}

export interface NotepadScopeMeta {
  unreadCount: number;
  totalCount: number;
  lastNoteAt: string | null;
  lastAuthorName: string | null;
  lastAuthorRole: string | null;
  lastPreview: string | null;
}

export interface UnreadNotepadEntry {
  scopeType: 'company' | 'contact';
  scopeId: string;
  companyId: string | null;
  companyName: string | null;
  contactId: string | null;
  contactName: string | null;
  sourceLink: string;
  stage: string;
  assignedToName: string;
  unreadCount: number;
  totalCount: number;
  lastNoteAt: string;
  lastAuthorName: string;
  lastAuthorRole: string;
  lastPreview: string;
}

export interface NotepadSummaryResponse {
  totalUnreadCount: number;
  unreadClientsCount: number;
  byCompany: Record<string, NotepadScopeMeta>;
  byContact: Record<string, NotepadScopeMeta>;
  recentUnread: UnreadNotepadEntry[];
}

export interface SourceBreakdownItem {
  source: string;
  totalLeads: number;
  contactedLeads: number;
  qualifiedLeads: number;
  convertedLeads: number;
  unreadUpdates: number;
  totalCalls: number;
}

export interface AdminClientFlowItem {
  companyId: string;
  companyName: string;
  stage: string;
  intent: string;
  industry: string;
  location: string;
  sourceLink: string;
  assignedToId: string | null;
  assignedToName: string;
  nextFollowUp: string | null;
  lastContacted: string | null;
  createdAt: string;
  updatedAt: string;
  contactCount: number;
  primaryContact: {
    id: string;
    name: string;
    phone: string;
    email: string;
    status: string;
    nextFollowUp: string | null;
  } | null;
  totalCalls: number;
  lastCall: {
    occurredAt: string;
    outcome: string;
    notes: string;
    callerName: string;
    durationSeconds: number | null;
  } | null;
  totalNotes: number;
  unreadNotes: number;
  latestNote: {
    id: string;
    content: string;
    noteType: NoteType;
    authorName: string;
    authorRole: string;
    createdAt: string;
  } | null;
  latestActivity: {
    eventType: string;
    summary: string;
    userName: string;
    createdAt: string;
  } | null;
  handoff: {
    id: string;
    title: string;
    status: string;
    submitterName: string;
    updatedAt: string;
  } | null;
}

export interface AdminClientFlowResponse {
  sources: SourceBreakdownItem[];
  stages?: string[];
  callers: Array<{
    id: string;
    name: string;
    email: string;
    leadCount: number;
    callsCount: number;
    notesCount: number;
  }>;
  clients: AdminClientFlowItem[];
}

export type PreLeadStatus =
  | 'new'
  | 'in_progress'
  | 'follow_up'
  | 'converted'
  | 'not_interested'
  | 'other';

export type PreLeadNoteKind =
  | 'note'
  | 'voice_transcript'
  | 'voice_audio'
  | 'call_attempt'
  | 'acknowledgement'
  | 'status_change';

export interface PreLeadNote {
  id: string;
  preLeadId: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  noteKind: PreLeadNoteKind;
  content: string;
  hasAudio: boolean;
  audioUrl: string | null;
  audioDurationSec: number | null;
  acknowledgedById: string | null;
  acknowledgedByName: string | null;
  acknowledgedAt: string | null;
  isUnread: boolean;
  createdAt: string;
}

export interface PreLead {
  id: string;
  phone: string;
  normalizedPhone: string;
  clientName: string;
  companyName: string;
  source: string;
  status: PreLeadStatus;
  statusReason: string;
  callCount: number;
  lastCalledAt: string | null;
  assignedToId: string | null;
  assignedToName: string | null;
  createdById: string;
  createdByName: string;
  createdByRole: string;
  acknowledgedById: string | null;
  acknowledgedByName: string | null;
  acknowledgedAt: string | null;
  needsCallerAck: boolean;
  convertedCompanyId: string | null;
  convertedCompanyName: string | null;
  convertedContactId: string | null;
  convertedByName: string | null;
  convertedAt: string | null;
  noteCount: number;
  unreadCount: number;
  latestNote: {
    id: string;
    content: string;
    noteKind: PreLeadNoteKind;
    authorName: string;
    authorRole: string;
    hasAudio: boolean;
    createdAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface PreLeadSummary {
  attentionCount: number;
  needsAckCount: number;
  unreadCount: number;
  multiCallUnconvertedCount: number;
}
