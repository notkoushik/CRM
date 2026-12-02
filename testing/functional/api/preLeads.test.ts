import { describe, expect, it } from 'vitest';
import { api, loginAsCookie, SEED } from './helpers';

describe('pre-leads WhatsApp & voice triage workflow', () => {
  it('supports copy-paste WhatsApp add, caller acknowledge, parallel voice notes, multi-call triage, and lead conversion', async () => {
    const adminSession = await loginAsCookie(SEED.founder);
    const callerSession = await loginAsCookie(SEED.sdr);
    const tail = String(Date.now()).slice(-8);
    const phone1 = `+91 98${tail}`;
    const phone2 = `+91 97${tail}`;

    // 1. Admin pastes WhatsApp number + spoken voice-to-text note + small audio clip
    const tinyAudio = Buffer.from('fake-webm-voice-clip').toString('base64');
    const created1 = await api<{
      preLead: {
        id: string;
        phone: string;
        needsCallerAck: boolean;
        status: string;
        callCount: number;
      };
      notes: Array<{ id: string; content: string; hasAudio: boolean; audioUrl: string | null }>;
    }>('/api/pre-leads', {
      body: {
        phone: phone1,
        noteContent: 'Client pinged on WhatsApp asking for pricing and timeline.',
        noteKind: 'voice_transcript',
        audioBase64: `data:audio/webm;base64,${tinyAudio}`,
        audioMime: 'audio/webm',
        audioDurationSec: 8,
      },
      session: adminSession,
    });

    expect(created1.status).toBe(201);
    expect(created1.data.preLead.needsCallerAck).toBe(true);
    expect(created1.data.preLead.status).toBe('new');
    expect(created1.data.notes[0]?.hasAudio).toBe(true);
    expect(created1.data.notes[0]?.audioUrl).toBeTruthy();

    const preLeadId1 = created1.data.preLead.id;

    // 2. Duplicate active WhatsApp number returns 409 conflict
    const dupRes = await api<{ error: string }>('/api/pre-leads', {
      body: { phone: phone1 },
      session: adminSession,
    });
    expect(dupRes.status).toBe(409);

    // 3. Caller sees it in Pre-Leads summary & acknowledges
    const summaryBefore = await api<{ needsAckCount: number; attentionCount: number }>(
      '/api/pre-leads/summary',
      { session: callerSession }
    );
    expect(summaryBefore.status).toBe(200);
    expect(summaryBefore.data.needsAckCount).toBeGreaterThanOrEqual(1);

    const acked = await api<{
      preLead: { needsCallerAck: boolean; status: string; acknowledgedByName: string | null };
    }>(`/api/pre-leads/${preLeadId1}/acknowledge`, {
      body: {},
      session: callerSession,
    });
    expect(acked.status).toBe(200);
    expect(acked.data.preLead.needsCallerAck).toBe(false);
    expect(acked.data.preLead.status).toBe('in_progress');
    expect(acked.data.preLead.acknowledgedByName).toBeTruthy();

    // 4. Caller adds a voice-to-text note + logs 2 call attempts
    const callerReply = await api<{
      preLead: { callCount: number; unreadCount: number };
      notes: Array<{ content: string }>;
    }>(`/api/pre-leads/${preLeadId1}/notes`, {
      body: {
        content: 'Spoke on phone, client asked to follow up tomorrow.',
        noteKind: 'voice_transcript',
        logCall: true,
      },
      session: callerSession,
    });
    expect(callerReply.status).toBe(201);
    expect(callerReply.data.preLead.callCount).toBe(1);

    const secondCall = await api<{ preLead: { callCount: number } }>(
      `/api/pre-leads/${preLeadId1}/call`,
      { body: { outcome: 'No answer on 2nd attempt' }, session: callerSession }
    );
    expect(secondCall.status).toBe(200);
    expect(secondCall.data.preLead.callCount).toBe(2);

    // 5. After multiple calls with no conversion, Admin marks it Not Interested right on Pre-Leads
    const closed = await api<{ preLead: { status: string; statusReason: string } }>(
      `/api/pre-leads/${preLeadId1}`,
      {
        method: 'PATCH',
        body: {
          status: 'not_interested',
          statusReason: 'Not interested after 2 calls',
        },
        session: adminSession,
      }
    );
    expect(closed.status).toBe(200);
    expect(closed.data.preLead.status).toBe('not_interested');

    // 6. Second WhatsApp pre-lead converts cleanly into a Lead (Company + Contact + Notepad)
    const created2 = await api<{ preLead: { id: string } }>('/api/pre-leads', {
      body: {
        phone: phone2,
        clientName: 'Riya Sharma',
        noteContent: 'Wants CRM + WhatsApp automation demo this Friday.',
      },
      session: adminSession,
    });
    expect(created2.status).toBe(201);

    const converted = await api<{
      preLead: { status: string; convertedCompanyId: string | null };
      companyId: string;
      contactId: string;
      companyName: string;
    }>(`/api/pre-leads/${created2.data.preLead.id}/convert`, {
      body: {
        companyName: `Riya Wellness ${tail}`,
        contactName: 'Riya Sharma',
        intent: 'Hot',
      },
      session: callerSession,
    });
    expect(converted.status).toBe(201);
    expect(converted.data.preLead.status).toBe('converted');
    expect(converted.data.preLead.convertedCompanyId).toBe(converted.data.companyId);

    // Verify note carried over into Lead's Client Notepad
    const notepad = await api<{ notes: Array<{ content: string }> }>(
      `/api/notepad?companyId=${converted.data.companyId}`,
      { session: adminSession }
    );
    expect(notepad.status).toBe(200);
    expect(notepad.data.notes.some((n) => n.content.includes('WhatsApp automation demo'))).toBe(
      true
    );
  });
});
