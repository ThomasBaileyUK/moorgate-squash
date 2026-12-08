-- =====================================================================
-- Moorgate Squash — database schema for Supabase (free tier)
-- Paste this whole file into Supabase > SQL Editor > New query > Run.
-- Safe to re-run: it drops and recreates the app's functions/policies,
-- but NOT the tables (so your data is kept).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id            uuid primary key references auth.users on delete cascade,
  member_no     text not null unique,
  name          text not null,
  contact       text,                       -- optional phone / WhatsApp / email, visible to members
  bio           text,
  hand          text check (hand in ('right','left')),
  availability  text[] not null default '{}', -- e.g. {'mon-am','wed-pm'}
  level         numeric(4,2) not null default 2.00,
  start_level   numeric(4,2) not null default 2.00,
  reliability   int not null default 0,      -- 0..100 %
  played        int not null default 0,
  wins          int not null default 0,
  losses        int not null default 0,
  is_admin      boolean not null default false,
  created_at    timestamptz not null default now()
);

create table if not exists public.leagues (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  description     text,
  created_by      uuid not null references public.profiles on delete cascade,
  day_of_week     text not null default 'Any',   -- Mon..Sun or Any
  session         text not null default 'Any',   -- AM, Lunch, PM, Any
  level_min       numeric(4,2) not null default 0.5,
  level_max       numeric(4,2) not null default 7.0,
  max_players     int not null default 8 check (max_players between 2 and 40),
  best_of         int not null default 5 check (best_of in (3,5)),
  points_win      int not null default 3,
  points_loss     int not null default 1,
  points_per_game int not null default 0,        -- bonus point for each game won
  rated           boolean not null default true, -- do league matches change levels?
  rules           text,
  start_date      date,
  end_date        date,
  status          text not null default 'active' check (status in ('active','finished')),
  created_at      timestamptz not null default now()
);

create table if not exists public.league_members (
  league_id  uuid not null references public.leagues on delete cascade,
  player_id  uuid not null references public.profiles on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (league_id, player_id)
);

create table if not exists public.games (
  id            uuid primary key default gen_random_uuid(),
  host_id       uuid not null references public.profiles on delete cascade,
  joiner_id     uuid references public.profiles on delete set null,
  starts_at     timestamptz not null,
  duration_min  int not null default 45,
  court         text,
  court_booked  boolean not null default true,
  level_min     numeric(4,2) not null default 0.5,
  level_max     numeric(4,2) not null default 7.0,
  competitive   boolean not null default true,
  notes         text,
  league_id     uuid references public.leagues on delete set null,
  status        text not null default 'open' check (status in ('open','cancelled')),
  reminder_sent boolean not null default false,
  created_at    timestamptz not null default now()
);
create index if not exists games_starts_at_idx on public.games (starts_at);

create table if not exists public.matches (
  id                    uuid primary key default gen_random_uuid(),
  game_id               uuid references public.games on delete set null,
  league_id             uuid references public.leagues on delete set null,
  reporter_id           uuid not null references public.profiles on delete cascade,
  opponent_id           uuid not null references public.profiles on delete cascade,
  reporter_games        int not null check (reporter_games between 0 and 3),
  opponent_games        int not null check (opponent_games between 0 and 3),
  scores                jsonb,                 -- [[11,7],[9,11],...] reporter first
  competitive           boolean not null default true,
  played_at             timestamptz not null default now(),
  status                text not null default 'pending' check (status in ('pending','confirmed','disputed')),
  reporter_level_before numeric(4,2),
  reporter_level_after  numeric(4,2),
  opponent_level_before numeric(4,2),
  opponent_level_after  numeric(4,2),
  created_at            timestamptz not null default now(),
  confirmed_at          timestamptz,
  check (reporter_id <> opponent_id),
  check (reporter_games <> opponent_games)
);
create index if not exists matches_reporter_idx on public.matches (reporter_id);
create index if not exists matches_opponent_idx on public.matches (opponent_id);
create index if not exists matches_league_idx on public.matches (league_id);

