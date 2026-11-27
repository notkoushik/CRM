import type { Express, Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { isAdminRole, requireAdmin, requireAuth, requireCallerOrAdmin, requireCsrf } from './auth.js';
import { canAccessCompany, canAccessContact, companyScope } from './access.js';
import { logActivity, noteSnippet } from './activity.js';
import { normalizeSourceLabel } from '../src/lib/sources.js';
import type {
  AdminClientFlowItem,
  ClientNote,
  NotepadScopeMeta,
  NoteType,
  SourceBreakdownItem,
  UnreadNotepadEntry,
} from '../src/types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_NOTE_TYPES = new Set<NoteType>([
  'general',
  'admin_instruction',
  'caller_update',
  'call_summary',
  'follow_up',
  'handoff',
]);

type DbExecutor = Pool | PoolClient;

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureNotepadSchema(executor: DbExecutor): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await executor.query(`
        CREATE TABLE IF NOT EXISTS client_notes (
          id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          company_id   UUID REFERENCES companies(id) ON DELETE CASCADE,
          contact_id   UUID REFERENCES contacts(id) ON DELETE CASCADE,
          author_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          author_role  TEXT NOT NULL,
          note_type    TEXT NOT NULL DEFAULT 'general'
                       CHECK (note_type IN ('general', 'admin_instruction', 'caller_update', 'call_summary', 'follow_up', 'handoff')),
          content      TEXT NOT NULL,
          is_pinned    BOOLEAN NOT NULL DEFAULT FALSE,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
          CONSTRAINT client_notes_target_check CHECK (company_id IS NOT NULL OR contact_id IS NOT NULL)
        );
        CREATE INDEX IF NOT EXISTS client_notes_company_created_idx
          ON client_notes (company_id, created_at DESC)
          WHERE company_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS client_notes_contact_created_idx
          ON client_notes (contact_id, created_at DESC)
          WHERE contact_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS client_notepad_reads (
          user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          scope_type    TEXT NOT NULL CHECK (scope_type IN ('company', 'contact')),
          scope_id      UUID NOT NULL,
          last_read_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, scope_type, scope_id)
        );
        CREATE INDEX IF NOT EXISTS client_notepad_reads_scope_idx
          ON client_notepad_reads (scope_type, scope_id, user_id);
      `);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function mapClientNote(row: Record<string, unknown>, currentUserId?: string, lastReadAt?: Date | null): ClientNote {
  const createdAt = new Date(String(row.created_at));
  const authorId = String(row.author_id);
  const isUnread =
    currentUserId != null &&
    authorId !== currentUserId &&
    (lastReadAt == null || createdAt.getTime() > lastReadAt.getTime());

  return {
    id: String(row.id),
    companyId: row.company_id ? String(row.company_id) : null,
    contactId: row.contact_id ? String(row.contact_id) : null,
    contactName: row.contact_name ? String(row.contact_name) : null,
    authorId,
    authorName: String(row.author_name ?? 'Team'),
    authorRole: String(row.author_role ?? 'sdr'),
    noteType: (VALID_NOTE_TYPES.has(String(row.note_type) as NoteType)
      ? String(row.note_type)
      : 'general') as NoteType,
    content: String(row.content ?? ''),
    isPinned: Boolean(row.is_pinned),
    createdAt: createdAt.toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
    isUnread,
  };
}

export async function markNotepadRead(
  executor: DbExecutor,
  userId: string,
  scopeType: 'company' | 'contact',
  scopeId: string,
  at?: Date
): Promise<string> {
  await ensureNotepadSchema(executor);
  const ts = at ? at.toISOString() : new Date().toISOString();
  const { rows } = await executor.query(
    `INSERT INTO client_notepad_reads (user_id, scope_type, scope_id, last_read_at)
     VALUES ($1, $2, $3, $4::timestamptz)
     ON CONFLICT (user_id, scope_type, scope_id)
     DO UPDATE SET last_read_at = GREATEST(client_notepad_reads.last_read_at, EXCLUDED.last_read_at)
     RETURNING last_read_at`,
    [userId, scopeType, scopeId, ts]
  );
  return new Date(String(rows[0].last_read_at)).toISOString();
}

export interface CreateClientNoteInput {
  companyId?: string | null;
  contactId?: string | null;
  authorId: string;
  authorRole: string;
  noteType?: NoteType;
  content: string;
  isPinned?: boolean;
}

