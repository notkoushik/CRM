import type { Express, Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import {
  isAdminRole,
  requireAdmin,
  requireAuth,
  requireCallerOrAdmin,
  requireCsrf,
} from './auth.js';
import { logActivity, noteSnippet } from './activity.js';
import { capitalizeName } from './mappers.js';
import { createClientNote } from './notepad.js';
import { getAppSettings } from './settings.js';
import { extractWhatsAppPhone } from '../src/lib/preLeadHelpers.js';
import type {
  PreLead,
  PreLeadNote,
  PreLeadNoteKind,
  PreLeadStatus,
  PreLeadSummary,
} from '../src/types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_STATUSES = new Set<PreLeadStatus>([
  'new',
  'in_progress',
  'follow_up',
  'converted',
  'not_interested',
  'other',
]);
const VALID_NOTE_KINDS = new Set<PreLeadNoteKind>([
  'note',
  'voice_transcript',
  'voice_audio',
  'call_attempt',
  'acknowledgement',
  'status_change',
]);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);
const MAX_AUDIO_BYTES = 1_250_000;

type DbExecutor = Pool | PoolClient;

let preLeadSchemaPromise: Promise<void> | null = null;

export async function ensurePreLeadSchema(executor: DbExecutor): Promise<void> {
  if (!preLeadSchemaPromise) {
    preLeadSchemaPromise = (async () => {
      await executor.query(`
        CREATE TABLE IF NOT EXISTS pre_leads (
          id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          phone                TEXT NOT NULL,
          normalized_phone     TEXT NOT NULL,
          client_name          TEXT NOT NULL DEFAULT '',
          company_name         TEXT NOT NULL DEFAULT '',
          source               TEXT NOT NULL DEFAULT 'WhatsApp',
          status               TEXT NOT NULL DEFAULT 'new'
                               CHECK (status IN ('new', 'in_progress', 'follow_up', 'converted', 'not_interested', 'other')),
          status_reason        TEXT NOT NULL DEFAULT '',
          call_count           INTEGER NOT NULL DEFAULT 0 CHECK (call_count >= 0),
          last_called_at       TIMESTAMPTZ,
          assigned_to          UUID REFERENCES users(id) ON DELETE SET NULL,
          created_by           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          acknowledged_by      UUID REFERENCES users(id) ON DELETE SET NULL,
          acknowledged_at      TIMESTAMPTZ,
          needs_caller_ack     BOOLEAN NOT NULL DEFAULT TRUE,
          converted_company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
          converted_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
          converted_by         UUID REFERENCES users(id) ON DELETE SET NULL,
          converted_at         TIMESTAMPTZ,
          created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS pre_leads_status_updated_idx
          ON pre_leads (status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS pre_leads_normalized_phone_idx
          ON pre_leads (normalized_phone);
        CREATE INDEX IF NOT EXISTS pre_leads_assigned_idx
          ON pre_leads (assigned_to, status);

        CREATE TABLE IF NOT EXISTS pre_lead_notes (
          id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          pre_lead_id        UUID NOT NULL REFERENCES pre_leads(id) ON DELETE CASCADE,
          author_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          author_role        TEXT NOT NULL,
          note_kind          TEXT NOT NULL DEFAULT 'note'
                             CHECK (note_kind IN ('note', 'voice_transcript', 'voice_audio', 'call_attempt', 'acknowledgement', 'status_change')),
          content            TEXT NOT NULL DEFAULT '',
          audio_data         BYTEA,
          audio_mime         TEXT,
          audio_duration_sec INTEGER,
          acknowledged_by    UUID REFERENCES users(id) ON DELETE SET NULL,
          acknowledged_at    TIMESTAMPTZ,
          created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS pre_lead_notes_lead_created_idx
          ON pre_lead_notes (pre_lead_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS pre_lead_reads (
          user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          pre_lead_id   UUID NOT NULL REFERENCES pre_leads(id) ON DELETE CASCADE,
          last_read_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, pre_lead_id)
        );
      `);
    })().catch((err) => {
      preLeadSchemaPromise = null;
      throw err;
    });
  }
  return preLeadSchemaPromise;
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseAudioPayload(
  rawBase64: unknown,
  rawMime: unknown,
  rawDuration: unknown
): { buffer: Buffer; mime: string; durationSec: number | null } | { error: string } | null {
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) return null;
  let b64 = rawBase64.trim();
  let mime =
    typeof rawMime === 'string' ? rawMime.split(';')[0].trim().toLowerCase() : 'audio/webm';

  const dataUrlMatch = /^data:([^;,]+)(?:;[^,]+)*;base64,(.+)$/i.exec(b64);
  if (dataUrlMatch) {
    mime = dataUrlMatch[1].trim().toLowerCase();
    b64 = dataUrlMatch[2].trim();
  }

  if (!ALLOWED_AUDIO_MIMES.has(mime)) {
    return { error: `Unsupported audio type (${mime}).` };
  }

  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0) {
    return { error: 'Audio recording is empty.' };
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    return { error: 'Voice note is too large (max ~1.2 MB). Please keep it under 2 minutes.' };
  }

  const durNum = typeof rawDuration === 'number' ? rawDuration : Number(rawDuration);
  const durationSec =
    Number.isFinite(durNum) && durNum >= 0 ? Math.min(600, Math.round(durNum)) : null;

  return { buffer, mime, durationSec };
}

