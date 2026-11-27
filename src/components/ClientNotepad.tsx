import { useCallback, useEffect, useRef, useState } from 'react';
import type { CrmStore } from '../hooks/useCrmStore';
import { displayRole, type ClientNote, type NoteType } from '../types';
import {
  deleteClientNote,
  fetchClientNotepad,
  noteTypeLabel,
  noteTypeStyle,
  saveClientNote,
  updateClientNote,
  type NotepadDetailResponse,
} from '../lib/notepad';
import { sourceBadgeStyle, sourceDisplayLabel } from '../lib/sources';
import { formatRelativeTime } from '../lib/dates';
import { Modal, btnGhost, btnPrimary } from './ui';

export function NotificationDot({
  count,
  title,
  size = 'sm',
}: {
  count?: number;
  title?: string;
  size?: 'xs' | 'sm';
}) {
  const dotSize = size === 'xs' ? 'h-2 w-2' : 'h-2.5 w-2.5';
  return (
    <span
      title={title ?? (count && count > 0 ? `${count} new update${count === 1 ? '' : 's'}` : 'New update')}
      aria-label={title ?? 'Unread notification'}
      className="relative inline-flex items-center justify-center"
    >
      <span
        className={`absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75`}
      />
      <span
        className={`relative inline-flex ${dotSize} rounded-full bg-rose-500 ring-2 ring-white`}
      />
    </span>
  );
}

