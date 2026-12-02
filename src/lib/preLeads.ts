import { api } from './api';
import type {
  PreLead,
  PreLeadNote,
  PreLeadNoteKind,
  PreLeadStatus,
  PreLeadSummary,
} from '../types';

export interface PreLeadsListResponse {
  preLeads: PreLead[];
  callers: Array<{ id: string; name: string }>;
  summary: PreLeadSummary;
}

export interface PreLeadDetailResponse {
  preLead: PreLead;
  notes: PreLeadNote[];
}

export const EMPTY_PRE_LEAD_SUMMARY: PreLeadSummary = {
  attentionCount: 0,
  needsAckCount: 0,
  unreadCount: 0,
  multiCallUnconvertedCount: 0,
};

export async function fetchPreLeadSummary(): Promise<PreLeadSummary> {
  return api<PreLeadSummary>('/api/pre-leads/summary');
}

export async function fetchPreLeads(): Promise<PreLeadsListResponse> {
  return api<PreLeadsListResponse>('/api/pre-leads');
}

export async function fetchPreLeadDetail(id: string): Promise<PreLeadDetailResponse> {
  return api<PreLeadDetailResponse>(`/api/pre-leads/${encodeURIComponent(id)}`);
}

export async function createPreLead(input: {
  phone: string;
  clientName?: string;
  companyName?: string;
  assignedTo?: string | null;
  noteContent?: string;
  noteKind?: PreLeadNoteKind;
  audioBase64?: string | null;
  audioMime?: string | null;
  audioDurationSec?: number | null;
  forceDuplicate?: boolean;
}): Promise<PreLeadDetailResponse> {
  return api<PreLeadDetailResponse>('/api/pre-leads', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function addPreLeadNote(
  id: string,
  input: {
    content?: string;
    noteKind?: PreLeadNoteKind;
    audioBase64?: string | null;
    audioMime?: string | null;
    audioDurationSec?: number | null;
    logCall?: boolean;
  }
): Promise<PreLeadDetailResponse> {
  return api<PreLeadDetailResponse>(`/api/pre-leads/${encodeURIComponent(id)}/notes`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function acknowledgePreLead(id: string): Promise<PreLeadDetailResponse> {
  return api<PreLeadDetailResponse>(`/api/pre-leads/${encodeURIComponent(id)}/acknowledge`, {
    method: 'POST',
  });
}

export async function logPreLeadCall(id: string, outcome?: string): Promise<PreLeadDetailResponse> {
  return api<PreLeadDetailResponse>(`/api/pre-leads/${encodeURIComponent(id)}/call`, {
    method: 'POST',
    body: JSON.stringify(outcome ? { outcome } : {}),
  });
}

export async function updatePreLead(
  id: string,
  patch: {
    status?: PreLeadStatus;
    statusReason?: string;
    clientName?: string;
    companyName?: string;
    phone?: string;
    assignedTo?: string | null;
  }
): Promise<PreLeadDetailResponse> {
  return api<PreLeadDetailResponse>(`/api/pre-leads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function markPreLeadRead(id: string): Promise<void> {
  await api(`/api/pre-leads/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export async function convertPreLeadToLead(
  id: string,
  input?: {
    companyName?: string;
    contactName?: string;
    intent?: 'Hot' | 'Warm' | 'Cold' | '';
    assignedTo?: string | null;
  }
): Promise<PreLeadDetailResponse & { companyId: string; contactId: string; companyName: string }> {
  return api(`/api/pre-leads/${encodeURIComponent(id)}/convert`, {
    method: 'POST',
    body: JSON.stringify(input ?? {}),
  });
}

export async function deletePreLead(id: string): Promise<void> {
  await api(`/api/pre-leads/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