create table if not exists public.notifications (
  id          bigserial primary key,
  user_id     uuid not null references public.profiles on delete cascade,
  kind        text not null,
  body        text not null,
  link        text,
  read        boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

create or replace function public.notify(p_user uuid, p_kind text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, body, link) values (p_user, p_kind, p_body, p_link);
$$;
revoke all on function public.notify(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.pname(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from public.profiles where id = p), 'Someone');
$$;

create or replace function public.fmt_time(t timestamptz) returns text
language sql immutable as $$
  select to_char(t at time zone 'Europe/London', 'Dy DD Mon, HH24:MI');
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- ---------------------------------------------------------------------
-- New user -> profile (sign-up passes name, member_no, level as metadata)
-- ---------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lvl numeric := coalesce(nullif(new.raw_user_meta_data->>'level','')::numeric, 2.0);
begin
  lvl := greatest(0.5, least(6.0, lvl));
  insert into public.profiles (id, member_no, name, level, start_level)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'member_no', split_part(new.email, '@', 1)),
    coalesce(nullif(new.raw_user_meta_data->>'name',''), 'New player'),
    round(lvl, 2), round(lvl, 2)
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Log in with membership number: returns the account email ONLY when the
-- password is right, so membership numbers can't be used to harvest emails.
-- ---------------------------------------------------------------------

