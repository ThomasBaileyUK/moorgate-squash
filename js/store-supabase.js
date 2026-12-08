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

// Updates and deletes blocked by row level security don't error, they just change nothing,
// so ask for the changed rows back and say so instead of pretending it worked.
async function changed(query, col = 'id') {
  const rows = check(await query.select(col));
  if (!rows || !rows.length) throw new Error('That couldn\u2019t be changed. It may already have been confirmed, removed or changed by someone else.');
  return rows;
}

// Supabase returns at most 1,000 rows per request, so read big tables page by page
// (box-league fixtures alone pass 1,000 within months). Key columns keep the paging stable.
const PAGE = 1000;
async function all(table, { order = [], key = ['id'], filter = (q) => q, max = Infinity } = {}) {
  const out = [];
  for (let from = 0; from < max; from += PAGE) {
    let q = filter(sb.from(table).select('*'));
    for (const [col, asc = true] of [...order, ...key.map((k) => [k])]) q = q.order(col, { ascending: asc });
    const rows = check(await q.range(from, Math.min(from + PAGE, max) - 1));
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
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
    const email = idOrEmail.trim().toLowerCase();
    if (!email.includes('@')) throw new Error('Please sign in with your email address.');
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
      all('profiles', { order: [['level', false]] }),
      all('games', { order: [['starts_at']], filter: (q) => q.gte('starts_at', since) }),
      all('matches', { order: [['played_at', false]], max: 5000 }),
      all('leagues', { order: [['created_at', false]] }),
      all('league_members', { key: ['league_id', 'player_id'] }),
      sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(50).then(check),
      all('friends', { key: ['user_id', 'friend_id'] }),
      all('league_rounds', { order: [['number']] }),
      all('league_boxes', { order: [['box_no']] }),
      all('box_members', { key: ['box_id', 'player_id'] }),
      all('league_fixtures'),
      all('tournaments', { order: [['created_at', false]] }),
      all('tournament_entries', { key: ['tournament_id', 'player_id'] }),
      all('tournament_matches', { order: [['round'], ['slot']] }),
      all('teams', { order: [['created_at']] }),
      all('team_members', { order: [['rank']], key: ['team_id', 'player_id'] }),
      all('team_fixtures', { order: [['matchday']] }),
      all('join_codes', { key: ['code'] }),
    ]);
    return {
      uid, profiles, games, matches, leagues, members, notifications, friends, rounds, boxes, boxMembers,
      fixtures, tournaments, entries, tmatches, teams, teamMembers, teamFixtures, joinCodes,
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
  async updateGame(id, patch) { await changed(sb.from('games').update(patch).eq('id', id)); },
  async deleteGame(id) { await changed(sb.from('games').delete().eq('id', id)); },
  async joinGame(id) { check(await sb.rpc('join_game', { p_game: id })); },
  async leaveGame(id) { check(await sb.rpc('leave_game', { p_game: id })); },

  async reportMatch(m) {
    const uid = await this.userId();
    return check(await sb.from('matches').insert({ ...m, reporter_id: uid }).select('id').single()).id;
  },
  async confirmMatch(id) { check(await sb.rpc('confirm_match', { p_match: id })); },
  async disputeMatch(id) { check(await sb.rpc('dispute_match', { p_match: id })); },
  async deleteMatch(id) { await changed(sb.from('matches').delete().eq('id', id)); },

  async createLeague(l, joinSelf) {
    const uid = await this.userId();
    const id = check(await sb.from('leagues').insert({ ...l, created_by: uid }).select('id').single()).id;
    if (joinSelf && l.format !== 'team') await this.joinLeague(id);
    return id;
  },
  async updateLeague(id, patch) { await changed(sb.from('leagues').update(patch).eq('id', id)); },
  async deleteLeague(id) { await changed(sb.from('leagues').delete().eq('id', id)); },
  async joinLeague(id, code) { check(await sb.rpc('join_league', { p_league: id, p_code: code || null })); },
  async leaveLeague(id, playerId) {
    const uid = playerId || (await this.userId());
    await changed(sb.from('league_members').delete().eq('league_id', id).eq('player_id', uid), 'player_id');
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
    await changed(sb.from('tournament_entries').delete().eq('tournament_id', id).eq('player_id', uid), 'player_id');
  },
  async startTournament(id) { check(await sb.rpc('start_tournament', { p_t: id })); },
  async awardWalkover(tmId, winnerId) { check(await sb.rpc('award_walkover', { p_tm: tmId, p_winner: winnerId })); },
  async deleteTournament(id) { await changed(sb.from('tournaments').delete().eq('id', id)); },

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
