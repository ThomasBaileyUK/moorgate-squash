// Demo data layer: same interface as store-supabase.js, kept in this browser only.
// Used automatically when config.js has no Supabase keys.
import { rateMatch } from './rating.js';
const ALREADY = 'A result for this match has already been reported. It just needs confirming.';
const NOPE = 'That couldn\u2019t be changed. It may already have been confirmed, removed or changed by someone else.';

const KEY = 'msq-demo-v4';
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

// ---------- competition helpers (mirror supabase/schema.sql) ----------
const COURT = { mon: [6.5, 22], tue: [6.5, 22], wed: [6.5, 22], thu: [6.5, 22], fri: [6.5, 21], sat: [9, 18], sun: [9, 18] };
const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const LEGACY = { am: [6, 7, 8, 9], lunch: [11, 12, 13], pm: [17, 18, 19, 20, 21] };
const hh = (h) => String(h).padStart(2, '0');
function hourly(av) {
  const out = new Set();
  for (const k of av) {
    const [d, slot] = k.split('-');
    for (const h of LEGACY[slot] || [Number(slot)]) if (h + 1 > COURT[d][0] && h < COURT[d][1]) out.add(`${d}-${hh(h)}`);
  }
  return [...out];
}
const isoDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const addDays = (iso, n) => isoDay(new Date(iso + 'T12:00:00Z').getTime() + n * 864e5);
const fmtDate = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
function slotLabel(k) {
  const [d, hs] = k.split('-'); const h = Number(hs);
  const t = h === 6 ? '6:30am' : h === 12 ? '12pm' : h < 12 ? `${h}am` : `${h - 12}pm`;
  return d[0].toUpperCase() + d.slice(1) + ' ' + t;
}
function sharedFree(d, a, b, n = 3) {
  const pa = d.profiles.find((p) => p.id === a), pb = d.profiles.find((p) => p.id === b);
  if (!pa || !pb) return null;
  const set = new Set(pb.availability || []);
  const firsts = {};
  for (const k of pa.availability || []) {
    if (!set.has(k)) continue;
    const [day, h] = k.split('-');
    if (!(day in firsts) || Number(h) < Number(firsts[day].split('-')[1])) firsts[day] = k;
  }
  const list = DAY_ORDER.filter((x) => firsts[x]).slice(0, n).map((x) => slotLabel(firsts[x]));
  return list.length ? list.join(', ') : null;
}
function notifyMatchup(d, p, opp, context, due, link) {
  const free = sharedFree(d, p, opp);
  notify(d, p, 'matchup', `${context}: you play ${pname(d, opp)}${due ? ' – play by ' + fmtDate(due) : ''}. `
    + (free ? `You're both usually free ${free}.` : 'Agree a time and post the court in the app.'), link);
}

function boxRanking(d, boxId) {
  const box = d.boxes.find((b) => b.id === boxId);
  const l = d.leagues.find((x) => x.id === box.league_id);
  const tot = {};
  for (const f of d.fixtures.filter((x) => x.box_id === boxId && x.match_id)) {
    const m = d.matches.find((x) => x.id === f.match_id && x.status === 'confirmed');
    if (!m) continue;
    for (const [pid, my, their] of [[m.reporter_id, m.reporter_games, m.opponent_games], [m.opponent_id, m.opponent_games, m.reporter_games]]) {
      const t = (tot[pid] ||= { pts: 0, gd: 0, w: 0 });
      t.pts += (my > their ? l.points_win : l.points_loss) + my * (l.points_per_game || 0);
      t.gd += my - their; t.w += my > their ? 1 : 0;
    }
  }
  const lvl = (id) => d.profiles.find((p) => p.id === id)?.level || 0;
  const z = { pts: 0, gd: 0, w: 0 };
  return d.boxMembers.filter((m) => m.box_id === boxId).map((m) => m.player_id)
    .sort((a, b) => { const A = tot[a] || z, B = tot[b] || z; return B.pts - A.pts || B.gd - A.gd || B.w - A.w || lvl(b) - lvl(a); });
}

function createBoxRound(d, leagueId, order, moves) {
  const l = d.leagues.find((x) => x.id === leagueId);
  const n = order.length;
  if (n < 2) throw new Error('A box league needs at least 2 players');
  const num = l.current_round + 1;
  const starts = isoDay(Date.now());
  const ends = addDays(starts, l.round_days - 1);
  const round = { id: uuid(), league_id: leagueId, number: num, starts_on: starts, ends_on: ends, status: 'active' };
  d.rounds.push(round);
  let nb = Math.ceil(n / l.box_size);
  if (nb > 1 && n - (nb - 1) * l.box_size === 1) nb--;
  for (let i = 1; i <= nb; i++) {
    const members = order.slice((i - 1) * l.box_size, i === nb ? n : i * l.box_size);
    const box = { id: uuid(), league_id: leagueId, round_id: round.id, box_no: i };
    d.boxes.push(box);
    members.forEach((pid, j) => {
      d.boxMembers.push({ box_id: box.id, player_id: pid, movement: moves[pid] || 'new' });
      for (let k = j + 1; k < members.length; k++) {
        d.fixtures.push({ id: uuid(), league_id: leagueId, round_id: round.id, box_id: box.id, p1_id: pid, p2_id: members[k], due_by: ends, match_id: null, status: 'open', reminded: false });
      }
    });
    for (const pid of members) {
      const mv = moves[pid] || 'new';
      const opps = members.filter((x) => x !== pid).map((x) => {
        const free = sharedFree(d, pid, x, 2);
        return pname(d, x) + (free ? ` (both free ${free})` : '');
      }).join('; ');
      notify(d, pid, 'matchup', `Round ${num} of ${l.name}: you're in Box ${i}${mv === 'up' ? ' (promoted)' : mv === 'down' ? ' (relegated)' : ''}. Play by ${fmtDate(ends)}. Matchups: ${opps}.`, '#/league/' + leagueId);
    }
  }
  l.current_round = num;
}

function advanceBox(d, leagueId) {
  const l = d.leagues.find((x) => x.id === leagueId);
  const r = d.rounds.find((x) => x.league_id === leagueId && x.number === l.current_round);
  if (!r || r.status !== 'active') throw new Error('There is no active round');
  const boxes = d.boxes.filter((b) => b.round_id === r.id).sort((a, b) => a.box_no - b.box_no);
  const sizes = boxes.map((b) => d.boxMembers.filter((m) => m.box_id === b.id).length);
  const nb = boxes.length, pos = {}, moves = {};
  boxes.forEach((bx, bi) => {
    const ranks = boxRanking(d, bx.id);
    const kUp = bi > 0 ? Math.min(l.move_count, Math.floor(sizes[bi] / 2), Math.floor(sizes[bi - 1] / 2)) : 0;
    const kDown = bi < nb - 1 ? Math.min(l.move_count, Math.floor(sizes[bi] / 2), Math.floor(sizes[bi + 1] / 2)) : 0;
    ranks.forEach((pid, i0) => {
      const i = i0 + 1;
      if (i <= kUp) { pos[pid] = (bx.box_no - 1) * 1000 + 900 + i; moves[pid] = 'up'; }
      else if (i > ranks.length - kDown) { pos[pid] = (bx.box_no + 1) * 1000 + i; moves[pid] = 'down'; }
      else { pos[pid] = bx.box_no * 1000 + 100 + i; moves[pid] = 'stay'; }
    });
  });
  const inLeague = new Set(d.members.filter((m) => m.league_id === leagueId).map((m) => m.player_id));
  for (const pid of Object.keys(pos)) if (!inLeague.has(pid)) delete pos[pid];
  for (const pid of inLeague) if (!(pid in pos)) pos[pid] = 1000000 - (d.profiles.find((p) => p.id === pid)?.level || 0) * 100;
  const order = Object.keys(pos).sort((a, b) => pos[a] - pos[b]);
  r.status = 'complete';
  if (l.status === 'active') createBoxRound(d, leagueId, order, moves);
}