create or replace function public.email_for_member(p_member text, p_password text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_email text; v_hash text;
begin
  select au.email, au.encrypted_password into v_email, v_hash
  from auth.users au join public.profiles p on p.id = au.id
  where upper(p.member_no) = upper(trim(p_member));
  if v_email is null or v_hash is null then return null; end if;
  if v_hash = crypt(p_password, v_hash) then return v_email; end if;
  return null;
end $$;

create or replace function public.member_no_taken(p_member text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where upper(member_no) = upper(trim(p_member)));
$$;

grant execute on function public.email_for_member(text, text), public.member_no_taken(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Games: join / leave (RPC so players can't edit other columns)
-- ---------------------------------------------------------------------

create or replace function public.join_game(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if not found then raise exception 'Game not found'; end if;
  if g.status <> 'open' then raise exception 'This game has been cancelled'; end if;
  if g.starts_at < now() then raise exception 'This game has already started'; end if;
  if g.host_id = auth.uid() then raise exception 'You are hosting this game'; end if;
  if g.joiner_id is not null then raise exception 'Someone has already joined this game'; end if;
  update public.games set joiner_id = auth.uid() where id = p_game;
  perform public.notify(g.host_id, 'joined',
    public.pname(auth.uid()) || ' joined your game on ' || public.fmt_time(g.starts_at), '#/game/' || p_game);
end $$;

create or replace function public.leave_game(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.joiner_id is distinct from auth.uid() then raise exception 'You are not in this game'; end if;
  update public.games set joiner_id = null, reminder_sent = false where id = p_game;
  perform public.notify(g.host_id, 'left',
    public.pname(auth.uid()) || ' dropped out of your game on ' || public.fmt_time(g.starts_at) || '. It is open again.', '#/game/' || p_game);
end $$;

-- Host cancels -> tell the joiner
create or replace function public.on_game_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and new.joiner_id is not null then
    perform public.notify(new.joiner_id, 'cancelled',
      public.pname(new.host_id) || ' cancelled the game on ' || public.fmt_time(new.starts_at), '#/game/' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists games_on_update on public.games;
create trigger games_on_update after update on public.games
  for each row execute function public.on_game_update();

-- ---------------------------------------------------------------------
-- Leagues: join with capacity check
-- ---------------------------------------------------------------------

create or replace function public.join_league(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l public.leagues; n int;
begin
  select * into l from public.leagues where id = p_league for update;
  if not found then raise exception 'League not found'; end if;
  if l.status <> 'active' then raise exception 'This league has finished'; end if;
  select count(*) into n from public.league_members where league_id = p_league;
  if n >= l.max_players then raise exception 'This league is full'; end if;
  insert into public.league_members (league_id, player_id) values (p_league, auth.uid())
    on conflict do nothing;
  if l.created_by <> auth.uid() then
    perform public.notify(l.created_by, 'league', public.pname(auth.uid()) || ' joined ' || l.name, '#/league/' || p_league);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Matches: report -> opponent confirms -> levels update
-- ---------------------------------------------------------------------

create or replace function public.on_match_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare l public.leagues;
begin
  if new.league_id is not null then
    select * into l from public.leagues where id = new.league_id;
    if not exists (select 1 from public.league_members where league_id = new.league_id and player_id = new.reporter_id)
       or not exists (select 1 from public.league_members where league_id = new.league_id and player_id = new.opponent_id) then
      raise exception 'Both players must be in the league';
    end if;
    new.competitive := l.rated;
  end if;
  return new;
end $$;
drop trigger if exists matches_before_insert on public.matches;
create trigger matches_before_insert before insert on public.matches
  for each row execute function public.on_match_insert();

create or replace function public.on_match_inserted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(new.opponent_id, 'confirm',
    public.pname(new.reporter_id) || ' reported a result: ' || new.opponent_games || '-' || new.reporter_games
    || ' to them. Please confirm or dispute it.', '#/match/' || new.id);
  return new;
end $$;
drop trigger if exists matches_after_insert on public.matches;
create trigger matches_after_insert after insert on public.matches
  for each row execute function public.on_match_inserted();

-- The level model (keep in sync with js/rating.js)
--   expected   E = 1 / (1 + 10^((opp - me) / 1.2))
--   result     S = 0.75 + 0.25*margin (win)   or   0.25 - 0.25*margin (loss)
--              margin = |games won - games lost| / games played
--   K          = (0.12 + 0.38*(1 - myReliability)) * (0.6 + 0.4*oppReliability)
--   new level  = clamp(level + K*(S - E), 0.5, 7.0)   (winner never drops, loser never rises)
--   reliability += 4 + 8*oppReliability  (max 100)
create or replace function public.confirm_match(p_match uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  m public.matches; a public.profiles; b public.profiles;
  e numeric; s numeric; margin numeric; ka numeric; kb numeric;
  na numeric; nb numeric; a_won boolean;
begin
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if m.opponent_id <> auth.uid() then raise exception 'Only the opponent can confirm this result'; end if;
  if m.status = 'confirmed' then raise exception 'Already confirmed'; end if;

  select * into a from public.profiles where id = m.reporter_id for update;
  select * into b from public.profiles where id = m.opponent_id for update;
  a_won := m.reporter_games > m.opponent_games;
  na := a.level; nb := b.level;

  if m.competitive then
    margin := abs(m.reporter_games - m.opponent_games)::numeric / (m.reporter_games + m.opponent_games);
    s := case when a_won then 0.75 + 0.25 * margin else 0.25 - 0.25 * margin end;
    e := 1 / (1 + power(10::numeric, (b.level - a.level) / 1.2));
    ka := (0.12 + 0.38 * (1 - a.reliability / 100.0)) * (0.6 + 0.4 * b.reliability / 100.0);
    kb := (0.12 + 0.38 * (1 - b.reliability / 100.0)) * (0.6 + 0.4 * a.reliability / 100.0);
    -- a winner never drops and a loser never rises
    if a_won then
      na := round(greatest(0.5, least(7.0, a.level + greatest(0, ka * (s - e)))), 2);
      nb := round(greatest(0.5, least(7.0, b.level + least(0, -kb * (s - e)))), 2);
    else
      na := round(greatest(0.5, least(7.0, a.level + least(0, ka * (s - e)))), 2);
      nb := round(greatest(0.5, least(7.0, b.level + greatest(0, -kb * (s - e)))), 2);
    end if;
    update public.profiles set level = na,
      reliability = least(100, reliability + round(4 + 8 * b.reliability / 100.0)::int)
      where id = a.id;
    update public.profiles set level = nb,
      reliability = least(100, reliability + round(4 + 8 * a.reliability / 100.0)::int)
      where id = b.id;
  end if;

  update public.profiles set played = played + 1,
    wins = wins + (case when a_won then 1 else 0 end), losses = losses + (case when a_won then 0 else 1 end)
    where id = a.id;
  update public.profiles set played = played + 1,
    wins = wins + (case when a_won then 0 else 1 end), losses = losses + (case when a_won then 1 else 0 end)
    where id = b.id;

  update public.matches set status = 'confirmed', confirmed_at = now(),
    reporter_level_before = a.level, reporter_level_after = na,
    opponent_level_before = b.level, opponent_level_after = nb
    where id = p_match;

  perform public.notify(m.reporter_id, 'confirmed',
    public.pname(m.opponent_id) || ' confirmed your result. Your level is now ' || to_char(na, 'FM0.00') || '.', '#/match/' || p_match);
end $$;

create or replace function public.dispute_match(p_match uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m public.matches;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or m.opponent_id <> auth.uid() or m.status <> 'pending' then
    raise exception 'You cannot dispute this result';
  end if;
  update public.matches set status = 'disputed' where id = p_match;
  perform public.notify(m.reporter_id, 'disputed',
    public.pname(m.opponent_id) || ' disputed the result you reported. Delete it and report it again once you agree.', '#/match/' || p_match);
end $$;

-- ---------------------------------------------------------------------
-- 24-hour reminder for open courts nobody has joined
-- ---------------------------------------------------------------------

create or replace function public.send_open_court_reminders()
returns void language plpgsql security definer set search_path = public as $$
begin
  with due as (
    update public.games set reminder_sent = true
    where status = 'open' and joiner_id is null and not reminder_sent
      and starts_at > now() and starts_at <= now() + interval '24 hours'
      and created_at < starts_at - interval '24 hours'
    returning id, host_id, starts_at
  )
  insert into public.notifications (user_id, kind, body, link)
  select host_id, 'reminder',
    'Nobody has joined your court on ' || public.fmt_time(starts_at)
    || ' yet. If you don''t want to play alone, cancel the booking in the Virgin Active app.',
    '#/game/' || id
  from due;
end $$;

-- Runs every 15 minutes (needs the pg_cron extension: Database > Extensions > pg_cron)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'open-court-reminders';
    perform cron.schedule('open-court-reminders', '*/15 * * * *', 'select public.send_open_court_reminders()');
  else
    raise notice 'pg_cron is not enabled yet: enable it, then run this file again to schedule reminders.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.leagues        enable row level security;
alter table public.league_members enable row level security;
alter table public.games          enable row level security;
alter table public.matches        enable row level security;
alter table public.notifications  enable row level security;

-- Logged-in members can read everything except other people's notifications.
drop policy if exists "read profiles" on public.profiles;
create policy "read profiles" on public.profiles for select to authenticated using (true);
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
-- Only these columns can be edited by the player; levels/records are set by the server.
revoke update on public.profiles from authenticated;
grant update (name, contact, bio, hand, availability) on public.profiles to authenticated;

drop policy if exists "read leagues" on public.leagues;
create policy "read leagues" on public.leagues for select to authenticated using (true);
drop policy if exists "create leagues" on public.leagues;
create policy "create leagues" on public.leagues for insert to authenticated with check (created_by = auth.uid());
drop policy if exists "edit own leagues" on public.leagues;
create policy "edit own leagues" on public.leagues for update to authenticated
  using (created_by = auth.uid() or public.is_admin());
drop policy if exists "delete own leagues" on public.leagues;
create policy "delete own leagues" on public.leagues for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());

drop policy if exists "read members" on public.league_members;
create policy "read members" on public.league_members for select to authenticated using (true);
drop policy if exists "leave league" on public.league_members;
create policy "leave league" on public.league_members for delete to authenticated
  using (player_id = auth.uid() or exists (select 1 from public.leagues l where l.id = league_id and l.created_by = auth.uid()));
revoke insert on public.league_members from authenticated;  -- use join_league()

drop policy if exists "read games" on public.games;
create policy "read games" on public.games for select to authenticated using (true);
drop policy if exists "host games" on public.games;
create policy "host games" on public.games for insert to authenticated
  with check (host_id = auth.uid() and joiner_id is null);
drop policy if exists "edit own games" on public.games;
create policy "edit own games" on public.games for update to authenticated
  using (host_id = auth.uid() or public.is_admin());
drop policy if exists "delete own games" on public.games;
create policy "delete own games" on public.games for delete to authenticated
  using (host_id = auth.uid() or public.is_admin());
revoke update on public.games from authenticated;
grant update (starts_at, duration_min, court, court_booked, level_min, level_max, competitive, notes, status)
  on public.games to authenticated;

drop policy if exists "read matches" on public.matches;
create policy "read matches" on public.matches for select to authenticated using (true);
drop policy if exists "report matches" on public.matches;
create policy "report matches" on public.matches for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'pending');
drop policy if exists "delete unconfirmed" on public.matches;
create policy "delete unconfirmed" on public.matches for delete to authenticated
  using ((reporter_id = auth.uid() and status <> 'confirmed') or public.is_admin());
revoke insert, update on public.matches from authenticated;
grant insert (game_id, league_id, reporter_id, opponent_id, reporter_games, opponent_games, scores, competitive, played_at)
  on public.matches to authenticated;

drop policy if exists "own notifications" on public.notifications;
create policy "own notifications" on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists "mark read" on public.notifications;
create policy "mark read" on public.notifications for update to authenticated using (user_id = auth.uid());
revoke insert, update on public.notifications from authenticated;
grant update (read) on public.notifications to authenticated;

grant execute on function public.join_game(uuid), public.leave_game(uuid), public.join_league(uuid),
  public.confirm_match(uuid), public.dispute_match(uuid) to authenticated;
