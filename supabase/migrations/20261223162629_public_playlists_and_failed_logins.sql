-- Signed-in users can open playlists that their owner marked public. Changing them
-- stays limited to the owner.
drop policy if exists "user_playlists_select_owner_or_public" on public.user_playlists;
create policy "user_playlists_select_owner_or_public"
  on public.user_playlists for select
  to authenticated
  using (is_public = true or auth.uid() = user_id);

drop policy if exists "playlist_songs_select_owner_or_public" on public.playlist_songs;
create policy "playlist_songs_select_owner_or_public"
  on public.playlist_songs for select
  to authenticated
  using (
    exists (
      select 1
      from public.user_playlists playlists
      where playlists.id = playlist_songs.playlist_id
        and (playlists.is_public = true or playlists.user_id = auth.uid())
    )
  );

-- Failed sign-ins happen without a session, so they go through a function instead of
-- opening the table to anonymous inserts. The server fills in the IP address and
-- browser, and records at most 20 per IP address per hour.
drop policy if exists "security_logs_insert_own_or_anonymous" on public.security_logs;
drop policy if exists "Users insert own security logs" on public.security_logs;
drop policy if exists "security_logs_insert_own" on public.security_logs;
create policy "security_logs_insert_own"
  on public.security_logs for insert
  to authenticated
  with check (auth.uid() = user_id);

alter table public.security_logs add column if not exists action text;

create index if not exists security_logs_login_failure_idx
  on public.security_logs(created_at)
  where event_type = 'login_failure';

create or replace function public.log_failed_login(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  headers json := nullif(current_setting('request.headers', true), '')::json;
  entry public.security_logs;
begin
  entry.ip_address := trim(coalesce(
    headers ->> 'cf-connecting-ip',
    split_part(headers ->> 'x-forwarded-for', ',', 1)
  ));

  if (
    select count(*)
    from public.security_logs logs
    where logs.event_type = 'login_failure'
      and logs.created_at > now() - interval '1 hour'
      and logs.ip_address is not distinct from entry.ip_address
  ) >= 20 then
    return;
  end if;

  select users.id into entry.user_id
    from auth.users users
    where users.email = lower(trim(p_email))
    limit 1;

  insert into public.security_logs (user_id, event_type, action, ip_address, user_agent)
    values (entry.user_id, 'login_failure', 'login_failure', entry.ip_address, left(headers ->> 'user-agent', 300));
end;
$$;

revoke execute on function public.log_failed_login(text) from public;
grant execute on function public.log_failed_login(text) to anon, authenticated;
