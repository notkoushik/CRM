import { api } from './api';
import type {
  AdminClientFlowResponse,
  ClientNote,
  NotepadSummaryResponse,
  NoteType,
} from '../types';

export interface NotepadTarget {
  companyId?: string | null;
  contactId?: string | null;
  title?: string;
  subtitle?: string;
}

export interface NotepadDetailResponse {
  scopeType: 'company' | 'contact';
  scopeId: string;
  company: {
    id: string;
    companyName: string;
    stage: string;
    sourceLink: string;
    nextFollowUp: string | null;
    assignedToName: string;
    legacyNotes: string;
  } | null;
  contact: {
    id: string;
    contactName: string;
    phone: string;
    email: string;
    contactStatus: string;
    nextFollowUp: string | null;
    legacyNotes: string;
  } | null;
  notes: ClientNote[];
  unreadCount: number;
  lastReadAt: string | null;
}

export const EMPTY_NOTEPAD_SUMMARY: NotepadSummaryResponse = {
  totalUnreadCount: 0,
  unreadClientsCount: 0,
  byCompany: {},
  byContact: {},
  recentUnread: [],
};

export async function fetchNotepadUnread(): Promise<NotepadSummaryResponse> {
  return api<NotepadSummaryResponse>('/api/notepad/unread');
}

export async function fetchClientNotepad(target: {
  companyId?: string | null;
  contactId?: string | null;
}): Promise<NotepadDetailResponse> {
  const q = new URLSearchParams();
  if (target.companyId) q.set('companyId', target.companyId);
  if (target.contactId) q.set('contactId', target.contactId);
  return api<NotepadDetailResponse>(`/api/notepad?${q.toString()}`);
}

export async function saveClientNote(input: {
  companyId?: string | null;
  contactId?: string | null;
  content: string;
  noteType?: NoteType;
  isPinned?: boolean;
}): Promise<{ note: ClientNote }> {
  return api<{ note: ClientNote }>('/api/notepad', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateClientNote(
  noteId: string,
  patch: { content?: string; isPinned?: boolean }
): Promise<{ note: ClientNote }> {
  return api<{ note: ClientNote }>(`/api/notepad/${encodeURIComponent(noteId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteClientNote(noteId: string): Promise<void> {
  await api(`/api/notepad/${encodeURIComponent(noteId)}`, { method: 'DELETE' });
}

export async function postMarkNotepadRead(target: {
  companyId?: string | null;
  contactId?: string | null;
}): Promise<{ ok: boolean; scopeType: 'company' | 'contact'; scopeId: string; lastReadAt: string }> {
  return api('/api/notepad/read', {
    method: 'POST',
    body: JSON.stringify(target),
  });
}

export async function fetchAdminClientFlow(params: {
  callerId?: string;
  source?: string;
  stage?: string;
  unreadOnly?: boolean;
  q?: string;
}): Promise<AdminClientFlowResponse> {
  const sp = new URLSearchParams();
  if (params.callerId && params.callerId !== 'all') sp.set('callerId', params.callerId);
  if (params.source && params.source !== 'all') sp.set('source', params.source);
  if (params.stage && params.stage !== 'all') sp.set('stage', params.stage);
  if (params.unreadOnly) sp.set('unreadOnly', 'true');
  if (params.q?.trim()) sp.set('q', params.q.trim());
  const qs = sp.toString();
  return api<AdminClientFlowResponse>(`/api/admin/client-flow${qs ? `?${qs}` : ''}`);
}

export function noteTypeLabel(type: NoteType): string {
  switch (type) {
    case 'admin_instruction':
      return 'Admin Update';
    case 'caller_update':
      return 'Caller Update';
    case 'call_summary':
      return 'Call Note';
    case 'follow_up':
      return 'Follow-up';
    case 'handoff':
      return 'Handoff';
    default:
      return 'Note';
  }
}

export function noteTypeStyle(type: NoteType): string {
  switch (type) {
    case 'admin_instruction':
      return 'bg-purple-50 text-purple-800 border-purple-200';
    case 'caller_update':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'call_summary':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'follow_up':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'handoff':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}
