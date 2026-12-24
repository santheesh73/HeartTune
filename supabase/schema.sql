create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text,
  full_name text,
  avatar_url text,
  is_banned boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.liked_songs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id text not null,
  song_title text not null,
  artist_name text not null,
  album_name text,
  image_url text,
  audio_url text,
  duration text,
  source text not null default 'jiosaavn',
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.user_playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text,
  cover_image text,
  is_public boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.playlist_songs (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null references public.user_playlists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id text not null,
  song_title text not null,
  artist_name text not null,
  album_name text,
  image_url text,
  audio_url text,
  duration text,
  position integer not null default 0,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.recently_played (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id text not null,
  song_title text not null,
  artist_name text not null,
  album_name text,
  image_url text,
  audio_url text,
  duration text,
  played_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.downloads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id text not null,
  song_title text not null,
  artist_name text not null,
  album_name text,
  image_url text,
  audio_url text,
  duration text,
  downloaded_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.security_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  action text,
  metadata jsonb not null default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists liked_songs_user_song_idx
  on public.liked_songs(user_id, song_id);

create unique index if not exists playlist_songs_playlist_song_idx
  on public.playlist_songs(playlist_id, song_id);

create unique index if not exists downloads_user_song_idx
  on public.downloads(user_id, song_id);

alter table public.profiles enable row level security;
alter table public.liked_songs enable row level security;
alter table public.user_playlists enable row level security;
alter table public.playlist_songs enable row level security;
alter table public.recently_played enable row level security;
alter table public.downloads enable row level security;
alter table public.security_logs enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "liked_songs_manage_own" on public.liked_songs;
create policy "liked_songs_manage_own"
  on public.liked_songs for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_playlists_select_owner_or_public" on public.user_playlists;
create policy "user_playlists_select_owner_or_public"
  on public.user_playlists for select
  to authenticated
  using (is_public = true or auth.uid() = user_id);

drop policy if exists "user_playlists_manage_own" on public.user_playlists;
create policy "user_playlists_manage_own"
  on public.user_playlists for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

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

drop policy if exists "playlist_songs_manage_own" on public.playlist_songs;
create policy "playlist_songs_manage_own"
  on public.playlist_songs for all
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.user_playlists playlists
      where playlists.id = playlist_songs.playlist_id
        and playlists.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.user_playlists playlists
      where playlists.id = playlist_songs.playlist_id
        and playlists.user_id = auth.uid()
    )
  );

drop policy if exists "recently_played_manage_own" on public.recently_played;
create policy "recently_played_manage_own"
  on public.recently_played for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "downloads_manage_own" on public.downloads;
create policy "downloads_manage_own"
  on public.downloads for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Failed sign-ins happen without a session, so they go through a function instead of
-- opening the table to anonymous inserts. The server fills in the IP address and
-- browser, and records at most 20 per IP address per hour.
drop policy if exists "security_logs_insert_own_or_anonymous" on public.security_logs;
drop policy if exists "security_logs_insert_own" on public.security_logs;
create policy "security_logs_insert_own"
  on public.security_logs for insert
  to authenticated
  with check (auth.uid() = user_id);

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

drop policy if exists "security_logs_select_admin" on public.security_logs;
create policy "security_logs_select_admin"
  on public.security_logs for select
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "security_logs_no_client_update" on public.security_logs;
create policy "security_logs_no_client_update"
  on public.security_logs for update
  using (false)
  with check (false);

drop policy if exists "security_logs_no_client_delete" on public.security_logs;
create policy "security_logs_no_client_delete"
  on public.security_logs for delete
  using (false);

-- Users can edit their own profile, but not is_banned. API roles only: the dashboard
-- and service_role can still ban and unban.
create or replace function public.protect_profile_ban_flag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.is_banned := false;
    else
      new.is_banned := old.is_banned;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_ban_flag on public.profiles;
create trigger protect_profile_ban_flag
  before insert or update on public.profiles
  for each row execute function public.protect_profile_ban_flag();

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

alter publication supabase_realtime add table public.profiles;

create table if not exists public.liked_albums (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  album_id text not null,
  album_name text not null,
  artist_name text not null,
  image_url text,
  year text,
  created_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists liked_albums_user_album_idx
  on public.liked_albums(user_id, album_id);

alter table public.liked_albums enable row level security;

drop policy if exists "liked_albums_manage_own" on public.liked_albums;
create policy "liked_albums_manage_own"
  on public.liked_albums for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.search_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  query text not null,
  type text not null default 'all',
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists search_history_user_created_idx
  on public.search_history(user_id, created_at desc);

alter table public.search_history enable row level security;

drop policy if exists "search_history_manage_own" on public.search_history;
create policy "search_history_manage_own"
  on public.search_history for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- PostgREST API Grants so client requests are permitted through RLS
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;
grant all on all sequences in schema public to anon, authenticated;
grant all on all routines in schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant all on routines to anon, authenticated;

-- Force PostgREST to reload schema cache
notify pgrst, 'reload schema';