const roundName = (r, last) => (last - r === 0 ? 'Final' : last - r === 1 ? 'Semi-final' : last - r === 2 ? 'Quarter-final' : `Round ${r}`);

function tournamentSetWinner(d, tmId, winner) {
  const tm = d.tmatches.find((x) => x.id === tmId);
  const t = d.tournaments.find((x) => x.id === tm.tournament_id);
  tm.winner_id = winner;
  const last = Math.max(...d.tmatches.filter((x) => x.tournament_id === t.id).map((x) => x.round));
  if (tm.round === last) {
    t.status = 'finished'; t.winner_id = winner;
    for (const e of d.entries.filter((x) => x.tournament_id === t.id)) notify(d, e.player_id, 'tournament', `${pname(d, winner)} won ${t.name}!`, '#/tournament/' + t.id);
    return;
  }
  const nxt = d.tmatches.find((x) => x.tournament_id === t.id && x.round === tm.round + 1 && x.slot === Math.ceil(tm.slot / 2));
  if (tm.slot % 2 === 1) nxt.p1_id = winner; else nxt.p2_id = winner;
  if (nxt.p1_id && nxt.p2_id && !nxt.winner_id) {
    const ctx = `${t.name} – ${roundName(nxt.round, last)}`;
    notifyMatchup(d, nxt.p1_id, nxt.p2_id, ctx, nxt.due_by, '#/tournament/' + t.id);
    notifyMatchup(d, nxt.p2_id, nxt.p1_id, ctx, nxt.due_by, '#/tournament/' + t.id);
  }
}

function startTournamentInt(d, tId) {
  const t = d.tournaments.find((x) => x.id === tId);
  const entries = d.entries.filter((x) => x.tournament_id === tId);
  const n = entries.length;
  if (n < 2) throw new Error('You need at least 2 entries');
  let size = 2, rounds = 1;
  while (size < n) { size *= 2; rounds++; }
  const lvl = (id) => d.profiles.find((p) => p.id === id);
  const seeds = entries.map((e) => e.player_id);
  if (t.seeding === 'random') seeds.sort(() => Math.random() - 0.5);
  else seeds.sort((a, b) => lvl(b).level - lvl(a).level || lvl(b).reliability - lvl(a).reliability);
  seeds.forEach((pid, i) => { entries.find((e) => e.player_id === pid).seed = i + 1; });
  let ord = [1];
  while (ord.length < size) ord = ord.flatMap((x) => [x, ord.length * 2 + 1 - x]);
  let starts = t.starts_on && t.starts_on > isoDay(Date.now()) ? t.starts_on : isoDay(Date.now());
  for (let r = 1; r <= rounds; r++) {
    for (let s = 1; s <= size / 2 ** r; s++) {
      let a = null, b = null;
      if (r === 1) {
        if (ord[2 * s - 2] <= n) a = seeds[ord[2 * s - 2] - 1];
        if (ord[2 * s - 1] <= n) b = seeds[ord[2 * s - 1] - 1];
      }
      d.tmatches.push({ id: uuid(), tournament_id: tId, round: r, slot: s, p1_id: a, p2_id: b, winner_id: null, match_id: null, walkover: false, due_by: addDays(starts, r * t.round_days - 1), reminded: false });
    }
  }
  t.status = 'in_progress'; t.starts_on = starts;
  const r1 = d.tmatches.filter((x) => x.tournament_id === tId && x.round === 1).sort((a, b) => a.slot - b.slot);
  for (const m of r1) {
    if (m.p1_id && !m.p2_id) { m.walkover = true; tournamentSetWinner(d, m.id, m.p1_id); notify(d, m.p1_id, 'tournament', `The draw for ${t.name} is out. You have a bye into round 2.`, '#/tournament/' + tId); }
    else if (m.p2_id && !m.p1_id) { m.walkover = true; tournamentSetWinner(d, m.id, m.p2_id); }
  }
  for (const m of r1.filter((x) => x.p1_id && x.p2_id)) {
    notifyMatchup(d, m.p1_id, m.p2_id, `The draw for ${t.name} is out`, m.due_by, '#/tournament/' + tId);
    notifyMatchup(d, m.p2_id, m.p1_id, `The draw for ${t.name} is out`, m.due_by, '#/tournament/' + tId);
  }
}

function afterConfirmed(d, m) {
  if (m.fixture_id) {
    const f = d.fixtures.find((x) => x.id === m.fixture_id);
    if (f) { f.status = 'played'; f.match_id = m.id; }
  }
  if (m.team_fixture_id) updateTeamFixture(d, m.team_fixture_id);
  if (m.tmatch_id) {
    const tm = d.tmatches.find((x) => x.id === m.tmatch_id);
    if (tm) { tm.match_id = m.id; tournamentSetWinner(d, tm.id, m.reporter_games > m.opponent_games ? m.reporter_id : m.opponent_id); }
  }
}

function tick(d) {
  const today = isoDay(Date.now());
  for (const tf of d.teamFixtures.filter((x) => !x.announced)) {
    const l = d.leagues.find((x) => x.id === tf.league_id);
    if (l && l.status === 'active' && addDays(tf.due_by, -l.round_days + 1) <= today) notifyTeamFixture(d, tf);
  }
  for (const l of d.leagues.filter((x) => x.format === 'box' && x.status === 'active' && x.auto_advance && x.current_round > 0)) {
    const r = d.rounds.find((x) => x.league_id === l.id && x.number === l.current_round);
    if (!(r && r.status === 'active' && r.ends_on < today)) continue;
    const keep = structuredClone({ rounds: d.rounds, boxes: d.boxes, boxMembers: d.boxMembers, fixtures: d.fixtures, notifications: d.notifications });
    try {
      advanceBox(d, l.id);
    } catch (e) {
      // like the server: undo, stop retrying, and tell the organiser
      Object.assign(d, keep);
      const lg = d.leagues.find((x) => x.id === l.id);
      lg.auto_advance = false;
      notify(d, lg.created_by, 'league', `The next round of ${lg.name} couldn't start automatically (${e.message}). Open the league to sort it out.`, '#/league/' + lg.id);
    }
  }
  const soon = (due) => due && addDays(due, -2) <= today && due >= today;
  for (const f of d.fixtures.filter((x) => x.status === 'open' && !x.reminded && soon(x.due_by))) {
    const l = d.leagues.find((x) => x.id === f.league_id);
    notify(d, f.p1_id, 'due', `Your ${l.name} match vs ${pname(d, f.p2_id)} is due by ${fmtDate(f.due_by)}.`, '#/league/' + l.id);
    notify(d, f.p2_id, 'due', `Your ${l.name} match vs ${pname(d, f.p1_id)} is due by ${fmtDate(f.due_by)}.`, '#/league/' + l.id);
    f.reminded = true;
  }
  for (const tm of d.tmatches.filter((x) => !x.winner_id && x.p1_id && x.p2_id && !x.reminded && soon(x.due_by))) {
    const t = d.tournaments.find((x) => x.id === tm.tournament_id);
    if (t.status !== 'in_progress') continue;
    notify(d, tm.p1_id, 'due', `Your ${t.name} match vs ${pname(d, tm.p2_id)} is due by ${fmtDate(tm.due_by)}.`, '#/tournament/' + t.id);
    notify(d, tm.p2_id, 'due', `Your ${t.name} match vs ${pname(d, tm.p1_id)} is due by ${fmtDate(tm.due_by)}.`, '#/tournament/' + t.id);
    tm.reminded = true;
  }
}