export function NotepadTriggerButton({
  store,
  companyId,
  contactId,
  title,
  subtitle,
  compact = false,
  className = '',
  onClickOverride,
}: {
  store: CrmStore;
  companyId?: string | null;
  contactId?: string | null;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  className?: string;
  onClickOverride?: () => void;
}) {
  const meta = store.getNotepadMeta({ companyId, contactId });
  const unread = meta?.unreadCount ?? 0;
  const total = meta?.totalCount ?? 0;
  const tooltip =
    unread > 0
      ? `${unread} unread update${unread === 1 ? '' : 's'} from ${meta?.lastAuthorName ?? 'team'} (${displayRole(meta?.lastAuthorRole ?? undefined)}): ${meta?.lastPreview ?? ''}`
      : total > 0
        ? `${total} notepad update${total === 1 ? '' : 's'} · Latest: ${meta?.lastPreview ?? ''}`
        : 'Open client notepad';

  return (
    <button
      type="button"
      data-testid="notepad-trigger"
      title={tooltip}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (onClickOverride) {
          onClickOverride();
          return;
        }
        store.openNotepad({
          companyId,
          contactId,
          title,
          subtitle,
        });
      }}
      className={`relative inline-flex items-center gap-1.5 rounded-lg border font-semibold transition cursor-pointer ${
        compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
      } ${
        unread > 0
          ? 'border-rose-200 bg-rose-50/90 text-rose-800 hover:bg-rose-100 shadow-2xs'
          : total > 0
            ? 'border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100/80'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
      } ${className}`}
    >
      <svg
        className={compact ? 'h-3.5 w-3.5 shrink-0' : 'h-3.5 w-3.5 shrink-0'}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
      </svg>
      <span>{compact ? (total > 0 ? `${total}` : 'Note') : total > 0 ? `Notepad (${total})` : 'Notepad'}</span>
      {unread > 0 ? (
        <span className="absolute -top-1 -right-1 flex items-center justify-center">
          <NotificationDot count={unread} title={tooltip} />
        </span>
      ) : null}
    </button>
  );
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function ClientNotepad({
  store,
  companyId,
  contactId,
  userRole,
  currentUserId,
  compact = false,
  autoMarkRead = true,
  onSaved,
}: {
  store: CrmStore;
  companyId?: string | null;
  contactId?: string | null;
  userRole?: string;
  currentUserId?: string;
  compact?: boolean;
  autoMarkRead?: boolean;
  onSaved?: () => void;
}) {
  const isAdmin = userRole === 'admin' || userRole === 'founder';
  const defaultType: NoteType = isAdmin ? 'admin_instruction' : 'caller_update';

  const [detail, setDetail] = useState<NotepadDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [noteType, setNoteType] = useState<NoteType>(defaultType);
  const [isPinned, setIsPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [initiallyUnreadIds, setInitiallyUnreadIds] = useState<Set<string>>(new Set());
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const markedReadRef = useRef<string>('');
  const storeRef = useRef(store);
  storeRef.current = store;

  useEffect(() => {
    setNoteType(isAdmin ? 'admin_instruction' : 'caller_update');
  }, [isAdmin]);

  const load = useCallback(async (isCancelled?: () => boolean) => {
    if (!companyId && !contactId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchClientNotepad({ companyId, contactId });
      if (isCancelled?.()) return;
      setDetail(data);
      const unreadIds = new Set(data.notes.filter((n) => n.isUnread).map((n) => n.id));
      if (unreadIds.size > 0) {
        setInitiallyUnreadIds((prev) => new Set([...prev, ...unreadIds]));
      }
      const key = `${data.scopeType}:${data.scopeId}`;
      if (autoMarkRead && data.unreadCount > 0 && markedReadRef.current !== key) {
        markedReadRef.current = key;
        void storeRef.current.markNotepadRead({ companyId: data.company?.id ?? companyId, contactId });
      }
    } catch (err) {
      if (isCancelled?.()) return;
      setError(err instanceof Error ? err.message : 'Failed to load notepad.');
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }
  }, [companyId, contactId, autoMarkRead]);

  useEffect(() => {
    let active = true;
    markedReadRef.current = '';
    setInitiallyUnreadIds(new Set());
    void load(() => !active);
    return () => {
      active = false;
    };
  }, [companyId, contactId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = async () => {
    const trimmed = content.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { note } = await saveClientNote({
        companyId: detail?.company?.id ?? companyId,
        contactId,
        content: trimmed,
        noteType,
        isPinned,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              notes: [note, ...prev.notes].sort(
                (a, b) => Number(b.isPinned) - Number(a.isPinned) || b.createdAt.localeCompare(a.createdAt)
              ),
            }
          : prev
      );
      setContent('');
      setIsPinned(false);
      void store.refreshNotepadSummary();
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save notepad update.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePin = async (note: ClientNote) => {
    try {
      const { note: updated } = await updateClientNote(note.id, { isPinned: !note.isPinned });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              notes: prev.notes
                .map((n) => (n.id === note.id ? updated : n))
                .sort(
                  (a, b) =>
                    Number(b.isPinned) - Number(a.isPinned) || b.createdAt.localeCompare(a.createdAt)
                ),
            }
          : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update pin.');
    }
  };

  const handleSaveEdit = async (noteId: string) => {
    const trimmed = editingDraft.trim();
    if (!trimmed) return;
    try {
      const { note: updated } = await updateClientNote(noteId, { content: trimmed });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              notes: prev.notes.map((n) => (n.id === noteId ? updated : n)),
            }
          : prev
      );
      setEditingNoteId(null);
      setEditingDraft('');
      void store.refreshNotepadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update note.');
    }
  };

  const handleDelete = async (noteId: string) => {
    try {
      await deleteClientNote(noteId);
      setDetail((prev) =>
        prev ? { ...prev, notes: prev.notes.filter((n) => n.id !== noteId) } : prev
      );
      void store.refreshNotepadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete note.');
    }
  };

  const notes = detail?.notes ?? [];
  const noteOptions: Array<{ value: NoteType; label: string }> = isAdmin
    ? [
        { value: 'admin_instruction', label: 'Admin Update / Instruction' },
        { value: 'follow_up', label: 'Follow-up Reminder' },
        { value: 'general', label: 'General Note' },
      ]
    : [
        { value: 'caller_update', label: 'Caller Update' },
        { value: 'call_summary', label: 'Call Summary' },
        { value: 'follow_up', label: 'Follow-up Note' },
        { value: 'general', label: 'General Note' },
      ];

  return (
    <div className="space-y-4" data-testid="client-notepad">
      {/* Client Context Header */}
      {detail?.company || detail?.contact ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-slate-900">
                {detail.company?.companyName ?? detail.contact?.contactName}
              </span>
              {detail.company?.stage ? (
                <span className="rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                  {detail.company.stage}
                </span>
              ) : null}
              {detail.company ? (
                <span
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${sourceBadgeStyle(
                    detail.company.sourceLink
                  )}`}
                >
                  Source: {sourceDisplayLabel(detail.company.sourceLink)}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {detail.company ? `Assigned Caller: ${detail.company.assignedToName}` : ''}
              {detail.contact
                ? `${detail.company ? ' · ' : ''}Contact: ${detail.contact.contactName}${
                    detail.contact.phone ? ` (${detail.contact.phone})` : ''
                  }`
                : ''}
            </p>
          </div>
          {initiallyUnreadIds.size > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700">
              <NotificationDot size="xs" />
              {initiallyUnreadIds.size} new update{initiallyUnreadIds.size === 1 ? '' : 's'} viewed
            </span>
          ) : (
            <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-500">
              Synced · Admin &amp; Caller
            </span>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}

      {/* Composer (uses div instead of form so it nests safely inside CompanyForm/ContactForm) */}
      <div className="rounded-xl border border-amber-200/90 bg-amber-50/40 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-800">
              {isAdmin ? 'Write Admin Notepad Update' : 'Write Caller Notepad Update'}
            </span>
            <select
              aria-label="Note type"
              value={noteType}
              onChange={(e) => setNoteType(e.target.value as NoteType)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:border-teal-600 focus:outline-none"
            >
              {noteOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={isPinned}
              onChange={(e) => setIsPinned(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
            />
            Pin note
          </label>
        </div>

        <textarea
          data-testid="notepad-input"
          rows={compact ? 2 : 3}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSave();
            }
          }}
          placeholder={
            isAdmin
              ? 'Leave instructions, pricing guidance, or client context for the Caller (triggers a notification dot for them)…'
              : 'Record what happened with this client, objections, next steps, or questions for Admin (triggers a notification dot for Admin)…'
          }
          className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none resize-y"
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-slate-500">
            Saving notifies the other person with a notification dot · Ctrl+Enter to save
          </span>
          <button
            type="button"
            data-testid="notepad-save"
            disabled={!content.trim() || saving}
            onClick={() => void handleSave()}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-teal-800 disabled:opacity-45 cursor-pointer"
          >
            {saving ? 'Saving…' : 'Save Update'}
          </button>
        </div>
      </div>

      {/* Notes Timeline */}
      {loading && notes.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-400">Loading client notepad…</p>
      ) : notes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-5 text-center space-y-1">
          <p className="text-xs font-semibold text-slate-600">No notepad updates yet for this client.</p>
          <p className="text-[11px] text-slate-400">
            Save the first note above so Admin and Caller stay aligned on every client touchpoint.
          </p>
          {detail?.company?.legacyNotes ? (
            <p className="mt-2 rounded-lg border border-slate-200 bg-white p-2.5 text-left text-xs text-slate-600">
              <strong className="block text-[10px] uppercase text-slate-400 mb-0.5">Initial Lead Summary</strong>
              {detail.company.legacyNotes}
            </p>
          ) : null}
        </div>
      ) : (
        <ul
          className={`space-y-2.5 ${compact ? 'max-h-56' : 'max-h-80'} overflow-y-auto pr-1 kanban-scroll`}
        >
          {notes.map((n) => {
            const isAuthorAdmin = n.authorRole === 'admin' || n.authorRole === 'founder';
            const isNew = initiallyUnreadIds.has(n.id) || Boolean(n.isUnread);
            const canEdit = isAdmin || n.authorId === currentUserId;
            return (
              <li
                key={n.id}
                className={`rounded-xl border p-3 text-xs transition ${
                  isNew
                    ? 'border-rose-200 bg-rose-50/40 shadow-2xs'
                    : n.isPinned
                      ? 'border-amber-200 bg-amber-50/30 shadow-2xs'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900">{n.authorName}</span>
                    <span
                      className={`rounded-md border px-1.5 py-0.2 text-[10px] font-bold ${
                        isAuthorAdmin
                          ? 'border-purple-200 bg-purple-50 text-purple-800'
                          : 'border-teal-200 bg-teal-50 text-teal-800'
                      }`}
                    >
                      {displayRole(n.authorRole)}
                    </span>
                    <span
                      className={`rounded-md border px-1.5 py-0.2 text-[10px] font-semibold ${noteTypeStyle(
                        n.noteType
                      )}`}
                    >
                      {noteTypeLabel(n.noteType)}
                    </span>
                    {n.contactName ? (
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.2 text-[10px] font-medium text-slate-600">
                        re: {n.contactName}
                      </span>
                    ) : null}
                    {n.isPinned ? (
                      <span className="rounded-md bg-amber-100 px-1.5 py-0.2 text-[10px] font-bold text-amber-800">
                        Pinned
                      </span>
                    ) : null}
                    {isNew ? (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.2 text-[9px] font-extrabold text-white uppercase tracking-wider">
                        New
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-slate-400">
                    <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
                      {formatRelativeTime(n.createdAt)} · {formatDateTime(n.createdAt)}
                    </time>
                  </div>
                </div>

                {editingNoteId === n.id ? (
                  <div className="mt-2 space-y-2">
                    <textarea
                      rows={2}
                      value={editingDraft}
                      onChange={(e) => setEditingDraft(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(null);
                          setEditingDraft('');
                        }}
                        className={`${btnGhost} px-2.5 py-1 text-[11px]`}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(n.id)}
                        className={`${btnPrimary} px-2.5 py-1 text-[11px]`}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-800">{n.content}</p>
                )}

                <div className="mt-2 flex items-center justify-end gap-3 text-[10px] text-slate-400">
                  <button
                    type="button"
                    onClick={() => void handleTogglePin(n)}
                    className="font-semibold hover:text-amber-700 cursor-pointer"
                  >
                    {n.isPinned ? 'Unpin' : 'Pin'}
                  </button>
                  {canEdit && editingNoteId !== n.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(n.id);
                          setEditingDraft(n.content);
                        }}
                        className="font-semibold hover:text-slate-700 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(n.id)}
                        className="font-semibold hover:text-rose-600 cursor-pointer"
                      >
                        Delete
                      </button>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ClientNotepadModal({
  store,
  userRole,
  currentUserId,
}: {
  store: CrmStore;
  userRole?: string;
  currentUserId?: string;
}) {
  const target = store.activeNotepadTarget;
  return (
    <Modal
      open={Boolean(target)}
      title={target?.title ? `Notepad · ${target.title}` : 'Client Notepad'}
      onClose={store.closeNotepad}
      wide
    >
      {target ? (
        <div className="space-y-3">
          {target.subtitle ? (
            <p className="text-xs text-slate-500">{target.subtitle}</p>
          ) : null}
          <ClientNotepad
            store={store}
            companyId={target.companyId}
            contactId={target.contactId}
            userRole={userRole}
            currentUserId={currentUserId}
          />
        </div>
      ) : null}
    </Modal>
  );
}

export function GlobalNotepadBell({
  store,
  userRole,
  onNavigateToLead,
}: {
  store: CrmStore;
  userRole?: string;
  onNavigateToLead?: (companyId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { totalUnreadCount, unreadClientsCount, recentUnread } = store.notepadSummary;
  const isAdmin = userRole === 'admin' || userRole === 'founder';

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (userRole === 'developer') return null;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        data-testid="global-notepad-bell"
        onClick={() => {
          setOpen((v) => !v);
          void store.refreshNotepadSummary();
        }}
        className={`relative inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition cursor-pointer shadow-2xs ${
          totalUnreadCount > 0
            ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
        }`}
        title={
          totalUnreadCount > 0
            ? `${totalUnreadCount} unread client notepad update${totalUnreadCount === 1 ? '' : 's'}`
            : 'Notepad updates'
        }
      >
        <svg
          className="h-3.5 w-3.5 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
        <span className="hidden sm:inline">
          {totalUnreadCount > 0
            ? `${unreadClientsCount} Client Update${unreadClientsCount === 1 ? '' : 's'}`
            : 'Notepad Updates'}
        </span>
        {totalUnreadCount > 0 ? (
          <NotificationDot count={totalUnreadCount} size="xs" />
        ) : null}
      </button>

      {open ? (
        <div className="fixed inset-x-3 top-16 z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-2.5">
            <div>
              <p className="text-xs font-extrabold text-slate-900">
                {isAdmin ? 'Updates from Callers' : 'Updates from Admin'}
              </p>
              <p className="text-[10px] text-slate-500">
                {totalUnreadCount > 0
                  ? `${totalUnreadCount} unread note${totalUnreadCount === 1 ? '' : 's'} across ${unreadClientsCount} client${unreadClientsCount === 1 ? '' : 's'}`
                  : 'All client notepads are up to date'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              ✕
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 kanban-scroll">
            {recentUnread.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-slate-400">
                No unread notepad updates right now.
              </p>
            ) : (
              recentUnread.map((item) => (
                <div
                  key={`${item.scopeType}:${item.scopeId}`}
                  className="p-3 hover:bg-slate-50/80 transition space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <NotificationDot size="xs" />
                        <p className="truncate text-xs font-bold text-slate-900">
                          {item.companyName ?? item.contactName ?? 'Client'}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        <strong className="text-slate-700">{item.lastAuthorName}</strong> (
                        {displayRole(item.lastAuthorRole)}) · {formatRelativeTime(item.lastNoteAt)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                      {item.unreadCount} new
                    </span>
                  </div>

                  {item.sourceLink ? (
                    <span
                      className={`inline-block rounded border px-1.5 py-0.2 text-[9px] font-bold ${sourceBadgeStyle(
                        item.sourceLink
                      )}`}
                    >
                      {item.sourceLink}
                    </span>
                  ) : null}

                  <p className="line-clamp-2 text-[11px] text-slate-700">{item.lastPreview}</p>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    {item.companyId && onNavigateToLead ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onNavigateToLead(item.companyId!);
                        }}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        Open Lead
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        store.openNotepad({
                          companyId: item.companyId,
                          contactId: item.contactId,
                          title: item.companyName ?? item.contactName ?? 'Client',
                        });
                      }}
                      className="rounded-md bg-teal-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-700 cursor-pointer"
                    >
                      Open Notepad →
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
