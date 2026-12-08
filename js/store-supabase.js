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
    memberNo = memberNo.trim();
    if (check(await sb.rpc('member_no_taken', { p_member: memberNo }))) {
      throw new Error('That membership number already has an account. Try signing in.');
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
      if (!email) throw new Error('Membership number or password not recognised.');
    }
    check(await sb.auth.signInWithPassword({ email, password }));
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
    const [profiles, games, matches, leagues, members, notifications] = await Promise.all([
      sb.from('profiles').select('*').order('level', { ascending: false }),
      sb.from('games').select('*').gte('starts_at', since).order('starts_at'),
      sb.from('matches').select('*').order('played_at', { ascending: false }).limit(3000),
      sb.from('leagues').select('*').order('created_at', { ascending: false }),
      sb.from('league_members').select('*'),
      sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    return {
      uid,
      profiles: check(profiles),
      games: check(games),
      matches: check(matches),
      leagues: check(leagues),
      members: check(members),
      notifications: check(notifications),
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
    if (joinSelf) await this.joinLeague(id);
    return id;
  },
  async updateLeague(id, patch) { check(await sb.from('leagues').update(patch).eq('id', id)); },
  async deleteLeague(id) { check(await sb.from('leagues').delete().eq('id', id)); },
  async joinLeague(id) { check(await sb.rpc('join_league', { p_league: id })); },
  async leaveLeague(id, playerId) {
    const uid = playerId || (await this.userId());
    check(await sb.from('league_members').delete().eq('league_id', id).eq('player_id', uid));
  },

  async markNotificationsRead() {
    const uid = await this.userId();
    check(await sb.from('notifications').update({ read: true }).eq('user_id', uid).eq('read', false));
  },
};
