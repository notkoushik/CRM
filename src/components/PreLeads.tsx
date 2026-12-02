import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CrmStore } from '../hooks/useCrmStore';
import { ApiError } from '../lib/api';
import { formatRelativeTime } from '../lib/dates';
import {
  ACTIVE_PRE_LEAD_STATUSES,
  buildWhatsAppUrl,
  CLOSED_PRE_LEAD_STATUSES,
  extractWhatsAppPhone,
  PRE_LEAD_STATUS_META,
  preLeadNoteKindLabel,
} from '../lib/preLeadHelpers';
import {
  acknowledgePreLead,
  addPreLeadNote,
  convertPreLeadToLead,
  createPreLead,
  deletePreLead,
  fetchPreLeadDetail,
  fetchPreLeads,
  logPreLeadCall,
  markPreLeadRead,
  updatePreLead,
} from '../lib/preLeads';
import {
  displayRole,
  type Page,
  type PreLead,
  type PreLeadNote,
  type PreLeadStatus,
} from '../types';
import { VoiceNoteInput, type VoiceAudioAttachment } from './VoiceNoteInput';
import { btnDestructive, btnGhost, btnPrimary, btnSecondary, inputClass } from './ui';

type FilterTab = 'active' | 'multi_call' | 'converted' | 'closed';

const QUICK_REPLY_CHIPS = [
  {
    label: "Didn't pick up",
    text: "Called client on WhatsApp number — didn't pick up.",
    logCall: true,
  },
  {
    label: 'Call back later',
    text: 'Spoke briefly — client asked to call back later.',
    logCall: true,
  },
  {
    label: 'Interested → Ready',
    text: 'Client is interested and ready to convert into a Lead.',
    logCall: false,
  },
];

const OTHER_REASON_PRESETS = [
  'No response after multiple calls',
  'Wrong number',
  'Invalid / Spam',
  'Not our service',
];

function formatFullTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function PreLeads({
  store,
  userRole,
  currentUserId: _currentUserId,
  onNavigate,
}: {
  store: CrmStore;
  userRole?: string;
  currentUserId?: string;
  onNavigate: (page: Page, companyId?: string | null) => void;
}) {
  const isAdmin = userRole === 'admin' || userRole === 'founder';

  const [preLeads, setPreLeads] = useState<PreLead[]>([]);
  const [callers, setCallers] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Quick-add form state
  const [newPhoneRaw, setNewPhoneRaw] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newAssignedTo, setNewAssignedTo] = useState('');
  const [newNoteText, setNewNoteText] = useState('');
  const [newNoteUsedVoice, setNewNoteUsedVoice] = useState(false);
  const [newAudio, setNewAudio] = useState<VoiceAudioAttachment | null>(null);
  const [adding, setAdding] = useState(false);
  const [duplicateConflict, setDuplicateConflict] = useState<PreLead | null>(null);
  const [showAddOptional, setShowAddOptional] = useState(false);

  // List filters & selection
  const [tab, setTab] = useState<FilterTab>('active');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Selected detail + thread
  const [selectedNotes, setSelectedNotes] = useState<PreLeadNote[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Reply box state
  const [replyText, setReplyText] = useState('');
  const [replyUsedVoice, setReplyUsedVoice] = useState(false);
  const [replyAudio, setReplyAudio] = useState<VoiceAudioAttachment | null>(null);
  const [sendingReply, setSendingReply] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Inline Convert to Lead confirm panel
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertContactName, setConvertContactName] = useState('');
  const [convertCompanyName, setConvertCompanyName] = useState('');
  const [convertIntent, setConvertIntent] = useState<'Hot' | 'Warm' | 'Cold' | ''>('Warm');

  // Inline "Other" reason picker
  const [otherPickerOpen, setOtherPickerOpen] = useState(false);
  const [otherReason, setOtherReason] = useState('');

  const parsedNewPhone = useMemo(() => extractWhatsAppPhone(newPhoneRaw), [newPhoneRaw]);
  const { refreshPreLeadSummary } = store;

  const loadList = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchPreLeads();
        setPreLeads(res.preLeads);
        setCallers(res.callers);
        setError(null);
        void refreshPreLeadSummary();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load pre-leads.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [refreshPreLeadSummary]
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const syncUpdatedItem = useCallback(
    (updated: PreLead, notes?: PreLeadNote[]) => {
      setPreLeads((prev) => {
        const exists = prev.some((p) => p.id === updated.id);
        const next = exists
          ? prev.map((p) => (p.id === updated.id ? updated : p))
          : [updated, ...prev];
        return next;
      });
      if (notes) setSelectedNotes(notes);
      void refreshPreLeadSummary();
    },
    [refreshPreLeadSummary]
  );

  const selectPreLead = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setConvertOpen(false);
      setOtherPickerOpen(false);
      setLoadingDetail(true);
      try {
        const detail = await fetchPreLeadDetail(id);
        setSelectedNotes(detail.notes);
        if (detail.preLead.unreadCount > 0) {
          await markPreLeadRead(id);
          setPreLeads((prev) => prev.map((p) => (p.id === id ? { ...p, unreadCount: 0 } : p)));
          void refreshPreLeadSummary();
        } else {
          setPreLeads((prev) => prev.map((p) => (p.id === id ? detail.preLead : p)));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to open pre-lead.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [refreshPreLeadSummary]
  );

  const counts = useMemo(() => {
    const active = preLeads.filter((p) => ACTIVE_PRE_LEAD_STATUSES.includes(p.status));
    const multiCall = active.filter((p) => p.callCount >= 2);
    const converted = preLeads.filter((p) => p.status === 'converted');
    const closed = preLeads.filter((p) => CLOSED_PRE_LEAD_STATUSES.includes(p.status));
    return {
      active: active.length,
      multiCall: multiCall.length,
      converted: converted.length,
      closed: closed.length,
      needsAck: active.filter((p) => p.needsCallerAck).length,
    };
  }, [preLeads]);

  const filteredList = useMemo(() => {
    let base = preLeads;
    if (tab === 'active') {
      base = base.filter((p) => ACTIVE_PRE_LEAD_STATUSES.includes(p.status));
    } else if (tab === 'multi_call') {
      base = base.filter((p) => ACTIVE_PRE_LEAD_STATUSES.includes(p.status) && p.callCount >= 2);
    } else if (tab === 'converted') {
      base = base.filter((p) => p.status === 'converted');
    } else {
      base = base.filter((p) => CLOSED_PRE_LEAD_STATUSES.includes(p.status));
    }

    const q = search.trim().toLowerCase();
    if (!q) return base;
    const digitsQ = q.replace(/\D/g, '');
    return base.filter(
      (p) =>
        p.phone.toLowerCase().includes(q) ||
        (digitsQ && p.normalizedPhone.includes(digitsQ)) ||
        p.clientName.toLowerCase().includes(q) ||
        p.companyName.toLowerCase().includes(q) ||
        (p.latestNote?.content ?? '').toLowerCase().includes(q)
    );
  }, [preLeads, tab, search]);

  const selectedPreLead = useMemo(
    () => preLeads.find((p) => p.id === selectedId) ?? filteredList[0] ?? null,
    [preLeads, selectedId, filteredList]
  );

  // Load detail automatically when filtered selection changes to a new item
  useEffect(() => {
    if (selectedPreLead && selectedPreLead.id !== selectedId) {
      void selectPreLead(selectedPreLead.id);
    }
  }, [selectedPreLead, selectedId, selectPreLead]);

  const handleCreatePreLead = async (forceDuplicate = false) => {
    if (parsedNewPhone.normalizedPhone.length < 6) {
      setError('Paste a valid WhatsApp phone number first.');
      return;
    }
    setAdding(true);
    setError(null);
    setDuplicateConflict(null);
    try {
      const res = await createPreLead({
        phone: newPhoneRaw,
        clientName: newClientName.trim(),
        assignedTo: isAdmin && newAssignedTo ? newAssignedTo : null,
        noteContent: newNoteText.trim(),
        noteKind:
          newAudio && !newNoteText.trim()
            ? 'voice_audio'
            : newNoteUsedVoice
              ? 'voice_transcript'
              : 'note',
        audioBase64: newAudio?.audioBase64 ?? null,
        audioMime: newAudio?.audioMime ?? null,
        audioDurationSec: newAudio?.audioDurationSec ?? null,
        forceDuplicate,
      });

      if (newAudio?.previewUrl) URL.revokeObjectURL(newAudio.previewUrl);
      setNewPhoneRaw('');
      setNewClientName('');
      setNewNoteText('');
      setNewNoteUsedVoice(false);
      setNewAudio(null);
      setTab('active');
      syncUpdatedItem(res.preLead, res.notes);
      setSelectedId(res.preLead.id);
      setBanner(`Added ${res.preLead.phone} to Pre-Leads.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Re-fetch list or find existing matching phone
        const listRes = await fetchPreLeads().catch(() => null);
        if (listRes) {
          setPreLeads(listRes.preLeads);
          const match = listRes.preLeads.find(
            (p) =>
              ACTIVE_PRE_LEAD_STATUSES.includes(p.status) &&
              (p.normalizedPhone === parsedNewPhone.normalizedPhone ||
                p.normalizedPhone.endsWith(parsedNewPhone.matchKey))
          );
          if (match) setDuplicateConflict(match);
        }
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to add pre-lead.');
      }
    } finally {
      setAdding(false);
    }
  };

  const handleAcknowledge = async () => {
    if (!selectedPreLead || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await acknowledgePreLead(selectedPreLead.id);
      syncUpdatedItem(res.preLead, res.notes);
      setBanner(`Acknowledged ${res.preLead.phone}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not acknowledge.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuickCall = async (outcome?: string) => {
    if (!selectedPreLead || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await logPreLeadCall(selectedPreLead.id, outcome);
      syncUpdatedItem(res.preLead, res.notes);
      setBanner(`Call #${res.preLead.callCount} logged on ${res.preLead.phone}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not log call.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendReply = async (logCallToo = false) => {
    if (!selectedPreLead || sendingReply) return;
    if (!replyText.trim() && !replyAudio) {
      setError('Speak, record a voice clip, or type a note first.');
      return;
    }
    setSendingReply(true);
    setError(null);
    try {
      const res = await addPreLeadNote(selectedPreLead.id, {
        content: replyText.trim(),
        noteKind: logCallToo
          ? 'call_attempt'
          : replyAudio && !replyText.trim()
            ? 'voice_audio'
            : replyUsedVoice
              ? 'voice_transcript'
              : 'note',
        audioBase64: replyAudio?.audioBase64 ?? null,
        audioMime: replyAudio?.audioMime ?? null,
        audioDurationSec: replyAudio?.audioDurationSec ?? null,
        logCall: logCallToo,
      });
      if (replyAudio?.previewUrl) URL.revokeObjectURL(replyAudio.previewUrl);
      setReplyText('');
      setReplyUsedVoice(false);
      setReplyAudio(null);
      syncUpdatedItem(res.preLead, res.notes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleChangeStatus = async (status: PreLeadStatus, reason?: string) => {
    if (!selectedPreLead || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await updatePreLead(selectedPreLead.id, {
        status,
        ...(reason !== undefined ? { statusReason: reason } : {}),
      });
      setOtherPickerOpen(false);
      setOtherReason('');
      syncUpdatedItem(res.preLead, res.notes);
      setBanner(`Updated ${res.preLead.phone} → ${PRE_LEAD_STATUS_META[status].label}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update status.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignCaller = async (assignedTo: string) => {
    if (!selectedPreLead || !isAdmin) return;
    try {
      const res = await updatePreLead(selectedPreLead.id, {
        assignedTo: assignedTo || null,
      });
      syncUpdatedItem(res.preLead, res.notes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reassign caller.');
    }
  };

  const handleConvert = async () => {
    if (!selectedPreLead || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await convertPreLeadToLead(selectedPreLead.id, {
        contactName: convertContactName.trim() || undefined,
        companyName: convertCompanyName.trim() || undefined,
        intent: convertIntent,
      });
      setConvertOpen(false);
      syncUpdatedItem(res.preLead, res.notes);
      await store.refresh();
      setBanner(
        `Converted to Lead "${res.companyName}"! All notes were copied to the Lead Notepad.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to convert to lead.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedPreLead || !isAdmin || actionBusy) return;
    if (!window.confirm(`Delete pre-lead ${selectedPreLead.phone}?`)) return;
    setActionBusy(true);
    try {
      await deletePreLead(selectedPreLead.id);
      setPreLeads((prev) => prev.filter((p) => p.id !== selectedPreLead.id));
      setSelectedId(null);
      setSelectedNotes([]);
      void store.refreshPreLeadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const copyPhone = async (id: string, phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const openConvertPanel = () => {
    if (!selectedPreLead) return;
    setConvertContactName(selectedPreLead.clientName || '');
    setConvertCompanyName(
      selectedPreLead.companyName ||
        (selectedPreLead.clientName
          ? `${selectedPreLead.clientName} (${selectedPreLead.phone})`
          : `WhatsApp Lead ${selectedPreLead.phone}`)
    );
    setConvertOpen((v) => !v);
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
            Step 0 · Before Lead Creation
          </p>
          <h1 className="mt-0.5 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Pre-Leads &amp; WhatsApp Voice Queue
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Paste a WhatsApp number, speak your note into clear words (or record a voice clip), and
            collaborate in real time before converting into a Lead.
          </p>
        </div>

        <button type="button" onClick={() => void loadList(true)} className={btnGhost}>
          ↻ Refresh
        </button>
      </div>

      {/* Banners */}
      {banner ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-900">
          <span>✓ {banner}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-800"
        >
          <span>{error}</span>
          <div className="flex items-center gap-2">
            {duplicateConflict ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setDuplicateConflict(null);
                    setTab('active');
                    void selectPreLead(duplicateConflict.id);
                  }}
                  className="rounded-lg bg-white border border-rose-300 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100 cursor-pointer"
                >
                  Open Existing ({duplicateConflict.phone})
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreatePreLead(true)}
                  className="rounded-lg bg-rose-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-rose-800 cursor-pointer"
                >
                  Add Anyway
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setDuplicateConflict(null);
              }}
              className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      ) : null}

      {/* Super-Simple Quick Add Card */}
      <section className="rounded-2xl border border-teal-200/80 bg-gradient-to-br from-white to-teal-50/30 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-600 text-xs font-bold text-white">
              +
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Quick Add WhatsApp Number &amp; Voice Note
              </h2>
              <p className="text-[11px] text-slate-500">
                Just paste the WhatsApp number and speak — we&apos;ll turn your voice into clean
                notes for the caller.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddOptional((v) => !v)}
            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            {showAddOptional ? 'Hide optional fields' : '+ Name / Assign caller (optional)'}
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          {/* WhatsApp Phone Input */}
          <div
            className={showAddOptional ? 'md:col-span-4 space-y-1.5' : 'md:col-span-4 space-y-1.5'}
          >
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                1. Paste WhatsApp Number *
              </span>
              <input
                type="text"
                data-testid="pre-lead-phone-input"
                value={newPhoneRaw}
                onChange={(e) => {
                  setNewPhoneRaw(e.target.value);
                  if (duplicateConflict) setDuplicateConflict(null);
                }}
                placeholder="Paste +91 98765 43210 or wa.me/..."
                className={`${inputClass} mt-1 font-semibold`}
              />
            </label>
            {parsedNewPhone.displayPhone ? (
              <p className="text-[11px] font-semibold text-teal-700">
                ✓ Clean number: {parsedNewPhone.displayPhone}
              </p>
            ) : null}

            {showAddOptional ? (
              <div className="space-y-2 pt-1">
                <input
                  type="text"
                  value={newClientName}
                  onChange={(e) => setNewClientName(e.target.value)}
                  placeholder="Client name (optional)"
                  className={inputClass}
                />
                {isAdmin && callers.length > 0 ? (
                  <select
                    aria-label="Assign to caller"
                    value={newAssignedTo}
                    onChange={(e) => setNewAssignedTo(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Any Caller (Team Queue)</option>
                    {callers.map((c) => (
                      <option key={c.id} value={c.id}>
                        Assign to: {c.name}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Voice Note / Speech-to-Text */}
          <div className="md:col-span-8 space-y-2">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              2. Speak Note (Voice → Words) or Record Voice Clip
            </span>
            <VoiceNoteInput
              value={newNoteText}
              onChange={setNewNoteText}
              audio={newAudio}
              onAudioChange={setNewAudio}
              onVoiceTranscriptUsed={() => setNewNoteUsedVoice(true)}
              onSubmitShortcut={() => void handleCreatePreLead(false)}
              rows={2}
              compact
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                Tip: Click &ldquo;Speak (Voice → Words)&rdquo; and talk naturally — no typing
                needed.
              </span>
              <button
                type="button"
                data-testid="pre-lead-add-btn"
                disabled={adding || parsedNewPhone.normalizedPhone.length < 6}
                onClick={() => void handleCreatePreLead(false)}
                className={`${btnPrimary} px-5`}
              >
                {adding ? 'Adding…' : '+ Add to Pre-Leads'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Filter Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                id: 'active',
                label: `Active (${counts.active})`,
                badge: counts.needsAck > 0 ? `${counts.needsAck} new` : null,
                tone: 'bg-teal-600 text-white',
              },
              {
                id: 'multi_call',
                label: `Multiple Calls 2+ (${counts.multiCall})`,
                badge: null,
                tone: 'bg-amber-600 text-white',
              },
              {
                id: 'converted',
                label: `Converted (${counts.converted})`,
                badge: null,
                tone: 'bg-emerald-600 text-white',
              },
              {
                id: 'closed',
                label: `Not Interested / Other (${counts.closed})`,
                badge: null,
                tone: 'bg-slate-700 text-white',
              },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  active
                    ? `${t.tone} border-transparent shadow-xs`
                    : t.id === 'multi_call' && counts.multiCall > 0
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{t.label}</span>
                {t.badge ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${active ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-700'}`}
                  >
                    {t.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search number, name, or note…"
          className={`${inputClass} w-full sm:w-64`}
        />
      </div>

      {/* Master-Detail Split Workspace */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading Pre-Leads…
        </div>
      ) : filteredList.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-2">
          <p className="text-base font-bold text-slate-800">
            {tab === 'active'
              ? 'No active Pre-Leads right now'
              : tab === 'multi_call'
                ? 'No numbers with 2+ unconverted calls'
                : tab === 'converted'
                  ? 'No converted Pre-Leads yet'
                  : 'No closed / Not Interested numbers'}
          </p>
          <p className="text-sm text-slate-500">
            Paste a WhatsApp number in the box above and tap &ldquo;Speak&rdquo; to add the first
            one.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12 items-start">
          {/* Left Queue List */}
          <div className="lg:col-span-5 space-y-2 max-h-[70vh] overflow-y-auto pr-0.5 kanban-scroll">
            {filteredList.map((item) => {
              const selected = selectedPreLead?.id === item.id;
              const statusMeta = PRE_LEAD_STATUS_META[item.status];
              const isMultiUnconverted =
                ACTIVE_PRE_LEAD_STATUSES.includes(item.status) && item.callCount >= 2;

              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`pre-lead-card-${item.id}`}
                  onClick={() => void selectPreLead(item.id)}
                  className={`w-full rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                    selected
                      ? 'border-teal-600 bg-teal-50/60 ring-2 ring-teal-500/20 shadow-xs'
                      : item.needsCallerAck
                        ? 'border-amber-300 bg-amber-50/40 hover:border-amber-400 hover:bg-amber-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-extrabold text-sm text-slate-900 tracking-tight">
                          {item.phone}
                        </span>
                        {item.unreadCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                            {item.unreadCount} new
                          </span>
                        ) : null}
                      </div>
                      {item.clientName ? (
                        <p className="mt-0.5 text-xs font-semibold text-slate-700 truncate">
                          {item.clientName}
                          {item.companyName ? ` · ${item.companyName}` : ''}
                        </p>
                      ) : null}
                    </div>

                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  {/* Quick Status / Ack / Calls Row */}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {item.needsCallerAck && ACTIVE_PRE_LEAD_STATUSES.includes(item.status) ? (
                      <span className="rounded-md bg-rose-100 border border-rose-200 px-1.5 py-0.5 font-bold text-rose-800">
                        Needs Caller Ack
                      </span>
                    ) : item.acknowledgedByName ? (
                      <span className="rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 font-semibold text-emerald-800">
                        ✓ Ack: {item.acknowledgedByName}
                      </span>
                    ) : null}

                    <span
                      className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                        isMultiUnconverted
                          ? 'border-amber-300 bg-amber-100 text-amber-900 font-bold'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      📞 {item.callCount} call{item.callCount === 1 ? '' : 's'}
                    </span>

                    {item.assignedToName ? (
                      <span className="text-slate-500 truncate">→ {item.assignedToName}</span>
                    ) : (
                      <span className="text-slate-400">Open queue</span>
                    )}

                    <span className="ml-auto text-[10px] text-slate-400">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                  </div>

                  {/* Latest Note Preview */}
                  {item.latestNote ? (
                    <p className="mt-2 truncate rounded-lg bg-slate-100/80 px-2.5 py-1.5 text-xs text-slate-700">
                      <span className="font-bold text-slate-900">
                        {item.latestNote.authorName}:{' '}
                      </span>
                      {item.latestNote.hasAudio && !item.latestNote.content
                        ? '🎙️ Voice Note'
                        : item.latestNote.content}
                    </p>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Right Detail & Parallel Communication Panel */}
          {selectedPreLead ? (
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
              {/* Detail Header */}
              <div className="border-b border-slate-200 bg-slate-50/80 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
                        {selectedPreLead.phone}
                      </h2>
                      <button
                        type="button"
                        onClick={() => void copyPhone(selectedPreLead.id, selectedPreLead.phone)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        {copiedId === selectedPreLead.id ? '✓ Copied' : 'Copy'}
                      </button>
                      {buildWhatsAppUrl(selectedPreLead.phone) ? (
                        <a
                          href={buildWhatsAppUrl(selectedPreLead.phone)!}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                        >
                          WhatsApp ↗
                        </a>
                      ) : null}
                      <a
                        href={`tel:${selectedPreLead.phone}`}
                        className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800 hover:bg-sky-100"
                      >
                        Call ↗
                      </a>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {selectedPreLead.clientName ? (
                        <strong className="text-slate-700">{selectedPreLead.clientName} · </strong>
                      ) : null}
                      Added by {selectedPreLead.createdByName} (
                      {displayRole(selectedPreLead.createdByRole)}){' '}
                      {formatRelativeTime(selectedPreLead.createdAt)} ·{' '}
                      <strong>{selectedPreLead.callCount}</strong> call
                      {selectedPreLead.callCount === 1 ? '' : 's'} logged
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAdmin && callers.length > 0 && selectedPreLead.status !== 'converted' ? (
                      <select
                        aria-label="Reassign caller"
                        value={selectedPreLead.assignedToId ?? ''}
                        onChange={(e) => void handleAssignCaller(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                      >
                        <option value="">Any Caller</option>
                        {callers.map((c) => (
                          <option key={c.id} value={c.id}>
                            Caller: {c.name}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <span
                      className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                        PRE_LEAD_STATUS_META[selectedPreLead.status].badgeClass
                      }`}
                    >
                      {PRE_LEAD_STATUS_META[selectedPreLead.status].label}
                    </span>
                  </div>
                </div>

                {/* Acknowledge + 1-Click Action Strip */}
                {selectedPreLead.status === 'converted' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5">
                    <span className="text-xs font-bold text-emerald-900">
                      ✓ Converted to Lead
                      {selectedPreLead.convertedCompanyName
                        ? `: ${selectedPreLead.convertedCompanyName}`
                        : ''}
                    </span>
                    {selectedPreLead.convertedCompanyId ? (
                      <button
                        type="button"
                        onClick={() => onNavigate('pipeline', selectedPreLead.convertedCompanyId)}
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer"
                      >
                        Open in Leads →
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {/* Prominent Caller Acknowledge Banner */}
                    {selectedPreLead.needsCallerAck ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5">
                        <div>
                          <p className="text-xs font-extrabold text-amber-950">
                            Waiting for Caller Acknowledgement
                          </p>
                          <p className="text-[11px] text-amber-800">
                            Read the note below and tap Acknowledge so Admin knows you picked it up.
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="acknowledge-pre-lead-btn"
                          disabled={actionBusy}
                          onClick={() => void handleAcknowledge()}
                          className="rounded-xl bg-teal-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-teal-700 cursor-pointer disabled:opacity-50"
                        >
                          ✓ Acknowledge Note
                        </button>
                      </div>
                    ) : selectedPreLead.acknowledgedByName ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[11px] font-bold text-emerald-700">
                          ✓
                        </span>
                        <span>
                          Acknowledged by <strong>{selectedPreLead.acknowledgedByName}</strong>{' '}
                          {selectedPreLead.acknowledgedAt
                            ? formatRelativeTime(selectedPreLead.acknowledgedAt)
                            : ''}
                        </span>
                      </div>
                    ) : null}

                    {/* Multi-Call Admin Quick-Triage Alert */}
                    {ACTIVE_PRE_LEAD_STATUSES.includes(selectedPreLead.status) &&
                    selectedPreLead.callCount >= 2 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5">
                        <p className="text-xs font-bold text-rose-900">
                          📞 {selectedPreLead.callCount} calls happened and still not converted to a
                          Lead.
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              void handleChangeStatus(
                                'not_interested',
                                `Not interested after ${selectedPreLead.callCount} calls`
                              )
                            }
                            className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700 cursor-pointer"
                          >
                            Move to Not Interested
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => setOtherPickerOpen((v) => !v)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            Move to Other…
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* 1-Click Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2">
                      {ACTIVE_PRE_LEAD_STATUSES.includes(selectedPreLead.status) ? (
                        <>
                          <button
                            type="button"
                            data-testid="log-pre-lead-call-btn"
                            disabled={actionBusy}
                            onClick={() => void handleQuickCall()}
                            className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-900 hover:bg-sky-100 cursor-pointer disabled:opacity-50"
                          >
                            📞 +1 Call Logged
                          </button>

                          <button
                            type="button"
                            data-testid="convert-pre-lead-btn"
                            disabled={actionBusy}
                            onClick={openConvertPanel}
                            className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                          >
                            🚀 Convert to Lead
                          </button>

                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleChangeStatus('follow_up')}
                            className={`rounded-xl border px-3 py-1.5 text-xs font-bold cursor-pointer ${
                              selectedPreLead.status === 'follow_up'
                                ? 'border-amber-400 bg-amber-100 text-amber-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            Follow-up
                          </button>

                          <button
                            type="button"
                            data-testid="mark-not-interested-btn"
                            disabled={actionBusy}
                            onClick={() => void handleChangeStatus('not_interested')}
                            className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                          >
                            Not Interested
                          </button>

                          <button
                            type="button"
                            data-testid="mark-other-btn"
                            disabled={actionBusy}
                            onClick={() => setOtherPickerOpen((v) => !v)}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            Other ▾
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleChangeStatus('in_progress', 'Reopened')}
                          className={btnSecondary}
                        >
                          ↺ Reopen Pre-Lead
                        </button>
                      )}

                      {isAdmin ? (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleDelete()}
                          className="ml-auto text-xs font-semibold text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Delete Pre-Lead"
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>

                    {/* Inline "Other" Reason Picker */}
                    {otherPickerOpen ? (
                      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                        <p className="text-xs font-bold text-slate-700">
                          Move to &ldquo;Other / Closed&rdquo; — pick a quick reason (optional):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {OTHER_REASON_PRESETS.map((reason) => (
                            <button
                              key={reason}
                              type="button"
                              onClick={() => void handleChangeStatus('other', reason)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              {reason}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={otherReason}
                            onChange={(e) => setOtherReason(e.target.value)}
                            placeholder="Or type custom reason…"
                            className={inputClass}
                          />
                          <button
                            type="button"
                            onClick={() => void handleChangeStatus('other', otherReason)}
                            className={btnDestructive}
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Inline 1-Step Convert to Lead Panel */}
                    {convertOpen ? (
                      <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-extrabold text-emerald-950">
                            Convert {selectedPreLead.phone} to a Lead (All notes will transfer
                            automatically)
                          </p>
                          <button
                            type="button"
                            onClick={() => setConvertOpen(false)}
                            className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            value={convertContactName}
                            onChange={(e) => setConvertContactName(e.target.value)}
                            placeholder="Client Name (optional)"
                            className={inputClass}
                          />
                          <input
                            type="text"
                            value={convertCompanyName}
                            onChange={(e) => setConvertCompanyName(e.target.value)}
                            placeholder="Lead / Company Name"
                            className={inputClass}
                          />
                          <select
                            aria-label="Lead intent"
                            value={convertIntent}
                            onChange={(e) =>
                              setConvertIntent(e.target.value as 'Hot' | 'Warm' | 'Cold' | '')
                            }
                            className={inputClass}
                          >
                            <option value="Hot">Hot Intent</option>
                            <option value="Warm">Warm Intent</option>
                            <option value="Cold">Cold Intent</option>
                            <option value="">No Intent</option>
                          </select>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            data-testid="confirm-convert-pre-lead-btn"
                            disabled={actionBusy}
                            onClick={() => void handleConvert()}
                            className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                          >
                            {actionBusy ? 'Converting…' : 'Confirm & Create Lead →'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Conversation / Notes Thread */}
              <div className="p-4 sm:p-5 space-y-3 max-h-[42vh] overflow-y-auto kanban-scroll bg-slate-50/40">
                {loadingDetail ? (
                  <p className="text-xs text-slate-400">Loading notes…</p>
                ) : selectedNotes.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No notes yet. Use &ldquo;Speak&rdquo; below to add the first update.
                  </p>
                ) : (
                  selectedNotes.map((note) => {
                    const isMilestone =
                      note.noteKind === 'acknowledgement' ||
                      note.noteKind === 'status_change' ||
                      (note.noteKind === 'call_attempt' &&
                        !note.hasAudio &&
                        note.content.startsWith('Call attempt #'));

                    if (isMilestone) {
                      return (
                        <div
                          key={note.id}
                          className="flex items-center gap-2 text-[11px] text-slate-500 py-0.5"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                          <span className="font-medium text-slate-600">{note.content}</span>
                          <span className="text-slate-400">
                            · {formatRelativeTime(note.createdAt)}
                          </span>
                        </div>
                      );
                    }

                    const authorIsAdmin =
                      note.authorRole === 'admin' || note.authorRole === 'founder';

                    return (
                      <div
                        key={note.id}
                        className={`rounded-xl border bg-white p-3.5 shadow-2xs border-l-4 ${
                          authorIsAdmin
                            ? 'border-slate-200 border-l-purple-500'
                            : 'border-slate-200 border-l-teal-500'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-extrabold text-slate-900">{note.authorName}</span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                authorIsAdmin
                                  ? 'bg-purple-50 text-purple-800'
                                  : 'bg-teal-50 text-teal-800'
                              }`}
                            >
                              {displayRole(note.authorRole)}
                            </span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {preLeadNoteKindLabel(note.noteKind)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-400">
                            {note.acknowledgedByName ? (
                              <span className="font-semibold text-emerald-700">
                                ✓ Seen by {note.acknowledgedByName}
                              </span>
                            ) : null}
                            <span title={formatFullTime(note.createdAt)}>
                              {formatRelativeTime(note.createdAt)}
                            </span>
                          </div>
                        </div>

                        {note.content ? (
                          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                            {note.content}
                          </p>
                        ) : null}

                        {note.hasAudio && note.audioUrl ? (
                          <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-200">
                            <span className="text-[11px] font-bold text-slate-600">🎙️ Voice</span>
                            <audio controls src={note.audioUrl} className="h-8 flex-1" />
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Parallel Reply Box (Voice-to-Words + Audio + Quick Chips) */}
              {selectedPreLead.status !== 'converted' ? (
                <div className="border-t border-slate-200 bg-white p-4 sm:p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                      1-Tap Quick Note:
                    </span>
                    {QUICK_REPLY_CHIPS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setReplyText(chip.text);
                          setReplyUsedVoice(false);
                        }}
                        className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-teal-50 hover:border-teal-200 hover:text-teal-800 cursor-pointer"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  <VoiceNoteInput
                    value={replyText}
                    onChange={setReplyText}
                    audio={replyAudio}
                    onAudioChange={setReplyAudio}
                    onVoiceTranscriptUsed={() => setReplyUsedVoice(true)}
                    onSubmitShortcut={() => void handleSendReply(false)}
                    placeholder="Tap 'Speak' to convert your voice to clear notes, record a voice clip, or type a reply…"
                    rows={2}
                  />

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={sendingReply || (!replyText.trim() && !replyAudio)}
                      onClick={() => void handleSendReply(true)}
                      className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-900 hover:bg-sky-100 cursor-pointer disabled:opacity-50"
                    >
                      {sendingReply ? 'Saving…' : '📞 Save Note & +1 Call'}
                    </button>
                    <button
                      type="button"
                      data-testid="pre-lead-send-note-btn"
                      disabled={sendingReply || (!replyText.trim() && !replyAudio)}
                      onClick={() => void handleSendReply(false)}
                      className={btnPrimary}
                    >
                      {sendingReply ? 'Sending…' : 'Send Note'}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