function mapPreLeadRow(row: Record<string, unknown>): PreLead {
  const latestContent = row.latest_note_content != null ? String(row.latest_note_content) : null;
  const latestNoteId = row.latest_note_id ? String(row.latest_note_id) : null;

  return {
    id: String(row.id),
    phone: String(row.phone),
    normalizedPhone: String(row.normalized_phone),
    clientName: String(row.client_name ?? ''),
    companyName: String(row.company_name ?? ''),
    source: String(row.source ?? 'WhatsApp'),
    status: (VALID_STATUSES.has(String(row.status) as PreLeadStatus)
      ? String(row.status)
      : 'new') as PreLeadStatus,
    statusReason: String(row.status_reason ?? ''),
    callCount: Number(row.call_count ?? 0),
    lastCalledAt: toIsoOrNull(row.last_called_at),
    assignedToId: row.assigned_to ? String(row.assigned_to) : null,
    assignedToName: row.assigned_to_name ? String(row.assigned_to_name) : null,
    createdById: String(row.created_by),
    createdByName: String(row.created_by_name ?? 'Team'),
    createdByRole: String(row.created_by_role ?? 'admin'),
    acknowledgedById: row.acknowledged_by ? String(row.acknowledged_by) : null,
    acknowledgedByName: row.acknowledged_by_name ? String(row.acknowledged_by_name) : null,
    acknowledgedAt: toIsoOrNull(row.acknowledged_at),
    needsCallerAck: Boolean(row.needs_caller_ack),
    convertedCompanyId: row.converted_company_id ? String(row.converted_company_id) : null,
    convertedCompanyName: row.converted_company_name ? String(row.converted_company_name) : null,
    convertedContactId: row.converted_contact_id ? String(row.converted_contact_id) : null,
    convertedByName: row.converted_by_name ? String(row.converted_by_name) : null,
    convertedAt: toIsoOrNull(row.converted_at),
    noteCount: Number(row.note_count ?? 0),
    unreadCount: Number(row.unread_count ?? 0),
    latestNote: latestNoteId
      ? {
          id: latestNoteId,
          content: latestContent ?? '',
          noteKind: (VALID_NOTE_KINDS.has(String(row.latest_note_kind) as PreLeadNoteKind)
            ? String(row.latest_note_kind)
            : 'note') as PreLeadNoteKind,
          authorName: String(row.latest_note_author_name ?? 'Team'),
          authorRole: String(row.latest_note_author_role ?? 'sdr'),
          hasAudio: Boolean(row.latest_note_has_audio),
          createdAt: toIsoOrNull(row.latest_note_created_at) ?? '',
        }
      : null,
    createdAt: toIsoOrNull(row.created_at) ?? '',
    updatedAt: toIsoOrNull(row.updated_at) ?? '',
  };
}

function mapPreLeadNoteRow(
  row: Record<string, unknown>,
  currentUserId?: string,
  lastReadAt?: Date | null
): PreLeadNote {
  const createdAt = new Date(String(row.created_at));
  const authorId = String(row.author_id);
  const hasAudio = Boolean(row.has_audio);
  const id = String(row.id);

  const isUnread =
    currentUserId != null &&
    authorId !== currentUserId &&
    (lastReadAt == null || createdAt.getTime() > lastReadAt.getTime());

  return {
    id,
    preLeadId: String(row.pre_lead_id),
    authorId,
    authorName: String(row.author_name ?? 'Team'),
    authorRole: String(row.author_role ?? 'sdr'),
    noteKind: (VALID_NOTE_KINDS.has(String(row.note_kind) as PreLeadNoteKind)
      ? String(row.note_kind)
      : 'note') as PreLeadNoteKind,
    content: String(row.content ?? ''),
    hasAudio,
    audioUrl: hasAudio ? `/api/pre-leads/notes/${id}/audio` : null,
    audioDurationSec: row.audio_duration_sec != null ? Number(row.audio_duration_sec) : null,
    acknowledgedById: row.acknowledged_by ? String(row.acknowledged_by) : null,
    acknowledgedByName: row.acknowledged_by_name ? String(row.acknowledged_by_name) : null,
    acknowledgedAt: toIsoOrNull(row.acknowledged_at),
    isUnread,
    createdAt: createdAt.toISOString(),
  };
}

async function markPreLeadRead(
  executor: DbExecutor,
  userId: string,
  preLeadId: string,
  at?: Date
): Promise<void> {
  const ts = at ? at.toISOString() : new Date().toISOString();
  await executor.query(
    `INSERT INTO pre_lead_reads (user_id, pre_lead_id, last_read_at)
     VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (user_id, pre_lead_id)
     DO UPDATE SET last_read_at = GREATEST(pre_lead_reads.last_read_at, EXCLUDED.last_read_at)`,
    [userId, preLeadId, ts]
  );
}

function visibilityWhere(
  user: NonNullable<Request['user']>,
  paramIndex = 2
): { sql: string; values: unknown[] } {
  if (isAdminRole(user.role)) {
    return { sql: '', values: [] };
  }
  return {
    sql: ` AND (pl.assigned_to IS NULL OR pl.assigned_to = $${paramIndex} OR pl.created_by = $${paramIndex} OR pl.acknowledged_by = $${paramIndex})`,
    values: [user.sub],
  };
}

async function canAccessPreLead(
  executor: DbExecutor,
  user: NonNullable<Request['user']>,
  preLeadId: string
): Promise<Record<string, unknown> | null> {
  const { rows } = await executor.query('SELECT * FROM pre_leads WHERE id = $1', [preLeadId]);
  const row = rows[0];
  if (!row) return null;
  if (isAdminRole(user.role)) return row;
  const uid = user.sub;
  if (
    row.assigned_to == null ||
    String(row.assigned_to) === uid ||
    String(row.created_by) === uid ||
    (row.acknowledged_by && String(row.acknowledged_by) === uid)
  ) {
    return row;
  }
  return null;
}