// ---------- v3 helpers: join codes, team leagues ----------
const genCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
const teamOf = (d, leagueId, pid) => {
  const t = d.teams.filter((x) => x.league_id === leagueId).find((x) => d.teamMembers.some((m) => m.team_id === x.id && m.player_id === pid));
  return t ? t.id : null;
};
function codeOk(d, kind, id, code, owner, uid) {
  if (owner === uid) return true;
  const jc = d.joinCodes.find((c) => (kind === 'league' ? c.league_id : c.tournament_id) === id);
  return !!jc && jc.code === String(code || '').trim().toUpperCase();
}
function notifyTeamFixture(d, tf) {
  const l = d.leagues.find((x) => x.id === tf.league_id);
  const h = d.teams.find((x) => x.id === tf.home_team_id), a = d.teams.find((x) => x.id === tf.away_team_id);
  for (const m of d.teamMembers.filter((x) => [h.id, a.id].includes(x.team_id))) {
    notify(d, m.player_id, 'matchup', `Matchday ${tf.matchday} of ${l.name}: ${h.name} v ${a.name}. ${l.team_size} rubbers (No.1 v No.1 and so on) to play by ${fmtDate(tf.due_by)}.`, '#/league/' + l.id);
  }
  tf.announced = true;
}
function startTeamLeagueInt(d, leagueId) {
  const l = d.leagues.find((x) => x.id === leagueId);
  let ids = d.teams.filter((t) => t.league_id === leagueId && d.teamMembers.some((m) => m.team_id === t.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at)).map((t) => t.id);
  if (ids.length < 2) throw new Error('You need at least 2 teams');
  if (ids.length % 2) ids = [...ids, null];
  const n = ids.length; let arr = ids; const d0 = isoDay(Date.now());
  for (let r = 1; r <= n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      let h = arr[i], a = arr[n - 1 - i];
      if (h && a) {
        if (r % 2 === 0) [h, a] = [a, h];
        d.teamFixtures.push({ id: uuid(), league_id: leagueId, matchday: r, home_team_id: h, away_team_id: a, due_by: addDays(d0, r * l.round_days - 1), status: 'open', home_rubbers: 0, away_rubbers: 0, reminded: false, announced: false });
      }
    }
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  l.current_round = 1;
  for (const tf of d.teamFixtures.filter((x) => x.league_id === leagueId && x.matchday === 1)) notifyTeamFixture(d, tf);
}
function updateTeamFixture(d, tfId) {
  const tf = d.teamFixtures.find((x) => x.id === tfId);
  const l = d.leagues.find((x) => x.id === tf.league_id);
  const ms = d.matches.filter((m) => m.team_fixture_id === tfId && m.status === 'confirmed');
  const inTeam = (team, pid) => d.teamMembers.some((m) => m.team_id === team && m.player_id === pid);
  let h = 0, a = 0;
  for (const m of ms) { const w = m.reporter_games > m.opponent_games ? m.reporter_id : m.opponent_id; if (inTeam(tf.home_team_id, w)) h++; else if (inTeam(tf.away_team_id, w)) a++; }
  const wasOpen = tf.status === 'open';
  tf.home_rubbers = h; tf.away_rubbers = a; tf.status = ms.length >= l.team_size ? 'played' : 'open';
  if (wasOpen && tf.status === 'played') {
    const hn = d.teams.find((x) => x.id === tf.home_team_id).name, an = d.teams.find((x) => x.id === tf.away_team_id).name;
    for (const m of d.teamMembers.filter((x) => [tf.home_team_id, tf.away_team_id].includes(x.team_id))) {
      notify(d, m.player_id, 'team', `${hn} ${h}–${a} ${an}: ${h > a ? hn + ' win' : a > h ? an + ' win' : 'a draw'} (${l.name}).`, '#/league/' + l.id);
    }
  }
}
function checkRubber(d, m, uid) {
  const tf = d.teamFixtures.find((x) => x.id === m.team_fixture_id);
  if (!tf || tf.status !== 'open') throw new Error('This fixture is already complete');
  const l = d.leagues.find((x) => x.id === tf.league_id);
  if (!m.rubber || m.rubber < 1 || m.rubber > l.team_size) throw new Error(`Choose a rubber between 1 and ${l.team_size}`);
  const rt = teamOf(d, l.id, uid), ot = teamOf(d, l.id, m.opponent_id);
  const both = [tf.home_team_id, tf.away_team_id];
  if (!rt || !ot || rt === ot || !both.includes(rt) || !both.includes(ot)) throw new Error('Each player must be in one of the two teams in this fixture');
  const live = d.matches.filter((x) => x.team_fixture_id === tf.id && x.status !== 'disputed');
  if (live.some((x) => x.rubber === m.rubber)) throw new Error(`Rubber ${m.rubber} has already been reported`);
  if (live.some((x) => [x.reporter_id, x.opponent_id].some((p) => p === uid || p === m.opponent_id))) throw new Error('A player can only play one rubber per fixture');
  return l;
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
      id: uuid(), member_no: String(100001 + i), name, hand, availability: hourly(availability), bio,
      contact: i % 3 === 0 ? '07700 900' + String(100 + i * 7).slice(-3) : '',
      level: start, start_level: start, reliability: 0, played: 0, wins: 0, losses: 0,
      is_admin: i === 0, created_at: new Date(now - 60 * day).toISOString(), _skill: skill, weekly_suggestions: true,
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
      format: 'round_robin', box_size: 5, round_days: 14, move_count: 1, current_round: 0, auto_advance: true,
    },
    {
      id: uuid(), name: 'Lunchtime Box – Improvers', created_by: P.Sophie.id,
      description: 'Relaxed lunchtime box for newer players. Friendly – results don\'t change levels.',
      day_of_week: 'Any', session: 'Lunch', level_min: 0.5, level_max: 2.8, max_players: 6, best_of: 3,
      points_win: 2, points_loss: 1, points_per_game: 0, rated: false,
      rules: 'Best of 3. Any weekday lunchtime.',
      start_date: new Date(now - 7 * day).toISOString().slice(0, 10), end_date: new Date(now + 21 * day).toISOString().slice(0, 10),
      status: 'active', created_at: new Date(now - 8 * day).toISOString(),
      format: 'round_robin', box_size: 5, round_days: 14, move_count: 1, current_round: 0, auto_advance: true,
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
  const d = {
    profiles, games, matches, leagues, members, notifications, passwords: {}, emails: {}, session: null, nextNotif: 1,
    friends: [], rounds: [], boxes: [], boxMembers: [], fixtures: [], tournaments: [], entries: [], tmatches: [],
  };
  const fr = (a, b) => d.friends.push({ user_id: P[a].id, friend_id: P[b].id, created_at: new Date(now - 10 * day).toISOString() });
  fr('Priya', 'Chloe'); fr('Chloe', 'Priya'); fr('Priya', 'Marcus'); fr('Dan', 'Priya'); fr('Alex', 'Ravi');

  // A box league that started 6 days ago, with some results in
  const box = {
    id: uuid(), name: 'Box League – Mornings', created_by: P.Marcus.id,
    description: 'Boxes of 5 grouped by level. Two-week rounds: top player in each box goes up, bottom goes down.',
    day_of_week: 'Any', session: 'AM', level_min: 0.5, level_max: 7, max_players: 30, best_of: 5,
    points_win: 3, points_loss: 1, points_per_game: 0, rated: true, rules: 'Best of 5. Arrange your own times within the round.',
    start_date: new Date(now - 6 * day).toISOString().slice(0, 10), end_date: null, status: 'active',
    created_at: new Date(now - 9 * day).toISOString(),
    format: 'box', box_size: 5, round_days: 14, move_count: 1, current_round: 0, auto_advance: true,
  };
  leagues.push(box);
  ['Ravi', 'Alex', 'Leila', 'Marcus', 'Priya', 'Chloe', 'Dan', 'Tom', 'Sophie', 'Josh'].forEach((n) => addM(box, P[n]));
  const order = ['Ravi', 'Alex', 'Leila', 'Marcus', 'Priya', 'Chloe', 'Dan', 'Tom', 'Sophie', 'Josh'].map((n) => P[n].id);
  createBoxRound(d, box.id, order, {});
  const r1 = d.rounds[d.rounds.length - 1];
  r1.starts_on = isoDay(now - 6 * day); r1.ends_on = addDays(r1.starts_on, 13);
  d.fixtures.filter((f) => f.round_id === r1.id).forEach((f) => { f.due_by = r1.ends_on; });
  d.notifications.length = 0; d.nextNotif = 1;
  const playFx = (a, b, ga, gb, daysAgo) => {
    const f = d.fixtures.find((x) => x.round_id === r1.id && ((x.p1_id === P[a].id && x.p2_id === P[b].id) || (x.p1_id === P[b].id && x.p2_id === P[a].id)));
    const m = { id: uuid(), game_id: null, league_id: box.id, fixture_id: f.id, reporter_id: P[a].id, opponent_id: P[b].id,
      reporter_games: ga, opponent_games: gb, scores: null, competitive: true, played_at: at(-daysAgo, 7), status: 'confirmed',
      created_at: at(-daysAgo, 9), confirmed_at: at(-daysAgo, 10) };
    applyResult(m, P[a], P[b]); matches.push(m); afterConfirmed(d, m);
  };
  playFx('Ravi', 'Alex', 3, 1, 5); playFx('Leila', 'Marcus', 3, 2, 4); playFx('Ravi', 'Priya', 3, 0, 3); playFx('Alex', 'Marcus', 3, 1, 2);
  playFx('Chloe', 'Dan', 3, 2, 5); playFx('Tom', 'Josh', 3, 1, 4); playFx('Chloe', 'Sophie', 3, 0, 2);

  // A knockout tournament with the draw made and round 1 partly played
  const cup = {
    id: uuid(), name: 'Winter Knockout', description: 'Open singles knockout. Best of 5, one week per round.',
    created_by: P.Alex.id, level_min: 0.5, level_max: 7, max_players: 8, best_of: 5, rated: true, round_days: 7,
    seeding: 'level', entry_closes: null, starts_on: isoDay(now - 3 * day), rules: 'Book your own court. Walkovers if a match isn\'t played by the deadline.',
    status: 'entry', winner_id: null, created_at: new Date(now - 12 * day).toISOString(),
  };
  d.tournaments.push(cup);
  ['Ravi', 'Alex', 'Leila', 'Marcus', 'Priya', 'Dan', 'Hannah'].forEach((n) => d.entries.push({ tournament_id: cup.id, player_id: P[n].id, seed: null, joined_at: cup.created_at }));
  startTournamentInt(d, cup.id);
  cup.starts_on = isoDay(now - 3 * day);
  d.tmatches.filter((x) => x.tournament_id === cup.id).forEach((x) => { x.due_by = addDays(cup.starts_on, x.round * 7 - 1); });
  const tmFor = (a, b) => d.tmatches.find((x) => x.tournament_id === cup.id && [x.p1_id, x.p2_id].includes(P[a].id) && [x.p1_id, x.p2_id].includes(P[b].id));
  const playTm = (a, b, ga, gb) => {
    const tm = tmFor(a, b);
    const m = { id: uuid(), game_id: null, league_id: null, tmatch_id: tm.id, reporter_id: P[a].id, opponent_id: P[b].id,
      reporter_games: ga, opponent_games: gb, scores: null, competitive: true, played_at: at(-1, 18), status: 'confirmed',
      created_at: at(-1, 20), confirmed_at: at(-1, 21) };
    applyResult(m, P[a], P[b]); matches.push(m); afterConfirmed(d, m);
  };
  playTm('Leila', 'Dan', 3, 1);

  d.teams = []; d.teamMembers = []; d.teamFixtures = []; d.joinCodes = [];
  // An inter-company team league (fictional companies), season started
  const city = {
    id: uuid(), name: 'City Firms League', created_by: P.Alex.id,
    description: 'Company v company. Each team plays every other team once; three rubbers per fixture (No.1 v No.1, No.2 v No.2, No.3 v No.3).',
    day_of_week: 'Any', session: 'Any', level_min: 0.5, level_max: 7, max_players: 40, best_of: 5,
    points_win: 3, points_loss: 1, points_per_game: 0, rated: true, rules: 'Captains set the playing order. Rubbers can be played on different days before the deadline.',
    start_date: isoDay(now - 5 * day), end_date: null, status: 'active', created_at: new Date(now - 20 * day).toISOString(),
    format: 'team', box_size: 5, round_days: 14, move_count: 1, current_round: 0, auto_advance: true, team_size: 3, private: false,
  };
  leagues.push(city);
  const mkTeam = (name, names, ago) => {
    const t = { id: uuid(), league_id: city.id, name, captain_id: P[names[0]].id, created_at: new Date(now - ago * day).toISOString() };
    d.teams.push(t);
    names.forEach((n, i) => { d.teamMembers.push({ team_id: t.id, player_id: P[n].id, rank: i + 1 }); addM(city, P[n]); });
    return t;
  };
  mkTeam('Northwind Capital', ['Ravi', 'Alex', 'Leila'], 19);
  mkTeam('Fernhill Partners', ['Marcus', 'Priya', 'Chloe'], 18);
  mkTeam('Brightside Digital', ['Dan', 'Tom', 'Sophie'], 17);
  mkTeam('Old Street Labs', ['Josh', 'Hannah', 'Emma'], 16);
  startTeamLeagueInt(d, city.id);
  d.teamFixtures.filter((x) => x.league_id === city.id).forEach((x) => { x.due_by = addDays(isoDay(now - 5 * day), x.matchday * 14 - 1); });
  const playRubber = (tf, r, a, b, ga, gb) => {
    const m = { id: uuid(), game_id: null, league_id: city.id, team_fixture_id: tf.id, rubber: r, reporter_id: P[a].id, opponent_id: P[b].id,
      reporter_games: ga, opponent_games: gb, scores: null, competitive: true, played_at: at(-2, 19), status: 'confirmed', created_at: at(-2, 21), confirmed_at: at(-2, 22) };
    applyResult(m, P[a], P[b]); matches.push(m); afterConfirmed(d, m);
  };
  const md1 = d.teamFixtures.filter((x) => x.league_id === city.id && x.matchday === 1);
  const tfWith = (team) => md1.find((x) => [x.home_team_id, x.away_team_id].includes(d.teams.find((t) => t.name === team).id));
  const f1 = tfWith('Northwind Capital');
  const nwHome = d.teams.find((t) => t.id === f1.home_team_id).name === 'Northwind Capital';
  const opp1 = d.teams.find((t) => t.id === (nwHome ? f1.away_team_id : f1.home_team_id)).name;
  const oppNames = { 'Fernhill Partners': ['Marcus', 'Priya', 'Chloe'], 'Brightside Digital': ['Dan', 'Tom', 'Sophie'], 'Old Street Labs': ['Josh', 'Hannah', 'Emma'] }[opp1];
  playRubber(f1, 1, 'Ravi', oppNames[0], 3, 0); playRubber(f1, 2, oppNames[1], 'Alex', 3, 2); playRubber(f1, 3, 'Leila', oppNames[2], 3, 1);
  const f2 = md1.find((x) => x !== f1);
  const f2names = [f2.home_team_id, f2.away_team_id].map((id) => d.teams.find((t) => t.id === id).name);
  const nm = (team) => ({ 'Fernhill Partners': ['Marcus', 'Priya', 'Chloe'], 'Brightside Digital': ['Dan', 'Tom', 'Sophie'], 'Old Street Labs': ['Josh', 'Hannah', 'Emma'], 'Northwind Capital': ['Ravi', 'Alex', 'Leila'] }[team]);
  playRubber(f2, 1, nm(f2names[0])[0], nm(f2names[1])[0], 3, 1);

  // A private company competition with a join code
  const internal = {
    id: uuid(), name: 'Fernhill Partners – Internal League', created_by: P.Marcus.id,
    description: 'Private league for Fernhill Partners staff. Ask Marcus for the join code.',
    day_of_week: 'Any', session: 'Lunch', level_min: 0.5, level_max: 7, max_players: 12, best_of: 3,
    points_win: 2, points_loss: 0, points_per_game: 0, rated: true, rules: null,
    start_date: isoDay(now - 3 * day), end_date: isoDay(now + 40 * day), status: 'active', created_at: new Date(now - 4 * day).toISOString(),
    format: 'round_robin', box_size: 5, round_days: 14, move_count: 1, current_round: 0, auto_advance: true, team_size: 3, private: true,
  };
  leagues.push(internal);
  ['Marcus', 'Priya', 'Chloe'].forEach((n) => addM(internal, P[n]));
  d.joinCodes.push({ code: 'FERN42', league_id: internal.id, tournament_id: null });
  leagues.forEach((l) => { if (l.private === undefined) l.private = false; if (!l.team_size) l.team_size = 3; });
  cup.private = false;

  // A pending challenge for Priya
  games.push(g(P.Marcus, 2, 7, 15, { invited_id: P.Priya.id, invite_status: 'pending', notes: 'Rematch? 😄' }));
  d.notifications.length = 0; d.nextNotif = 1;
  notify(d, P.Priya.id, 'invite', `Marcus Lee challenged you to a competitive match on ${fmt(games[games.length - 1].starts_at)}. Accept or decline in the app.`, '#/game/' + games[games.length - 1].id);

  profiles.forEach((p) => delete p._skill);
  return d;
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
    memberNo = (memberNo || '').trim() || null;
    if (memberNo && d.profiles.some((p) => (p.member_no || '').toUpperCase() === memberNo.toUpperCase())) {
      throw new Error('That membership number already has an account. Try signing in with your email.');
    }
    if (Object.values(d.emails).some((e) => (e || '').toLowerCase() === email.trim().toLowerCase())) {
      throw new Error('That email already has an account. Try signing in.');
    }
    const id = uuid();
    d.profiles.push({
      id, member_no: memberNo, name: name.trim(), contact: '', bio: '', hand: null, availability: [],
      level, start_level: level, reliability: 0, played: 0, wins: 0, losses: 0, is_admin: false, weekly_suggestions: true,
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
    const p = d.profiles.find((x) => (x.member_no || '').toUpperCase() === key || (d.emails[x.id] || '').toUpperCase() === key);
    const expected = p && (d.passwords[p.id] || DEMO_PASSWORD);
    if (!p || password !== expected) throw new Error('Email or password not recognised.');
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
    tick(d);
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
      friends: d.friends.filter((f) => f.user_id === d.session || f.friend_id === d.session),
      rounds: d.rounds, boxes: d.boxes, boxMembers: d.boxMembers, fixtures: d.fixtures,
      tournaments: [...d.tournaments].sort((a, b) => b.created_at.localeCompare(a.created_at)),
      entries: d.entries, tmatches: [...d.tmatches].sort((a, b) => a.round - b.round || a.slot - b.slot),
      teams: d.teams, teamMembers: [...d.teamMembers].sort((a, b) => a.rank - b.rank), teamFixtures: d.teamFixtures,
      joinCodes: d.joinCodes.filter((c) => {
        const uid = d.session;
        if (c.league_id) { const l = d.leagues.find((x) => x.id === c.league_id); return l && (l.created_by === uid || d.members.some((m) => m.league_id === l.id && m.player_id === uid)); }
        const t = d.tournaments.find((x) => x.id === c.tournament_id); return t && (t.created_by === uid || d.entries.some((e) => e.tournament_id === t.id && e.player_id === uid));
      }),
      notifications: d.notifications.filter((n) => n.user_id === d.session).slice(0, 50),
    });
  },

  async updateProfile(patch) {
    const d = db();
    const p = d.profiles.find((x) => x.id === me(d));
    const allowed = ['name', 'contact', 'bio', 'hand', 'availability', 'weekly_suggestions'];
    for (const k of allowed) if (k in patch) p[k] = patch[k];
    write(d);
  },

  async createGame(g) {
    const d = db();
    const uid = me(d);
    const id = uuid();
    const game = {
      id, host_id: uid, joiner_id: null, status: 'open', reminder_sent: false, created_at: new Date().toISOString(),
      duration_min: 45, court: null, court_booked: true, level_min: 0.5, level_max: 7, competitive: true, notes: '', league_id: null,
      invited_id: null, invite_status: null, fixture_id: null, tmatch_id: null, ...g,
    };
    let ctx = null;
    if (game.fixture_id) {
      const f = d.fixtures.find((x) => x.id === game.fixture_id);
      if (!f || ![f.p1_id, f.p2_id].includes(uid)) throw new Error('You are not in that fixture');
      game.invited_id = f.p1_id === uid ? f.p2_id : f.p1_id; game.league_id = f.league_id; ctx = ' proposed a time for your league match: ';
    }
    if (game.tmatch_id) {
      const tm = d.tmatches.find((x) => x.id === game.tmatch_id);
      if (!tm || ![tm.p1_id, tm.p2_id].includes(uid)) throw new Error('You are not in that tournament match');
      game.invited_id = tm.p1_id === uid ? tm.p2_id : tm.p1_id; ctx = ' proposed a time for your tournament match: ';
    }
    if (game.invited_id) {
      if (game.invited_id === uid) throw new Error("You can't invite yourself");
      game.invite_status = 'pending';
      ctx ||= game.competitive ? ' challenged you to a competitive match on ' : ' invited you to a friendly game on ';
      notify(d, game.invited_id, 'invite', `${pname(d, uid)}${ctx}${fmt(game.starts_at)}. Accept or decline in the app.`, '#/game/' + id);
    }
    d.games.push(game);
    write(d);
    return id;
  },
  async respondInvite(id, accept) {
    const d = db();
    const uid = me(d);
    const g = d.games.find((x) => x.id === id);
    if (!g || g.invited_id !== uid || g.invite_status !== 'pending') throw new Error('There is no pending invite for you on this game');
    if (g.status !== 'open') throw new Error('This game has been cancelled');
    if (accept) {
      if (new Date(g.starts_at) < new Date()) throw new Error('This game has already started');
      g.joiner_id = uid; g.invite_status = 'accepted';
      notify(d, g.host_id, 'invite_reply', `${pname(d, uid)} accepted your invite for ${fmt(g.starts_at)}. Game on!`, '#/game/' + id);
    } else {
      g.invite_status = 'declined';
      notify(d, g.host_id, 'invite_reply', `${pname(d, uid)} can't make ${fmt(g.starts_at)}${!g.fixture_id && !g.tmatch_id ? '. The court is now open for anyone to join.' : '. Try proposing another time.'}`, '#/game/' + id);
    }
    write(d);
  },
  async updateGame(id, patch) {
    const d = db();
    const g = d.games.find((x) => x.id === id);
    if (!g || g.host_id !== me(d)) throw new Error('Only the host can change this game');
    if (patch.status === 'cancelled' && g.status !== 'cancelled' && g.joiner_id) {
      notify(d, g.joiner_id, 'cancelled', `${pname(d, g.host_id)} cancelled the game on ${fmt(g.starts_at)}`, '#/game/' + id);
    } else if (patch.status === 'cancelled' && g.status !== 'cancelled' && g.invited_id && g.invite_status === 'pending') {
      notify(d, g.invited_id, 'cancelled', `${pname(d, g.host_id)} withdrew their invite for ${fmt(g.starts_at)}`, '#/game/' + id);
    }
    Object.assign(g, patch);
    write(d);
  },
  async deleteGame(id) {
    const d = db();
    const n = d.games.length;
    d.games = d.games.filter((g) => !(g.id === id && g.host_id === me(d)));
    if (d.games.length === n) throw new Error(NOPE);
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
    if (g.invited_id && g.invite_status === 'pending') {
      if (g.invited_id === uid) return this.respondInvite(id, true);
      throw new Error('This game is a private invite');
    }
    if (g.invite_status === 'declined' && (g.fixture_id || g.tmatch_id)) throw new Error('This proposed time was declined');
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
    const pair = (a, b) => (a === uid && b === m.opponent_id) || (b === uid && a === m.opponent_id);
    if (m.team_fixture_id) {
      const l = checkRubber(d, m, uid);
      m.league_id = l.id; m.competitive = l.rated;
    } else if (m.fixture_id) {
      const f = d.fixtures.find((x) => x.id === m.fixture_id);
      if (!f || f.status !== 'open') throw new Error('This fixture has already been played');
      if (d.matches.some((x) => x.fixture_id === f.id && x.status !== 'disputed')) throw new Error(ALREADY);
      if (!pair(f.p1_id, f.p2_id)) throw new Error('Those players are not in this fixture');
      m.league_id = f.league_id;
      m.competitive = d.leagues.find((x) => x.id === f.league_id).rated;
    } else if (m.tmatch_id) {
      const tm = d.tmatches.find((x) => x.id === m.tmatch_id);
      if (!tm || tm.winner_id) throw new Error('This tournament match is already decided');
      if (d.matches.some((x) => x.tmatch_id === tm.id && x.status !== 'disputed')) throw new Error(ALREADY);
      if (!pair(tm.p1_id, tm.p2_id)) throw new Error('Those players are not in this tournament match');
      m.league_id = null;
      m.competitive = d.tournaments.find((x) => x.id === tm.tournament_id).rated;
    } else if (m.league_id) {
      const l = d.leagues.find((x) => x.id === m.league_id);
      if (l.format === 'box' || l.format === 'team') throw new Error('Results in this league must be reported against a fixture');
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
    if (m.status !== 'pending') throw new Error('This result was disputed. Ask your opponent to report it again.');
    if (m.fixture_id && d.fixtures.find((f) => f.id === m.fixture_id)?.status !== 'open') throw new Error('This fixture has already been played');
    if (m.tmatch_id && d.tmatches.find((t) => t.id === m.tmatch_id)?.winner_id) throw new Error('This tournament match is already decided');
    const a = d.profiles.find((p) => p.id === m.reporter_id);
    const b = d.profiles.find((p) => p.id === m.opponent_id);
    applyResult(m, a, b);
    m.status = 'confirmed';
    m.confirmed_at = new Date().toISOString();
    notify(d, m.reporter_id, 'confirmed', `${b.name} confirmed your result. Your level is now ${a.level.toFixed(2)}.`, '#/match/' + id);
    afterConfirmed(d, m);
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
    const n = d.matches.length;
    d.matches = d.matches.filter((m) => !(m.id === id && m.reporter_id === uid && m.status !== 'confirmed'));
    if (d.matches.length === n) throw new Error(NOPE);
    write(d);
  },

  async createLeague(l, joinSelf) {
    const d = db();
    const id = uuid();
    d.leagues.push({ id, status: 'active', created_by: me(d), created_at: new Date().toISOString(),
      format: 'round_robin', box_size: 5, round_days: 14, move_count: 1, current_round: 0, auto_advance: true, team_size: 3, private: false, ...l });
    if (l.private) d.joinCodes.push({ code: genCode(), league_id: id, tournament_id: null });
    write(d);
    if (joinSelf && l.format !== 'team') await this.joinLeague(id);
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
  async joinLeague(id, code) {
    const d = db();
    const uid = me(d);
    const l = d.leagues.find((x) => x.id === id);
    if (!l) throw new Error('League not found');
    if (l.status !== 'active') throw new Error('This league has finished');
    if (l.format === 'team') throw new Error('In a team league you join by creating or joining a team');
    if (d.members.some((x) => x.league_id === id && x.player_id === uid)) return;
    if (l.private && !codeOk(d, 'league', id, code, l.created_by, uid)) throw new Error('This league is private. You need its join code.');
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

  // ----- friends -----
  async addFriend(id) {
    const d = db(); const uid = me(d);
    if (id === uid) throw new Error("You can't add yourself");
    if (!d.friends.some((f) => f.user_id === uid && f.friend_id === id)) {
      const mutual = d.friends.some((f) => f.user_id === id && f.friend_id === uid);
      d.friends.push({ user_id: uid, friend_id: id, created_at: new Date().toISOString() });
      notify(d, id, 'friend', mutual ? `${pname(d, uid)} added you back. You're now friends.` : `${pname(d, uid)} added you as a friend.`, '#/player/' + uid);
    }
    write(d);
  },
  async removeFriend(id) {
    const d = db(); const uid = me(d);
    d.friends = d.friends.filter((f) => !(f.user_id === uid && f.friend_id === id));
    write(d);
  },

  // ----- box leagues -----
  async startBoxLeague(id) {
    const d = db();
    const l = d.leagues.find((x) => x.id === id);
    if (!l || l.created_by !== me(d)) throw new Error('Only the organiser can start this league');
    if (l.format !== 'box') throw new Error('This is not a box league');
    if (l.current_round > 0) throw new Error('This league has already started');
    const lv = (pid) => d.profiles.find((p) => p.id === pid).level;
    const order = d.members.filter((m) => m.league_id === id).map((m) => m.player_id).sort((a, b) => lv(b) - lv(a));
    createBoxRound(d, id, order, {});
    write(d);
  },
  async advanceBoxLeague(id) {
    const d = db();
    const l = d.leagues.find((x) => x.id === id);
    if (!l || l.created_by !== me(d)) throw new Error('Only the organiser can do this');
    advanceBox(d, id);
    write(d);
  },

  // ----- tournaments -----
  async createTournament(t, joinSelf) {
    const d = db();
    const id = uuid();
    d.tournaments.push({ id, status: 'entry', winner_id: null, created_by: me(d), created_at: new Date().toISOString(), seeding: 'level', private: false, ...t });
    if (t.private) d.joinCodes.push({ code: genCode(), league_id: null, tournament_id: id });
    write(d);
    if (joinSelf) await this.joinTournament(id);
    return id;
  },
  async joinTournament(id, code) {
    const d = db(); const uid = me(d);
    const t = d.tournaments.find((x) => x.id === id);
    if (!t) throw new Error('Tournament not found');
    if (d.entries.some((e) => e.tournament_id === id && e.player_id === uid)) return;
    if (t.private && !codeOk(d, 'tournament', id, code, t.created_by, uid)) throw new Error('This tournament is private. You need its join code.');
    if (t.status !== 'entry' || (t.entry_closes && t.entry_closes < isoDay(Date.now()))) throw new Error('Entries have closed');
    if (d.entries.filter((e) => e.tournament_id === id).length >= t.max_players) throw new Error('This tournament is full');
    if (!d.entries.some((e) => e.tournament_id === id && e.player_id === uid)) {
      d.entries.push({ tournament_id: id, player_id: uid, seed: null, joined_at: new Date().toISOString() });
      if (t.created_by !== uid) notify(d, t.created_by, 'tournament', `${pname(d, uid)} entered ${t.name}`, '#/tournament/' + id);
    }
    write(d);
  },
  async leaveTournament(id, playerId) {
    const d = db(); const uid = playerId || me(d);
    const t = d.tournaments.find((x) => x.id === id);
    if (t.status !== 'entry') throw new Error('The draw has already been made');
    d.entries = d.entries.filter((e) => !(e.tournament_id === id && e.player_id === uid));
    write(d);
  },
  async startTournament(id) {
    const d = db();
    const t = d.tournaments.find((x) => x.id === id);
    if (!t || t.created_by !== me(d)) throw new Error('Only the organiser can start the draw');
    if (t.status !== 'entry') throw new Error('The draw has already been made');
    startTournamentInt(d, id);
    write(d);
  },
  async awardWalkover(tmId, winnerId) {
    const d = db();
    const tm = d.tmatches.find((x) => x.id === tmId);
    const t = d.tournaments.find((x) => x.id === tm.tournament_id);
    if (t.created_by !== me(d)) throw new Error('Only the organiser can award a walkover');
    if (tm.winner_id) throw new Error('This match is already decided');
    tm.walkover = true;
    tournamentSetWinner(d, tmId, winnerId);
    write(d);
  },
  async deleteTournament(id) {
    const d = db();
    const t = d.tournaments.find((x) => x.id === id);
    if (!t || t.created_by !== me(d)) throw new Error('Only the organiser can delete this tournament');
    d.tournaments = d.tournaments.filter((x) => x.id !== id);
    d.entries = d.entries.filter((x) => x.tournament_id !== id);
    d.tmatches = d.tmatches.filter((x) => x.tournament_id !== id);
    write(d);
  },

  // ----- private competitions -----
  async joinByCode(code) {
    const d = db();
    const jc = d.joinCodes.find((c) => c.code === String(code || '').trim().toUpperCase());
    if (!jc) throw new Error("That join code wasn't recognised. Check it with the organiser.");
    if (jc.league_id) {
      const l = d.leagues.find((x) => x.id === jc.league_id);
      if (l.format !== 'team') await this.joinLeague(l.id, jc.code);
      return { kind: 'league', id: l.id, format: l.format, code: jc.code };
    }
    const t = d.tournaments.find((x) => x.id === jc.tournament_id);
    if (t.status === 'entry') await this.joinTournament(t.id, jc.code);
    return { kind: 'tournament', id: t.id, code: jc.code };
  },
  async newJoinCode(kind, id) {
    const d = db(); const uid = me(d);
    const owner = kind === 'league' ? d.leagues.find((x) => x.id === id)?.created_by : d.tournaments.find((x) => x.id === id)?.created_by;
    if (owner !== uid) throw new Error('Only the organiser can do this');
    const code = genCode();
    d.joinCodes = d.joinCodes.filter((c) => (kind === 'league' ? c.league_id : c.tournament_id) !== id);
    d.joinCodes.push({ code, league_id: kind === 'league' ? id : null, tournament_id: kind === 'league' ? null : id });
    write(d);
    return code;
  },

  // ----- team leagues -----
  _teamEntry(d, l, code) {
    const uid = me(d);
    if (l.format !== 'team') throw new Error('This is not a team league');
    if (l.status !== 'active') throw new Error('This league has finished');
    if (l.private && !codeOk(d, 'league', l.id, code, l.created_by, uid)) throw new Error('This league is private. You need its join code.');
    if (teamOf(d, l.id, uid)) throw new Error('You are already in a team in this league');
    if (d.members.filter((m) => m.league_id === l.id).length >= l.max_players) throw new Error('This league is full');
  },
  async createTeam(leagueId, name, code) {
    const d = db(); const uid = me(d);
    const l = d.leagues.find((x) => x.id === leagueId);
    if (!l) throw new Error('League not found');
    this._teamEntry(d, l, code);
    if (l.current_round > 0) throw new Error("The season has started, so new teams can't enter. Join an existing team instead.");
    name = String(name || '').trim();
    if (name.length < 2) throw new Error('Give your team a name');
    if (d.teams.some((t) => t.league_id === leagueId && t.name.toLowerCase() === name.toLowerCase())) throw new Error("There's already a team with that name");
    const t = { id: uuid(), league_id: leagueId, name, captain_id: uid, created_at: new Date().toISOString() };
    d.teams.push(t);
    d.teamMembers.push({ team_id: t.id, player_id: uid, rank: 1 });
    if (!d.members.some((m) => m.league_id === leagueId && m.player_id === uid)) d.members.push({ league_id: leagueId, player_id: uid, joined_at: new Date().toISOString() });
    if (l.created_by !== uid) notify(d, l.created_by, 'team', `${pname(d, uid)} entered the team ${name} in ${l.name}`, '#/league/' + leagueId);
    write(d);
    return t.id;
  },
  async joinTeam(teamId, code) {
    const d = db(); const uid = me(d);
    const t = d.teams.find((x) => x.id === teamId);
    if (!t) throw new Error('Team not found');
    const l = d.leagues.find((x) => x.id === t.league_id);
    this._teamEntry(d, l, code);
    const r = Math.max(0, ...d.teamMembers.filter((m) => m.team_id === teamId).map((m) => m.rank)) + 1;
    d.teamMembers.push({ team_id: teamId, player_id: uid, rank: r });
    if (!d.members.some((m) => m.league_id === l.id && m.player_id === uid)) d.members.push({ league_id: l.id, player_id: uid, joined_at: new Date().toISOString() });
    notify(d, t.captain_id, 'team', `${pname(d, uid)} joined your team ${t.name}.`, '#/league/' + l.id);
    write(d);
  },
  async leaveTeam(teamId) {
    const d = db(); const uid = me(d);
    const t = d.teams.find((x) => x.id === teamId);
    const l = d.leagues.find((x) => x.id === t.league_id);
    if (!d.teamMembers.some((m) => m.team_id === teamId && m.player_id === uid)) throw new Error('You are not in this team');
    d.teamMembers = d.teamMembers.filter((m) => !(m.team_id === teamId && m.player_id === uid));
    d.members = d.members.filter((m) => !(m.league_id === l.id && m.player_id === uid));
    if (t.captain_id === uid) {
      const nxt = d.teamMembers.filter((m) => m.team_id === teamId).sort((a, b) => a.rank - b.rank)[0];
      if (nxt) { t.captain_id = nxt.player_id; notify(d, nxt.player_id, 'team', `You are now captain of ${t.name}.`, '#/league/' + l.id); }
      else if (l.current_round === 0) d.teams = d.teams.filter((x) => x.id !== teamId);
    }
    write(d);
  },
  async removeTeamMember(teamId, pid) {
    const d = db(); const uid = me(d);
    const t = d.teams.find((x) => x.id === teamId);
    const l = d.leagues.find((x) => x.id === t.league_id);
    if (t.captain_id !== uid && l.created_by !== uid) throw new Error('Only the captain or organiser can do this');
    if (pid === t.captain_id) throw new Error("The captain can't be removed. They can leave the team instead.");
    d.teamMembers = d.teamMembers.filter((m) => !(m.team_id === teamId && m.player_id === pid));
    d.members = d.members.filter((m) => !(m.league_id === l.id && m.player_id === pid));
    notify(d, pid, 'team', `You were removed from ${t.name}.`, '#/league/' + l.id);
    write(d);
  },
  async setTeamOrder(teamId, ids) {
    const d = db(); const uid = me(d);
    const t = d.teams.find((x) => x.id === teamId);
    if (!t || t.captain_id !== uid) throw new Error('Only the captain can set the order');
    ids.forEach((pid, i) => { const m = d.teamMembers.find((x) => x.team_id === teamId && x.player_id === pid); if (m) m.rank = i + 1; });
    write(d);
  },
  async startTeamLeague(id) {
    const d = db();
    const l = d.leagues.find((x) => x.id === id);
    if (!l || l.created_by !== me(d)) throw new Error('Only the organiser can start the season');
    if (l.current_round > 0) throw new Error('The season has already started');
    startTeamLeagueInt(d, id);
    write(d);
  },

  // ----- call-outs -----
  async callOut(gameId) {
    const d = db(); const uid = me(d);
    const g = d.games.find((x) => x.id === gameId);
    if (!g || g.host_id !== uid) throw new Error('Only the host can send a call-out');
    if (g.status !== 'open' || g.joiner_id) throw new Error('This game is already full or cancelled');
    if (g.invited_id && g.invite_status === 'pending') throw new Error('This game is a private invite');
    if (!g.court_booked) throw new Error('Book the court first. Call-outs are only for courts that are already booked.');
    if (new Date(g.starts_at) < new Date()) throw new Error('This game has already started');
    if (g.called_out_at) throw new Error("You've already sent a call-out for this game");
    const t = new Date(g.starts_at);
    const slot = t.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Europe/London' }).toLowerCase().slice(0, 3) + '-'
      + t.toLocaleTimeString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/London' }).slice(0, 2);
    const mid = (g.level_min + g.level_max) / 2;
    const isFr = (pid) => d.friends.some((f) => f.user_id === uid && f.friend_id === pid);
    const list = d.profiles.filter((p) => p.id !== uid && p.level >= g.level_min - 0.25 && p.level <= g.level_max + 0.25 && (p.availability || []).includes(slot))
      .sort((a, b) => (isFr(b.id) - isFr(a.id)) || Math.abs(a.level - mid) - Math.abs(b.level - mid)).slice(0, 25);
    for (const p of list) notify(d, p.id, 'callout', `${pname(d, uid)} has a court booked ${fmt(g.starts_at)} and needs a partner (levels ${g.level_min.toFixed(2)}–${g.level_max.toFixed(2)}). First to join plays!`, '#/game/' + g.id);
    if (list.length) g.called_out_at = new Date().toISOString();
    write(d);
    return list.length;
  },
  async calendarToken() { throw new Error('The calendar feed works once the app is connected to Supabase.'); },
  async resetCalendarToken() { throw new Error('The calendar feed works once the app is connected to Supabase.'); },

  // ----- push (live mode only) -----
  async savePushSubscription() { throw new Error('Push notifications work once the app is connected to Supabase.'); },
  async removePushSubscription() {},

  async markNotificationsRead() {
    const d = db();
    d.notifications.forEach((n) => { if (n.user_id === d.session) n.read = true; });
    write(d);
  },
};
