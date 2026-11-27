import { describe, expect, it } from 'vitest';
import { api, loginAsCookie, SEED } from './helpers';

describe('collaborative client notepad & unread notification dot', () => {
  it('notifies Caller when Admin saves a notepad update and clears dot when Caller reads it', async () => {
    const adminSession = await loginAsCookie(SEED.founder);
    const callerSession = await loginAsCookie(SEED.sdr);

    const suffix = Date.now();
    // Caller creates a lead with an Instagram source
    const created = await api<{ id: string; companyName: string; sourceLink: string }>(
      '/api/companies',
      {
        body: {
          companyName: `Notepad Test Client ${suffix}`,
          stage: 'Lead Added',
          sourceLink: 'ig',
        },
        session: callerSession,
      }
    );
    expect(created.status).toBe(201);
    expect(created.data.sourceLink).toBe('Instagram Ad');
    const companyId = created.data.id;

    // Admin saves an update in the client's notepad
    const adminNote = await api<{ note: { id: string; content: string; noteType: string } }>(
      '/api/notepad',
      {
        body: {
          companyId,
          content: 'Please ask about annual contract volume on the next call.',
          noteType: 'admin_instruction',
        },
        session: adminSession,
      }
    );
    expect(adminNote.status).toBe(201);
    expect(adminNote.data.note.noteType).toBe('admin_instruction');

    // Admin has already seen their own note -> unreadCount for Admin on this company is 0
    const adminUnread = await api<{ byCompany: Record<string, { unreadCount: number }> }>(
      '/api/notepad/unread',
      { session: adminSession }
    );
    expect(adminUnread.status).toBe(200);
    expect(adminUnread.data.byCompany[companyId]?.unreadCount ?? 0).toBe(0);

    // Caller sees unreadCount === 1 (triggers the small notification dot!)
    const callerUnreadBefore = await api<{
      totalUnreadCount: number;
      byCompany: Record<string, { unreadCount: number; lastAuthorName: string }>;
    }>('/api/notepad/unread', { session: callerSession });
    expect(callerUnreadBefore.status).toBe(200);
    expect(callerUnreadBefore.data.byCompany[companyId]?.unreadCount).toBe(1);

    // Caller opens the notepad and marks it read -> dot clears
    const callerPad = await api<{ notes: Array<{ id: string; isUnread: boolean }>; unreadCount: number }>(
      `/api/notepad?companyId=${companyId}`,
      { session: callerSession }
    );
    expect(callerPad.status).toBe(200);
    expect(callerPad.data.unreadCount).toBe(1);
    expect(callerPad.data.notes[0]?.isUnread).toBe(true);

    const markRead = await api<{ ok: boolean }>('/api/notepad/read', {
      body: { companyId },
      session: callerSession,
    });
    expect(markRead.status).toBe(200);

    const callerUnreadAfter = await api<{ byCompany: Record<string, { unreadCount: number }> }>(
      '/api/notepad/unread',
      { session: callerSession }
    );
    expect(callerUnreadAfter.data.byCompany[companyId]?.unreadCount ?? 0).toBe(0);

    // Caller saves an update back -> Admin gets the notification dot and sees it in /api/admin/client-flow
    const callerNote = await api<{ note: { id: string } }>('/api/notepad', {
      body: {
        companyId,
        content: 'Spoke with client; ready for proposal next week.',
        noteType: 'caller_update',
      },
      session: callerSession,
    });
    expect(callerNote.status).toBe(201);

    const flow = await api<{
      sources: Array<{ source: string; totalLeads: number; unreadUpdates: number }>;
      clients: Array<{ companyId: string; unreadNotes: number; sourceLink: string; latestNote: { content: string } | null }>;
    }>(`/api/admin/client-flow?source=${encodeURIComponent('Instagram Ad')}&unreadOnly=true`, {
      session: adminSession,
    });
    expect(flow.status).toBe(200);
    const entry = flow.data.clients.find((c) => c.companyId === companyId);
    expect(entry).toBeTruthy();
    expect(entry?.unreadNotes).toBe(1);
    expect(entry?.sourceLink).toBe('Instagram Ad');
    expect(entry?.latestNote?.content).toContain('ready for proposal');

    // Cleanup
    await api(`/api/companies/${companyId}`, { method: 'DELETE', session: adminSession });
  });
});