const PRE_LEAD_SELECT = `
  SELECT
    pl.*,
    ua.name AS assigned_to_name,
    uc.name AS created_by_name,
    uc.role AS created_by_role,
    uk.name AS acknowledged_by_name,
    uv.name AS converted_by_name,
    co.company_name AS converted_company_name,
    (SELECT COUNT(*)::int FROM pre_lead_notes n WHERE n.pre_lead_id = pl.id) AS note_count,
    (
      SELECT COUNT(*)::int
      FROM pre_lead_notes n
      WHERE n.pre_lead_id = pl.id
        AND n.author_id <> $1
        AND (r.last_read_at IS NULL OR n.created_at > r.last_read_at)
    ) AS unread_count,
    ln.id AS latest_note_id,
    ln.content AS latest_note_content,
    ln.note_kind AS latest_note_kind,
    ln.author_name AS latest_note_author_name,
    ln.author_role AS latest_note_author_role,
    ln.has_audio AS latest_note_has_audio,
    ln.created_at AS latest_note_created_at
  FROM pre_leads pl
  LEFT JOIN users ua ON ua.id = pl.assigned_to
  JOIN users uc ON uc.id = pl.created_by
  LEFT JOIN users uk ON uk.id = pl.acknowledged_by
  LEFT JOIN users uv ON uv.id = pl.converted_by
  LEFT JOIN companies co ON co.id = pl.converted_company_id
  LEFT JOIN pre_lead_reads r ON r.user_id = $1 AND r.pre_lead_id = pl.id
  LEFT JOIN LATERAL (
    SELECT
      n.id,
      n.content,
      n.note_kind,
      n.author_role,
      (n.audio_data IS NOT NULL) AS has_audio,
      n.created_at,
      u.name AS author_name
    FROM pre_lead_notes n
    JOIN users u ON u.id = n.author_id
    WHERE n.pre_lead_id = pl.id
    ORDER BY n.created_at DESC
    LIMIT 1
  ) ln ON TRUE
`;

async function fetchSinglePreLead(
  executor: DbExecutor,
  userId: string,
  preLeadId: string
): Promise<PreLead | null> {
  const { rows } = await executor.query(`${PRE_LEAD_SELECT} WHERE pl.id = $2`, [userId, preLeadId]);
  return rows[0] ? mapPreLeadRow(rows[0]) : null;
}

async function fetchPreLeadNotes(
  executor: DbExecutor,
  preLeadId: string,
  currentUserId: string
): Promise<PreLeadNote[]> {
  const { rows: readRows } = await executor.query(
    'SELECT last_read_at FROM pre_lead_reads WHERE user_id = $1 AND pre_lead_id = $2',
    [currentUserId, preLeadId]
  );
  const lastReadAt = readRows[0]?.last_read_at ? new Date(String(readRows[0].last_read_at)) : null;

  const { rows } = await executor.query(
    `SELECT
       n.id, n.pre_lead_id, n.author_id, n.author_role, n.note_kind, n.content,
       (n.audio_data IS NOT NULL) AS has_audio,
       n.audio_duration_sec, n.acknowledged_by, n.acknowledged_at, n.created_at,
       ua.name AS author_name,
       uk.name AS acknowledged_by_name
     FROM pre_lead_notes n
     JOIN users ua ON ua.id = n.author_id
     LEFT JOIN users uk ON uk.id = n.acknowledged_by
     WHERE n.pre_lead_id = $1
     ORDER BY n.created_at ASC`,
    [preLeadId]
  );

  return rows.map((r) => mapPreLeadNoteRow(r, currentUserId, lastReadAt));
}

function computeSummary(items: PreLead[], userRole: string): PreLeadSummary {
  const active = items.filter(
    (p) => p.status === 'new' || p.status === 'in_progress' || p.status === 'follow_up'
  );
  const needsAckCount = active.filter((p) => p.needsCallerAck).length;
  const unreadCount = active.reduce((sum, p) => sum + (p.unreadCount > 0 ? 1 : 0), 0);
  const multiCallUnconvertedCount = active.filter((p) => p.callCount >= 2).length;
  const attentionCount = isAdminRole(userRole)
    ? unreadCount + multiCallUnconvertedCount
    : needsAckCount + unreadCount;

  return {
    attentionCount,
    needsAckCount,
    unreadCount,
    multiCallUnconvertedCount,
  };
}

