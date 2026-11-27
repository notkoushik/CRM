-- Idempotent Supabase / PostgreSQL migration for Collaborative Client Notepad & Read Notifications
-- Safe to run directly in Supabase SQL Editor or via psql.

CREATE TABLE IF NOT EXISTS public.client_notes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  contact_id   UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  author_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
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
  ON public.client_notes (company_id, created_at DESC)
  WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS client_notes_contact_created_idx
  ON public.client_notes (contact_id, created_at DESC)
  WHERE contact_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.client_notepad_reads (
  user_id       UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope_type    TEXT NOT NULL CHECK (scope_type IN ('company', 'contact')),
  scope_id      UUID NOT NULL,
  last_read_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope_type, scope_id)
);

CREATE INDEX IF NOT EXISTS client_notepad_reads_scope_idx
  ON public.client_notepad_reads (scope_type, scope_id, user_id);