export async function createClientNote(
  executor: DbExecutor,
  input: CreateClientNoteInput
): Promise<ClientNote | null> {
  await ensureNotepadSchema(executor);
  const trimmed = input.content.trim().slice(0, 8000);
  if (!trimmed) return null;

  let companyId = input.companyId ?? null;
  const contactId = input.contactId ?? null;

  if (!companyId && contactId) {
    const { rows } = await executor.query('SELECT company_id FROM contacts WHERE id = $1', [contactId]);
    if (rows[0]?.company_id) {
      companyId = String(rows[0].company_id);
    }
  }

  if (!companyId && !contactId) return null;

  const defaultType: NoteType = isAdminRole(input.authorRole) ? 'admin_instruction' : 'caller_update';
  const noteType: NoteType =
    input.noteType && VALID_NOTE_TYPES.has(input.noteType) ? input.noteType : defaultType;

  const { rows } = await executor.query(
    `INSERT INTO client_notes (company_id, contact_id, author_id, author_role, note_type, content, is_pinned)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [companyId, contactId, input.authorId, input.authorRole, noteType, trimmed, Boolean(input.isPinned)]
  );
  const inserted = rows[0];
  const createdAt = new Date(String(inserted.created_at));

  // Author has read their own note immediately, so only the other person gets the unread dot.
  const scopeType: 'company' | 'contact' = companyId ? 'company' : 'contact';
  const scopeId = companyId ?? contactId!;
  await markNotepadRead(executor, input.authorId, scopeType, scopeId, createdAt);

  const { rows: fullRows } = await executor.query(
    `SELECT cn.*, u.name AS author_name, ct.contact_name
     FROM client_notes cn
     JOIN users u ON u.id = cn.author_id
     LEFT JOIN contacts ct ON ct.id = cn.contact_id
     WHERE cn.id = $1`,
    [inserted.id]
  );

  return mapClientNote(fullRows[0], input.authorId, createdAt);
}

async function resolveScope(
  pool: Pool,
  user: NonNullable<Request['user']>,
  rawCompanyId: unknown,
  rawContactId: unknown
): Promise<{
  scopeType: 'company' | 'contact';
  scopeId: string;
  companyId: string | null;
  contactId: string | null;
} | null> {
  const companyIdParam = validUuid(rawCompanyId) ? String(rawCompanyId).trim() : null;
  const contactIdParam = validUuid(rawContactId) ? String(rawContactId).trim() : null;

  if (!companyIdParam && !contactIdParam) return null;

  if (contactIdParam) {
    if (!(await canAccessContact(pool, user, contactIdParam))) return null;
    const { rows } = await pool.query('SELECT company_id FROM contacts WHERE id = $1', [contactIdParam]);
    if (!rows[0]) return null;
    const resolvedCompanyId = rows[0].company_id ? String(rows[0].company_id) : null;
    if (resolvedCompanyId) {
      if (!(await canAccessCompany(pool, user, resolvedCompanyId))) return null;
      return {
        scopeType: 'company',
        scopeId: resolvedCompanyId,
        companyId: resolvedCompanyId,
        contactId: contactIdParam,
      };
    }
    return {
      scopeType: 'contact',
      scopeId: contactIdParam,
      companyId: null,
      contactId: contactIdParam,
    };
  }

  if (companyIdParam) {
    if (!(await canAccessCompany(pool, user, companyIdParam))) return null;
    return {
      scopeType: 'company',
      scopeId: companyIdParam,
      companyId: companyIdParam,
      contactId: null,
    };
  }

  return null;
}

export function registerNotepadRoutes(app: Express, pool: Pool) {
  app.get('/api/notepad/unread', requireAuth, requireCallerOrAdmin, async (req, res) => {
    await ensureNotepadSchema(pool);
    const userId = req.user!.sub;
    const isElevated = isAdminRole(req.user!.role);
    const compScope = companyScope(req.user!.role, userId, 'c', 2);

    const { rows: companyRows } = await pool.query(
      `
      SELECT
        c.id AS scope_id,
        c.company_name,
        c.stage,
        COALESCE(c.source_link, '') AS source_link,
        COALESCE(u_assigned.name, 'Unassigned') AS assigned_to_name,
        COUNT(cn.id)::int AS total_count,
        COUNT(cn.id) FILTER (
          WHERE cn.author_id <> $1
            AND (r.last_read_at IS NULL OR cn.created_at > r.last_read_at)
        )::int AS unread_count,
        MAX(cn.created_at) AS last_note_at,
        (
          SELECT cn2.content FROM client_notes cn2
          WHERE cn2.company_id = c.id
          ORDER BY cn2.created_at DESC
          LIMIT 1
        ) AS last_preview,
        (
          SELECT u2.name FROM client_notes cn2
          JOIN users u2 ON u2.id = cn2.author_id
          WHERE cn2.company_id = c.id
          ORDER BY cn2.created_at DESC
          LIMIT 1
        ) AS last_author_name,
        (
          SELECT cn2.author_role FROM client_notes cn2
          WHERE cn2.company_id = c.id
          ORDER BY cn2.created_at DESC
          LIMIT 1
        ) AS last_author_role
      FROM companies c
      LEFT JOIN users u_assigned ON u_assigned.id = c.assigned_to
      JOIN client_notes cn ON cn.company_id = c.id
      LEFT JOIN client_notepad_reads r
        ON r.user_id = $1 AND r.scope_type = 'company' AND r.scope_id = c.id
      WHERE TRUE ${compScope.sql}
      GROUP BY c.id, c.company_name, c.stage, c.source_link, u_assigned.name
      `,
      [userId, ...compScope.values]
    );

    const contactScopeWhere = isElevated
      ? ''
      : 'AND ct.created_by = $2';
    const contactParams = isElevated ? [userId] : [userId, userId];

    const { rows: contactRows } = await pool.query(
      `
      SELECT
        ct.id AS scope_id,
        ct.contact_name,
        COUNT(cn.id)::int AS total_count,
        COUNT(cn.id) FILTER (
          WHERE cn.author_id <> $1
            AND (r.last_read_at IS NULL OR cn.created_at > r.last_read_at)
        )::int AS unread_count,
        MAX(cn.created_at) AS last_note_at,
        (
          SELECT cn2.content FROM client_notes cn2
          WHERE cn2.contact_id = ct.id AND cn2.company_id IS NULL
          ORDER BY cn2.created_at DESC
          LIMIT 1
        ) AS last_preview,
        (
          SELECT u2.name FROM client_notes cn2
          JOIN users u2 ON u2.id = cn2.author_id
          WHERE cn2.contact_id = ct.id AND cn2.company_id IS NULL
          ORDER BY cn2.created_at DESC
          LIMIT 1
        ) AS last_author_name,
        (
          SELECT cn2.author_role FROM client_notes cn2
          WHERE cn2.contact_id = ct.id AND cn2.company_id IS NULL
          ORDER BY cn2.created_at DESC
          LIMIT 1
        ) AS last_author_role
      FROM contacts ct
      JOIN client_notes cn ON cn.contact_id = ct.id AND cn.company_id IS NULL
      LEFT JOIN client_notepad_reads r
        ON r.user_id = $1 AND r.scope_type = 'contact' AND r.scope_id = ct.id
      WHERE ct.company_id IS NULL ${contactScopeWhere}
      GROUP BY ct.id, ct.contact_name
      `,
      contactParams
    );

    const byCompany: Record<string, NotepadScopeMeta> = {};
    const byContact: Record<string, NotepadScopeMeta> = {};
    const recentUnread: UnreadNotepadEntry[] = [];
    let totalUnreadCount = 0;
    let unreadClientsCount = 0;

    for (const r of companyRows) {
      const id = String(r.scope_id);
      const unreadCount = Number(r.unread_count ?? 0);
      const totalCount = Number(r.total_count ?? 0);
      const lastNoteAt = r.last_note_at ? new Date(String(r.last_note_at)).toISOString() : null;
      const lastAuthorName = r.last_author_name ? String(r.last_author_name) : null;
      const lastAuthorRole = r.last_author_role ? String(r.last_author_role) : null;
      const lastPreview = r.last_preview ? String(r.last_preview) : null;

      byCompany[id] = {
        unreadCount,
        totalCount,
        lastNoteAt,
        lastAuthorName,
        lastAuthorRole,
        lastPreview,
      };
      if (unreadCount > 0) {
        totalUnreadCount += unreadCount;
        unreadClientsCount += 1;
        recentUnread.push({
          scopeType: 'company',
          scopeId: id,
          companyId: id,
          companyName: String(r.company_name),
          contactId: null,
          contactName: null,
          sourceLink: normalizeSourceLabel(String(r.source_link ?? '')),
          stage: String(r.stage ?? ''),
          assignedToName: String(r.assigned_to_name ?? 'Unassigned'),
          unreadCount,
          totalCount,
          lastNoteAt: lastNoteAt ?? new Date().toISOString(),
          lastAuthorName: lastAuthorName ?? 'Team',
          lastAuthorRole: lastAuthorRole ?? 'sdr',
          lastPreview: lastPreview ?? '',
        });
      }
    }

    for (const r of contactRows) {
      const id = String(r.scope_id);
      const unreadCount = Number(r.unread_count ?? 0);
      const totalCount = Number(r.total_count ?? 0);
      const lastNoteAt = r.last_note_at ? new Date(String(r.last_note_at)).toISOString() : null;
      const lastAuthorName = r.last_author_name ? String(r.last_author_name) : null;
      const lastAuthorRole = r.last_author_role ? String(r.last_author_role) : null;
      const lastPreview = r.last_preview ? String(r.last_preview) : null;

      byContact[id] = {
        unreadCount,
        totalCount,
        lastNoteAt,
        lastAuthorName,
        lastAuthorRole,
        lastPreview,
      };
      if (unreadCount > 0) {
        totalUnreadCount += unreadCount;
        unreadClientsCount += 1;
        recentUnread.push({
          scopeType: 'contact',
          scopeId: id,
          companyId: null,
          companyName: null,
          contactId: id,
          contactName: String(r.contact_name),
          sourceLink: '',
          stage: '',
          assignedToName: 'Team',
          unreadCount,
          totalCount,
          lastNoteAt: lastNoteAt ?? new Date().toISOString(),
          lastAuthorName: lastAuthorName ?? 'Team',
          lastAuthorRole: lastAuthorRole ?? 'sdr',
          lastPreview: lastPreview ?? '',
        });
      }
    }

    recentUnread.sort((a, b) => b.lastNoteAt.localeCompare(a.lastNoteAt));

    res.json({
      totalUnreadCount,
      unreadClientsCount,
      byCompany,
      byContact,
      recentUnread: recentUnread.slice(0, 25),
    });
  });

  app.get('/api/notepad', requireAuth, requireCallerOrAdmin, async (req, res) => {
    await ensureNotepadSchema(pool);
    const scope = await resolveScope(pool, req.user!, req.query.companyId, req.query.contactId);
    if (!scope) {
      res.status(404).json({ error: 'Client notepad not found.' });
      return;
    }

    const userId = req.user!.sub;
    const { rows: readRows } = await pool.query(
      `SELECT last_read_at FROM client_notepad_reads WHERE user_id = $1 AND scope_type = $2 AND scope_id = $3`,
      [userId, scope.scopeType, scope.scopeId]
    );
    const lastReadAt = readRows[0]?.last_read_at ? new Date(String(readRows[0].last_read_at)) : null;

    const { rows: noteRows } = await pool.query(
      scope.scopeType === 'company'
        ? `SELECT cn.*, u.name AS author_name, ct.contact_name
           FROM client_notes cn
           JOIN users u ON u.id = cn.author_id
           LEFT JOIN contacts ct ON ct.id = cn.contact_id
           WHERE cn.company_id = $1
           ORDER BY cn.is_pinned DESC, cn.created_at DESC
           LIMIT 300`
        : `SELECT cn.*, u.name AS author_name, ct.contact_name
           FROM client_notes cn
           JOIN users u ON u.id = cn.author_id
           LEFT JOIN contacts ct ON ct.id = cn.contact_id
           WHERE cn.contact_id = $1 AND cn.company_id IS NULL
           ORDER BY cn.is_pinned DESC, cn.created_at DESC
           LIMIT 300`,
      [scope.scopeId]
    );

    let companySummary: Record<string, unknown> | null = null;
    if (scope.companyId) {
      const { rows: compRows } = await pool.query(
        `SELECT c.id, c.company_name, c.stage, c.source_link, c.next_follow_up, c.notes,
                u.name AS assigned_to_name
         FROM companies c
         LEFT JOIN users u ON u.id = c.assigned_to
         WHERE c.id = $1`,
        [scope.companyId]
      );
      if (compRows[0]) {
        companySummary = {
          id: String(compRows[0].id),
          companyName: String(compRows[0].company_name),
          stage: String(compRows[0].stage),
          sourceLink: normalizeSourceLabel(String(compRows[0].source_link ?? '')),
          nextFollowUp: compRows[0].next_follow_up ? String(compRows[0].next_follow_up).slice(0, 10) : null,
          assignedToName: String(compRows[0].assigned_to_name ?? 'Unassigned'),
          legacyNotes: String(compRows[0].notes ?? ''),
        };
      }
    }

    let contactSummary: Record<string, unknown> | null = null;
    if (scope.contactId) {
      const { rows: ctRows } = await pool.query(
        `SELECT id, contact_name, phone, email, contact_status, next_follow_up, notes
         FROM contacts WHERE id = $1`,
        [scope.contactId]
      );
      if (ctRows[0]) {
        contactSummary = {
          id: String(ctRows[0].id),
          contactName: String(ctRows[0].contact_name),
          phone: String(ctRows[0].phone ?? ''),
          email: String(ctRows[0].email ?? ''),
          contactStatus: String(ctRows[0].contact_status ?? ''),
          nextFollowUp: ctRows[0].next_follow_up ? String(ctRows[0].next_follow_up).slice(0, 10) : null,
          legacyNotes: String(ctRows[0].notes ?? ''),
        };
      }
    }

    const notes = noteRows.map((row) => mapClientNote(row, userId, lastReadAt));
    const unreadCount = notes.filter((n) => n.isUnread).length;

    res.json({
      scopeType: scope.scopeType,
      scopeId: scope.scopeId,
      company: companySummary,
      contact: contactSummary,
      notes,
      unreadCount,
      lastReadAt: lastReadAt ? lastReadAt.toISOString() : null,
    });
  });

  app.post('/api/notepad', requireAuth, requireCallerOrAdmin, requireCsrf, async (req, res) => {
    await ensureNotepadSchema(pool);
    const scope = await resolveScope(pool, req.user!, req.body?.companyId, req.body?.contactId);
    if (!scope) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      res.status(400).json({ error: 'Notepad entry cannot be empty.' });
      return;
    }

    const rawType = typeof req.body?.noteType === 'string' ? req.body.noteType.trim() : '';
    const noteType: NoteType = VALID_NOTE_TYPES.has(rawType as NoteType)
      ? (rawType as NoteType)
      : isAdminRole(req.user!.role)
        ? 'admin_instruction'
        : 'caller_update';

    const note = await createClientNote(pool, {
      companyId: scope.companyId,
      contactId: scope.contactId,
      authorId: req.user!.sub,
      authorRole: req.user!.role,
      noteType,
      content,
      isPinned: Boolean(req.body?.isPinned),
    });

    if (!note) {
      res.status(400).json({ error: 'Could not save notepad entry.' });
      return;
    }

    const snippet = noteSnippet(content);
    await logActivity({
      userId: req.user!.sub,
      sessionId: req.user!.sid,
      eventType: scope.companyId ? 'company.note_added' : 'contact.note_added',
      entityType: scope.companyId ? 'company' : 'contact',
      entityId: scope.scopeId,
      summary: snippet ? `Notepad updated: "${snippet}"` : 'Notepad updated',
      payload: {
        noteId: note.id,
        noteType,
        note: content.slice(0, 1000),
        companyId: scope.companyId,
        contactId: scope.contactId,
      },
    });

    res.status(201).json({ note });
  });

  app.patch('/api/notepad/:noteId', requireAuth, requireCallerOrAdmin, requireCsrf, async (req, res) => {
    await ensureNotepadSchema(pool);
    const noteId = String(req.params.noteId ?? '');
    if (!validUuid(noteId)) {
      res.status(400).json({ error: 'Invalid note ID.' });
      return;
    }
    const { rows } = await pool.query('SELECT * FROM client_notes WHERE id = $1', [noteId]);
    const existing = rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    const hasAccess = existing.company_id
      ? await canAccessCompany(pool, req.user!, String(existing.company_id))
      : existing.contact_id
        ? await canAccessContact(pool, req.user!, String(existing.contact_id))
        : false;
    if (!hasAccess) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }

    const updates: string[] = [];
    const values: unknown[] = [];

    if (typeof req.body?.content === 'string') {
      if (String(existing.author_id) !== req.user!.sub && !isAdminRole(req.user!.role)) {
        res.status(403).json({ error: 'Only the author or an Admin can edit note text.' });
        return;
      }
      const content = req.body.content.trim().slice(0, 8000);
      if (!content) {
        res.status(400).json({ error: 'Note content cannot be empty.' });
        return;
      }
      values.push(content);
      updates.push(`content = $${values.length}`);
    }

    if (typeof req.body?.isPinned === 'boolean') {
      values.push(req.body.isPinned);
      updates.push(`is_pinned = $${values.length}`);
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'No changes provided.' });
      return;
    }

    updates.push('updated_at = now()');
    values.push(noteId);

    await pool.query(
      `UPDATE client_notes SET ${updates.join(', ')} WHERE id = $${values.length}`,
      values
    );

    const { rows: fullRows } = await pool.query(
      `SELECT cn.*, u.name AS author_name, ct.contact_name
       FROM client_notes cn
       JOIN users u ON u.id = cn.author_id
       LEFT JOIN contacts ct ON ct.id = cn.contact_id
       WHERE cn.id = $1`,
      [noteId]
    );
    const noteRow = fullRows[0];
    const scopeType = noteRow?.company_id ? 'company' : 'contact';
    const scopeId = noteRow?.company_id ? String(noteRow.company_id) : String(noteRow?.contact_id ?? '');
    const { rows: readRows } = scopeId
      ? await pool.query(
          `SELECT last_read_at FROM client_note_reads WHERE user_id = $1 AND scope_type = $2 AND scope_id = $3`,
          [req.user!.sub, scopeType, scopeId]
        )
      : { rows: [] };
    const lastReadAt = readRows[0]?.last_read_at ? new Date(String(readRows[0].last_read_at)) : null;
    res.json({ note: mapClientNote(noteRow, req.user!.sub, lastReadAt) });
  });

  app.delete('/api/notepad/:noteId', requireAuth, requireCallerOrAdmin, requireCsrf, async (req, res) => {
    await ensureNotepadSchema(pool);
    const noteId = String(req.params.noteId ?? '');
    if (!validUuid(noteId)) {
      res.status(400).json({ error: 'Invalid note ID.' });
      return;
    }
    const { rows } = await pool.query('SELECT * FROM client_notes WHERE id = $1', [noteId]);
    const existing = rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    const hasAccess = existing.company_id
      ? await canAccessCompany(pool, req.user!, String(existing.company_id))
      : existing.contact_id
        ? await canAccessContact(pool, req.user!, String(existing.contact_id))
        : false;
    if (!hasAccess) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    if (String(existing.author_id) !== req.user!.sub && !isAdminRole(req.user!.role)) {
      res.status(403).json({ error: 'Only the author or an Admin can delete this note.' });
      return;
    }
    await pool.query('DELETE FROM client_notes WHERE id = $1', [noteId]);
    res.status(204).end();
  });

  app.post('/api/notepad/read', requireAuth, requireCallerOrAdmin, requireCsrf, async (req, res) => {
    await ensureNotepadSchema(pool);
    const scope = await resolveScope(pool, req.user!, req.body?.companyId, req.body?.contactId);
    if (!scope) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const lastReadAt = await markNotepadRead(pool, req.user!.sub, scope.scopeType, scope.scopeId);
    res.json({ ok: true, scopeType: scope.scopeType, scopeId: scope.scopeId, lastReadAt });
  });

  // ─── Admin Client Flow & CRM Sources Intelligence ──────────────────────────
  app.get('/api/admin/client-flow', requireAuth, requireAdmin, async (req, res) => {
    await ensureNotepadSchema(pool);
    const adminId = req.user!.sub;
    const filterCallerId =
      typeof req.query.callerId === 'string' && validUuid(req.query.callerId)
        ? req.query.callerId.trim()
        : 'all';
    const filterSource =
      typeof req.query.source === 'string' && req.query.source.trim() && req.query.source !== 'all'
        ? req.query.source.trim()
        : 'all';
    const filterStage =
      typeof req.query.stage === 'string' && req.query.stage.trim() && req.query.stage !== 'all'
        ? req.query.stage.trim()
        : 'all';
    const unreadOnly = req.query.unreadOnly === 'true';
    const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const [companiesRes, callersRes] = await Promise.all([
      pool.query(
        `
        SELECT
          c.id,
          c.company_name,
          c.stage,
          COALESCE(c.intent, '') AS intent,
          COALESCE(c.industry, '') AS industry,
          COALESCE(c.location, '') AS location,
          COALESCE(c.source_link, '') AS source_link,
          c.assigned_to,
          COALESCE(u.name, 'Unassigned') AS assigned_to_name,
          c.next_follow_up,
          c.last_contacted,
          c.created_at,
          c.updated_at,
          (SELECT COUNT(*)::int FROM contacts ct WHERE ct.company_id = c.id) AS contact_count,
          pc.id AS pc_id,
          pc.contact_name AS pc_name,
          pc.phone AS pc_phone,
          pc.email AS pc_email,
          pc.contact_status AS pc_status,
          pc.next_follow_up AS pc_next_follow_up,
          (SELECT COUNT(*)::int FROM call_logs cl WHERE cl.company_id = c.id) AS total_calls,
          lc.occurred_at AS lc_occurred_at,
          lc.outcome AS lc_outcome,
          lc.notes AS lc_notes,
          lc.duration_seconds AS lc_duration_seconds,
          lc.caller_name AS lc_caller_name,
          (SELECT COUNT(*)::int FROM client_notes cn WHERE cn.company_id = c.id) AS total_notes,
          (
            SELECT COUNT(*)::int
            FROM client_notes cn
            LEFT JOIN client_notepad_reads r
              ON r.user_id = $1 AND r.scope_type = 'company' AND r.scope_id = c.id
            WHERE cn.company_id = c.id
              AND cn.author_id <> $1
              AND (r.last_read_at IS NULL OR cn.created_at > r.last_read_at)
          ) AS unread_notes,
          ln.id AS ln_id,
          ln.content AS ln_content,
          ln.note_type AS ln_note_type,
          ln.author_role AS ln_author_role,
          ln.created_at AS ln_created_at,
          ln.author_name AS ln_author_name,
          la.event_type AS la_event_type,
          la.summary AS la_summary,
          la.created_at AS la_created_at,
          la.user_name AS la_user_name,
          lh.id AS lh_id,
          lh.project_title AS lh_title,
          lh.status AS lh_status,
          lh.updated_at AS lh_updated_at,
          lh.submitter_name AS lh_submitter_name
        FROM companies c
        LEFT JOIN users u ON u.id = c.assigned_to
        LEFT JOIN LATERAL (
          SELECT ct.id, ct.contact_name, ct.phone, ct.email, ct.contact_status, ct.next_follow_up
          FROM contacts ct
          WHERE ct.company_id = c.id
          ORDER BY ct.champion DESC, ct.created_at ASC
          LIMIT 1
        ) pc ON TRUE
        LEFT JOIN LATERAL (
          SELECT cl.occurred_at, cl.outcome, cl.notes, cl.duration_seconds, cu.name AS caller_name
          FROM call_logs cl
          JOIN users cu ON cu.id = cl.caller_id
          WHERE cl.company_id = c.id
          ORDER BY cl.occurred_at DESC
          LIMIT 1
        ) lc ON TRUE
        LEFT JOIN LATERAL (
          SELECT cn.id, cn.content, cn.note_type, cn.author_role, cn.created_at, nu.name AS author_name
          FROM client_notes cn
          JOIN users nu ON nu.id = cn.author_id
          WHERE cn.company_id = c.id
          ORDER BY cn.created_at DESC
          LIMIT 1
        ) ln ON TRUE
        LEFT JOIN LATERAL (
          SELECT ae.event_type, ae.summary, ae.created_at, au.name AS user_name
          FROM activity_events ae
          JOIN users au ON au.id = ae.user_id
          WHERE (ae.entity_type = 'company' AND ae.entity_id = c.id)
             OR (ae.entity_type = 'contact' AND ae.entity_id IN (SELECT id FROM contacts WHERE company_id = c.id))
          ORDER BY ae.created_at DESC
          LIMIT 1
        ) la ON TRUE
        LEFT JOIN LATERAL (
          SELECT h.id, h.project_title, h.status, h.updated_at, hu.name AS submitter_name
          FROM project_handoffs h
          JOIN users hu ON hu.id = h.submitted_by
          WHERE h.company_id = c.id
          ORDER BY h.created_at DESC
          LIMIT 1
        ) lh ON TRUE
        ORDER BY GREATEST(
          c.updated_at,
          COALESCE(ln.created_at, c.updated_at),
          COALESCE(lc.occurred_at, c.updated_at),
          COALESCE(la.created_at, c.updated_at)
        ) DESC
        `,
        [adminId]
      ),
      pool.query(
        `
        SELECT
          u.id,
          u.name,
          u.email,
          (SELECT COUNT(*)::int FROM companies c WHERE c.assigned_to = u.id) AS lead_count,
          (SELECT COUNT(*)::int FROM call_logs cl WHERE cl.caller_id = u.id) AS calls_count,
          (SELECT COUNT(*)::int FROM client_notes cn WHERE cn.author_id = u.id) AS notes_count
        FROM users u
        WHERE u.role = 'sdr'
        ORDER BY u.name ASC
        `
      ),
    ]);

    const allClients: AdminClientFlowItem[] = companiesRes.rows.map((r) => {
      const normalizedSource = normalizeSourceLabel(String(r.source_link ?? '')) || 'Direct / Unspecified';
      return {
        companyId: String(r.id),
        companyName: String(r.company_name),
        stage: String(r.stage),
        intent: String(r.intent ?? ''),
        industry: String(r.industry ?? ''),
        location: String(r.location ?? ''),
        sourceLink: normalizedSource,
        assignedToId: r.assigned_to ? String(r.assigned_to) : null,
        assignedToName: String(r.assigned_to_name ?? 'Unassigned'),
        nextFollowUp: r.next_follow_up ? String(r.next_follow_up).slice(0, 10) : null,
        lastContacted: r.last_contacted ? String(r.last_contacted).slice(0, 10) : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        updatedAt: new Date(String(r.updated_at)).toISOString(),
        contactCount: Number(r.contact_count ?? 0),
        primaryContact: r.pc_id
          ? {
              id: String(r.pc_id),
              name: String(r.pc_name),
              phone: String(r.pc_phone ?? ''),
              email: String(r.pc_email ?? ''),
              status: String(r.pc_status ?? ''),
              nextFollowUp: r.pc_next_follow_up ? String(r.pc_next_follow_up).slice(0, 10) : null,
            }
          : null,
        totalCalls: Number(r.total_calls ?? 0),
        lastCall: r.lc_occurred_at
          ? {
              occurredAt: new Date(String(r.lc_occurred_at)).toISOString(),
              outcome: String(r.lc_outcome ?? ''),
              notes: String(r.lc_notes ?? ''),
              callerName: String(r.lc_caller_name ?? ''),
              durationSeconds: r.lc_duration_seconds == null ? null : Number(r.lc_duration_seconds),
            }
          : null,
        totalNotes: Number(r.total_notes ?? 0),
        unreadNotes: Number(r.unread_notes ?? 0),
        latestNote: r.ln_id
          ? {
              id: String(r.ln_id),
              content: String(r.ln_content ?? ''),
              noteType: (VALID_NOTE_TYPES.has(String(r.ln_note_type) as NoteType)
                ? String(r.ln_note_type)
                : 'general') as NoteType,
              authorName: String(r.ln_author_name ?? 'Team'),
              authorRole: String(r.ln_author_role ?? 'sdr'),
              createdAt: new Date(String(r.ln_created_at)).toISOString(),
            }
          : null,
        latestActivity: r.la_event_type
          ? {
              eventType: String(r.la_event_type),
              summary: String(r.la_summary ?? ''),
              userName: String(r.la_user_name ?? 'Team'),
              createdAt: new Date(String(r.la_created_at)).toISOString(),
            }
          : null,
        handoff: r.lh_id
          ? {
              id: String(r.lh_id),
              title: String(r.lh_title ?? ''),
              status: String(r.lh_status ?? ''),
              submitterName: String(r.lh_submitter_name ?? ''),
              updatedAt: new Date(String(r.lh_updated_at)).toISOString(),
            }
          : null,
      };
    });

    // Aggregate source breakdown across caller-filtered scope so Admin sees exact source performance per user or agency-wide.
    const callerScopedClients =
      filterCallerId === 'all'
        ? allClients
        : allClients.filter((c) => c.assignedToId === filterCallerId);

    const sourceMap = new Map<string, SourceBreakdownItem>();
    for (const c of callerScopedClients) {
      const existing = sourceMap.get(c.sourceLink) ?? {
        source: c.sourceLink,
        totalLeads: 0,
        contactedLeads: 0,
        qualifiedLeads: 0,
        convertedLeads: 0,
        unreadUpdates: 0,
        totalCalls: 0,
      };
      existing.totalLeads += 1;
      if (c.lastContacted || c.totalCalls > 0) existing.contactedLeads += 1;
      if (c.stage === 'Qualified' || c.stage === 'Handoff Submitted') existing.qualifiedLeads += 1;
      if (c.stage === 'Converted' || c.stage === 'Closed Won') existing.convertedLeads += 1;
      if (c.unreadNotes > 0) existing.unreadUpdates += 1;
      existing.totalCalls += c.totalCalls;
      sourceMap.set(c.sourceLink, existing);
    }

    const sources = [...sourceMap.values()].sort((a, b) => b.totalLeads - a.totalLeads);

    const clients = callerScopedClients.filter((c) => {
      if (filterSource !== 'all' && c.sourceLink !== filterSource) return false;
      if (filterStage !== 'all' && c.stage !== filterStage) return false;
      if (unreadOnly && c.unreadNotes === 0) return false;
      if (search) {
        const hay = [
          c.companyName,
          c.sourceLink,
          c.assignedToName,
          c.stage,
          c.primaryContact?.name ?? '',
          c.primaryContact?.phone ?? '',
          c.latestNote?.content ?? '',
          c.lastCall?.notes ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const stages = Array.from(new Set(callerScopedClients.map((c) => c.stage))).filter(Boolean);

    res.json({
      sources,
      stages,
      callers: callersRes.rows.map((u) => ({
        id: String(u.id),
        name: String(u.name),
        email: String(u.email),
        leadCount: Number(u.lead_count ?? 0),
        callsCount: Number(u.calls_count ?? 0),
        notesCount: Number(u.notes_count ?? 0),
      })),
      clients,
    });
  });
}
