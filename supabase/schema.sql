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
  member_no     text unique,          -- optional Virgin Active membership number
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
-- v2 tables: friends, push, box leagues, tournaments, invites
-- ---------------------------------------------------------------------

create table if not exists public.friends (
  user_id    uuid not null references public.profiles on delete cascade,
  friend_id  uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

create table if not exists public.push_subscriptions (
  id         bigserial primary key,
  user_id    uuid not null references public.profiles on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

alter table public.leagues add column if not exists format       text not null default 'round_robin';
alter table public.leagues add column if not exists box_size     int  not null default 5;
alter table public.leagues add column if not exists round_days   int  not null default 14;
alter table public.leagues add column if not exists move_count   int  not null default 1;
alter table public.leagues add column if not exists current_round int not null default 0;
alter table public.leagues add column if not exists auto_advance boolean not null default true;
alter table public.leagues add column if not exists team_size int not null default 3;
alter table public.leagues drop constraint if exists leagues_v2_checks;
alter table public.leagues drop constraint if exists leagues_v3_checks;
alter table public.leagues add constraint leagues_v3_checks check (
  format in ('round_robin','box','team') and box_size between 3 and 10 and round_days between 3 and 90
  and move_count between 0 and 3 and team_size between 1 and 7);

create table if not exists public.league_rounds (
  id        uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues on delete cascade,
  number    int not null,
  starts_on date not null,
  ends_on   date not null,
  status    text not null default 'active' check (status in ('active','complete')),
  unique (league_id, number)
);

create table if not exists public.league_boxes (
  id        uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues on delete cascade,
  round_id  uuid not null references public.league_rounds on delete cascade,
  box_no    int not null,
  unique (round_id, box_no)
);

create table if not exists public.box_members (
  box_id    uuid not null references public.league_boxes on delete cascade,
  player_id uuid not null references public.profiles on delete cascade,
  movement  text not null default 'new' check (movement in ('new','up','down','stay')),
  primary key (box_id, player_id)
);

create table if not exists public.league_fixtures (
  id        uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues on delete cascade,
  round_id  uuid references public.league_rounds on delete cascade,
  box_id    uuid references public.league_boxes on delete cascade,
  p1_id     uuid not null references public.profiles on delete cascade,
  p2_id     uuid not null references public.profiles on delete cascade,
  due_by    date,
  match_id  uuid references public.matches on delete set null,
  status    text not null default 'open' check (status in ('open','played')),
  reminded  boolean not null default false
);
create index if not exists league_fixtures_league_idx on public.league_fixtures (league_id);

create table if not exists public.tournaments (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  description  text,
  created_by   uuid not null references public.profiles on delete cascade,
  level_min    numeric(4,2) not null default 0.5,
  level_max    numeric(4,2) not null default 7.0,
  max_players  int not null default 16 check (max_players between 2 and 64),
  best_of      int not null default 5 check (best_of in (3,5)),
  rated        boolean not null default true,
  round_days   int not null default 7 check (round_days between 1 and 60),
  seeding      text not null default 'level' check (seeding in ('level','random')),
  entry_closes date,
  starts_on    date,
  rules        text,
  status       text not null default 'entry' check (status in ('entry','in_progress','finished')),
  winner_id    uuid references public.profiles on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists public.tournament_entries (
  tournament_id uuid not null references public.tournaments on delete cascade,
  player_id     uuid not null references public.profiles on delete cascade,
  seed          int,
  joined_at     timestamptz not null default now(),
  primary key (tournament_id, player_id)
);

create table if not exists public.tournament_matches (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments on delete cascade,
  round         int not null,
  slot          int not null,
  p1_id         uuid references public.profiles on delete set null,
  p2_id         uuid references public.profiles on delete set null,
  winner_id     uuid references public.profiles on delete set null,
  match_id      uuid references public.matches on delete set null,
  walkover      boolean not null default false,
  due_by        date,
  reminded      boolean not null default false,
  unique (tournament_id, round, slot)
);

alter table public.games   add column if not exists invited_id    uuid references public.profiles on delete set null;
alter table public.games   add column if not exists invite_status text;
alter table public.games   add column if not exists fixture_id    uuid references public.league_fixtures on delete set null;
alter table public.games   add column if not exists tmatch_id     uuid references public.tournament_matches on delete set null;
alter table public.matches add column if not exists fixture_id    uuid references public.league_fixtures on delete set null;
alter table public.matches add column if not exists tmatch_id     uuid references public.tournament_matches on delete set null;
do $$ begin
  alter table public.games add constraint games_invite_status_chk check (invite_status in ('pending','accepted','declined'));
exception when duplicate_object then null; end $$;

-- v3: private competitions (join codes), team leagues, weekly suggestions, call-outs, calendar feed
alter table public.leagues     add column if not exists private boolean not null default false;
alter table public.tournaments add column if not exists private boolean not null default false;

-- Join codes live in their own table so only organisers and members can read them
create table if not exists public.join_codes (
  code          text primary key,
  league_id     uuid unique references public.leagues on delete cascade,
  tournament_id uuid unique references public.tournaments on delete cascade,
  check ((league_id is null) <> (tournament_id is null))
);
alter table public.profiles    add column if not exists weekly_suggestions boolean not null default true;
alter table public.games       add column if not exists called_out_at timestamptz;

create table if not exists public.teams (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references public.leagues on delete cascade,
  name       text not null,
  captain_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  unique (league_id, name)
);

create table if not exists public.team_members (
  team_id   uuid not null references public.teams on delete cascade,
  player_id uuid not null references public.profiles on delete cascade,
  rank      int not null default 99,
  primary key (team_id, player_id)
);

create table if not exists public.team_fixtures (
  id            uuid primary key default gen_random_uuid(),
  league_id     uuid not null references public.leagues on delete cascade,
  matchday      int not null,
  home_team_id  uuid not null references public.teams on delete cascade,
  away_team_id  uuid not null references public.teams on delete cascade,
  due_by        date,
  status        text not null default 'open' check (status in ('open','played')),
  home_rubbers  int not null default 0,
  away_rubbers  int not null default 0,
  reminded      boolean not null default false,
  announced     boolean not null default false
);
create index if not exists team_fixtures_league_idx on public.team_fixtures (league_id);

alter table public.matches add column if not exists team_fixture_id uuid references public.team_fixtures on delete set null;
alter table public.matches add column if not exists rubber int;

create table if not exists public.calendar_tokens (
  user_id uuid primary key references public.profiles on delete cascade,
  token   uuid not null unique default gen_random_uuid()
);

-- Private settings for push notifications (not reachable through the app's API)
create schema if not exists private;
create table if not exists private.app_settings (key text primary key, value text not null);
revoke all on schema private from public, anon, authenticated;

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

-- Membership numbers are optional: members sign in with their email
alter table public.profiles alter column member_no drop not null;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lvl numeric := coalesce(nullif(new.raw_user_meta_data->>'level','')::numeric, 2.0);
begin
  lvl := greatest(0.5, least(6.0, lvl));
  insert into public.profiles (id, member_no, name, level, start_level)
  values (
    new.id,
    nullif(trim(coalesce(new.raw_user_meta_data->>'member_no', '')), ''),
    coalesce(nullif(new.raw_user_meta_data->>'name',''), 'New player'),
    round(lvl, 2), round(lvl, 2)
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Membership numbers are optional and only used to stop duplicates.
-- (v3.2: the old 'log in with membership number' function is removed:
--  it let anyone guess passwords without Supabase's rate limits.)
-- ---------------------------------------------------------------------
drop function if exists public.email_for_member(text, text);

create or replace function public.member_no_taken(p_member text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where upper(member_no) = upper(trim(p_member)));
$$;

grant execute on function public.member_no_taken(text) to anon, authenticated;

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
  if g.invited_id is not null and g.invite_status = 'pending' then
    if g.invited_id = auth.uid() then
      perform public.respond_invite(p_game, true); return;
    end if;
    raise exception 'This game is a private invite';
  end if;
  if g.invite_status = 'declined' and (g.fixture_id is not null or g.tmatch_id is not null) then
    raise exception 'This proposed time was declined';
  end if;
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
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if new.joiner_id is not null then
      perform public.notify(new.joiner_id, 'cancelled',
        public.pname(new.host_id) || ' cancelled the game on ' || public.fmt_time(new.starts_at), '#/game/' || new.id);
    elsif new.invited_id is not null and new.invite_status = 'pending' then
      perform public.notify(new.invited_id, 'cancelled',
        public.pname(new.host_id) || ' withdrew their invite for ' || public.fmt_time(new.starts_at), '#/game/' || new.id);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists games_on_update on public.games;
create trigger games_on_update after update on public.games
  for each row execute function public.on_game_update();

-- ---------------------------------------------------------------------
-- Leagues: join with capacity check
-- ---------------------------------------------------------------------

drop function if exists public.join_league(uuid);
create or replace function public.join_league(p_league uuid, p_code text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l public.leagues; n int;
begin
  select * into l from public.leagues where id = p_league for update;
  if not found then raise exception 'League not found'; end if;
  if l.status <> 'active' then raise exception 'This league has finished'; end if;
  if l.format = 'team' then raise exception 'In a team league you join by creating or joining a team'; end if;
  if exists (select 1 from public.league_members where league_id = p_league and player_id = auth.uid()) then return; end if;
  if l.private and l.created_by <> auth.uid()
     and not exists (select 1 from public.join_codes where league_id = l.id and code = upper(trim(coalesce(p_code, '')))) then
    raise exception 'This league is private. You need its join code.';
  end if;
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
declare l public.leagues; f public.league_fixtures; tm public.tournament_matches; t public.tournaments;
begin
  if new.team_fixture_id is not null then
    perform public.check_rubber(new);
    select l2.* into l from public.team_fixtures tf join public.leagues l2 on l2.id = tf.league_id where tf.id = new.team_fixture_id;
    new.league_id := l.id;
    new.competitive := l.rated;
    return new;
  end if;
  if new.fixture_id is not null then
    select * into f from public.league_fixtures where id = new.fixture_id;
    if not found or f.status <> 'open' then raise exception 'This fixture has already been played'; end if;
    if exists (select 1 from public.matches x where x.fixture_id = f.id and x.status <> 'disputed') then
      raise exception 'A result for this match has already been reported. It just needs confirming.';
    end if;
    if not ((f.p1_id = new.reporter_id and f.p2_id = new.opponent_id) or (f.p2_id = new.reporter_id and f.p1_id = new.opponent_id)) then
      raise exception 'Those players are not in this fixture';
    end if;
    select * into l from public.leagues where id = f.league_id;
    new.league_id := f.league_id;
    new.competitive := l.rated;
    return new;
  end if;
  if new.tmatch_id is not null then
    select * into tm from public.tournament_matches where id = new.tmatch_id;
    if not found or tm.winner_id is not null then raise exception 'This tournament match is already decided'; end if;
    if exists (select 1 from public.matches x where x.tmatch_id = tm.id and x.status <> 'disputed') then
      raise exception 'A result for this match has already been reported. It just needs confirming.';
    end if;
    if not ((tm.p1_id = new.reporter_id and tm.p2_id = new.opponent_id) or (tm.p2_id = new.reporter_id and tm.p1_id = new.opponent_id)) then
      raise exception 'Those players are not in this tournament match';
    end if;
    select * into t from public.tournaments where id = tm.tournament_id;
    new.league_id := null;
    new.competitive := t.rated;
    return new;
  end if;
  if new.league_id is not null then
    select * into l from public.leagues where id = new.league_id;
    if l.format in ('box', 'team') then raise exception 'Results in this league must be reported against a fixture'; end if;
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
  if m.status <> 'pending' then raise exception 'This result was disputed. Ask your opponent to report it again.'; end if;
  if m.fixture_id is not null and exists (select 1 from public.league_fixtures f where f.id = m.fixture_id and f.status <> 'open') then
    raise exception 'This fixture has already been played';
  end if;
  if m.tmatch_id is not null and exists (select 1 from public.tournament_matches t where t.id = m.tmatch_id and t.winner_id is not null) then
    raise exception 'This tournament match is already decided';
  end if;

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

  perform public.after_match_confirmed(p_match);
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

-- =====================================================================
-- v2: invites, friends, box leagues, tournaments, push notifications
-- =====================================================================

-- "Tue 7am" from an availability key such as 'tue-07'
create or replace function public.slot_label(k text) returns text
language sql immutable as $$
  select case when split_part(k, '-', 2) ~ '^\d+$' then
    initcap(split_part(k, '-', 1)) || ' ' ||
    (select case when h = 6 then '6:30am' when h = 12 then '12pm' when h < 12 then h || 'am' else (h - 12) || 'pm' end
     from (select split_part(k, '-', 2)::int as h) x)
  end;
$$;

-- Up to n shared free times (first hour of each shared day), e.g. "Tue 7am, Thu 6:30am"
create or replace function public.shared_free(a uuid, b uuid, n int default 3) returns text
language sql stable security definer set search_path = public as $$
  with days as (select d, i from unnest(array['mon','tue','wed','thu','fri','sat','sun']) with ordinality as t(d, i)),
  shared as (
    select k, split_part(k, '-', 1) as d, split_part(k, '-', 2)::int as h
    from public.profiles pa
    join public.profiles pb on pb.id = b
    cross join lateral unnest(pa.availability) as k
    where pa.id = a and k = any(pb.availability) and split_part(k, '-', 2) ~ '^\d+$'
  ),
  firsts as (select distinct on (s.d) s.k, days.i, s.h from shared s join days on days.d = s.d order by s.d, s.h)
  select string_agg(public.slot_label(k), ', ' order by i, h) from (select * from firsts order by i limit n) x;
$$;

create or replace function public.fmt_date(d date) returns text
language sql immutable as $$ select to_char(d, 'Dy DD Mon'); $$;

create or replace function public.today_london() returns date
language sql stable as $$ select (now() at time zone 'Europe/London')::date; $$;

create or replace function public.is_organiser(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() = p_owner or public.is_admin();
$$;

-- ----- Invites & challenges ------------------------------------------

create or replace function public.on_game_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare f public.league_fixtures; tm public.tournament_matches;
begin
  new.joiner_id := null;
  if new.invited_id is not null then
    if new.invited_id = new.host_id then raise exception 'You can''t invite yourself'; end if;
    new.invite_status := 'pending';
  else
    new.invite_status := null;
  end if;
  if new.fixture_id is not null then
    select * into f from public.league_fixtures where id = new.fixture_id;
    if not found or not (new.host_id in (f.p1_id, f.p2_id)) then raise exception 'You are not in that fixture'; end if;
    new.invited_id := case when f.p1_id = new.host_id then f.p2_id else f.p1_id end;
    new.invite_status := 'pending';
    new.league_id := f.league_id;
  end if;
  if new.tmatch_id is not null then
    select * into tm from public.tournament_matches where id = new.tmatch_id;
    if not found or not (new.host_id in (tm.p1_id, tm.p2_id)) then raise exception 'You are not in that tournament match'; end if;
    new.invited_id := case when tm.p1_id = new.host_id then tm.p2_id else tm.p1_id end;
    new.invite_status := 'pending';
  end if;
  return new;
end $$;
drop trigger if exists games_before_insert on public.games;
create trigger games_before_insert before insert on public.games
  for each row execute function public.on_game_insert();

create or replace function public.on_game_inserted()
returns trigger language plpgsql security definer set search_path = public as $$
declare msg text; both_free text;
begin
  if new.invited_id is not null then
    msg := public.pname(new.host_id) ||
      case when new.fixture_id is not null then ' proposed a time for your league match: '
           when new.tmatch_id is not null then ' proposed a time for your tournament match: '
           when new.competitive then ' challenged you to a competitive match on '
           else ' invited you to a friendly game on ' end
      || public.fmt_time(new.starts_at) || '. Accept or decline in the app.';
    perform public.notify(new.invited_id, 'invite', msg, '#/game/' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists games_after_insert on public.games;
create trigger games_after_insert after insert on public.games
  for each row execute function public.on_game_inserted();

create or replace function public.respond_invite(p_game uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.invited_id is distinct from auth.uid() or g.invite_status <> 'pending' then
    raise exception 'There is no pending invite for you on this game';
  end if;
  if g.status <> 'open' then raise exception 'This game has been cancelled'; end if;
  if p_accept then
    if g.starts_at < now() then raise exception 'This game has already started'; end if;
    update public.games set joiner_id = auth.uid(), invite_status = 'accepted' where id = p_game;
    perform public.notify(g.host_id, 'invite_reply',
      public.pname(auth.uid()) || ' accepted your invite for ' || public.fmt_time(g.starts_at) || '. Game on!', '#/game/' || p_game);
  else
    update public.games set invite_status = 'declined' where id = p_game;
    perform public.notify(g.host_id, 'invite_reply',
      public.pname(auth.uid()) || ' can''t make ' || public.fmt_time(g.starts_at)
      || case when g.fixture_id is null and g.tmatch_id is null then '. The court is now open for anyone to join.' else '. Try proposing another time.' end,
      '#/game/' || p_game);
  end if;
end $$;

-- ----- Friends --------------------------------------------------------

create or replace function public.on_friend_added()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.friends where user_id = new.friend_id and friend_id = new.user_id) then
    perform public.notify(new.friend_id, 'friend', public.pname(new.user_id) || ' added you as a friend.', '#/player/' || new.user_id);
  else
    perform public.notify(new.friend_id, 'friend', public.pname(new.user_id) || ' added you back. You''re now friends.', '#/player/' || new.user_id);
  end if;
  return new;
end $$;
drop trigger if exists friends_after_insert on public.friends;
create trigger friends_after_insert after insert on public.friends
  for each row execute function public.on_friend_added();

-- ----- Matchup notifications -----------------------------------------

create or replace function public.notify_matchup(p uuid, opp uuid, context text, due date, link text)
returns void language plpgsql security definer set search_path = public as $$
declare free text := public.shared_free(p, opp);
begin
  perform public.notify(p, 'matchup',
    context || ': you play ' || public.pname(opp)
    || case when due is not null then ' – play by ' || public.fmt_date(due) else '' end || '. '
    || case when free is not null then 'You''re both usually free ' || free || '.' else 'Agree a time and post the court in the app.' end,
    link);
end $$;

-- ----- Box leagues ----------------------------------------------------

-- Ranking within a box: points, then game difference, then wins, then level
create or replace function public.box_ranking(p_box uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  with lg as (select l.* from public.league_boxes b join public.leagues l on l.id = b.league_id where b.id = p_box),
  res as (
    select x.pid, x.my, x.their
    from public.league_fixtures f
    join public.matches m on m.id = f.match_id and m.status = 'confirmed'
    cross join lateral (values (m.reporter_id, m.reporter_games, m.opponent_games),
                               (m.opponent_id, m.opponent_games, m.reporter_games)) as x(pid, my, their)
    where f.box_id = p_box
  ),
  tot as (
    select pid,
      sum(case when my > their then (select points_win from lg) else (select points_loss from lg) end
          + my * (select points_per_game from lg)) as pts,
      sum(my - their) as gd, sum((my > their)::int) as w
    from res group by pid
  )
  select array_agg(bm.player_id order by coalesce(t.pts, 0) desc, coalesce(t.gd, 0) desc, coalesce(t.w, 0) desc, p.level desc)
  from public.box_members bm
  join public.profiles p on p.id = bm.player_id
  left join tot t on t.pid = bm.player_id
  where bm.box_id = p_box;
$$;

-- Creates the next round from an ordered player list; p_moves maps player -> up/down/stay/new
create or replace function public.create_box_round(p_league uuid, p_order uuid[], p_moves jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  l public.leagues; r_id uuid; b_id uuid; n int := coalesce(array_length(p_order, 1), 0);
  nboxes int; i int; j int; k int; box_start int; box_end int; num int; starts date; ends date;
  members uuid[]; mv text; ctx text; opp_list text; free text;
begin
  select * into l from public.leagues where id = p_league for update;
  if n < 2 then raise exception 'A box league needs at least 2 players'; end if;
  num := l.current_round + 1;
  starts := public.today_london();
  ends := starts + l.round_days - 1;
  insert into public.league_rounds (league_id, number, starts_on, ends_on) values (p_league, num, starts, ends) returning id into r_id;

  nboxes := ceil(n::numeric / l.box_size);
  if nboxes > 1 and n - (nboxes - 1) * l.box_size = 1 then nboxes := nboxes - 1; end if;  -- never leave someone alone

  for i in 1..nboxes loop
    box_start := (i - 1) * l.box_size + 1;
    box_end := case when i = nboxes then n else i * l.box_size end;
    members := p_order[box_start:box_end];
    insert into public.league_boxes (league_id, round_id, box_no) values (p_league, r_id, i) returning id into b_id;
    for j in 1..array_length(members, 1) loop
      mv := coalesce(p_moves ->> members[j]::text, 'new');
      insert into public.box_members (box_id, player_id, movement) values (b_id, members[j], mv);
      for k in (j + 1)..array_length(members, 1) loop
        insert into public.league_fixtures (league_id, round_id, box_id, p1_id, p2_id, due_by)
        values (p_league, r_id, b_id, members[j], members[k], ends);
      end loop;
    end loop;
    -- one notification per player listing their matchups and shared free times
    for j in 1..array_length(members, 1) loop
      mv := coalesce(p_moves ->> members[j]::text, 'new');
      opp_list := '';
      for k in 1..array_length(members, 1) loop
        continue when k = j;
        free := public.shared_free(members[j], members[k], 2);
        opp_list := opp_list || case when opp_list = '' then '' else '; ' end || public.pname(members[k])
          || coalesce(' (both free ' || free || ')', '');
      end loop;
      perform public.notify(members[j], 'matchup',
        'Round ' || num || ' of ' || l.name || ': you''re in Box ' || i
        || case mv when 'up' then ' (promoted)' when 'down' then ' (relegated)' else '' end
        || '. Play by ' || public.fmt_date(ends) || '. Matchups: ' || opp_list || '.',
        '#/league/' || p_league);
    end loop;
  end loop;

  update public.leagues set current_round = num where id = p_league;
end $$;

create or replace function public.start_box_league(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l public.leagues; ord uuid[];
begin
  select * into l from public.leagues where id = p_league;
  if not found or not public.is_organiser(l.created_by) then raise exception 'Only the organiser can start this league'; end if;
  if l.format <> 'box' then raise exception 'This is not a box league'; end if;
  if l.current_round > 0 then raise exception 'This league has already started'; end if;
  select array_agg(m.player_id order by p.level desc) into ord
  from public.league_members m join public.profiles p on p.id = m.player_id where m.league_id = p_league;
  perform public.create_box_round(p_league, ord, '{}'::jsonb);
end $$;

create or replace function public.advance_box_league_internal(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  l public.leagues; r public.league_rounds; bx record; ranks uuid[]; nb int; mv int; i int;
  v_pos numeric; moves jsonb := '{}'::jsonb; ord uuid[];
  sizes int[]; k_up int; k_down int;
begin
  select * into l from public.leagues where id = p_league for update;
  select * into r from public.league_rounds where league_id = p_league and number = l.current_round;
  if not found or r.status <> 'active' then raise exception 'There is no active round'; end if;

  create temp table if not exists _box_order (pid uuid, pos numeric) on commit drop;
  delete from _box_order;
  select count(*) into nb from public.league_boxes where round_id = r.id;
  select array_agg(c order by box_no) into sizes
    from (select b.box_no, count(*) c from public.league_boxes b join public.box_members m on m.box_id = b.id
          where b.round_id = r.id group by b.box_no) s;

  for bx in select * from public.league_boxes where round_id = r.id order by box_no loop
    ranks := public.box_ranking(bx.id);
    -- how many move across each boundary (never more than half of either box)
    k_up   := case when bx.box_no > 1  then least(l.move_count, sizes[bx.box_no] / 2, sizes[bx.box_no - 1] / 2) else 0 end;
    k_down := case when bx.box_no < nb then least(l.move_count, sizes[bx.box_no] / 2, sizes[bx.box_no + 1] / 2) else 0 end;
    for i in 1..array_length(ranks, 1) loop
      -- each box owns the range box_no*1000 .. +999: relegated players first, then those staying, then promoted
      if i <= k_up then
        v_pos := (bx.box_no - 1) * 1000 + 900 + i;              -- promoted: end of the box above
        moves := moves || jsonb_build_object(ranks[i]::text, 'up');
      elsif i > array_length(ranks, 1) - k_down then
        v_pos := (bx.box_no + 1) * 1000 + i;                    -- relegated: start of the box below
        moves := moves || jsonb_build_object(ranks[i]::text, 'down');
      else
        v_pos := bx.box_no * 1000 + 100 + i;
        moves := moves || jsonb_build_object(ranks[i]::text, 'stay');
      end if;
      insert into _box_order values (ranks[i], v_pos);
    end loop;
  end loop;

  -- drop players who left the league; add new members at the bottom (strongest first)
  delete from _box_order o where not exists (select 1 from public.league_members m where m.league_id = p_league and m.player_id = o.pid);
  insert into _box_order
    select m.player_id, 1000000 - p.level * 100
    from public.league_members m join public.profiles p on p.id = m.player_id
    where m.league_id = p_league and not exists (select 1 from _box_order o where o.pid = m.player_id);

  select array_agg(pid order by pos) into ord from _box_order;
  update public.league_rounds set status = 'complete' where id = r.id;
  if l.status = 'active' then
    perform public.create_box_round(p_league, ord, moves);
  end if;
end $$;
revoke all on function public.advance_box_league_internal(uuid) from public, anon, authenticated;

create or replace function public.advance_box_league(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l public.leagues;
begin
  select * into l from public.leagues where id = p_league;
  if not found or not public.is_organiser(l.created_by) then raise exception 'Only the organiser can do this'; end if;
  perform public.advance_box_league_internal(p_league);
end $$;

-- ----- Tournaments ----------------------------------------------------

drop function if exists public.join_tournament(uuid);
create or replace function public.join_tournament(p_t uuid, p_code text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.tournaments; n int;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.status <> 'entry' then raise exception 'Entries have closed'; end if;
  if t.entry_closes is not null and t.entry_closes < public.today_london() then raise exception 'Entries have closed'; end if;
  if exists (select 1 from public.tournament_entries where tournament_id = p_t and player_id = auth.uid()) then return; end if;
  if t.private and t.created_by <> auth.uid()
     and not exists (select 1 from public.join_codes where tournament_id = t.id and code = upper(trim(coalesce(p_code, '')))) then
    raise exception 'This tournament is private. You need its join code.';
  end if;
  select count(*) into n from public.tournament_entries where tournament_id = p_t;
  if n >= t.max_players then raise exception 'This tournament is full'; end if;
  insert into public.tournament_entries (tournament_id, player_id) values (p_t, auth.uid()) on conflict do nothing;
  if t.created_by <> auth.uid() then
    perform public.notify(t.created_by, 'tournament', public.pname(auth.uid()) || ' entered ' || t.name, '#/tournament/' || p_t);
  end if;
end $$;

-- Puts the winner of a tournament match into the next round (or finishes the tournament)
create or replace function public.tournament_set_winner(p_tm uuid, p_winner uuid)
returns void language plpgsql security definer set search_path = public as $$
declare tm public.tournament_matches; nxt public.tournament_matches; t public.tournaments; last_round int;
begin
  select * into tm from public.tournament_matches where id = p_tm for update;
  if tm.winner_id is not null then raise exception 'This tournament match is already decided'; end if;
  select * into t from public.tournaments where id = tm.tournament_id for update;
  update public.tournament_matches set winner_id = p_winner where id = p_tm;
  select max(round) into last_round from public.tournament_matches where tournament_id = t.id;

  if tm.round = last_round then
    update public.tournaments set status = 'finished', winner_id = p_winner where id = t.id;
    perform public.notify(e.player_id, 'tournament',
      public.pname(p_winner) || ' won ' || t.name || '!', '#/tournament/' || t.id)
    from public.tournament_entries e where e.tournament_id = t.id;
    return;
  end if;

  if tm.slot % 2 = 1 then
    update public.tournament_matches set p1_id = p_winner
      where tournament_id = t.id and round = tm.round + 1 and slot = (tm.slot + 1) / 2 returning * into nxt;
  else
    update public.tournament_matches set p2_id = p_winner
      where tournament_id = t.id and round = tm.round + 1 and slot = (tm.slot + 1) / 2 returning * into nxt;
  end if;

  if nxt.p1_id is not null and nxt.p2_id is not null and nxt.winner_id is null then
    perform public.notify_matchup(nxt.p1_id, nxt.p2_id, t.name || ' – ' || public.round_name(nxt.round, last_round), nxt.due_by, '#/tournament/' || t.id);
    perform public.notify_matchup(nxt.p2_id, nxt.p1_id, t.name || ' – ' || public.round_name(nxt.round, last_round), nxt.due_by, '#/tournament/' || t.id);
  end if;
end $$;
revoke all on function public.tournament_set_winner(uuid, uuid) from public, anon, authenticated;

create or replace function public.round_name(r int, last_round int) returns text
language sql immutable as $$
  select case last_round - r when 0 then 'Final' when 1 then 'Semi-final' when 2 then 'Quarter-final' else 'Round ' || r end;
$$;

create or replace function public.start_tournament(p_t uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments; n int; size int := 2; rounds int := 1; ord int[] := array[1]; nxt int[]; x int;
  seeds uuid[]; r int; s int; a uuid; b uuid; starts date; tmid uuid; m record;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or not public.is_organiser(t.created_by) then raise exception 'Only the organiser can start the draw'; end if;
  if t.status <> 'entry' then raise exception 'The draw has already been made'; end if;
  select count(*) into n from public.tournament_entries where tournament_id = p_t;
  if n < 2 then raise exception 'You need at least 2 entries'; end if;
  while size < n loop size := size * 2; rounds := rounds + 1; end loop;

  -- seeds: by level (or random)
  if t.seeding = 'random' then
    select array_agg(player_id order by random()) into seeds from public.tournament_entries where tournament_id = p_t;
  else
    select array_agg(e.player_id order by p.level desc, p.reliability desc) into seeds
    from public.tournament_entries e join public.profiles p on p.id = e.player_id where e.tournament_id = p_t;
  end if;
  for x in 1..n loop
    update public.tournament_entries set seed = x where tournament_id = p_t and player_id = seeds[x];
  end loop;

  -- standard bracket order, e.g. 8 -> 1,8,4,5,2,7,3,6 (top seeds meet as late as possible)
  while array_length(ord, 1) < size loop
    nxt := '{}';
    foreach x in array ord loop nxt := nxt || x || (array_length(ord, 1) * 2 + 1 - x); end loop;
    ord := nxt;
  end loop;

  starts := coalesce(t.starts_on, public.today_london());
  if starts < public.today_london() then starts := public.today_london(); end if;
  for r in 1..rounds loop
    for s in 1..(size / (2 ^ r))::int loop
      a := null; b := null;
      if r = 1 then
        if ord[2 * s - 1] <= n then a := seeds[ord[2 * s - 1]]; end if;
        if ord[2 * s] <= n then b := seeds[ord[2 * s]]; end if;
      end if;
      insert into public.tournament_matches (tournament_id, round, slot, p1_id, p2_id, due_by)
      values (p_t, r, s, a, b, starts + r * t.round_days - 1);
    end loop;
  end loop;
  update public.tournaments set status = 'in_progress', starts_on = starts where id = p_t;

  -- byes go straight through
  for m in select * from public.tournament_matches where tournament_id = p_t and round = 1 order by slot loop
    if m.p1_id is not null and m.p2_id is null then
      update public.tournament_matches set walkover = true where id = m.id;
      perform public.tournament_set_winner(m.id, m.p1_id);
    elsif m.p2_id is not null and m.p1_id is null then
      update public.tournament_matches set walkover = true where id = m.id;
      perform public.tournament_set_winner(m.id, m.p2_id);
    end if;
  end loop;

  -- tell everyone with a real first-round match
  for m in select * from public.tournament_matches where tournament_id = p_t and round = 1 and p1_id is not null and p2_id is not null loop
    perform public.notify_matchup(m.p1_id, m.p2_id, 'The draw for ' || t.name || ' is out', m.due_by, '#/tournament/' || p_t);
    perform public.notify_matchup(m.p2_id, m.p1_id, 'The draw for ' || t.name || ' is out', m.due_by, '#/tournament/' || p_t);
  end loop;
  perform public.notify(e.player_id, 'tournament', 'The draw for ' || t.name || ' is out. You have a bye into round 2.', '#/tournament/' || p_t)
  from public.tournament_entries e
  where e.tournament_id = p_t and exists (
    select 1 from public.tournament_matches x where x.tournament_id = p_t and x.round = 1 and x.walkover and x.winner_id = e.player_id);
end $$;

create or replace function public.award_walkover(p_tm uuid, p_winner uuid)
returns void language plpgsql security definer set search_path = public as $$
declare tm public.tournament_matches; t public.tournaments;
begin
  select * into tm from public.tournament_matches where id = p_tm;
  select * into t from public.tournaments where id = tm.tournament_id;
  if not public.is_organiser(t.created_by) then raise exception 'Only the organiser can award a walkover'; end if;
  if tm.winner_id is not null then raise exception 'This match is already decided'; end if;
  if p_winner not in (tm.p1_id, tm.p2_id) then raise exception 'That player is not in this match'; end if;
  update public.tournament_matches set walkover = true where id = p_tm;
  perform public.tournament_set_winner(p_tm, p_winner);
end $$;

-- ----- After a result is confirmed ------------------------------------

create or replace function public.after_match_confirmed(p_match uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m public.matches; w uuid;
begin
  select * into m from public.matches where id = p_match;
  if m.fixture_id is not null then
    update public.league_fixtures set status = 'played', match_id = m.id where id = m.fixture_id;
  end if;
  if m.team_fixture_id is not null then
    perform public.update_team_fixture(m.team_fixture_id);
  end if;
  if m.tmatch_id is not null then
    w := case when m.reporter_games > m.opponent_games then m.reporter_id else m.opponent_id end;
    update public.tournament_matches set match_id = m.id where id = m.tmatch_id;
    perform public.tournament_set_winner(m.tmatch_id, w);
  end if;
end $$;
revoke all on function public.after_match_confirmed(uuid) from public, anon, authenticated;

-- ----- Hourly job: advance finished box rounds, "play by" reminders ----

create or replace function public.competition_tick()
returns void language plpgsql security definer set search_path = public as $$
declare l record; f record; today date := public.today_london();
begin
  for l in
    select lg.id from public.leagues lg join public.league_rounds r on r.league_id = lg.id and r.number = lg.current_round
    where lg.format = 'box' and lg.status = 'active' and lg.auto_advance and r.status = 'active' and r.ends_on < today
  loop
    begin
      perform public.advance_box_league_internal(l.id);
    exception when others then
      -- e.g. too few players left: stop retrying every hour and tell the organiser
      raise warning 'box league % not advanced: %', l.id, sqlerrm;
      update public.leagues set auto_advance = false where id = l.id;
      perform public.notify(lg.created_by, 'league',
        'The next round of ' || lg.name || ' couldn''t start automatically (' || sqlerrm || '). Open the league to sort it out.',
        '#/league/' || lg.id)
      from public.leagues lg where lg.id = l.id;
    end;
  end loop;

  for f in
    select fx.*, lg.name from public.league_fixtures fx join public.leagues lg on lg.id = fx.league_id
    where fx.status = 'open' and not fx.reminded and fx.due_by is not null and fx.due_by - 2 <= today and fx.due_by >= today
  loop
    perform public.notify(f.p1_id, 'due', 'Your ' || f.name || ' match vs ' || public.pname(f.p2_id) || ' is due by ' || public.fmt_date(f.due_by) || '.', '#/league/' || f.league_id);
    perform public.notify(f.p2_id, 'due', 'Your ' || f.name || ' match vs ' || public.pname(f.p1_id) || ' is due by ' || public.fmt_date(f.due_by) || '.', '#/league/' || f.league_id);
    update public.league_fixtures set reminded = true where id = f.id;
  end loop;

  for f in
    select tf.*, lg.name, ht.name as home, at.name as away, ht.captain_id as hc, at.captain_id as ac
    from public.team_fixtures tf join public.leagues lg on lg.id = tf.league_id
    join public.teams ht on ht.id = tf.home_team_id join public.teams at on at.id = tf.away_team_id
    where tf.status = 'open' and not tf.reminded and lg.status = 'active' and tf.due_by - 2 <= today and tf.due_by >= today
  loop
    perform public.notify(c, 'due', f.home || ' v ' || f.away || ' (' || f.name || ') is due by ' || public.fmt_date(f.due_by)
      || '. Make sure every rubber is played and reported.', '#/league/' || f.league_id)
    from unnest(array[f.hc, f.ac]) c;
    update public.team_fixtures set reminded = true where id = f.id;
  end loop;

  for f in
    select tm.*, t.name from public.tournament_matches tm join public.tournaments t on t.id = tm.tournament_id
    where t.status = 'in_progress' and tm.winner_id is null and tm.p1_id is not null and tm.p2_id is not null
      and not tm.reminded and tm.due_by - 2 <= today and tm.due_by >= today
  loop
    perform public.notify(f.p1_id, 'due', 'Your ' || f.name || ' match vs ' || public.pname(f.p2_id) || ' is due by ' || public.fmt_date(f.due_by) || '.', '#/tournament/' || f.tournament_id);
    perform public.notify(f.p2_id, 'due', 'Your ' || f.name || ' match vs ' || public.pname(f.p1_id) || ' is due by ' || public.fmt_date(f.due_by) || '.', '#/tournament/' || f.tournament_id);
    update public.tournament_matches set reminded = true where id = f.id;
  end loop;
end $$;

-- ----- Push notifications --------------------------------------------

create or replace function public.notif_title(k text) returns text
language sql immutable as $$
  select case k
    when 'joined' then 'Someone joined your game'
    when 'left' then 'A player dropped out'
    when 'cancelled' then 'Game cancelled'
    when 'confirm' then 'Please confirm a result'
    when 'confirmed' then 'Result confirmed'
    when 'disputed' then 'Result disputed'
    when 'reminder' then 'No partner yet'
    when 'league' then 'League update'
    when 'invite' then 'You''ve been challenged'
    when 'invite_reply' then 'Invite update'
    when 'friend' then 'New friend'
    when 'matchup' then 'New matchup'
    when 'due' then 'Match due soon'
    when 'tournament' then 'Tournament update'
    when 'suggest' then 'Your suggested matches this week'
    when 'callout' then 'A court needs a partner'
    when 'team' then 'Team update'
    else 'Moorgate Squash' end;
$$;

drop function if exists public.save_push_subscription(text, text, text);
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  -- real push services only use https; this also stops the push function being pointed at other addresses
  if p_endpoint !~ '^https://[^/\s]+/' or length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100 then
    raise exception 'That push subscription doesn''t look right';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Called by the push function to forget phones that have uninstalled the app
create or replace function public.prune_push_subscriptions(p_secret text, p_endpoints text[])
returns void language plpgsql security definer set search_path = public, private as $$
begin
  if p_secret is null or p_secret <> (select value from private.app_settings where key = 'push_secret') then
    raise exception 'Not allowed';
  end if;
  delete from public.push_subscriptions where endpoint = any(p_endpoints);
end $$;

-- Every new notification is also sent as a push to the player's phones
create or replace function public.on_notification_push()
returns trigger language plpgsql security definer set search_path = public, private as $$
declare v_url text; v_secret text; subs jsonb;
begin
  if to_regproc('net.http_post') is null then return new; end if;   -- pg_net not enabled
  select value into v_url from private.app_settings where key = 'push_url';
  select value into v_secret from private.app_settings where key = 'push_secret';
  if v_url is null then return new; end if;
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)) into subs
  from public.push_subscriptions where user_id = new.user_id;
  if subs is null then return new; end if;
  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('title', public.notif_title(new.kind), 'body', new.body,
                                 'url', coalesce(new.link, '#/'), 'tag', new.kind || '-' || new.id, 'subscriptions', subs),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', coalesce(v_secret, '')));
  exception when others then
    raise warning 'push failed: %', sqlerrm;   -- never block the notification itself
  end;
  return new;
end $$;
drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert on public.notifications
  for each row execute function public.on_notification_push();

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

grant execute on function public.join_game(uuid), public.leave_game(uuid), public.join_league(uuid, text),
  public.confirm_match(uuid), public.dispute_match(uuid) to authenticated;

-- ----- v2 security ---------------------------------------------------

alter table public.friends            enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.league_rounds      enable row level security;
alter table public.league_boxes       enable row level security;
alter table public.box_members        enable row level security;
alter table public.league_fixtures    enable row level security;
alter table public.tournaments        enable row level security;
alter table public.tournament_entries enable row level security;
alter table public.tournament_matches enable row level security;

drop policy if exists "see own friendships" on public.friends;
create policy "see own friendships" on public.friends for select to authenticated
  using (user_id = auth.uid() or friend_id = auth.uid());
drop policy if exists "add friends" on public.friends;
create policy "add friends" on public.friends for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "remove friends" on public.friends;
create policy "remove friends" on public.friends for delete to authenticated using (user_id = auth.uid());

drop policy if exists "own push subscriptions" on public.push_subscriptions;
create policy "own push subscriptions" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.push_subscriptions from authenticated, anon;

do $$ declare t text; begin
  foreach t in array array['league_rounds','league_boxes','box_members','league_fixtures','tournament_entries','tournament_matches'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using (true)', t);
    execute format('revoke insert, update, delete on public.%I from authenticated, anon', t);
  end loop;
end $$;

drop policy if exists "withdraw entry" on public.tournament_entries;
create policy "withdraw entry" on public.tournament_entries for delete to authenticated
  using ((player_id = auth.uid() and exists (select 1 from public.tournaments t where t.id = tournament_id and t.status = 'entry'))
         or exists (select 1 from public.tournaments t where t.id = tournament_id and t.status = 'entry' and public.is_organiser(t.created_by)));
grant delete on public.tournament_entries to authenticated;

drop policy if exists "read tournaments" on public.tournaments;
create policy "read tournaments" on public.tournaments for select to authenticated using (true);
drop policy if exists "create tournaments" on public.tournaments;
create policy "create tournaments" on public.tournaments for insert to authenticated
  with check (created_by = auth.uid() and status = 'entry');
drop policy if exists "edit own tournaments" on public.tournaments;
create policy "edit own tournaments" on public.tournaments for update to authenticated using (public.is_organiser(created_by));
drop policy if exists "delete own tournaments" on public.tournaments;
create policy "delete own tournaments" on public.tournaments for delete to authenticated using (public.is_organiser(created_by));
revoke update on public.tournaments from authenticated;
grant update (name, description, level_min, level_max, max_players, best_of, rated, round_days, seeding, entry_closes, starts_on, rules)
  on public.tournaments to authenticated;

-- leagues: organisers can't edit the round counter or switch format after creation
revoke update on public.leagues from authenticated;
grant update (name, description, day_of_week, session, level_min, level_max, max_players, best_of, points_win, points_loss,
  points_per_game, rated, rules, start_date, end_date, status, round_days, move_count, auto_advance, box_size)
  on public.leagues to authenticated;

-- matches can now be linked to a box-league fixture or a tournament match
grant insert (fixture_id, tmatch_id) on public.matches to authenticated;

grant execute on function public.respond_invite(uuid, boolean), public.start_box_league(uuid), public.advance_box_league(uuid),
  public.join_tournament(uuid, text), public.start_tournament(uuid), public.award_walkover(uuid, uuid),
  public.save_push_subscription(text, text, text), public.remove_push_subscription(text), public.shared_free(uuid, uuid, int)
  to authenticated;
grant execute on function public.prune_push_subscriptions(text, text[]) to anon, authenticated;
revoke execute on function public.competition_tick(), public.create_box_round(uuid, uuid[], jsonb) from public, anon, authenticated;

-- =====================================================================
-- v3: private competitions, team leagues, weekly suggestions,
--     call-outs and calendar feed
-- =====================================================================

-- ----- Private competitions: join codes ------------------------------

create or replace function public.gen_join_code() returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 6);
$$;

create or replace function public.on_comp_privacy()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'leagues' then
    if new.private then
      insert into public.join_codes (code, league_id) values (public.gen_join_code(), new.id) on conflict do nothing;
    else
      delete from public.join_codes where league_id = new.id;
    end if;
  else
    if new.private then
      insert into public.join_codes (code, tournament_id) values (public.gen_join_code(), new.id) on conflict do nothing;
    else
      delete from public.join_codes where tournament_id = new.id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists leagues_privacy on public.leagues;
create trigger leagues_privacy after insert or update of private on public.leagues
  for each row execute function public.on_comp_privacy();
drop trigger if exists tournaments_privacy on public.tournaments;
create trigger tournaments_privacy after insert or update of private on public.tournaments
  for each row execute function public.on_comp_privacy();

create or replace function public.new_join_code(p_kind text, p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare owner uuid; c text := public.gen_join_code();
begin
  if p_kind = 'league' then
    select created_by into owner from public.leagues where id = p_id and private;
    if owner is null or not public.is_organiser(owner) then raise exception 'Only the organiser of a private league can do this'; end if;
    delete from public.join_codes where league_id = p_id;
    insert into public.join_codes (code, league_id) values (c, p_id);
  else
    select created_by into owner from public.tournaments where id = p_id and private;
    if owner is null or not public.is_organiser(owner) then raise exception 'Only the organiser of a private tournament can do this'; end if;
    delete from public.join_codes where tournament_id = p_id;
    insert into public.join_codes (code, tournament_id) values (c, p_id);
  end if;
  return c;
end $$;

create or replace function public.join_by_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare jc public.join_codes; l public.leagues; t public.tournaments;
begin
  select * into jc from public.join_codes where code = upper(trim(p_code));
  if not found then raise exception 'That join code wasn''t recognised. Check it with the organiser.'; end if;
  if jc.league_id is not null then
    select * into l from public.leagues where id = jc.league_id;
    if l.format <> 'team' then perform public.join_league(l.id, jc.code); end if;
    return jsonb_build_object('kind', 'league', 'id', l.id, 'format', l.format, 'code', jc.code);
  end if;
  select * into t from public.tournaments where id = jc.tournament_id;
  if t.status = 'entry' then perform public.join_tournament(t.id, jc.code); end if;
  return jsonb_build_object('kind', 'tournament', 'id', t.id, 'code', jc.code);
end $$;

-- ----- Team leagues (company v company) -------------------------------

create or replace function public.team_of(p_league uuid, p_player uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select tm.team_id from public.team_members tm join public.teams t on t.id = tm.team_id
  where t.league_id = p_league and tm.player_id = p_player limit 1;
$$;

create or replace function public.check_team_entry(l public.leagues, p_code text)
returns void language plpgsql stable security definer set search_path = public as $$
declare n int;
begin
  if l.format <> 'team' then raise exception 'This is not a team league'; end if;
  if l.status <> 'active' then raise exception 'This league has finished'; end if;
  if l.private and l.created_by <> auth.uid()
     and not exists (select 1 from public.join_codes where league_id = l.id and code = upper(trim(coalesce(p_code, '')))) then
    raise exception 'This league is private. You need its join code.';
  end if;
  if public.team_of(l.id, auth.uid()) is not null then raise exception 'You are already in a team in this league'; end if;
  select count(*) into n from public.league_members where league_id = l.id;
  if n >= l.max_players then raise exception 'This league is full'; end if;
end $$;

create or replace function public.create_team(p_league uuid, p_name text, p_code text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare l public.leagues; tid uuid;
begin
  select * into l from public.leagues where id = p_league for update;
  if not found then raise exception 'League not found'; end if;
  perform public.check_team_entry(l, p_code);
  if l.current_round > 0 then raise exception 'The season has started, so new teams can''t enter. Join an existing team instead.'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Give your team a name'; end if;
  if exists (select 1 from public.teams where league_id = p_league and lower(name) = lower(trim(p_name))) then
    raise exception 'There''s already a team with that name';
  end if;
  insert into public.teams (league_id, name, captain_id) values (p_league, trim(p_name), auth.uid()) returning id into tid;
  insert into public.team_members (team_id, player_id, rank) values (tid, auth.uid(), 1);
  insert into public.league_members (league_id, player_id) values (p_league, auth.uid()) on conflict do nothing;
  if l.created_by <> auth.uid() then
    perform public.notify(l.created_by, 'team', public.pname(auth.uid()) || ' entered the team ' || trim(p_name) || ' in ' || l.name, '#/league/' || p_league);
  end if;
  return tid;
end $$;

create or replace function public.join_team(p_team uuid, p_code text default null) returns void
language plpgsql security definer set search_path = public as $$
declare tm public.teams; l public.leagues; r int;
begin
  select * into tm from public.teams where id = p_team;
  if not found then raise exception 'Team not found'; end if;
  select * into l from public.leagues where id = tm.league_id for update;
  perform public.check_team_entry(l, p_code);
  select coalesce(max(rank), 0) + 1 into r from public.team_members where team_id = p_team;
  insert into public.team_members (team_id, player_id, rank) values (p_team, auth.uid(), r);
  insert into public.league_members (league_id, player_id) values (l.id, auth.uid()) on conflict do nothing;
  perform public.notify(tm.captain_id, 'team', public.pname(auth.uid()) || ' joined your team ' || tm.name || '.', '#/league/' || l.id);
end $$;

create or replace function public.leave_team(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tm public.teams; l public.leagues; nxt uuid;
begin
  select * into tm from public.teams where id = p_team for update;
  if not found then raise exception 'Team not found'; end if;
  select * into l from public.leagues where id = tm.league_id;
  delete from public.team_members where team_id = p_team and player_id = auth.uid();
  if not found then raise exception 'You are not in this team'; end if;
  delete from public.league_members where league_id = l.id and player_id = auth.uid();
  if tm.captain_id = auth.uid() then
    select player_id into nxt from public.team_members where team_id = p_team order by rank limit 1;
    if nxt is not null then
      update public.teams set captain_id = nxt where id = p_team;
      perform public.notify(nxt, 'team', 'You are now captain of ' || tm.name || '.', '#/league/' || l.id);
    elsif l.current_round = 0 then
      delete from public.teams where id = p_team;
    end if;
  end if;
end $$;

create or replace function public.remove_team_member(p_team uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tm public.teams; l public.leagues;
begin
  select * into tm from public.teams where id = p_team;
  select * into l from public.leagues where id = tm.league_id;
  if not (tm.captain_id = auth.uid() or public.is_organiser(l.created_by)) then raise exception 'Only the captain or organiser can do this'; end if;
  if p_player = tm.captain_id then raise exception 'The captain can''t be removed. They can leave the team instead.'; end if;
  delete from public.team_members where team_id = p_team and player_id = p_player;
  delete from public.league_members where league_id = l.id and player_id = p_player;
  perform public.notify(p_player, 'team', 'You were removed from ' || tm.name || '.', '#/league/' || l.id);
end $$;

-- Captain sets the playing order (1 = strongest, plays rubber 1)
create or replace function public.set_team_order(p_team uuid, p_players uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare tm public.teams; i int;
begin
  select * into tm from public.teams where id = p_team;
  if not found or tm.captain_id <> auth.uid() then raise exception 'Only the captain can set the order'; end if;
  for i in 1..coalesce(array_length(p_players, 1), 0) loop
    update public.team_members set rank = i where team_id = p_team and player_id = p_players[i];
  end loop;
end $$;

create or replace function public.notify_team_fixture(p_tf uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tf public.team_fixtures; l public.leagues; h public.teams; a public.teams;
begin
  select * into tf from public.team_fixtures where id = p_tf;
  select * into l from public.leagues where id = tf.league_id;
  select * into h from public.teams where id = tf.home_team_id;
  select * into a from public.teams where id = tf.away_team_id;
  perform public.notify(tm.player_id, 'matchup',
    'Matchday ' || tf.matchday || ' of ' || l.name || ': ' || h.name || ' v ' || a.name
    || '. ' || l.team_size || ' rubbers (No.1 v No.1 and so on) to play by ' || public.fmt_date(tf.due_by) || '.',
    '#/league/' || l.id)
  from public.team_members tm where tm.team_id in (h.id, a.id);
  update public.team_fixtures set announced = true where id = p_tf;
end $$;

create or replace function public.start_team_league(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.leagues; ids uuid[]; arr uuid[]; n int; r int; i int; h uuid; a uuid; tmp uuid; d0 date := public.today_london(); fx record;
begin
  select * into l from public.leagues where id = p_league for update;
  if not found or not public.is_organiser(l.created_by) then raise exception 'Only the organiser can start the season'; end if;
  if l.format <> 'team' then raise exception 'This is not a team league'; end if;
  if l.current_round > 0 then raise exception 'The season has already started'; end if;
  select array_agg(t.id order by t.created_at) into ids from public.teams t
    where t.league_id = p_league and exists (select 1 from public.team_members m where m.team_id = t.id);
  n := coalesce(array_length(ids, 1), 0);
  if n < 2 then raise exception 'You need at least 2 teams'; end if;
  if n % 2 = 1 then ids := ids || null::uuid; n := n + 1; end if;   -- odd number of teams: one bye each matchday
  arr := ids;
  for r in 1..(n - 1) loop
    for i in 1..(n / 2) loop
      h := arr[i]; a := arr[n + 1 - i];
      if h is not null and a is not null then
        if r % 2 = 0 then tmp := h; h := a; a := tmp; end if;          -- share out home fixtures
        insert into public.team_fixtures (league_id, matchday, home_team_id, away_team_id, due_by)
        values (p_league, r, h, a, d0 + r * l.round_days - 1);
      end if;
    end loop;
    arr := array[arr[1]] || arr[n:n] || arr[2:n - 1];                -- circle method rotation
  end loop;
  update public.leagues set current_round = 1 where id = p_league;
  for fx in select id from public.team_fixtures where league_id = p_league and matchday = 1 loop
    perform public.notify_team_fixture(fx.id);
  end loop;
end $$;

-- A rubber reported against a team fixture must be valid
create or replace function public.check_rubber(m public.matches) returns void
language plpgsql stable security definer set search_path = public as $$
declare tf public.team_fixtures; l public.leagues; rt uuid; ot uuid;
begin
  select * into tf from public.team_fixtures where id = m.team_fixture_id;
  if not found or tf.status <> 'open' then raise exception 'This fixture is already complete'; end if;
  select * into l from public.leagues where id = tf.league_id;
  if m.rubber is null or m.rubber < 1 or m.rubber > l.team_size then
    raise exception 'Choose a rubber between 1 and %', l.team_size;
  end if;
  rt := public.team_of(l.id, m.reporter_id);
  ot := public.team_of(l.id, m.opponent_id);
  if rt is null or ot is null or rt = ot or not (rt in (tf.home_team_id, tf.away_team_id)) or not (ot in (tf.home_team_id, tf.away_team_id)) then
    raise exception 'Each player must be in one of the two teams in this fixture';
  end if;
  if exists (select 1 from public.matches x where x.team_fixture_id = tf.id and x.rubber = m.rubber and x.status <> 'disputed') then
    raise exception 'Rubber % has already been reported', m.rubber;
  end if;
  if exists (select 1 from public.matches x where x.team_fixture_id = tf.id and x.status <> 'disputed'
             and (m.reporter_id in (x.reporter_id, x.opponent_id) or m.opponent_id in (x.reporter_id, x.opponent_id))) then
    raise exception 'A player can only play one rubber per fixture';
  end if;
end $$;

create or replace function public.update_team_fixture(p_tf uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tf public.team_fixtures; l public.leagues; h int; a int; n int; hn text; an text;
begin
  select * into tf from public.team_fixtures where id = p_tf for update;
  select * into l from public.leagues where id = tf.league_id;
  select count(*) filter (where exists (select 1 from public.team_members x where x.team_id = tf.home_team_id and x.player_id = w)),
         count(*) filter (where exists (select 1 from public.team_members x where x.team_id = tf.away_team_id and x.player_id = w)),
         count(*)
    into h, a, n
  from (select case when reporter_games > opponent_games then reporter_id else opponent_id end as w
        from public.matches where team_fixture_id = p_tf and status = 'confirmed') s;
  update public.team_fixtures set home_rubbers = h, away_rubbers = a,
    status = case when n >= l.team_size then 'played' else 'open' end where id = p_tf;
  if n >= l.team_size and tf.status = 'open' then
    select name into hn from public.teams where id = tf.home_team_id;
    select name into an from public.teams where id = tf.away_team_id;
    perform public.notify(tm.player_id, 'team',
      hn || ' ' || h || '–' || a || ' ' || an || ': ' ||
      case when h > a then hn || ' win' when a > h then an || ' win' else 'a draw' end || ' (' || l.name || ').', '#/league/' || l.id)
    from public.team_members tm where tm.team_id in (tf.home_team_id, tf.away_team_id);
  end if;
end $$;
revoke all on function public.update_team_fixture(uuid), public.notify_team_fixture(uuid) from public, anon, authenticated;

-- Announce each new matchday when its window opens (runs in the hourly job)
create or replace function public.announce_matchdays() returns void
language plpgsql security definer set search_path = public as $$
declare fx record;
begin
  for fx in
    select tf.id from public.team_fixtures tf join public.leagues l on l.id = tf.league_id
    where not tf.announced and l.status = 'active' and tf.due_by - l.round_days + 1 <= public.today_london()
  loop
    perform public.notify_team_fixture(fx.id);
  end loop;
end $$;

-- ----- Weekly suggestions ---------------------------------------------
-- Score = shared free hours − 4 × level gap + 2 if a friend − 5 if you played in the last 14 days
create or replace function public.suggest_opponents(p_user uuid, p_limit int default 3)
returns table (opponent uuid, shared int, score numeric)
language sql stable security definer set search_path = public as $$
  select x.id, x.shared, x.score from (
    select b.id,
      (select count(*)::int from unnest(a.availability) k where k = any(b.availability)) as shared,
      ((select count(*) from unnest(a.availability) k where k = any(b.availability))
        - abs(a.level - b.level) * 4
        + case when exists (select 1 from public.friends f where f.user_id = a.id and f.friend_id = b.id) then 2 else 0 end
        - case when exists (select 1 from public.matches m where m.status = 'confirmed' and m.played_at > now() - interval '14 days'
                 and ((m.reporter_id = a.id and m.opponent_id = b.id) or (m.reporter_id = b.id and m.opponent_id = a.id))) then 5 else 0 end
      )::numeric as score
    from public.profiles a join public.profiles b on b.id <> a.id
    where a.id = p_user and abs(a.level - b.level) <= 1.0
  ) x
  where x.shared > 0
  order by x.score desc
  limit p_limit;
$$;

create or replace function public.send_weekly_suggestions() returns void
language plpgsql security definer set search_path = public as $$
declare p record; txt text;
begin
  for p in select id from public.profiles where weekly_suggestions and cardinality(availability) > 0 loop
    select string_agg(public.pname(s.opponent) || coalesce(' (' || public.shared_free(p.id, s.opponent, 1) || ')', ''), ', ' order by s.score desc)
      into txt from public.suggest_opponents(p.id, 3) s;
    if txt is not null then
      perform public.notify(p.id, 'suggest', 'Good matches for you this week: ' || txt || '. Tap to challenge one.', '#/suggestions');
    end if;
  end loop;
end $$;
revoke all on function public.send_weekly_suggestions() from public, anon, authenticated;

-- ----- "Anyone free?" call-outs ----------------------------------------
create or replace function public.call_out(p_game uuid) returns int
language plpgsql security definer set search_path = public as $$
declare g public.games; slot text; n int := 0; r record;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.host_id <> auth.uid() then raise exception 'Only the host can send a call-out'; end if;
  if g.status <> 'open' or g.joiner_id is not null then raise exception 'This game is already full or cancelled'; end if;
  if g.invited_id is not null and g.invite_status = 'pending' then raise exception 'This game is a private invite'; end if;
  if not g.court_booked then raise exception 'Book the court first. Call-outs are only for courts that are already booked.'; end if;
  if g.starts_at < now() then raise exception 'This game has already started'; end if;
  if g.called_out_at is not null then raise exception 'You''ve already sent a call-out for this game'; end if;
  slot := lower(to_char(g.starts_at at time zone 'Europe/London', 'Dy')) || '-' || to_char(g.starts_at at time zone 'Europe/London', 'HH24');
  for r in
    select p.id from public.profiles p
    where p.id <> g.host_id and p.level between g.level_min - 0.25 and g.level_max + 0.25 and slot = any(p.availability)
    order by exists (select 1 from public.friends f where f.user_id = g.host_id and f.friend_id = p.id) desc,
             abs(p.level - (g.level_min + g.level_max) / 2)
    limit 25
  loop
    perform public.notify(r.id, 'callout',
      public.pname(g.host_id) || ' has a court booked ' || public.fmt_time(g.starts_at) || ' and needs a partner (levels '
      || to_char(g.level_min, 'FM0.00') || '–' || to_char(g.level_max, 'FM0.00') || '). First to join plays!', '#/game/' || g.id);
    n := n + 1;
  end loop;
  if n > 0 then update public.games set called_out_at = now() where id = p_game; end if;
  return n;
end $$;

-- ----- Calendar feed ---------------------------------------------------
create or replace function public.my_calendar_token() returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  insert into public.calendar_tokens (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select token into t from public.calendar_tokens where user_id = auth.uid();
  return t;
end $$;

create or replace function public.reset_calendar_token() returns uuid
language sql security definer set search_path = public as $$
  insert into public.calendar_tokens (user_id) values (auth.uid())
  on conflict (user_id) do update set token = gen_random_uuid()
  returning token;
$$;

-- Everything the calendar function needs, looked up by the secret token in the feed link
create or replace function public.calendar_feed(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid; today date := public.today_london();
begin
  select user_id into uid from public.calendar_tokens where token = p_token;
  if uid is null then return null; end if;
  return jsonb_build_object(
    'name', public.pname(uid),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'starts_at', g.starts_at, 'duration_min', g.duration_min, 'court', g.court,
        'opponent', case when g.joiner_id is null then null when g.host_id = uid then public.pname(g.joiner_id) else public.pname(g.host_id) end,
        'invitee', case when g.invite_status = 'pending' then public.pname(g.invited_id) end,
        'is_host', g.host_id = uid, 'competitive', g.competitive))
      from public.games g
      where g.status = 'open' and (g.host_id = uid or g.joiner_id = uid) and g.starts_at > now() - interval '30 days'), '[]'::jsonb),
    'deadlines', coalesce((
      select jsonb_agg(d) from (
        select jsonb_build_object('id', f.id, 'due_by', f.due_by, 'title',
          'Play by: ' || l.name || ' v ' || public.pname(case when f.p1_id = uid then f.p2_id else f.p1_id end)) as d
        from public.league_fixtures f join public.leagues l on l.id = f.league_id
        where f.status = 'open' and uid in (f.p1_id, f.p2_id) and f.due_by >= today - 7 and l.status = 'active'
        union all
        select jsonb_build_object('id', tm.id, 'due_by', tm.due_by, 'title',
          'Play by: ' || t.name || ' v ' || public.pname(case when tm.p1_id = uid then tm.p2_id else tm.p1_id end))
        from public.tournament_matches tm join public.tournaments t on t.id = tm.tournament_id
        where tm.winner_id is null and tm.p1_id is not null and tm.p2_id is not null and uid in (tm.p1_id, tm.p2_id)
          and t.status = 'in_progress' and tm.due_by >= today - 7
        union all
        select jsonb_build_object('id', tf.id, 'due_by', tf.due_by, 'title',
          'Team match by: ' || ht.name || ' v ' || at.name || ' (' || l.name || ')')
        from public.team_fixtures tf join public.leagues l on l.id = tf.league_id
        join public.teams ht on ht.id = tf.home_team_id join public.teams at on at.id = tf.away_team_id
        where tf.status = 'open' and tf.due_by >= today - 7 and l.status = 'active'
          and public.team_of(l.id, uid) in (tf.home_team_id, tf.away_team_id)
      ) x), '[]'::jsonb));
end $$;

-- ----- Scheduled jobs ----------------------------------------------------
create or replace function public.competition_tick_v3() returns void
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.competition_tick();
  exception when others then raise warning 'competition_tick failed: %', sqlerrm;
  end;
  begin
    perform public.announce_matchdays();
  exception when others then raise warning 'announce_matchdays failed: %', sqlerrm;
  end;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('competition-tick', 'weekly-suggestions');
    perform cron.schedule('competition-tick', '5 * * * *', 'select public.competition_tick_v3()');
    perform cron.schedule('weekly-suggestions', '5 8 * * 1', 'select public.send_weekly_suggestions()');  -- Mondays ~8am
  end if;
end $$;

-- ----- v3 security -----------------------------------------------------
alter table public.join_codes      enable row level security;
alter table public.teams           enable row level security;
alter table public.team_members    enable row level security;
alter table public.team_fixtures   enable row level security;
alter table public.calendar_tokens enable row level security;

drop policy if exists "organisers and members see codes" on public.join_codes;
create policy "organisers and members see codes" on public.join_codes for select to authenticated using (
  exists (select 1 from public.leagues l where l.id = league_id
          and (l.created_by = auth.uid() or exists (select 1 from public.league_members m where m.league_id = l.id and m.player_id = auth.uid())))
  or exists (select 1 from public.tournaments t where t.id = tournament_id
          and (t.created_by = auth.uid() or exists (select 1 from public.tournament_entries e where e.tournament_id = t.id and e.player_id = auth.uid()))));
revoke insert, update, delete on public.join_codes from authenticated, anon;

do $$ declare t text; begin
  foreach t in array array['teams','team_members','team_fixtures'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using (true)', t);
    execute format('revoke insert, update, delete on public.%I from authenticated, anon', t);
  end loop;
end $$;
revoke all on public.calendar_tokens from authenticated, anon;

grant update (name, description, day_of_week, session, level_min, level_max, max_players, best_of, points_win, points_loss,
  points_per_game, rated, rules, start_date, end_date, status, round_days, move_count, auto_advance, box_size, private, team_size)
  on public.leagues to authenticated;
grant update (private) on public.tournaments to authenticated;
grant update (weekly_suggestions) on public.profiles to authenticated;
grant insert (team_fixture_id, rubber) on public.matches to authenticated;

grant execute on function public.new_join_code(text, uuid), public.join_by_code(text), public.create_team(uuid, text, text),
  public.join_team(uuid, text), public.leave_team(uuid), public.remove_team_member(uuid, uuid), public.set_team_order(uuid, uuid[]),
  public.start_team_league(uuid), public.suggest_opponents(uuid, int), public.call_out(uuid),
  public.my_calendar_token(), public.reset_calendar_token() to authenticated;
grant execute on function public.calendar_feed(uuid) to anon, authenticated;
revoke execute on function public.competition_tick_v3(), public.announce_matchdays() from public, anon, authenticated;

-- ----- v3.2: sensible text lengths (everyone downloads these, so no giant values) ----
do $$
declare c record;
begin
  for c in select * from (values
    ('profiles', 'profiles_name_len', 'char_length(name) between 1 and 60'),
    ('profiles', 'profiles_contact_len', 'char_length(contact) <= 120'),
    ('profiles', 'profiles_bio_len', 'char_length(bio) <= 500'),
    ('profiles', 'profiles_avail_len', 'cardinality(availability) <= 200'),
    ('games', 'games_notes_len', 'char_length(notes) <= 500'),
    ('games', 'games_court_len', 'char_length(court) <= 40'),
    ('leagues', 'leagues_name_len', 'char_length(name) between 1 and 80'),
    ('leagues', 'leagues_text_len', 'char_length(description) <= 2000 and char_length(rules) <= 4000'),
    ('tournaments', 'tournaments_name_len', 'char_length(name) between 1 and 80'),
    ('tournaments', 'tournaments_text_len', 'char_length(description) <= 2000 and char_length(rules) <= 4000'),
    ('teams', 'teams_name_len', 'char_length(name) between 1 and 60'),
    ('matches', 'matches_scores_len', 'scores is null or (jsonb_typeof(scores) = ''array'' and jsonb_array_length(scores) <= 5)')
  ) as t(tbl, name, expr)
  loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      -- NOT VALID: existing rows are left alone, new and edited rows must fit
      execute format('alter table public.%I add constraint %I check (%s) not valid', c.tbl, c.name, c.expr);
    end if;
  end loop;
end $$;

-- ----- v3.2: function permissions (one allow-list, applied last) -------
-- Every SECURITY DEFINER function is locked down, then only the ones the
-- app (or the edge functions) call are opened again. Internal helpers such
-- as notify_matchup can no longer be called from outside to send anyone
-- a notification or push.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function
  public.is_admin(), public.is_organiser(uuid),                                   -- used by row level security
  public.join_game(uuid), public.leave_game(uuid), public.respond_invite(uuid, boolean), public.call_out(uuid),
  public.join_league(uuid, text), public.start_box_league(uuid), public.advance_box_league(uuid),
  public.confirm_match(uuid), public.dispute_match(uuid),
  public.join_tournament(uuid, text), public.start_tournament(uuid), public.award_walkover(uuid, uuid),
  public.new_join_code(text, uuid), public.join_by_code(text),
  public.create_team(uuid, text, text), public.join_team(uuid, text), public.leave_team(uuid),
  public.remove_team_member(uuid, uuid), public.set_team_order(uuid, uuid[]), public.start_team_league(uuid),
  public.save_push_subscription(text, text, text), public.remove_push_subscription(text),
  public.my_calendar_token(), public.reset_calendar_token(), public.member_no_taken(text)
  to authenticated;
grant execute on function
  public.member_no_taken(text),                       -- sign-up form (before the account exists)
  public.calendar_feed(uuid),                         -- calendar function, by secret token
  public.prune_push_subscriptions(text, text[])       -- push function, needs the push secret
  to anon;
