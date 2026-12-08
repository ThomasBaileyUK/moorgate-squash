// Demo data layer: same interface as store-supabase.js, kept in this browser only.
// Used automatically when config.js has no Supabase keys.
import { rateMatch } from './rating.js';

const KEY = 'msq-demo-v2';
const DEMO_PASSWORD = 'squash';
let mem = null; // fallback when localStorage is unavailable

const uuid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36));

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return mem;
}
function write(db) {
  mem = db;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ }
}

// ---------- seed ----------
function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

function seed() {
  const rand = rng(42);
  const now = Date.now();
  const day = 864e5;
  const at = (dOffset, h, m = 0) => {
    const d = new Date(now + dOffset * day);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const people = [
    ['Alex Morgan', 4.6, 'right', ['mon-am', 'wed-am', 'fri-am'], 'Ex-county junior. Happy to play anyone.'],
    ['Priya Shah', 3.4, 'right', ['tue-am', 'thu-am'], 'Before-work games please!'],
    ['Dan Okafor', 3.1, 'left', ['tue-am', 'tue-pm', 'sat-am'], ''],
    ['Sophie Turner', 2.6, 'right', ['mon-lunch', 'wed-lunch'], 'Lunchtime regular.'],
    ['Marcus Lee', 3.8, 'right', ['tue-am', 'thu-pm'], 'Competitive but friendly.'],
    ['Hannah Wright', 1.6, 'right', ['sat-am', 'sun-am'], 'Getting back into it after a few years off.'],
    ['Tom Hughes', 2.9, 'right', ['tue-am', 'wed-pm', 'fri-lunch'], ''],
    ['Leila Haddad', 4.1, 'left', ['mon-pm', 'thu-pm'], ''],
    ['Josh Bennett', 2.2, 'right', ['wed-lunch', 'fri-lunch'], 'Improving, keen for regular games.'],
    ['Chloe Martin', 3.3, 'right', ['tue-am', 'thu-am', 'sat-am'], ''],
    ['Ravi Patel', 5.3, 'right', ['mon-am', 'thu-am'], 'Will give tips if you want them.'],
    ['Emma Walsh', 1.2, 'right', ['sun-am', 'sat-pm'], 'Total beginner, be gentle!'],
  ];
  const profiles = people.map(([name, skill, hand, availability, bio], i) => {
    const start = Math.round((skill + (rand() - 0.5) * 1.2) * 100) / 100;
    return {
      id: uuid(), member_no: String(100001 + i), name, hand, availability, bio,
      contact: i % 3 === 0 ? '07700 900' + String(100 + i * 7).slice(-3) : '',
      level: start, start_level: start, reliability: 0, played: 0, wins: 0, losses: 0,
      is_admin: i === 0, created_at: new Date(now - 60 * day).toISOString(), _skill: skill,
    };
  });
  const P = Object.fromEntries(profiles.map((p) => [p.name.split(' ')[0], p]));

  const leagues = [
    {
      id: uuid(), name: "Tuesday AM Squash League – Intermediate", created_by: P.Priya.id,
      description: 'Early-morning round robin for intermediate players. Play each opponent once before the end date.',
      day_of_week: 'Tue', session: 'AM', level_min: 2.5, level_max: 4.0, max_players: 8, best_of: 5,
      points_win: 3, points_loss: 1, points_per_game: 0, rated: true,
      rules: 'Best of 5 games to 11 (PAR). Book your own court and report the result within 24 hours. 1 point for turning up and losing.',
      start_date: new Date(now - 28 * day).toISOString().slice(0, 10), end_date: new Date(now + 35 * day).toISOString().slice(0, 10),
      status: 'active', created_at: new Date(now - 30 * day).toISOString(),
    },
    {
      id: uuid(), name: 'Lunchtime Box – Improvers', created_by: P.Sophie.id,
      description: 'Relaxed lunchtime box for newer players. Friendly – results don\'t change levels.',
      day_of_week: 'Any', session: 'Lunch', level_min: 0.5, level_max: 2.8, max_players: 6, best_of: 3,
      points_win: 2, points_loss: 1, points_per_game: 0, rated: false,
      rules: 'Best of 3. Any weekday lunchtime.',
      start_date: new Date(now - 7 * day).toISOString().slice(0, 10), end_date: new Date(now + 21 * day).toISOString().slice(0, 10),
      status: 'active', created_at: new Date(now - 8 * day).toISOString(),
    },
  ];
  const [tue, lunch] = leagues;
  const members = [];
  const addM = (l, ...ps) => ps.forEach((p) => members.push({ league_id: l.id, player_id: p.id, joined_at: l.created_at }));
  addM(tue, P.Priya, P.Dan, P.Marcus, P.Tom, P.Chloe, P.Sophie);
  addM(lunch, P.Sophie, P.Josh, P.Hannah, P.Emma);

  // Simulate six weeks of results so levels and history are consistent.
  const matches = [];
  const play = (a, b, daysAgo, leagueId = null, competitive = true, bestOf = 5) => {
    const pa = 1 / (1 + Math.pow(10, (b._skill - a._skill) / 1.2));
    const need = bestOf === 5 ? 3 : 2;
    let ga = 0, gb = 0;
    const scores = [];
    while (ga < need && gb < need) {
      const aWins = rand() < 0.5 + (pa - 0.5) * 0.8;
      const lose = Math.floor(rand() * 9) + 1;
      if (aWins) { ga++; scores.push([11, lose]); } else { gb++; scores.push([lose, 11]); }
    }
    const m = {
      id: uuid(), game_id: null, league_id: leagueId, reporter_id: a.id, opponent_id: b.id,
      reporter_games: ga, opponent_games: gb, scores, competitive,
      played_at: at(-daysAgo, 7 + Math.floor(rand() * 12)), status: 'confirmed',
      created_at: at(-daysAgo, 21), confirmed_at: at(-daysAgo, 22),
      reporter_level_before: a.level, opponent_level_before: b.level,
    };
    applyResult(m, a, b);
    matches.push(m);
  };
  const pairs = [
    ['Alex', 'Ravi'], ['Priya', 'Dan'], ['Marcus', 'Tom'], ['Sophie', 'Josh'], ['Leila', 'Alex'], ['Chloe', 'Priya'],
    ['Hannah', 'Emma'], ['Dan', 'Tom'], ['Ravi', 'Leila'], ['Marcus', 'Chloe'], ['Josh', 'Hannah'], ['Tom', 'Sophie'],
    ['Priya', 'Marcus'], ['Alex', 'Marcus'], ['Chloe', 'Dan'], ['Leila', 'Priya'], ['Sophie', 'Emma'], ['Ravi', 'Alex'],
    ['Dan', 'Marcus'], ['Tom', 'Chloe'], ['Josh', 'Tom'], ['Priya', 'Tom'], ['Leila', 'Marcus'], ['Alex', 'Chloe'],
  ];
  pairs.forEach(([x, y], i) => play(P[x], P[y], 42 - i * 1.6));
  // League results
  [['Priya', 'Dan'], ['Marcus', 'Tom'], ['Chloe', 'Sophie'], ['Dan', 'Marcus'], ['Priya', 'Chloe'], ['Tom', 'Sophie'], ['Marcus', 'Priya']]
    .forEach(([x, y], i) => play(P[x], P[y], 26 - i * 3.5, tue.id, true, 5));
  [['Josh', 'Hannah'], ['Sophie', 'Emma']].forEach(([x, y], i) => play(P[x], P[y], 5 - i * 2, lunch.id, false, 3));

  // One result waiting for Priya to confirm
  matches.push({
    id: uuid(), game_id: null, league_id: tue.id, reporter_id: P.Dan.id, opponent_id: P.Chloe.id,
    reporter_games: 3, opponent_games: 1, scores: [[11, 8], [7, 11], [11, 9], [11, 6]], competitive: true,
    played_at: at(-1, 7), status: 'pending', created_at: at(-1, 9),
  });
  matches.push({
    id: uuid(), game_id: null, league_id: null, reporter_id: P.Marcus.id, opponent_id: P.Priya.id,
    reporter_games: 3, opponent_games: 2, scores: [[11, 9], [9, 11], [11, 13], [11, 4], [11, 8]], competitive: true,
    played_at: at(-1, 18), status: 'pending', created_at: at(-1, 20),
  });

  const g = (host, dOff, h, m, extra = {}) => ({
    id: uuid(), host_id: host.id, joiner_id: null, starts_at: at(dOff, h, m), duration_min: 45,
    court: 'Court ' + (1 + Math.floor(rand() * 3)), court_booked: true,
    level_min: Math.max(0.5, Math.round((host.level - 0.75) * 4) / 4), level_max: Math.min(7, Math.round((host.level + 0.75) * 4) / 4),
    competitive: true, notes: '', league_id: null, status: 'open', reminder_sent: false,
    created_at: new Date(now - 3 * day).toISOString(), ...extra,
  });
  const games = [
    g(P.Marcus, 0, 19, 0, { notes: 'Looking for a solid hit before the weekend league.' }),
    g(P.Priya, 1, 7, 0, { joiner_id: P.Chloe.id, league_id: tue.id }),
    g(P.Josh, 0, 0, 0, { starts_at: new Date(Math.round((now + 20 * 36e5) / 9e5) * 9e5).toISOString(), competitive: false, notes: 'Friendly knock-up, all welcome.' }),
    g(P.Alex, 2, 6, 45),
    g(P.Hannah, 3, 10, 0, { competitive: false, notes: 'Beginner-friendly. Happy to just rally.' }),
    g(P.Leila, 3, 18, 15, { joiner_id: P.Ravi.id }),
    g(P.Tom, 5, 7, 30, { court_booked: false, notes: 'Will book once someone joins.' }),
    g(P.Chloe, 6, 9, 0),
  ];

  const notifications = [];
  profiles.forEach((p) => delete p._skill);
  return { profiles, games, matches, leagues, members, notifications, passwords: {}, emails: {}, session: null, nextNotif: 1 };
}

function applyResult(m, a, b) {
  const aWon = m.reporter_games > m.opponent_games;
  m.reporter_level_before = a.level;
  m.opponent_level_before = b.level;
  if (m.competitive) {
    const r = rateMatch(a, b, m.reporter_games, m.opponent_games);
    a.level = r.a.level; a.reliability = r.a.reliability;
    b.level = r.b.level; b.reliability = r.b.reliability;
  }
  m.reporter_level_after = a.level;
  m.opponent_level_after = b.level;
  a.played++; b.played++;
  if (aWon) { a.wins++; b.losses++; } else { b.wins++; a.losses++; }
}

function db() {
  let d = read();
  if (!d) { d = seed(); write(d); }
  return d;
}

const fmt = (iso) =>
  new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function notify(d, userId, kind, body, link) {
  d.notifications.unshift({ id: d.nextNotif++, user_id: userId, kind, body, link, read: false, created_at: new Date().toISOString() });
}
const pname = (d, id) => d.profiles.find((p) => p.id === id)?.name || 'Someone';

function me(d) {
  if (!d.session) throw new Error('Please sign in');
  return d.session;
}

function runReminders(d) {
  const now = Date.now();
  for (const g of d.games) {
    const t = new Date(g.starts_at).getTime();
    if (g.status === 'open' && !g.joiner_id && !g.reminder_sent && t > now && t - now <= 864e5
        && new Date(g.created_at).getTime() < t - 864e5) {
      g.reminder_sent = true;
      notify(d, g.host_id, 'reminder',
        `Nobody has joined your court on ${fmt(g.starts_at)} yet. If you don't want to play alone, cancel the booking in the Virgin Active app.`,
        '#/game/' + g.id);
    }
  }
}

export const store = {
  mode: 'demo',
  demoPassword: DEMO_PASSWORD,

  onPasswordRecovery() {},

  async userId() { return db().session; },

  demoAccounts() {
    return db().profiles.slice(0, 6).map((p) => ({ name: p.name, member_no: p.member_no, level: p.level }));
  },

  resetDemo() { write(seed()); },

  async signUp({ memberNo, name, email, password, level }) {
    const d = db();
    memberNo = memberNo.trim();
    if (d.profiles.some((p) => p.member_no.toUpperCase() === memberNo.toUpperCase())) {
      throw new Error('That membership number already has an account. Try signing in.');
    }
    const id = uuid();
    d.profiles.push({
      id, member_no: memberNo, name: name.trim(), contact: '', bio: '', hand: null, availability: [],
      level, start_level: level, reliability: 0, played: 0, wins: 0, losses: 0, is_admin: false,
      created_at: new Date().toISOString(),
    });
    d.passwords[id] = password;
    d.emails[id] = email;
    d.session = id;
    write(d);
  },

  async signIn(idOrEmail, password) {
    const d = db();
    const key = idOrEmail.trim().toUpperCase();
    const p = d.profiles.find((x) => x.member_no.toUpperCase() === key || (d.emails[x.id] || '').toUpperCase() === key);
    const expected = p && (d.passwords[p.id] || DEMO_PASSWORD);
    if (!p || password !== expected) throw new Error('Membership number or password not recognised.');
    d.session = p.id;
    write(d);
  },

  async signOut() { const d = db(); d.session = null; write(d); },
  async resetPassword() { throw new Error('Password resets work once the app is connected to Supabase. In the demo every seeded password is "squash".'); },
  async setNewPassword() {},

  async load() {
    const d = db();
    if (!d.session || !d.profiles.some((p) => p.id === d.session)) return null;
    runReminders(d);
    write(d);
    const since = Date.now() - 14 * 864e5;
    return structuredClone({
      uid: d.session,
      profiles: [...d.profiles].sort((a, b) => b.level - a.level),
      games: d.games.filter((g) => new Date(g.starts_at).getTime() >= since)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
      matches: [...d.matches].sort((a, b) => b.played_at.localeCompare(a.played_at)),
      leagues: [...d.leagues].sort((a, b) => b.created_at.localeCompare(a.created_at)),
      members: d.members,
      notifications: d.notifications.filter((n) => n.user_id === d.session).slice(0, 50),
    });
  },

  async updateProfile(patch) {
    const d = db();
    const p = d.profiles.find((x) => x.id === me(d));
    const allowed = ['name', 'contact', 'bio', 'hand', 'availability'];
    for (const k of allowed) if (k in patch) p[k] = patch[k];
    write(d);
  },

  async createGame(g) {
    const d = db();
    const id = uuid();
    d.games.push({
      id, host_id: me(d), joiner_id: null, status: 'open', reminder_sent: false, created_at: new Date().toISOString(),
      duration_min: 45, court: null, court_booked: true, level_min: 0.5, level_max: 7, competitive: true, notes: '', league_id: null,
      ...g,
    });
    write(d);
    return id;
  },
  async updateGame(id, patch) {
    const d = db();
    const g = d.games.find((x) => x.id === id);
    if (!g || g.host_id !== me(d)) throw new Error('Only the host can change this game');
    if (patch.status === 'cancelled' && g.status !== 'cancelled' && g.joiner_id) {
      notify(d, g.joiner_id, 'cancelled', `${pname(d, g.host_id)} cancelled the game on ${fmt(g.starts_at)}`, '#/game/' + id);
    }
    Object.assign(g, patch);
    write(d);
  },
  async deleteGame(id) {
    const d = db();
    d.games = d.games.filter((g) => !(g.id === id && g.host_id === me(d)));
    write(d);
  },
  async joinGame(id) {
    const d = db();
    const uid = me(d);
    const g = d.games.find((x) => x.id === id);
    if (!g) throw new Error('Game not found');
    if (g.status !== 'open') throw new Error('This game has been cancelled');
    if (new Date(g.starts_at) < new Date()) throw new Error('This game has already started');
    if (g.host_id === uid) throw new Error('You are hosting this game');
    if (g.joiner_id) throw new Error('Someone has already joined this game');
    g.joiner_id = uid;
    notify(d, g.host_id, 'joined', `${pname(d, uid)} joined your game on ${fmt(g.starts_at)}`, '#/game/' + id);
    write(d);
  },
  async leaveGame(id) {
    const d = db();
    const uid = me(d);
    const g = d.games.find((x) => x.id === id);
    if (!g || g.joiner_id !== uid) throw new Error('You are not in this game');
    g.joiner_id = null;
    g.reminder_sent = false;
    notify(d, g.host_id, 'left', `${pname(d, uid)} dropped out of your game on ${fmt(g.starts_at)}. It is open again.`, '#/game/' + id);
    write(d);
  },

  async reportMatch(m) {
    const d = db();
    const uid = me(d);
    if (m.opponent_id === uid) throw new Error("You can't play yourself");
    if (m.reporter_games === m.opponent_games) throw new Error('Someone has to win');
    if (m.league_id) {
      const l = d.leagues.find((x) => x.id === m.league_id);
      const inL = (p) => d.members.some((x) => x.league_id === m.league_id && x.player_id === p);
      if (!inL(uid) || !inL(m.opponent_id)) throw new Error('Both players must be in the league');
      m.competitive = l.rated;
    }
    const id = uuid();
    d.matches.push({ id, status: 'pending', created_at: new Date().toISOString(), reporter_id: uid, game_id: null, league_id: null, scores: null, competitive: true, played_at: new Date().toISOString(), ...m });
    notify(d, m.opponent_id, 'confirm',
      `${pname(d, uid)} reported a result: ${m.opponent_games}-${m.reporter_games} to them. Please confirm or dispute it.`, '#/match/' + id);
    write(d);
    return id;
  },
  async confirmMatch(id) {
    const d = db();
    const m = d.matches.find((x) => x.id === id);
    if (!m) throw new Error('Match not found');
    if (m.opponent_id !== me(d)) throw new Error('Only the opponent can confirm this result');
    if (m.status === 'confirmed') throw new Error('Already confirmed');
    const a = d.profiles.find((p) => p.id === m.reporter_id);
    const b = d.profiles.find((p) => p.id === m.opponent_id);
    applyResult(m, a, b);
    m.status = 'confirmed';
    m.confirmed_at = new Date().toISOString();
    notify(d, m.reporter_id, 'confirmed', `${b.name} confirmed your result. Your level is now ${a.level.toFixed(2)}.`, '#/match/' + id);
    write(d);
  },
  async disputeMatch(id) {
    const d = db();
    const m = d.matches.find((x) => x.id === id);
    if (!m || m.opponent_id !== me(d) || m.status !== 'pending') throw new Error('You cannot dispute this result');
    m.status = 'disputed';
    notify(d, m.reporter_id, 'disputed', `${pname(d, m.opponent_id)} disputed the result you reported. Delete it and report it again once you agree.`, '#/match/' + id);
    write(d);
  },
  async deleteMatch(id) {
    const d = db();
    const uid = me(d);
    d.matches = d.matches.filter((m) => !(m.id === id && m.reporter_id === uid && m.status !== 'confirmed'));
    write(d);
  },

  async createLeague(l, joinSelf) {
    const d = db();
    const id = uuid();
    d.leagues.push({ id, status: 'active', created_by: me(d), created_at: new Date().toISOString(), ...l });
    write(d);
    if (joinSelf) await this.joinLeague(id);
    return id;
  },
  async updateLeague(id, patch) {
    const d = db();
    const l = d.leagues.find((x) => x.id === id);
    if (!l || l.created_by !== me(d)) throw new Error('Only the organiser can change this league');
    Object.assign(l, patch);
    write(d);
  },
  async deleteLeague(id) {
    const d = db();
    const l = d.leagues.find((x) => x.id === id);
    if (!l || l.created_by !== me(d)) throw new Error('Only the organiser can delete this league');
    d.leagues = d.leagues.filter((x) => x.id !== id);
    d.members = d.members.filter((x) => x.league_id !== id);
    write(d);
  },
  async joinLeague(id) {
    const d = db();
    const uid = me(d);
    const l = d.leagues.find((x) => x.id === id);
    if (!l) throw new Error('League not found');
    if (l.status !== 'active') throw new Error('This league has finished');
    const n = d.members.filter((x) => x.league_id === id).length;
    if (n >= l.max_players) throw new Error('This league is full');
    if (!d.members.some((x) => x.league_id === id && x.player_id === uid)) {
      d.members.push({ league_id: id, player_id: uid, joined_at: new Date().toISOString() });
      if (l.created_by !== uid) notify(d, l.created_by, 'league', `${pname(d, uid)} joined ${l.name}`, '#/league/' + id);
    }
    write(d);
  },
  async leaveLeague(id, playerId) {
    const d = db();
    const uid = playerId || me(d);
    d.members = d.members.filter((x) => !(x.league_id === id && x.player_id === uid));
    write(d);
  },

  async markNotificationsRead() {
    const d = db();
    d.notifications.forEach((n) => { if (n.user_id === d.session) n.read = true; });
    write(d);
  },
};
