-- Setting profiles.is_banned (dashboard or service_role) now bans the account in
-- Supabase Auth: existing sessions end, and sign-in and token refresh are refused.
-- Clearing it lifts the ban.
create or replace function public.apply_profile_ban()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users
    set banned_until = case when new.is_banned then now() + interval '100 years' end
    where id = new.id;
  if new.is_banned then
    delete from auth.sessions where user_id = new.id;
  end if;
  return null;
end;
$$;

revoke execute on function public.apply_profile_ban() from public, anon, authenticated;

drop trigger if exists apply_profile_ban on public.profiles;
create trigger apply_profile_ban
  after update on public.profiles
  for each row
  when (old.is_banned is distinct from new.is_banned)
  execute function public.apply_profile_ban();

drop trigger if exists apply_profile_ban_on_insert on public.profiles;
create trigger apply_profile_ban_on_insert
  after insert on public.profiles
  for each row
  when (new.is_banned)
  execute function public.apply_profile_ban();

-- Lets the app hear about a ban while it is open. RLS still applies, so users only
-- receive changes to their own row.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;
