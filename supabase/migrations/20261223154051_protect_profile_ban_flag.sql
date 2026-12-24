-- Users may edit their own profile row, but must not be able to change is_banned.
-- RLS works on whole rows and earlier migrations grant every column, so a trigger
-- guards the column. It only applies to API roles: the dashboard and service_role
-- can still ban and unban.
alter table public.profiles
  add column if not exists is_banned boolean not null default false;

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

-- Deleting and recreating the row would also clear the flag. The app never deletes
-- profiles; they are removed with the auth user (on delete cascade).
drop policy if exists "profiles_delete_own" on public.profiles;

notify pgrst, 'reload schema';
