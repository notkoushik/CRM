import { useCallback, useEffect, useRef, useState } from 'react';
import type { CrmStore } from '../hooks/useCrmStore';
import {
  displayRole,
  type AdminClientFlowItem,
  type AdminClientFlowResponse,
} from '../types';
import { fetchAdminClientFlow, noteTypeLabel, noteTypeStyle } from '../lib/notepad';
import { sourceBadgeStyle } from '../lib/sources';
import { formatRelativeTime } from '../lib/dates';
import {
  activityDetailLines,
  eventTypeLabel,
  fetchCompanyHistory,
  type CompanyHistoryEvent,
} from '../lib/activity';
import { ClientNotepad, NotepadTriggerButton, NotificationDot } from './ClientNotepad';
import { inputClass } from './ui';

function formatCallDuration(seconds: number | null): string {
  if (seconds == null) return '';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s}s`;
  return `${m}m${s ? ` ${s}s` : ''}`;
}

export function AdminClientFlow({
  store,
  userRole,
  currentUserId,
  onOpenLead,
  compact = false,
}: {
  store: CrmStore;
  userRole?: string;
  currentUserId?: string;
  onOpenLead?: (companyId: string) => void;
  compact?: boolean;
}) {
  const [data, setData] = useState<AdminClientFlowResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [callerId, setCallerId] = useState('all');
  const [source, setSource] = useState('all');
  const [stage, setStage] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [searchApplied, setSearchApplied] = useState('');

  const [expandedCompanyId, setExpandedCompanyId] = useState<string | null>(null);
  const [historyByCompany, setHistoryByCompany] = useState<Record<string, CompanyHistoryEvent[]>>({});
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setSearchApplied(searchDraft), 200);
    return () => window.clearTimeout(id);
  }, [searchDraft]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminClientFlow({
        callerId,
        source,
        stage,
        unreadOnly,
        q: searchApplied,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load client flow.');
    } finally {
      setLoading(false);
    }
  }, [callerId, source, stage, unreadOnly, searchApplied]);

  useEffect(() => {
    void load();
  }, [load]);

  const summaryKey = `${store.notepadSummary.totalUnreadCount}:${store.notepadSummary.items
    .map((i) => `${i.companyId ?? i.contactId}:${i.totalCount}:${i.unreadCount}`)
    .join(',')}`;
  const prevSummaryKeyRef = useRef(summaryKey);
  useEffect(() => {
    if (prevSummaryKeyRef.current === summaryKey) return;
    prevSummaryKeyRef.current = summaryKey;
    void load();
  }, [summaryKey, load]);

  const toggleInspect = async (client: AdminClientFlowItem) => {
    const next = expandedCompanyId === client.companyId ? null : client.companyId;
    setExpandedCompanyId(next);
    if (next && !historyByCompany[next]) {
      setHistoryLoadingId(next);
      try {
        const res = await fetchCompanyHistory(next);
        setHistoryByCompany((prev) => ({
          ...prev,
          [next]: res.events
            .filter((e) => e.eventType !== 'company.opened' && e.eventType !== 'contact.opened')
            .slice(-15)
            .reverse(),
        }));
      } catch {
        // Non-fatal
      } finally {
        setHistoryLoadingId(null);
      }
    }
  };

  const sources = data?.sources ?? [];
  const callers = data?.callers ?? [];
  const clients = data?.clients ?? [];
  const totalUnread = clients.reduce((sum, c) => sum + c.unreadNotes, 0);
  const visibleClients = compact ? clients.slice(0, 8) : clients;

  const uniqueStages = data?.stages ?? [...new Set(clients.map((c) => c.stage))].sort();

  return (
    <section
      data-testid="admin-client-flow"
      className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
              Admin Visibility · Caller-to-Client Flow
            </span>
            {totalUnread > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-800">
                <NotificationDot size="xs" count={totalUnread} />
                {totalUnread} unread update{totalUnread === 1 ? '' : 's'}
              </span>
            ) : null}
          </div>
          <h2 className="mt-1 text-lg sm:text-xl font-extrabold text-slate-900">
            Client Journey &amp; CRM Source Breakdown
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            See what is happening with every client from each Caller, grouped cleanly by CRM lead source.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
        >
          ↻ Refresh Flow
        </button>
      </div>

      {/* CRM Sources Breakdown Strip */}
      {sources.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              CRM Lead Sources ({sources.length})
            </p>
            {source !== 'all' ? (
              <button
                type="button"
                onClick={() => setSource('all')}
                className="text-[11px] font-bold text-teal-700 hover:underline cursor-pointer"
              >
                Show all sources
              </button>
            ) : null}
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {sources.map((s) => {
              const selected = source === s.source;
              return (
                <button
                  key={s.source}
                  type="button"
                  onClick={() => setSource(selected ? 'all' : s.source)}
                  className={`relative rounded-xl border p-3 text-left transition cursor-pointer ${
                    selected
                      ? 'border-teal-600 bg-teal-50/70 ring-2 ring-teal-500/20 shadow-xs'
                      : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${sourceBadgeStyle(
                        s.source
                      )}`}
                    >
                      {s.source}
                    </span>
                    <span className="text-base font-extrabold text-slate-900">{s.totalLeads}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-600">
                    <span>{s.contactedLeads} worked</span>
                    <span>·</span>
                    <span>{s.totalCalls} calls</span>
                    <span>·</span>
                    <span className="font-semibold text-emerald-700">{s.convertedLeads} won</span>
                  </div>
                  {s.unreadUpdates > 0 ? (
                    <span className="absolute -top-1.5 -right-1.5 flex items-center gap-1 rounded-full bg-rose-600 px-1.5 py-0.5 text-[9px] font-extrabold text-white shadow-xs">
                      {s.unreadUpdates} new
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Filter Bar */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <input
          type="search"
          value={searchDraft}
          onChange={(e) => setSearchDraft(e.target.value)}
          placeholder="Search client, caller, or source…"
          className={inputClass}
        />
        <select
          aria-label="Filter by caller"
          value={callerId}
          onChange={(e) => setCallerId(e.target.value)}
          className={inputClass}
        >
          <option value="all">All Callers ({callers.length})</option>
          {callers.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} ({u.leadCount} leads · {u.callsCount} calls)
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by stage"
          value={stage}
          onChange={(e) => setStage(e.target.value)}
          className={inputClass}
        >
          <option value="all">All Stages</option>
          {uniqueStages.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setUnreadOnly((v) => !v)}
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition cursor-pointer ${
            unreadOnly
              ? 'border-rose-600 bg-rose-600 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${unreadOnly ? 'bg-white' : 'bg-rose-500'}`} />
          Unread Notepad Updates Only
        </button>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}

      {/* Client Flow List */}
      {loading ? (
        <p className="py-6 text-center text-xs text-slate-400">Loading client flow…</p>
      ) : visibleClients.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-8 text-center text-xs text-slate-500">
          No clients match the current filters.
        </p>
      ) : (
        <div className="space-y-3">
          {visibleClients.map((c) => {
            const expanded = expandedCompanyId === c.companyId;
            const history = historyByCompany[c.companyId] ?? [];
            return (
              <div
                key={c.companyId}
                className={`rounded-xl border transition ${
                  c.unreadNotes > 0
                    ? 'border-rose-200 bg-rose-50/20 shadow-2xs'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="p-4 space-y-3">
                  {/* Top Row */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {c.unreadNotes > 0 ? <NotificationDot size="xs" count={c.unreadNotes} /> : null}
                        <h3 className="text-sm font-extrabold text-slate-900">{c.companyName}</h3>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${sourceBadgeStyle(
                            c.sourceLink
                          )}`}
                        >
                          {c.sourceLink}
                        </span>
                        <span className="rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                          {c.stage}
                        </span>
                        {c.intent ? (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                            {c.intent}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-slate-500">
                        Caller: <strong className="text-slate-800">{c.assignedToName}</strong>
                        {c.primaryContact ? (
                          <>
                            {' · '}Contact: <strong className="text-slate-700">{c.primaryContact.name}</strong>
                            {c.primaryContact.phone ? ` (${c.primaryContact.phone})` : ''}
                            {c.primaryContact.status ? ` · ${c.primaryContact.status}` : ''}
                          </>
                        ) : null}
                        {c.nextFollowUp ? ` · Next Follow-up: ${c.nextFollowUp}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <NotepadTriggerButton
                        store={store}
                        companyId={c.companyId}
                        title={c.companyName}
                        subtitle={`${c.stage} · Source: ${c.sourceLink}`}
                        compact
                      />
                      <button
                        type="button"
                        onClick={() => void toggleInspect(c)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                      >
                        {expanded ? '▲ Hide Flow' : '▼ Inspect Flow'}
                      </button>
                      {onOpenLead ? (
                        <button
                          type="button"
                          onClick={() => onOpenLead(c.companyId)}
                          className="rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-700 transition cursor-pointer"
                        >
                          Open Lead →
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Clean 3-column summary: Latest Call | Latest Notepad | Latest Activity / Handoff */}
                  <div className="grid gap-2.5 md:grid-cols-3 text-xs">
                    <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Latest Call ({c.totalCalls})
                      </p>
                      {c.lastCall ? (
                        <div className="mt-1 space-y-0.5">
                          <p className="font-bold text-slate-800">
                            {c.lastCall.outcome}{' '}
                            {c.lastCall.durationSeconds != null ? (
                              <span className="font-normal text-slate-500">
                                ({formatCallDuration(c.lastCall.durationSeconds)})
                              </span>
                            ) : null}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            by {c.lastCall.callerName} · {formatRelativeTime(c.lastCall.occurredAt)}
                          </p>
                          {c.lastCall.notes ? (
                            <p className="line-clamp-2 text-[11px] text-slate-700">{c.lastCall.notes}</p>
                          ) : null}
                        </div>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-400">No calls logged yet</p>
                      )}
                    </div>

                    <div
                      className={`rounded-lg border p-2.5 ${
                        c.unreadNotes > 0
                          ? 'border-rose-200 bg-rose-50/60'
                          : 'border-slate-100 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Latest Notepad ({c.totalNotes})
                        </p>
                        {c.unreadNotes > 0 ? (
                          <span className="rounded-full bg-rose-600 px-1.5 py-0.2 text-[9px] font-extrabold text-white">
                            {c.unreadNotes} unread
                          </span>
                        ) : null}
                      </div>
                      {c.latestNote ? (
                        <div className="mt-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-bold text-slate-800">{c.latestNote.authorName}</span>
                            <span className="text-[10px] text-slate-500">
                              ({displayRole(c.latestNote.authorRole)})
                            </span>
                            <span
                              className={`rounded border px-1 py-0.2 text-[9px] font-bold ${noteTypeStyle(
                                c.latestNote.noteType
                              )}`}
                            >
                              {noteTypeLabel(c.latestNote.noteType)}
                            </span>
                          </div>
                          <p className="line-clamp-2 text-[11px] text-slate-700">{c.latestNote.content}</p>
                        </div>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-400">No notepad updates yet</p>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Latest CRM Event &amp; Handoff
                      </p>
                      {c.handoff ? (
                        <p className="mt-1 text-[11px] font-bold text-purple-800">
                          Handoff: {c.handoff.title} ({c.handoff.status.replaceAll('_', ' ')})
                        </p>
                      ) : null}
                      {c.latestActivity ? (
                        <div className="mt-1 space-y-0.5">
                          <p className="line-clamp-2 text-[11px] font-medium text-slate-700">
                            {c.latestActivity.summary}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {c.latestActivity.userName} · {formatRelativeTime(c.latestActivity.createdAt)}
                          </p>
                        </div>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-400">No activity recorded yet</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Expanded Complete Client Flow + Live Notepad */}
                {expanded ? (
                  <div className="border-t border-slate-200 bg-slate-50/60 p-4 grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                        Complete Client Chronology
                      </h4>
                      {historyLoadingId === c.companyId ? (
                        <p className="text-xs text-slate-400">Loading timeline…</p>
                      ) : history.length === 0 ? (
                        <p className="text-xs text-slate-400">No chronological events yet.</p>
                      ) : (
                        <ol className="max-h-72 space-y-2 overflow-y-auto pr-1 kanban-scroll">
                          {history.map((ev) => {
                            const lines = activityDetailLines(ev).filter((l) => l !== ev.summary);
                            return (
                              <li
                                key={ev.id}
                                className="rounded-lg border border-slate-100 bg-slate-50/60 p-2.5 text-[11px]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-slate-900">
                                    {eventTypeLabel(ev.eventType)}
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    {ev.userName} · {formatRelativeTime(ev.createdAt)}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-slate-700">{ev.summary}</p>
                                {lines.length > 0 ? (
                                  <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                                    {lines.map((l) => (
                                      <p key={l}>{l}</p>
                                    ))}
                                  </div>
                                ) : null}
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </div>

                    <div className="rounded-xl border border-amber-200/80 bg-white p-4">
                      <ClientNotepad
                        store={store}
                        companyId={c.companyId}
                        userRole={userRole}
                        currentUserId={currentUserId}
                        compact
                        onSaved={() => void load()}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
          {compact && clients.length > visibleClients.length ? (
            <p className="text-center text-xs text-slate-500">
              Showing {visibleClients.length} of {clients.length} clients. Open{' '}
              <strong className="text-slate-700">Caller Activity</strong> for the complete list.
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