export function registerPreLeadRoutes(app: Express, pool: Pool) {
  app.get('/api/pre-leads/summary', requireAuth, requireCallerOrAdmin, async (req, res) => {
    await ensurePreLeadSchema(pool);
    const vis = visibilityWhere(req.user!, 2);
    const { rows } = await pool.query(
      `SELECT
         pl.status,
         pl.needs_caller_ack,
         pl.call_count,
         (
           SELECT COUNT(*)::int
           FROM pre_lead_notes n
           WHERE n.pre_lead_id = pl.id
             AND n.author_id <> $1
             AND (r.last_read_at IS NULL OR n.created_at > r.last_read_at)
         ) AS unread_count
       FROM pre_leads pl
       LEFT JOIN pre_lead_reads r ON r.user_id = $1 AND r.pre_lead_id = pl.id
       WHERE pl.status IN ('new', 'in_progress', 'follow_up')${vis.sql}`,
      [req.user!.sub, ...vis.values]
    );

    const needsAckCount = rows.filter((r) => Boolean(r.needs_caller_ack)).length;
    const unreadCount = rows.filter((r) => Number(r.unread_count ?? 0) > 0).length;
    const multiCallUnconvertedCount = rows.filter((r) => Number(r.call_count ?? 0) >= 2).length;
    const attentionCount = isAdminRole(req.user!.role)
      ? unreadCount + multiCallUnconvertedCount
      : needsAckCount + unreadCount;

    res.json({
      attentionCount,
      needsAckCount,
      unreadCount,
      multiCallUnconvertedCount,
    } satisfies PreLeadSummary);
  });

  app.get('/api/pre-leads', requireAuth, requireCallerOrAdmin, async (req, res) => {
    await ensurePreLeadSchema(pool);
    const vis = visibilityWhere(req.user!, 2);
    const [{ rows }, { rows: callerRows }] = await Promise.all([
      pool.query(
        `${PRE_LEAD_SELECT}
         WHERE TRUE${vis.sql}
         ORDER BY
           (pl.status IN ('new', 'in_progress', 'follow_up')) DESC,
           pl.needs_caller_ack DESC,
           pl.updated_at DESC`,
        [req.user!.sub, ...vis.values]
      ),
      pool.query(`SELECT id, name FROM users WHERE role = 'sdr' ORDER BY name ASC`),
    ]);

    const preLeads = rows.map(mapPreLeadRow);
    res.json({
      preLeads,
      callers: callerRows.map((c) => ({ id: String(c.id), name: String(c.name) })),
      summary: computeSummary(preLeads, req.user!.role),
    });
  });

  app.get('/api/pre-leads/:id', requireAuth, requireCallerOrAdmin, async (req, res) => {
    await ensurePreLeadSchema(pool);
    const id = String(req.params.id ?? '').trim();
    if (!validUuid(id)) {
      res.status(400).json({ error: 'Invalid pre-lead id.' });
      return;
    }
    const existing = await canAccessPreLead(pool, req.user!, id);
    if (!existing) {
      res.status(404).json({ error: 'Pre-lead not found.' });
      return;
    }
    const [preLead, notes] = await Promise.all([
      fetchSinglePreLead(pool, req.user!.sub, id),
      fetchPreLeadNotes(pool, id, req.user!.sub),
    ]);
    res.json({ preLead, notes });
  });

  app.get(
    '/api/pre-leads/notes/:noteId/audio',
    requireAuth,
    requireCallerOrAdmin,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const noteId = String(req.params.noteId ?? '').trim();
      if (!validUuid(noteId)) {
        res.status(400).json({ error: 'Invalid note id.' });
        return;
      }
      const { rows } = await pool.query(
        'SELECT pre_lead_id, audio_data, audio_mime FROM pre_lead_notes WHERE id = $1',
        [noteId]
      );
      const note = rows[0];
      if (!note || !note.audio_data) {
        res.status(404).json({ error: 'Voice note audio not found.' });
        return;
      }
      if (!(await canAccessPreLead(pool, req.user!, String(note.pre_lead_id)))) {
        res.status(404).json({ error: 'Voice note audio not found.' });
        return;
      }
      res.setHeader('Content-Type', String(note.audio_mime || 'audio/webm'));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(note.audio_data);
    }
  );

  app.post('/api/pre-leads', requireAuth, requireCallerOrAdmin, requireCsrf, async (req, res) => {
    await ensurePreLeadSchema(pool);
    const b = req.body ?? {};
    const parsed = extractWhatsAppPhone(String(b.phone ?? ''));
    if (parsed.normalizedPhone.length < 6) {
      res
        .status(400)
        .json({ error: 'Please paste a valid WhatsApp phone number (at least 6 digits).' });
      return;
    }

    const clientName =
      typeof b.clientName === 'string' ? capitalizeName(b.clientName).slice(0, 120) : '';
    const companyName = typeof b.companyName === 'string' ? b.companyName.trim().slice(0, 160) : '';
    const noteContent =
      typeof b.noteContent === 'string' ? b.noteContent.trim().slice(0, 8000) : '';
    const noteKind: PreLeadNoteKind =
      typeof b.noteKind === 'string' && VALID_NOTE_KINDS.has(b.noteKind as PreLeadNoteKind)
        ? (b.noteKind as PreLeadNoteKind)
        : 'note';

    const audio = parseAudioPayload(b.audioBase64, b.audioMime, b.audioDurationSec);
    if (audio && 'error' in audio) {
      res.status(400).json({ error: audio.error });
      return;
    }

    let assignedTo: string | null = null;
    if (isAdminRole(req.user!.role)) {
      if (b.assignedTo && validUuid(b.assignedTo)) {
        assignedTo = String(b.assignedTo).trim();
      }
    } else {
      assignedTo = req.user!.sub;
    }

    // Check for duplicate active WhatsApp number unless forceDuplicate is true
    if (!b.forceDuplicate && parsed.matchKey) {
      const { rows: dupRows } = await pool.query(
        `SELECT id FROM pre_leads
         WHERE (normalized_phone = $1 OR RIGHT(normalized_phone, 10) = $2)
           AND status IN ('new', 'in_progress', 'follow_up')
         ORDER BY updated_at DESC
         LIMIT 1`,
        [parsed.normalizedPhone, parsed.matchKey]
      );
      if (dupRows[0]) {
        const existingPreLead = await fetchSinglePreLead(
          pool,
          req.user!.sub,
          String(dupRows[0].id)
        );
        res.status(409).json({
          error: 'This WhatsApp number is already active in Pre-Leads.',
          existingPreLead,
        });
        return;
      }
    }

    const isCreatorAdmin = isAdminRole(req.user!.role);
    const needsCallerAck = isCreatorAdmin;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO pre_leads (
           phone, normalized_phone, client_name, company_name, source,
           status, assigned_to, created_by, needs_caller_ack,
           acknowledged_by, acknowledged_at
         ) VALUES ($1, $2, $3, $4, 'WhatsApp', 'new', $5, $6, $7, $8, $9)
         RETURNING id, created_at`,
        [
          parsed.displayPhone,
          parsed.normalizedPhone,
          clientName,
          companyName,
          assignedTo,
          req.user!.sub,
          needsCallerAck,
          isCreatorAdmin ? null : req.user!.sub,
          isCreatorAdmin ? null : new Date().toISOString(),
        ]
      );
      const preLeadId = String(rows[0].id);
      const createdAt = new Date(String(rows[0].created_at));

      if (noteContent || audio) {
        const resolvedKind: PreLeadNoteKind = audio && !noteContent ? 'voice_audio' : noteKind;
        await client.query(
          `INSERT INTO pre_lead_notes (
             pre_lead_id, author_id, author_role, note_kind, content, audio_data, audio_mime, audio_duration_sec
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            preLeadId,
            req.user!.sub,
            req.user!.role,
            resolvedKind,
            noteContent,
            audio ? audio.buffer : null,
            audio ? audio.mime : null,
            audio ? audio.durationSec : null,
          ]
        );
      }

      await markPreLeadRead(client, req.user!.sub, preLeadId, new Date(createdAt.getTime() + 1000));
      await logActivity(
        {
          userId: req.user!.sub,
          sessionId: req.user!.sid,
          eventType: 'pre_lead.created',
          entityType: 'system',
          entityId: preLeadId,
          summary: `Added Pre-Lead ${parsed.displayPhone}${clientName ? ` (${clientName})` : ''}`,
          payload: {
            phone: parsed.displayPhone,
            clientName,
            noteSnippet: noteSnippet(noteContent),
          },
        },
        client
      );
      await client.query('COMMIT');

      const [preLead, notes] = await Promise.all([
        fetchSinglePreLead(pool, req.user!.sub, preLeadId),
        fetchPreLeadNotes(pool, preLeadId, req.user!.sub),
      ]);
      res.status(201).json({ preLead, notes });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  });

  app.post(
    '/api/pre-leads/:id/notes',
    requireAuth,
    requireCallerOrAdmin,
    requireCsrf,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const id = String(req.params.id ?? '').trim();
      if (!validUuid(id)) {
        res.status(400).json({ error: 'Invalid pre-lead id.' });
        return;
      }
      const existing = await canAccessPreLead(pool, req.user!, id);
      if (!existing) {
        res.status(404).json({ error: 'Pre-lead not found.' });
        return;
      }

      const b = req.body ?? {};
      const content = typeof b.content === 'string' ? b.content.trim().slice(0, 8000) : '';
      const audio = parseAudioPayload(b.audioBase64, b.audioMime, b.audioDurationSec);
      if (audio && 'error' in audio) {
        res.status(400).json({ error: audio.error });
        return;
      }
      if (!content && !audio) {
        res.status(400).json({ error: 'Please speak, record a voice note, or type a note.' });
        return;
      }

      const logCall = b.logCall === true;
      const requestedKind =
        typeof b.noteKind === 'string' && VALID_NOTE_KINDS.has(b.noteKind as PreLeadNoteKind)
          ? (b.noteKind as PreLeadNoteKind)
          : null;
      const noteKind: PreLeadNoteKind =
        requestedKind ?? (logCall ? 'call_attempt' : audio && !content ? 'voice_audio' : 'note');

      const isAuthorAdmin = isAdminRole(req.user!.role);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows: noteRows } = await client.query(
          `INSERT INTO pre_lead_notes (
           pre_lead_id, author_id, author_role, note_kind, content, audio_data, audio_mime, audio_duration_sec
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, created_at`,
          [
            id,
            req.user!.sub,
            req.user!.role,
            noteKind,
            content,
            audio ? audio.buffer : null,
            audio ? audio.mime : null,
            audio ? audio.durationSec : null,
          ]
        );
        const noteCreatedAt = new Date(String(noteRows[0].created_at));

        const nextStatus =
          logCall && String(existing.status) === 'new' ? 'in_progress' : String(existing.status);

        await client.query(
          `UPDATE pre_leads
         SET
           needs_caller_ack = CASE WHEN $2::boolean THEN TRUE ELSE needs_caller_ack END,
           call_count = CASE WHEN $3::boolean THEN call_count + 1 ELSE call_count END,
           last_called_at = CASE WHEN $3::boolean THEN now() ELSE last_called_at END,
           status = $4,
           updated_at = now()
         WHERE id = $1`,
          [id, isAuthorAdmin, logCall, nextStatus]
        );

        await markPreLeadRead(client, req.user!.sub, id, noteCreatedAt);
        await logActivity(
          {
            userId: req.user!.sub,
            sessionId: req.user!.sid,
            eventType: logCall ? 'pre_lead.call_logged' : 'pre_lead.note_added',
            entityType: 'system',
            entityId: id,
            summary: `${logCall ? 'Call + note' : 'Note'} on Pre-Lead ${existing.phone}${content ? `: "${noteSnippet(content)}"` : ' (Voice Note)'}`,
            payload: { phone: existing.phone, logCall, hasAudio: Boolean(audio) },
          },
          client
        );
        await client.query('COMMIT');

        const [preLead, notes] = await Promise.all([
          fetchSinglePreLead(pool, req.user!.sub, id),
          fetchPreLeadNotes(pool, id, req.user!.sub),
        ]);
        res.status(201).json({ preLead, notes });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
  );

  app.post(
    '/api/pre-leads/:id/acknowledge',
    requireAuth,
    requireCallerOrAdmin,
    requireCsrf,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const id = String(req.params.id ?? '').trim();
      if (!validUuid(id)) {
        res.status(400).json({ error: 'Invalid pre-lead id.' });
        return;
      }
      const existing = await canAccessPreLead(pool, req.user!, id);
      if (!existing) {
        res.status(404).json({ error: 'Pre-lead not found.' });
        return;
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const nextStatus =
          String(existing.status) === 'new' ? 'in_progress' : String(existing.status);
        const nextAssigned =
          existing.assigned_to == null && !isAdminRole(req.user!.role)
            ? req.user!.sub
            : existing.assigned_to;

        await client.query(
          `UPDATE pre_leads
         SET
           needs_caller_ack = FALSE,
           acknowledged_by = $2,
           acknowledged_at = now(),
           assigned_to = $3,
           status = $4,
           updated_at = now()
         WHERE id = $1`,
          [id, req.user!.sub, nextAssigned, nextStatus]
        );

        await client.query(
          `UPDATE pre_lead_notes
         SET acknowledged_by = $2, acknowledged_at = now()
         WHERE pre_lead_id = $1 AND acknowledged_by IS NULL AND author_id <> $2`,
          [id, req.user!.sub]
        );

        const { rows: ackRows } = await client.query(
          `INSERT INTO pre_lead_notes (
           pre_lead_id, author_id, author_role, note_kind, content
         ) VALUES ($1, $2, $3, 'acknowledgement', $4)
         RETURNING created_at`,
          [
            id,
            req.user!.sub,
            req.user!.role,
            `${req.user!.name} acknowledged and picked up this number.`,
          ]
        );

        await markPreLeadRead(client, req.user!.sub, id, new Date(String(ackRows[0].created_at)));
        await logActivity(
          {
            userId: req.user!.sub,
            sessionId: req.user!.sid,
            eventType: 'pre_lead.acknowledged',
            entityType: 'system',
            entityId: id,
            summary: `Acknowledged Pre-Lead ${existing.phone}`,
            payload: { phone: existing.phone },
          },
          client
        );
        await client.query('COMMIT');

        const [preLead, notes] = await Promise.all([
          fetchSinglePreLead(pool, req.user!.sub, id),
          fetchPreLeadNotes(pool, id, req.user!.sub),
        ]);
        res.json({ preLead, notes });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
  );

  app.post(
    '/api/pre-leads/:id/call',
    requireAuth,
    requireCallerOrAdmin,
    requireCsrf,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const id = String(req.params.id ?? '').trim();
      if (!validUuid(id)) {
        res.status(400).json({ error: 'Invalid pre-lead id.' });
        return;
      }
      const existing = await canAccessPreLead(pool, req.user!, id);
      if (!existing) {
        res.status(404).json({ error: 'Pre-lead not found.' });
        return;
      }

      const b = req.body ?? {};
      const outcome =
        typeof b.outcome === 'string' && b.outcome.trim() ? b.outcome.trim().slice(0, 200) : '';
      const nextCount = Number(existing.call_count ?? 0) + 1;
      const message = outcome || `Call attempt #${nextCount} logged`;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const nextStatus =
          String(existing.status) === 'new' ? 'in_progress' : String(existing.status);
        await client.query(
          `UPDATE pre_leads
         SET
           call_count = call_count + 1,
           last_called_at = now(),
           status = $2,
           needs_caller_ack = CASE WHEN $3::boolean THEN needs_caller_ack ELSE FALSE END,
           acknowledged_by = CASE WHEN acknowledged_by IS NULL AND NOT $3::boolean THEN $4 ELSE acknowledged_by END,
           acknowledged_at = CASE WHEN acknowledged_at IS NULL AND NOT $3::boolean THEN now() ELSE acknowledged_at END,
           updated_at = now()
         WHERE id = $1`,
          [id, nextStatus, isAdminRole(req.user!.role), req.user!.sub]
        );

        const { rows: noteRows } = await client.query(
          `INSERT INTO pre_lead_notes (
           pre_lead_id, author_id, author_role, note_kind, content
         ) VALUES ($1, $2, $3, 'call_attempt', $4)
         RETURNING created_at`,
          [id, req.user!.sub, req.user!.role, message]
        );

        await markPreLeadRead(client, req.user!.sub, id, new Date(String(noteRows[0].created_at)));
        await logActivity(
          {
            userId: req.user!.sub,
            sessionId: req.user!.sid,
            eventType: 'pre_lead.call_logged',
            entityType: 'system',
            entityId: id,
            summary: `Call #${nextCount} on Pre-Lead ${existing.phone}: ${message}`,
            payload: { phone: existing.phone, callCount: nextCount, outcome: message },
          },
          client
        );
        await client.query('COMMIT');

        const [preLead, notes] = await Promise.all([
          fetchSinglePreLead(pool, req.user!.sub, id),
          fetchPreLeadNotes(pool, id, req.user!.sub),
        ]);
        res.json({ preLead, notes });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
  );

  app.patch(
    '/api/pre-leads/:id',
    requireAuth,
    requireCallerOrAdmin,
    requireCsrf,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const id = String(req.params.id ?? '').trim();
      if (!validUuid(id)) {
        res.status(400).json({ error: 'Invalid pre-lead id.' });
        return;
      }
      const existing = await canAccessPreLead(pool, req.user!, id);
      if (!existing) {
        res.status(404).json({ error: 'Pre-lead not found.' });
        return;
      }

      const b = req.body ?? {};
      const fields: string[] = [];
      const values: unknown[] = [];

      if (b.status !== undefined) {
        const nextStatus = String(b.status) as PreLeadStatus;
        if (!VALID_STATUSES.has(nextStatus) || nextStatus === 'converted') {
          res.status(400).json({ error: 'Invalid status. Use /convert to convert into a Lead.' });
          return;
        }
        values.push(nextStatus);
        fields.push(`status = $${values.length}`);
      }
      if (b.statusReason !== undefined) {
        values.push(
          String(b.statusReason ?? '')
            .trim()
            .slice(0, 300)
        );
        fields.push(`status_reason = $${values.length}`);
      }
      if (b.clientName !== undefined) {
        values.push(capitalizeName(String(b.clientName ?? '')).slice(0, 120));
        fields.push(`client_name = $${values.length}`);
      }
      if (b.companyName !== undefined) {
        values.push(
          String(b.companyName ?? '')
            .trim()
            .slice(0, 160)
        );
        fields.push(`company_name = $${values.length}`);
      }
      if (b.phone !== undefined) {
        const parsed = extractWhatsAppPhone(String(b.phone));
        if (parsed.normalizedPhone.length < 6) {
          res.status(400).json({ error: 'Invalid phone number.' });
          return;
        }
        values.push(parsed.displayPhone);
        fields.push(`phone = $${values.length}`);
        values.push(parsed.normalizedPhone);
        fields.push(`normalized_phone = $${values.length}`);
      }
      if (b.assignedTo !== undefined && isAdminRole(req.user!.role)) {
        if (b.assignedTo === null || b.assignedTo === '') {
          values.push(null);
          fields.push(`assigned_to = $${values.length}`);
        } else if (validUuid(b.assignedTo)) {
          values.push(String(b.assignedTo).trim());
          fields.push(`assigned_to = $${values.length}`);
        } else {
          res.status(400).json({ error: 'Invalid assignedTo user id.' });
          return;
        }
      }

      if (fields.length === 0) {
        res.status(400).json({ error: 'No fields to update.' });
        return;
      }

      const statusChanged = b.status !== undefined && b.status !== existing.status;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        fields.push('updated_at = now()');
        values.push(id);
        await client.query(
          `UPDATE pre_leads SET ${fields.join(', ')} WHERE id = $${values.length}`,
          values
        );

        if (statusChanged) {
          const reason =
            typeof b.statusReason === 'string' && b.statusReason.trim()
              ? ` (${b.statusReason.trim()})`
              : '';
          const label =
            b.status === 'not_interested'
              ? 'Not Interested'
              : b.status === 'other'
                ? 'Other / Closed'
                : b.status === 'follow_up'
                  ? 'Follow-up'
                  : b.status === 'in_progress'
                    ? 'Calling'
                    : 'New / To Call';
          const { rows: noteRows } = await client.query(
            `INSERT INTO pre_lead_notes (pre_lead_id, author_id, author_role, note_kind, content)
           VALUES ($1, $2, $3, 'status_change', $4)
           RETURNING created_at`,
            [id, req.user!.sub, req.user!.role, `Marked as ${label}${reason}`]
          );
          await markPreLeadRead(
            client,
            req.user!.sub,
            id,
            new Date(String(noteRows[0].created_at))
          );
          await logActivity(
            {
              userId: req.user!.sub,
              sessionId: req.user!.sid,
              eventType: 'pre_lead.status_changed',
              entityType: 'system',
              entityId: id,
              summary: `Pre-Lead ${existing.phone} → ${label}${reason}`,
              payload: { from: existing.status, to: b.status, reason: b.statusReason ?? '' },
            },
            client
          );
        }

        await client.query('COMMIT');
        const [preLead, notes] = await Promise.all([
          fetchSinglePreLead(pool, req.user!.sub, id),
          fetchPreLeadNotes(pool, id, req.user!.sub),
        ]);
        res.json({ preLead, notes });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
  );

  app.post(
    '/api/pre-leads/:id/read',
    requireAuth,
    requireCallerOrAdmin,
    requireCsrf,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const id = String(req.params.id ?? '').trim();
      if (!validUuid(id)) {
        res.status(400).json({ error: 'Invalid pre-lead id.' });
        return;
      }
      const existing = await canAccessPreLead(pool, req.user!, id);
      if (!existing) {
        res.status(404).json({ error: 'Pre-lead not found.' });
        return;
      }
      await markPreLeadRead(pool, req.user!.sub, id);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/pre-leads/:id/convert',
    requireAuth,
    requireCallerOrAdmin,
    requireCsrf,
    async (req, res) => {
      await ensurePreLeadSchema(pool);
      const id = String(req.params.id ?? '').trim();
      if (!validUuid(id)) {
        res.status(400).json({ error: 'Invalid pre-lead id.' });
        return;
      }
      const existing = await canAccessPreLead(pool, req.user!, id);
      if (!existing) {
        res.status(404).json({ error: 'Pre-lead not found.' });
        return;
      }
      if (existing.status === 'converted' && existing.converted_company_id) {
        res.status(409).json({ error: 'This pre-lead is already converted to a lead.' });
        return;
      }

      const b = req.body ?? {};
      const settings = await getAppSettings();
      const targetStage = settings.stages.includes('New Lead')
        ? 'New Lead'
        : (settings.stages[0] ?? 'New Lead');
      const targetContactStatus = settings.contactStatuses.includes('Connected')
        ? 'Connected'
        : settings.contactStatuses.includes('Interested')
          ? 'Interested'
          : (settings.contactStatuses[0] ?? 'Not Contacted');

      const rawContactName =
        typeof b.contactName === 'string' && b.contactName.trim()
          ? capitalizeName(b.contactName)
          : existing.client_name
            ? String(existing.client_name)
            : `WhatsApp ${existing.phone}`;

      let desiredCompanyName =
        typeof b.companyName === 'string' && b.companyName.trim()
          ? b.companyName.trim()
          : existing.company_name
            ? String(existing.company_name)
            : existing.client_name
              ? `${existing.client_name} (${existing.phone})`
              : `WhatsApp Lead ${existing.phone}`;

      const assignedTo =
        isAdminRole(req.user!.role) && validUuid(b.assignedTo)
          ? String(b.assignedTo).trim()
          : existing.assigned_to
            ? String(existing.assigned_to)
            : req.user!.sub;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Avoid LOWER(company_name) unique constraint collision
        const { rows: nameDup } = await client.query(
          'SELECT 1 FROM companies WHERE LOWER(company_name) = LOWER($1) LIMIT 1',
          [desiredCompanyName]
        );
        if (nameDup[0]) {
          desiredCompanyName = `${desiredCompanyName} (${String(existing.phone).slice(-4)})`;
          const { rows: stillDup } = await client.query(
            'SELECT 1 FROM companies WHERE LOWER(company_name) = LOWER($1) LIMIT 1',
            [desiredCompanyName]
          );
          if (stillDup[0]) {
            desiredCompanyName = `${desiredCompanyName}-${id.slice(0, 4)}`;
          }
        }

        const { rows: noteRows } = await client.query(
          `SELECT n.content, n.note_kind, u.name AS author_name, n.author_role, n.created_at
         FROM pre_lead_notes n
         JOIN users u ON u.id = n.author_id
         WHERE n.pre_lead_id = $1 AND n.content <> '' AND n.note_kind NOT IN ('acknowledgement', 'status_change')
         ORDER BY n.created_at ASC`,
          [id]
        );

        const combinedSummary = noteRows
          .map((n) => `[${n.author_name}] ${String(n.content).trim()}`)
          .join('\n')
          .slice(0, 4000);

        const { rows: coRows } = await client.query(
          `INSERT INTO companies (
           company_name, stage, intent, assigned_to, notes, source_link, last_contacted
         ) VALUES ($1, $2, $3, $4, $5, 'WhatsApp', CASE WHEN $6::int > 0 THEN CURRENT_DATE ELSE NULL END)
         RETURNING id, company_name`,
          [
            desiredCompanyName,
            targetStage,
            typeof b.intent === 'string' && ['Hot', 'Warm', 'Cold'].includes(b.intent)
              ? b.intent
              : null,
            assignedTo,
            combinedSummary,
            Number(existing.call_count ?? 0),
          ]
        );
        const companyId = String(coRows[0].id);

        const { rows: ctRows } = await client.query(
          `INSERT INTO contacts (
           contact_name, company_id, phone, email, contact_status, champion, last_contacted, notes, created_by
         ) VALUES ($1, $2, $3, '', $4, TRUE, CASE WHEN $5::int > 0 THEN CURRENT_DATE ELSE NULL END, $6, $7)
         RETURNING id`,
          [
            rawContactName,
            companyId,
            existing.phone,
            targetContactStatus,
            Number(existing.call_count ?? 0),
            combinedSummary,
            assignedTo,
          ]
        );
        const contactId = String(ctRows[0].id);

        await client.query('UPDATE companies SET primary_contact_id = $1 WHERE id = $2', [
          contactId,
          companyId,
        ]);

        // Carry over pre-lead conversation into the Lead's Client Notepad
        if (combinedSummary) {
          await createClientNote(client, {
            companyId,
            contactId,
            authorId: req.user!.sub,
            authorRole: req.user!.role,
            noteType: 'call_summary',
            content: `Converted from Pre-Lead (${existing.phone}, ${existing.call_count} call${Number(existing.call_count) === 1 ? '' : 's'}):\n${combinedSummary}`,
            isPinned: true,
          });
        }

        await client.query(
          `UPDATE pre_leads
         SET
           status = 'converted',
           needs_caller_ack = FALSE,
           converted_company_id = $2,
           converted_contact_id = $3,
           converted_by = $4,
           converted_at = now(),
           updated_at = now()
         WHERE id = $1`,
          [id, companyId, contactId, req.user!.sub]
        );

        const { rows: convNoteRows } = await client.query(
          `INSERT INTO pre_lead_notes (pre_lead_id, author_id, author_role, note_kind, content)
         VALUES ($1, $2, $3, 'status_change', $4)
         RETURNING created_at`,
          [id, req.user!.sub, req.user!.role, `Converted to Lead: ${desiredCompanyName}`]
        );
        await markPreLeadRead(
          client,
          req.user!.sub,
          id,
          new Date(String(convNoteRows[0].created_at))
        );

        await logActivity(
          {
            userId: req.user!.sub,
            sessionId: req.user!.sid,
            eventType: 'pre_lead.converted',
            entityType: 'system',
            entityId: id,
            summary: `Converted Pre-Lead ${existing.phone} → Lead ${desiredCompanyName}`,
            payload: {
              companyId,
              contactId,
              companyName: desiredCompanyName,
              phone: existing.phone,
            },
          },
          client
        );
        await client.query('COMMIT');

        const [preLead, notes] = await Promise.all([
          fetchSinglePreLead(pool, req.user!.sub, id),
          fetchPreLeadNotes(pool, id, req.user!.sub),
        ]);
        res.status(201).json({
          preLead,
          notes,
          companyId,
          contactId,
          companyName: desiredCompanyName,
        });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
  );

  app.delete('/api/pre-leads/:id', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    await ensurePreLeadSchema(pool);
    const id = String(req.params.id ?? '').trim();
    if (!validUuid(id)) {
      res.status(400).json({ error: 'Invalid pre-lead id.' });
      return;
    }
    const { rowCount } = await pool.query('DELETE FROM pre_leads WHERE id = $1', [id]);
    if (!rowCount) {
      res.status(404).json({ error: 'Pre-lead not found.' });
      return;
    }
    res.status(204).end();
  });
}
