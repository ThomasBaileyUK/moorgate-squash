// Live data layer: Supabase (Postgres + Auth). Security rules live in supabase/schema.sql.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { CONFIG } from './config.js';

const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

let recoveryHandler = null;
sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY' && recoveryHandler) recoveryHandler();
});

export const store = {
  mode: 'live',

  onPasswordRecovery(cb) { recoveryHandler = cb; },

  async userId() {
    const { data } = await sb.auth.getSession();
    return data.session?.user?.id || null;
  },

  async signUp({ memberNo, name, email, password, level }) {
    memberNo = (memberNo || '').trim();
    if (memberNo && check(await sb.rpc('member_no_taken', { p_member: memberNo }))) {
      throw new Error('That membership number already has an account. Try signing in with your email.');
    }
    const data = check(await sb.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: { data: { member_no: memberNo, name: name.trim(), level }, emailRedirectTo: location.origin + location.pathname },
    }));
    if (!data.session) {
      throw new Error('Account created. Check your email to confirm it, then sign in. (Tip for the admin: turn off "Confirm email" in Supabase to skip this.)');
    }
  },

  async signIn(idOrEmail, password) {
    let email = idOrEmail.trim();
    if (!email.includes('@')) {
      email = check(await sb.rpc('email_for_member', { p_member: email, p_password: password }));
      if (!email) throw new Error('Email or password not recognised.');
    }
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(/invalid login/i.test(error.message) ? 'Email or password not recognised.' : error.message);
  },

  async signOut() { await sb.auth.signOut(); },

  async resetPassword(email) {
    check(await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname }));
  },

  async setNewPassword(password) {
    check(await sb.auth.updateUser({ password }));
  },

  /** Everything the UI needs, in one go. Fine for a single club. */
  async load() {
    const uid = await this.userId();
    if (!uid) return null;
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    const [profiles, games, matches, leagues, members, notifications,
      friends, rounds, boxes, boxMembers, fixtures, tournaments, entries, tmatches,
      teams, teamMembers, teamFixtures, joinCodes] = await Promise.all([
      sb.from('profiles').select('*').order('level', { ascending: false }),
      sb.from('games').select('*').gte('starts_at', since).order('starts_at'),
      sb.from('matches').select('*').order('played_at', { ascending: false }).limit(3000),
      sb.from('leagues').select('*').order('created_at', { ascending: false }),
      sb.from('league_members').select('*'),
      sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(50),
      sb.from('friends').select('*'),
      sb.from('league_rounds').select('*').order('number'),
      sb.from('league_boxes').select('*').order('box_no'),
      sb.from('box_members').select('*'),
      sb.from('league_fixtures').select('*'),
      sb.from('tournaments').select('*').order('created_at', { ascending: false }),
      sb.from('tournament_entries').select('*'),
      sb.from('tournament_matches').select('*').order('round').order('slot'),
      sb.from('teams').select('*').order('created_at'),
      sb.from('team_members').select('*').order('rank'),
      sb.from('team_fixtures').select('*').order('matchday'),
      sb.from('join_codes').select('*'),
    ]);
    return {
      uid,
      profiles: check(profiles),
      games: check(games),
      matches: check(matches),
      leagues: check(leagues),
      members: check(members),
      notifications: check(notifications),
      friends: check(friends),
      rounds: check(rounds),
      boxes: check(boxes),
      boxMembers: check(boxMembers),
      fixtures: check(fixtures),
      tournaments: check(tournaments),
      entries: check(entries),
      tmatches: check(tmatches),
      teams: check(teams),
      teamMembers: check(teamMembers),
      teamFixtures: check(teamFixtures),
      joinCodes: check(joinCodes),
    };
  },

  async updateProfile(patch) {
    const uid = await this.userId();
    check(await sb.from('profiles').update(patch).eq('id', uid));
  },

  async createGame(g) {
    const uid = await this.userId();
    return check(await sb.from('games').insert({ ...g, host_id: uid }).select('id').single()).id;
  },
  async updateGame(id, patch) { check(await sb.from('games').update(patch).eq('id', id)); },
  async deleteGame(id) { check(await sb.from('games').delete().eq('id', id)); },
  async joinGame(id) { check(await sb.rpc('join_game', { p_game: id })); },
  async leaveGame(id) { check(await sb.rpc('leave_game', { p_game: id })); },

  async reportMatch(m) {
    const uid = await this.userId();
    return check(await sb.from('matches').insert({ ...m, reporter_id: uid }).select('id').single()).id;
  },
  async confirmMatch(id) { check(await sb.rpc('confirm_match', { p_match: id })); },
  async disputeMatch(id) { check(await sb.rpc('dispute_match', { p_match: id })); },
  async deleteMatch(id) { check(await sb.from('matches').delete().eq('id', id)); },

  async createLeague(l, joinSelf) {
    const uid = await this.userId();
    const id = check(await sb.from('leagues').insert({ ...l, created_by: uid }).select('id').single()).id;
    if (joinSelf && l.format !== 'team') await this.joinLeague(id);
    return id;
  },
  async updateLeague(id, patch) { check(await sb.from('leagues').update(patch).eq('id', id)); },
  async deleteLeague(id) { check(await sb.from('leagues').delete().eq('id', id)); },
  async joinLeague(id, code) { check(await sb.rpc('join_league', { p_league: id, p_code: code || null })); },
  async leaveLeague(id, playerId) {
    const uid = playerId || (await this.userId());
    check(await sb.from('league_members').delete().eq('league_id', id).eq('player_id', uid));
  },

  // ----- friends -----
  async addFriend(id) {
    const uid = await this.userId();
    check(await sb.from('friends').insert({ user_id: uid, friend_id: id }));
  },
  async removeFriend(id) {
    const uid = await this.userId();
    check(await sb.from('friends').delete().eq('user_id', uid).eq('friend_id', id));
  },

  // ----- invites -----
  async respondInvite(id, accept) { check(await sb.rpc('respond_invite', { p_game: id, p_accept: accept })); },

  // ----- box leagues -----
  async startBoxLeague(id) { check(await sb.rpc('start_box_league', { p_league: id })); },
  async advanceBoxLeague(id) { check(await sb.rpc('advance_box_league', { p_league: id })); },

  // ----- tournaments -----
  async createTournament(t, joinSelf) {
    const uid = await this.userId();
    const id = check(await sb.from('tournaments').insert({ ...t, created_by: uid }).select('id').single()).id;
    if (joinSelf) await this.joinTournament(id);
    return id;
  },
  async joinTournament(id, code) { check(await sb.rpc('join_tournament', { p_t: id, p_code: code || null })); },
  async leaveTournament(id, playerId) {
    const uid = playerId || (await this.userId());
    check(await sb.from('tournament_entries').delete().eq('tournament_id', id).eq('player_id', uid));
  },
  async startTournament(id) { check(await sb.rpc('start_tournament', { p_t: id })); },
  async awardWalkover(tmId, winnerId) { check(await sb.rpc('award_walkover', { p_tm: tmId, p_winner: winnerId })); },
  async deleteTournament(id) { check(await sb.from('tournaments').delete().eq('id', id)); },

  // ----- private competitions -----
  async joinByCode(code) { return check(await sb.rpc('join_by_code', { p_code: code })); },
  async newJoinCode(kind, id) { return check(await sb.rpc('new_join_code', { p_kind: kind, p_id: id })); },

  // ----- team leagues -----
  async createTeam(leagueId, name, code) { return check(await sb.rpc('create_team', { p_league: leagueId, p_name: name, p_code: code || null })); },
  async joinTeam(teamId, code) { check(await sb.rpc('join_team', { p_team: teamId, p_code: code || null })); },
  async leaveTeam(teamId) { check(await sb.rpc('leave_team', { p_team: teamId })); },
  async removeTeamMember(teamId, pid) { check(await sb.rpc('remove_team_member', { p_team: teamId, p_player: pid })); },
  async setTeamOrder(teamId, ids) { check(await sb.rpc('set_team_order', { p_team: teamId, p_players: ids })); },
  async startTeamLeague(id) { check(await sb.rpc('start_team_league', { p_league: id })); },

  // ----- call-outs & calendar -----
  async callOut(gameId) { return check(await sb.rpc('call_out', { p_game: gameId })); },
  async calendarToken() { return check(await sb.rpc('my_calendar_token')); },
  async resetCalendarToken() { return check(await sb.rpc('reset_calendar_token')); },

  // ----- push -----
  async savePushSubscription(endpoint, p256dh, auth) {
    check(await sb.rpc('save_push_subscription', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth }));
  },
  async removePushSubscription(endpoint) {
    check(await sb.rpc('remove_push_subscription', { p_endpoint: endpoint }));
  },

  async markNotificationsRead() {
    const uid = await this.userId();
    check(await sb.from('notifications').update({ read: true }).eq('user_id', uid).eq('read', false));
  },
};
