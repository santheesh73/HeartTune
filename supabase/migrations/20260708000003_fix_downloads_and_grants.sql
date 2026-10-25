-- Migration: Ensure duration column exists on downloads table, add full grants, and refresh schema cache
ALTER TABLE IF EXISTS public.downloads ADD COLUMN IF NOT EXISTS duration text;

-- Ensure RLS policies on downloads allow update
drop policy if exists "downloads_update_own" on public.downloads;
create policy "downloads_update_own" on public.downloads for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Ensure anon and authenticated have grants on all tables
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;
grant all on all sequences in schema public to anon, authenticated;
grant all on all routines in schema public to anon, authenticated;

-- Force PostgREST to reload schema cache
notify pgrst, 'reload schema';
