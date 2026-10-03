-- Ensure metadata column exists on public.security_logs and reload PostgREST schema cache
ALTER TABLE IF EXISTS security_logs ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
NOTIFY pgrst, 'reload schema';
