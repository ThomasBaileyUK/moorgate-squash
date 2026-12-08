import { CONFIG, DEMO } from './config.js';
import { ASSESSMENT, levelFromAssessment, levelLabel, reliabilityLabel, expected } from './rating.js';

const { store } = DEMO ? await import('./store-demo.js') : await import('./store-supabase.js');

// ---------------------------------------------------------------------
// State + helpers
// ---------------------------------------------------------------------
const S = {
  data: null,
  authMode: 'signin',
  playFilter: 'all',
  playerSearch: '',
  playerFilter: 'all',
  rankFilter: 'all',
  busy: false,
  codes: {},          // join codes entered this session, by competition id
  formDirty: false,   // a half-filled form is on screen: background refreshes wait
  navs: 0,            // in-app page changes (so Back never leaves the app)
};
/** Forget everything that belonged to the previous account (sign out / switch player). */
function resetUserState() {
  Object.assign(S, {
    codes: {}, calToken: undefined, calError: null, pushOn: false, justRead: null, joining: null,
    playFilter: 'all', playerSearch: '', playerFilter: 'all', rankFilter: 'all', formDirty: false,
  });
}
/** Only follow links inside the app (notifications come from the server). */
const safeLink = (l) => (typeof l === 'string' && /^#\/[\w\-/?=&%.]*$/.test(l) ? l : '#/');
const app = document.getElementById('app');
const TZ = CONFIG.timeZone;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lv = (x) => Number(x).toFixed(2);
const byId = (list, id) => list.find((x) => x.id === id);
const P = (id) => byId(S.data.profiles, id) || { id, name: 'Former member', level: 0, reliability: 0, member_no: '' };
const me = () => P(S.data.uid);
const now = () => Date.now();
const ts = (iso) => new Date(iso).getTime();

const dayKey = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
function fmtDay(iso) {
  const k = dayKey(iso);
  if (k === dayKey(now())) return 'Today';
  if (k === dayKey(now() + 864e5)) return 'Tomorrow';
  if (k === dayKey(now() - 864e5)) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
}
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const fmtWhen = (iso) => `${fmtDay(iso)} · ${fmtTime(iso)}`;
function ago(iso) {
  const m = Math.round((now() - ts(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d ago` : fmtDay(iso);
}
function until(iso) {
  const m = Math.round((ts(iso) - now()) / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)} days`;
}

const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
// Hourly availability blocks: each key is "<day>-<HH>", e.g. "tue-07" = Tuesday 7–8am.
// Court opening hours (decimal hours, 6.5 = 6:30am). Can be overridden with CONFIG.courtHours.
const COURT_HOURS = CONFIG.courtHours || {
  mon: [6.5, 22], tue: [6.5, 22], wed: [6.5, 22], thu: [6.5, 22], fri: [6.5, 21], sat: [9, 18], sun: [9, 18],
};
const OPEN_FROM = Math.floor(Math.min(...Object.values(COURT_HOURS).map(([o]) => o)));
const OPEN_TO = Math.ceil(Math.max(...Object.values(COURT_HOURS).map(([, c]) => c)));
const HOURS = Array.from({ length: OPEN_TO - OPEN_FROM }, (_, i) => OPEN_FROM + i);
const hh = (h) => String(h).padStart(2, '0');
const isOpen = (d, h) => { const [o, c] = COURT_HOURS[d] || [0, 0]; return h + 1 > o && h < c; };
const slotStart = (d, h) => Math.max(h, COURT_HOURS[d][0]);
const slotEnd = (d, h) => Math.min(h + 1, COURT_HOURS[d][1]);
function fmtClock(t, withPeriod = true) {
  const h = Math.floor(t), m = Math.round((t - h) * 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ':' + String(m).padStart(2, '0') : ''}${withPeriod ? (h < 12 ? 'am' : 'pm') : ''}`;
}
/** Row label: the earliest start time used in that hour across the week (e.g. "6:30am"). */
const rowLabel = (h) => fmtClock(Math.min(...DAYS.filter(([d]) => isOpen(d, h)).map(([d]) => slotStart(d, h))));
const LEGACY_SLOTS = { am: [6, 7, 8, 9], lunch: [11, 12, 13], pm: [17, 18, 19, 20, 21] };
/** Converts old Early/Lunch/Evening keys to hourly keys, drops hours when courts are closed, removes duplicates. */
function normAvail(av) {
  const out = new Set();
  for (const k of av || []) {
    const [d, slot] = k.split('-');
    const hours = LEGACY_SLOTS[slot] || [Number(slot)];
    hours.forEach((h) => { if (isOpen(d, h)) out.add(`${d}-${hh(h)}`); });
  }
  return [...out];
}
/** "Tue 7–9am, Thu 6:30–8am" style summary of a list of hourly keys. */
function describeAvail(av) {
  const parts = [];
  for (const [d, label] of DAYS) {
    const hours = HOURS.filter((h) => av.includes(`${d}-${hh(h)}`));
    let i = 0;
    while (i < hours.length) {
      let j = i;
      while (j + 1 < hours.length && hours[j + 1] === hours[j] + 1) j++;
      const from = slotStart(d, hours[i]), to = slotEnd(d, hours[j]);
      const samePeriod = (from < 12) === (to < 12);
      parts.push(`${label} ${fmtClock(from, !samePeriod)}–${fmtClock(to)}`);
      i = j + 1;
    }
  }
  return parts;
}

function levelBand(l) {
  return l < 1.5 ? 'b1' : l < 2.5 ? 'b2' : l < 3.5 ? 'b3' : l < 4.5 ? 'b4' : l < 5.5 ? 'b5' : 'b6';
}
const badge = (p, size = '') =>
  `<span class="lvl ${levelBand(p.level)} ${size}" title="${levelLabel(p.level)} · ${p.reliability}% reliable">${lv(p.level)}</span>`;
const initials = (name) => esc(name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());
const avatar = (p, size = '') => `<span class="av ${size} ${levelBand(p.level)}">${initials(p.name)}</span>`;
const shortName = (n) => { const w = n.trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : n; };
const playerLink = (p) => `<a href="#/player/${p.id}" class="plink">${esc(p.name)}</a>`;

function toast(msg, kind = 'ok') {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, kind === 'err' ? 5000 : 2600);
}

/** In-app confirmation sheet (native confirm() is blocked in some embedded views). */
function ask(msg, yes = 'Yes', no = 'Not now') {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><p>${esc(msg)}</p>
      <div class="btns"><button class="btn ghost" data-r="0">${esc(no)}</button><button class="btn primary" data-r="1">${esc(yes)}</button></div></div>`;
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1'); else if (e.target === wrap) done(false);
    });
    document.body.appendChild(wrap);
    wrap.querySelector('[data-r="1"]').focus();
  });
}

/** A date + time on the club's clock (Europe/London) as a Date, whatever time zone the phone is set to. */
function clubTime(date, time) {
  const guess = new Date(`${date}T${time}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(guess).map((x) => [x.type, x.value]));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess.getTime() - (shown - guess.getTime()));
}

/** Phone numbers and emails become tappable; anything else is shown as plain text. */
function contactLink(c) {
  if (/^[+\d\s()-]{6,}$/.test(c)) return `<a href="tel:${esc(c.replace(/[\s()-]/g, ''))}">${esc(c)}</a>`;
  if (/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(c)) return `<a href="mailto:${esc(c)}">${esc(c)}</a>`;
  return esc(c);
}

function bookingLink(iso) {
  return CONFIG.bookingUrl.replace('{date}', iso ? dayKey(iso) : dayKey(now()));
}

function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const [view = '', id = ''] = path.split('/');
  return { view, id, q: Object.fromEntries(new URLSearchParams(qs || '')) };
}
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

async function refresh({ soft = false } = {}) {
  const before = S.data?.uid;
  try {
    S.data = await store.load();
    if (S.data) S.data.profiles.forEach((p) => { p.availability = normAvail(p.availability); });
  } catch (e) {
    if (!soft) toast(e.message, 'err');
  }
  const after = S.data?.uid;
  if (after !== before) {
    resetUserState();
    if (after) syncPush();
  }
  if (soft) softRender(); else { S.formDirty = false; render(); }
}
/** Re-render for background updates, unless someone is half-way through a form. */
function softRender() {
  if (S.formDirty || S.busy || document.querySelector('.sheet-wrap')) return;
  render();
}

async function act(fn, okMsg, after) {
  if (S.busy) return;
  S.busy = true;
  document.body.classList.add('busy');
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    await refresh();
    if (after) after(r);
  } catch (e) {
    toast(e.message || String(e), 'err');
  } finally {
    S.busy = false;
    document.body.classList.remove('busy');
  }
}

// ---------------------------------------------------------------------
// Derived data
// ---------------------------------------------------------------------
const isPlayer = (g, uid) => g.host_id === uid || g.joiner_id === uid;
const fitsLevel = (g, p) => p.level >= g.level_min - 0.001 && p.level <= g.level_max + 0.001;

function matchesOf(pid, { confirmedOnly = true } = {}) {
  return S.data.matches.filter((m) => (m.reporter_id === pid || m.opponent_id === pid) && (!confirmedOnly || m.status === 'confirmed'));
}
function view(m, pid) {
  // Match from one player's point of view
  const mine = m.reporter_id === pid;
  return {
    oppId: mine ? m.opponent_id : m.reporter_id,
    my: mine ? m.reporter_games : m.opponent_games,
    their: mine ? m.opponent_games : m.reporter_games,
    won: (mine ? m.reporter_games : m.opponent_games) > (mine ? m.opponent_games : m.reporter_games),
    before: mine ? m.reporter_level_before : m.opponent_level_before,
    after: mine ? m.reporter_level_after : m.opponent_level_after,
    scores: (m.scores || []).map(([a, b]) => (mine ? `${a}-${b}` : `${b}-${a}`)),
  };
}
function levelHistory(p) {
  const ms = matchesOf(p.id).filter((m) => m.competitive && m.reporter_level_after != null)
    .sort((a, b) => a.played_at.localeCompare(b.played_at));
  const pts = [{ t: p.created_at, l: Number(p.start_level ?? p.level) }];
  for (const m of ms) pts.push({ t: m.played_at, l: Number(view(m, p.id).after) });
  return pts;
}
function leagueTable(l) {
  const mem = S.data.members.filter((x) => x.league_id === l.id).map((x) => x.player_id);
  const rows = Object.fromEntries(mem.map((id) => [id, { id, p: 0, w: 0, l: 0, gf: 0, ga: 0, pts: 0 }]));
  const ms = S.data.matches.filter((m) => m.league_id === l.id && m.status === 'confirmed');
  for (const m of ms) {
    for (const [pid, my, their] of [[m.reporter_id, m.reporter_games, m.opponent_games], [m.opponent_id, m.opponent_games, m.reporter_games]]) {
      const r = rows[pid];
      if (!r) continue;
      r.p++; r.gf += my; r.ga += their;
      if (my > their) { r.w++; r.pts += l.points_win; } else { r.l++; r.pts += l.points_loss; }
      r.pts += my * (l.points_per_game || 0);
    }
  }
  return Object.values(rows).sort((a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga) || b.w - a.w || P(b.id).level - P(a.id).level);
}

// ----- team leagues, private comps, suggestions -----
const teamsOf = (leagueId) => (S.data.teams || []).filter((t) => t.league_id === leagueId);
const teamMembersOf = (teamId) => (S.data.teamMembers || []).filter((m) => m.team_id === teamId).sort((a, b) => a.rank - b.rank);
const myTeamIn = (leagueId) => teamsOf(leagueId).find((t) => teamMembersOf(t.id).some((m) => m.player_id === S.data.uid));
const teamName = (id) => (S.data.teams || []).find((t) => t.id === id)?.name || 'Team';
const codeFor = (kind, id) => (S.data.joinCodes || []).find((c) => (kind === 'league' ? c.league_id : c.tournament_id) === id)?.code;
function inComp(kind, c) {
  const uid = S.data.uid;
  if (c.created_by === uid) return true;
  return kind === 'league'
    ? S.data.members.some((m) => m.league_id === c.id && m.player_id === uid)
    : (S.data.entries || []).some((e) => e.tournament_id === c.id && e.player_id === uid);
}
const canSeeComp = (kind, c) => !c.private || inComp(kind, c) || !!S.codes[c.id];
const shareLinkFor = (code) => `${location.origin + location.pathname}#/join/${code}`;

/** Weekly-suggestion scoring (keep in sync with suggest_opponents() in schema.sql). */
function suggestions(limit = 3) {
  const m = me();
  const mine = new Set(m.availability || []);
  const recent = (pid) => S.data.matches.some((x) => x.status === 'confirmed' && ts(x.played_at) > now() - 14 * 864e5
    && ((x.reporter_id === m.id && x.opponent_id === pid) || (x.reporter_id === pid && x.opponent_id === m.id)));
  return S.data.profiles
    .filter((p) => p.id !== m.id && Math.abs(p.level - m.level) <= 1.0)
    .map((p) => {
      const shared = (p.availability || []).filter((k) => mine.has(k)).length;
      return { p, shared, score: shared - Math.abs(p.level - m.level) * 4 + (isFriend(p.id) ? 2 : 0) - (recent(p.id) ? 5 : 0) };
    })
    .filter((x) => x.shared > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
function suggestionCard({ p }) {
  const both = sharedTimes(me().availability, p.availability);
  return `
    <div class="card suggestion">
      <div class="row">
        ${avatar(p)}
        <span class="grow"><a class="plink" href="#/player/${p.id}"><b>${esc(p.name)}</b></a> ${badge(p, 'sm')}${isFriend(p.id) ? ' <span class="star">★</span>' : ''}<br>
          <span class="small muted">Free together: ${esc(both.slice(0, 3).join(', '))}${both.length > 3 ? '…' : ''}</span></span>
      </div>
      <div class="btns">
        <a class="btn sm primary" href="#/new-game?invite=${p.id}&type=comp">Challenge</a>
        <a class="btn sm" href="#/new-game?invite=${p.id}&type=friendly">Friendly</a>
      </div>
    </div>`;
}

function teamTable(l) {
  const rows = Object.fromEntries(teamsOf(l.id).map((t) => [t.id, { id: t.id, p: 0, w: 0, d: 0, l: 0, rf: 0, ra: 0, pts: 0 }]));
  const drawPts = Math.round((l.points_win + l.points_loss) / 2);
  for (const f of (S.data.teamFixtures || []).filter((x) => x.league_id === l.id && x.status === 'played')) {
    for (const [id, my, their] of [[f.home_team_id, f.home_rubbers, f.away_rubbers], [f.away_team_id, f.away_rubbers, f.home_rubbers]]) {
      const r = rows[id]; if (!r) continue;
      r.p++; r.rf += my; r.ra += their;
      if (my > their) { r.w++; r.pts += l.points_win; } else if (my < their) { r.l++; r.pts += l.points_loss; } else { r.d++; r.pts += drawPts; }
    }
  }
  return Object.values(rows).sort((a, b) => b.pts - a.pts || (b.rf - b.ra) - (a.rf - a.ra) || b.w - a.w);
}

/** Open team fixtures (already announced) for teams the player is in. */
function myTeamFixtures() {
  const out = [];
  for (const f of S.data.teamFixtures || []) {
    if (f.status !== 'open' || !f.announced) continue;
    const l = byId(S.data.leagues, f.league_id);
    if (!l || l.status !== 'active') continue;
    const t = myTeamIn(l.id);
    if (t && [f.home_team_id, f.away_team_id].includes(t.id)) out.push(f);
  }
  return out.sort((a, b) => a.due_by.localeCompare(b.due_by));
}

function teamFixtureCard(f, { showTitle = true } = {}) {
  const l = byId(S.data.leagues, f.league_id);
  const mine = myTeamIn(l.id);
  const left = daysLeft(f.due_by);
  const home = teamMembersOf(f.home_team_id), away = teamMembersOf(f.away_team_id);
  const reps = S.data.matches.filter((x) => x.team_fixture_id === f.id && x.status !== 'disputed');
  const iPlayed = reps.some((x) => [x.reporter_id, x.opponent_id].includes(S.data.uid));
  const rows = Array.from({ length: l.team_size }, (_, i) => i + 1).map((k) => {
    const rep = reps.find((x) => x.rubber === k);
    if (rep) {
      const a = P(rep.reporter_id), b = P(rep.opponent_id);
      return `<a class="rubber done" href="#/match/${rep.id}"><span class="rno">${k}</span><span class="grow">${esc(shortName(a.name))} <b>${rep.reporter_games}–${rep.opponent_games}</b> ${esc(shortName(b.name))}</span><span class="small ${rep.status === 'confirmed' ? 'ok' : 'muted'}">${rep.status === 'confirmed' ? '✓' : 'to confirm'}</span></a>`;
    }
    const hp = home[k - 1] ? P(home[k - 1].player_id) : null, ap = away[k - 1] ? P(away[k - 1].player_id) : null;
    const meIn = [hp?.id, ap?.id].includes(S.data.uid);
    const opp = meIn ? (hp?.id === S.data.uid ? ap : hp) : null;
    return `<div class="rubber"><span class="rno">${k}</span><span class="grow">${hp ? esc(shortName(hp.name)) : '–'} <span class="muted">v</span> ${ap ? esc(shortName(ap.name)) : '–'}</span>
      ${meIn && opp && !iPlayed ? `<a class="btn xs" href="#/new-game?invite=${opp.id}&type=${l.rated ? 'comp' : 'friendly'}">Propose time</a><a class="btn xs primary" href="#/report?tf=${f.id}&rubber=${k}&opp=${opp.id}">Report</a>` : ''}</div>`;
  }).join('');
  return `
    <div class="card matchup teamfx">
      <div class="row">
        <span class="grow"><b>${esc(teamName(f.home_team_id))} v ${esc(teamName(f.away_team_id))}</b> <span class="small">${f.home_rubbers}–${f.away_rubbers}</span><br>
          <span class="small muted">${showTitle ? `<a href="#/league/${l.id}">${esc(l.name)}</a> · ` : ''}Matchday ${f.matchday} · play by ${fmtDate(f.due_by)}</span></span>
        <span class="due ${left <= 2 ? 'soon' : ''}">${left < 0 ? 'Overdue' : left === 0 ? 'Today' : left + 'd left'}</span>
      </div>
      <div class="rubbers">${rows}</div>
      ${mine && !iPlayed ? `<p class="small muted">Order is your team's ranking (No.1 v No.1…). Playing a different rubber? <a href="#/report?tf=${f.id}">Report it here</a>.</p>` : ''}
    </div>`;
}

function privateBox(kind, c) {
  if (!c.private) return '';
  const code = codeFor(kind, c.id);
  const isOrg = c.created_by === S.data.uid || me().is_admin;
  if (!code) return '<div class="banner lock">🔒 Private competition: you need a join code from the organiser.</div>';
  const link = shareLinkFor(code);
  return `
    <div class="codebox-card">
      <div><span class="small muted">🔒 Private · join code</span><b class="code">${code}</b></div>
      <div class="btns">
        <button class="btn sm" data-action="copyText" data-text="${esc(link)}">Copy invite link</button>
        <a class="btn sm whatsapp" href="https://wa.me/?text=${encodeURIComponent(`Join ${c.name} on Moorgate Squash (code ${code}): ${link}`)}" target="_blank" rel="noopener">WhatsApp</a>
        ${isOrg ? `<button class="btn sm ghost" data-action="newJoinCode" data-kind="${kind}" data-id="${c.id}">New code</button>` : ''}
      </div>
    </div>`;
}

function codeForm(kind, c) {
  return `
    <form data-form="joinCode" class="card form codeform">
      <b>🔒 This ${kind === 'league' ? 'league' : 'tournament'} is private</b>
      <span class="small muted">Enter the join code from the organiser.</span>
      <div class="inline"><input name="code" required maxlength="8" autocapitalize="characters" placeholder="e.g. FERN42"><button class="btn primary">Join</button></div>
    </form>`;
}

// ----- friends, invites, matchups -----
const isFriend = (id) => (S.data.friends || []).some((f) => f.user_id === S.data.uid && f.friend_id === id);
const addedMe = (id) => (S.data.friends || []).some((f) => f.user_id === id && f.friend_id === S.data.uid);
const pendingInvite = (g) => !!g.invited_id && g.invite_status === 'pending';
const fmtDate = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const daysLeft = (iso) => Math.round((new Date(iso + 'T23:59:59').getTime() - now()) / 864e5);
const tourneyById = (id) => byId(S.data.tournaments || [], id);

/** The unconfirmed result for a fixture: one waiting to be confirmed first, else a disputed one. */
const openResult = (test) => S.data.matches.find((m) => test(m) && m.status === 'pending')
  || S.data.matches.find((m) => test(m) && m.status === 'disputed');
/** Box-league fixtures and knockout matches the current player still has to play. */
function myMatchups() {
  const uid = S.data.uid;
  const out = [];
  for (const f of S.data.fixtures || []) {
    if (f.status !== 'open' || ![f.p1_id, f.p2_id].includes(uid)) continue;
    const l = byId(S.data.leagues, f.league_id);
    const r = byId(S.data.rounds || [], f.round_id);
    if (!l || l.status !== 'active' || (r && r.status !== 'active')) continue;
    const box = byId(S.data.boxes || [], f.box_id);
    out.push({ kind: 'fixture', id: f.id, opp: f.p1_id === uid ? f.p2_id : f.p1_id, due: f.due_by,
      title: `${l.name}${box ? ` · Box ${box.box_no}` : ''}`, link: `#/league/${l.id}`,
      propose: `#/new-game?fixture=${f.id}`, report: `#/report?fixture=${f.id}`,
      pendingResult: openResult((m) => m.fixture_id === f.id),
      game: S.data.games.find((g) => g.fixture_id === f.id && g.status === 'open' && g.invite_status !== 'declined' && ts(g.starts_at) > now() - 3 * 36e5) });
  }
  for (const tm of S.data.tmatches || []) {
    if (tm.winner_id || !tm.p1_id || !tm.p2_id || ![tm.p1_id, tm.p2_id].includes(uid)) continue;
    const t = tourneyById(tm.tournament_id);
    if (!t || t.status !== 'in_progress') continue;
    const last = Math.max(...S.data.tmatches.filter((x) => x.tournament_id === t.id).map((x) => x.round));
    out.push({ kind: 'tm', id: tm.id, opp: tm.p1_id === uid ? tm.p2_id : tm.p1_id, due: tm.due_by,
      title: `${t.name} · ${roundName(tm.round, last)}`, link: `#/tournament/${t.id}`,
      propose: `#/new-game?tm=${tm.id}`, report: `#/report?tm=${tm.id}`,
      pendingResult: openResult((m) => m.tmatch_id === tm.id),
      game: S.data.games.find((g) => g.tmatch_id === tm.id && g.status === 'open' && g.invite_status !== 'declined' && ts(g.starts_at) > now() - 3 * 36e5) });
  }
  return out.sort((a, b) => (a.due || '').localeCompare(b.due || ''));
}
const roundName = (r, last) => (last - r === 0 ? 'Final' : last - r === 1 ? 'Semi-final' : last - r === 2 ? 'Quarter-final' : `Round ${r}`);

function matchupCard(mu, { showTitle = true } = {}) {
  const opp = P(mu.opp);
  const both = sharedTimes(me().availability, opp.availability);
  const left = mu.due ? daysLeft(mu.due) : null;
  let status = '';
  if (mu.pendingResult) status = `<p class="small"><a href="#/match/${mu.pendingResult.id}">Result reported – ${mu.pendingResult.status === 'disputed' ? 'disputed' : 'waiting to be confirmed'}</a></p>`;
  else if (mu.game) status = `<p class="small"><a href="#/game/${mu.game.id}">${mu.game.joiner_id ? 'Booked' : 'Time proposed'}: ${fmtWhen(mu.game.starts_at)}${mu.game.joiner_id ? '' : ' (waiting for a reply)'}</a></p>`;
  return `
    <div class="card matchup">
      <div class="row">
        ${avatar(opp)}
        <span class="grow"><b>vs <a href="#/player/${opp.id}" class="plink">${esc(opp.name)}</a></b> ${badge(opp, 'sm')}<br>
          <span class="small muted">${showTitle ? `<a href="${mu.link}">${esc(mu.title)}</a> · ` : ''}${mu.due ? `play by ${fmtDate(mu.due)}` : ''}</span></span>
        ${left != null ? `<span class="due ${left <= 2 ? 'soon' : ''}">${left < 0 ? 'Overdue' : left === 0 ? 'Today' : left + 'd left'}</span>` : ''}
      </div>
      <p class="small ${both.length ? '' : 'muted'}">${both.length ? `<b>You're both usually free:</b> ${esc(both.slice(0, 4).join(', '))}${both.length > 4 ? '…' : ''}` : `No shared free times on your profiles yet.${opp.contact ? ' Contact: ' + esc(opp.contact) : ''}`}</p>
      ${status}
      ${mu.pendingResult?.status === 'pending' ? '' : `<div class="btns">
        ${mu.game ? '' : `<a class="btn sm primary" href="${mu.propose}">Propose a time</a>`}
        <a class="btn sm" href="${mu.report}">Report result</a>
      </div>`}
    </div>`;
}

function inviteCard(g) {
  const host = P(g.host_id);
  const ctx = g.fixture_id ? 'proposed a time for your league match' : g.tmatch_id ? 'proposed a time for your tournament match'
    : g.competitive ? 'challenged you' : 'invited you to play';
  return `
    <div class="alert card invite">
      <div class="row">${avatar(host, 'sm')}<b class="grow">${esc(host.name)} ${ctx}</b>${badge(host, 'sm')}</div>
      <span>${fmtWhen(g.starts_at)} · ${g.duration_min} min · ${g.competitive ? 'Competitive' : 'Friendly'}${g.court_booked ? '' : ' · court not booked yet'}</span>
      ${g.notes ? `<span class="notes">“${esc(g.notes)}”</span>` : ''}
      <div class="btns">
        <button class="btn sm primary" data-action="acceptInvite" data-id="${g.id}">Accept</button>
        <button class="btn sm ghost" data-action="declineInvite" data-id="${g.id}">Can't make it</button>
        <a class="btn sm ghost" href="#/game/${g.id}">Details</a>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------
function layout(content, active) {
  const unread = S.data.notifications.filter((n) => !n.read).length;
  const tabs = [
    ['', 'Play', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 4v6l4 2'],
    ['players', 'Players', 'M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21c0-4 4-6 8-6s8 2 8 6'],
    ['leagues', 'Compete', 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4'],
    ['rankings', 'Rankings', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
    ['me', 'Me', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9c0-4 4-6 8-6s8 2 8 6'],
  ];
  return `
    <header class="top">
      <a href="#/" class="brand"><span class="ball"></span>${esc(CONFIG.appName)}</a>
      <a href="#/notifications" class="bell" aria-label="Notifications">
        <svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg>
        ${unread ? `<span class="dot">${unread}</span>` : ''}
      </a>
    </header>
    ${DEMO ? `<div class="demo">Demo mode · data stays in this browser · <a href="#/me">switch player</a></div>` : ''}
    <main>${content}</main>
    <footer class="foot">Unofficial members' app for ${esc(CONFIG.clubName)}. Not affiliated with or endorsed by Virgin Active.</footer>
    <nav class="tabs">
      ${tabs.map(([h, label, d]) => `
        <a href="#/${h}" class="${active === h ? 'on' : ''}">
          <svg viewBox="0 0 24 24"><path d="${d}"/></svg><span>${label}</span>
        </a>`).join('')}
    </nav>`;
}

const empty = (msg, cta = '') => `<div class="empty"><p>${msg}</p>${cta}</div>`;
const backLink = (href, label = 'Back') => href === 'back'
  ? `<a class="back" href="#/" data-action="back">‹ ${label}</a>`
  : `<a class="back" href="${href}">‹ ${label}</a>`;

// ---------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------
function authView() {
  const m = S.authMode;
  const demoAccounts = DEMO ? store.demoAccounts() : [];
  const assessment = ASSESSMENT.map((a, i) => `
    <label>${esc(a.q)}
      <select name="q${i}" data-assess>
        ${a.options.map(([t, v]) => `<option value="${v}">${esc(t)}</option>`).join('')}
      </select>
    </label>`).join('');

  let body = '';
  if (m === 'signin') {
    body = `
      <form data-form="signin" class="card form">
        <h2>Sign in</h2>
        <label>Email <input name="id" type="${DEMO ? 'text' : 'email'}" required autocomplete="username" inputmode="email" placeholder="you@example.com"></label>
        <label>Password <input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn primary wide">Sign in</button>
        <p class="small center"><a href="#" data-action="authMode" data-mode="forgot">Forgot password?</a></p>
      </form>
      <p class="center">New here? <a href="#" data-action="authMode" data-mode="signup"><b>Create an account</b></a></p>
      ${DEMO ? `
        <div class="card">
          <h3>Try the demo as a member</h3>
          <p class="small muted">Tap a player to sign in as them (in the demo, players sign in with their member number and the password <b>${store.demoPassword}</b>).</p>
          <div class="list">
            ${demoAccounts.map((a) => `
              <button class="row btnrow" data-action="demoLogin" data-id="${a.member_no}">
                <span class="grow"><b>${esc(a.name)}</b><br><span class="small muted">Member ${a.member_no}</span></span>
                <span class="lvl ${levelBand(a.level)}">${lv(a.level)}</span>
              </button>`).join('')}
          </div>
        </div>` : ''}`;
  } else if (m === 'signup') {
    body = `
      <form data-form="signup" class="card form">
        <h2>Create your account</h2>
        <label>Full name <input name="name" required autocomplete="name" maxlength="40"></label>
        <label>Email <span class="muted small">(you sign in with this)</span>
          <input name="email" type="email" required autocomplete="email" ${DEMO ? 'value="demo@example.com"' : ''}></label>
        <label>Password <input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
        <label>Virgin Active membership number <span class="muted small">(optional)</span>
          <input name="memberNo" pattern="[A-Za-z0-9]{4,20}" title="4–20 letters or numbers" placeholder="Helps the club recognise you"></label>
        <h3>Your starting level</h3>
        <p class="small muted">Answer honestly. Your level then moves with every competitive result.</p>
        ${assessment}
        <div class="startlvl">Starting level <b data-startlvl>–</b></div>
        <button class="btn primary wide">Create account</button>
      </form>
      <p class="center">Already have an account? <a href="#" data-action="authMode" data-mode="signin"><b>Sign in</b></a></p>`;
  } else if (m === 'forgot') {
    body = `
      <form data-form="forgot" class="card form">
        <h2>Reset your password</h2>
        <label>Email you signed up with <input name="email" type="email" required></label>
        <button class="btn primary wide">Send reset link</button>
      </form>
      <p class="center"><a href="#" data-action="authMode" data-mode="signin">Back to sign in</a></p>`;
  } else if (m === 'recovery') {
    body = `
      <form data-form="newpass" class="card form">
        <h2>Choose a new password</h2>
        <label>New password <input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
        <button class="btn primary wide">Save password</button>
      </form>`;
  }
  return `
    <div class="auth">
      <div class="hero">
        <div class="court"></div>
        <h1><span class="ball big"></span>${esc(CONFIG.appName)}</h1>
        <p>Find a partner, join a league and track your level at ${esc(CONFIG.clubName)}.</p>
      </div>
      ${body}
      <footer class="foot">Unofficial members' app. Not affiliated with or endorsed by Virgin Active.</footer>
    </div>`;
}

function updateStartLevel() {
  const sels = [...document.querySelectorAll('[data-assess]')];
  if (!sels.length) return;
  const pts = sels.reduce((s, x) => s + Number(x.value), 0);
  const l = levelFromAssessment(pts);
  const el = document.querySelector('[data-startlvl]');
  if (el) el.innerHTML = `${lv(l)} <span class="muted">· ${levelLabel(l)}</span>`;
  return l;
}

// ---------------------------------------------------------------------
// Play (home)
// ---------------------------------------------------------------------
function gameCard(g, { showFit = true } = {}) {
  const host = P(g.host_id);
  const joiner = g.joiner_id ? P(g.joiner_id) : null;
  const m = me();
  const fit = fitsLevel(g, m);
  const league = g.league_id ? byId(S.data.leagues, g.league_id) : null;
  return `
    <a class="game card" href="#/game/${g.id}">
      <div class="when"><b>${fmtTime(g.starts_at)}</b><span>${g.duration_min}m</span></div>
      <div class="grow">
        <div class="who">${avatar(host, 'sm')} <b>${esc(host.name)}</b> ${badge(host, 'sm')}
          ${joiner ? `<span class="vs">vs</span> ${avatar(joiner, 'sm')} <b>${esc(joiner.name)}</b>` : ''}</div>
        <div class="meta">
          ${g.invited_id ? '' : `<span>Levels ${lv(g.level_min)}–${lv(g.level_max)}</span>`}
          <span class="tag ${g.competitive ? 'comp' : 'friendly'}">${g.competitive ? 'Competitive' : 'Friendly'}</span>
          ${league ? `<span class="tag league">${esc(league.name)}</span>` : ''}
          ${g.tmatch_id ? '<span class="tag league">Tournament</span>' : ''}
          ${pendingInvite(g) ? `<span class="tag invite">${g.host_id === m.id ? 'Waiting for ' + esc(P(g.invited_id).name.split(' ')[0]) : 'Private invite'}</span>` : ''}
          ${isFriend(g.host_id) && g.host_id !== m.id ? '<span class="tag friend">★ Friend</span>' : ''}
          ${g.court ? `<span>${esc(g.court)}</span>` : ''}
          ${g.court_booked ? '' : '<span class="tag warn">Court not booked yet</span>'}
        </div>
        ${g.notes ? `<div class="notes">${esc(g.notes)}</div>` : ''}
      </div>
      ${!joiner && !isPlayer(g, m.id) && showFit ? `<span class="fit ${fit ? 'yes' : 'no'}">${fit ? 'Your level' : 'Outside level'}</span>` : ''}
    </a>`;
}

function groupByDay(games) {
  const groups = [];
  for (const g of games) {
    const k = dayKey(g.starts_at);
    let grp = groups.find((x) => x.k === k);
    if (!grp) groups.push((grp = { k, label: fmtDay(g.starts_at), items: [] }));
    grp.items.push(g);
  }
  return groups;
}

function playView() {
  const m = me();
  const future = S.data.games.filter((g) => g.status === 'open' && ts(g.starts_at) > now());
  const mine = future.filter((g) => isPlayer(g, m.id));
  const toConfirm = S.data.matches.filter((x) => x.opponent_id === m.id && x.status === 'pending');
  const lonely = mine.filter((g) => g.host_id === m.id && !g.joiner_id && ts(g.starts_at) - now() <= 864e5);
  const toReport = S.data.games.filter((g) => g.status === 'open' && g.joiner_id && isPlayer(g, m.id)
    && ts(g.starts_at) < now() && !S.data.matches.some((x) => x.game_id === g.id));

  const invites = future.filter((g) => g.invited_id === m.id && pendingInvite(g));
  const matchups = myMatchups();
  const teamFx = myTeamFixtures();
  const sugg = suggestions(3);
  let open = future.filter((g) => !g.joiner_id && !isPlayer(g, m.id) && !pendingInvite(g));
  const f = S.playFilter;
  if (f === 'friends') open = open.filter((g) => isFriend(g.host_id));
  if (f === 'level') open = open.filter((g) => fitsLevel(g, m));
  if (f === 'friendly') open = open.filter((g) => !g.competitive);
  if (f === 'competitive') open = open.filter((g) => g.competitive);
  if (f === 'today') open = open.filter((g) => dayKey(g.starts_at) === dayKey(now()) || dayKey(g.starts_at) === dayKey(now() + 864e5));

  const chips = [['all', 'All'], ['level', 'My level'], ['friends', 'Friends'], ['today', 'Today & tomorrow'], ['competitive', 'Competitive'], ['friendly', 'Friendly']];

  return layout(`
    <section class="hello">
      <div>
        <p class="muted small">Hi ${esc(m.name.split(' ')[0])}</p>
        <h1>Find a game</h1>
      </div>
      <a href="#/player/${m.id}" class="mylvl">${badge(m, 'lg')}<span class="small muted">${reliabilityLabel(m.reliability)}</span></a>
    </section>

    ${installCard({ dismissable: true })}
    ${pushPrompt()}

    ${invites.length ? `<h2 class="sec">Invites for you</h2>${invites.map(inviteCard).join('')}` : ''}

    ${toConfirm.map((x) => `
      <a class="alert card info" href="#/match/${x.id}">
        <b>Confirm a result</b>
        <span>${esc(P(x.reporter_id).name)} says you ${view(x, m.id).won ? 'won' : 'lost'} ${view(x, m.id).my}–${view(x, m.id).their}. Tap to confirm or dispute.</span>
      </a>`).join('')}

    ${lonely.map((g) => `
      <div class="alert card warn">
        <b>No partner yet for ${fmtWhen(g.starts_at)}</b>
        <span>Less than 24 hours to go. If you don't want to play alone, cancel your court so another member can use it.</span>
        <div class="btns">
          <a class="btn sm" href="${bookingLink(g.starts_at)}" target="_blank" rel="noopener">Open Virgin Active booking</a>
          <button class="btn sm ghost" data-action="cancelGame" data-id="${g.id}">Withdraw my post</button>
        </div>
      </div>`).join('')}

    ${toReport.map((g) => `
      <a class="alert card info" href="#/report?game=${g.id}">
        <b>How did it go?</b>
        <span>Report your result vs ${esc(P(g.host_id === m.id ? g.joiner_id : g.host_id).name)} from ${fmtDay(g.starts_at)}.</span>
      </a>`).join('')}

    ${matchups.length || teamFx.length ? `
      <div class="sechead"><h2 class="sec">Matches to play</h2><a class="small" href="#/leagues">All competitions ›</a></div>
      ${teamFx.map((f) => teamFixtureCard(f)).join('')}
      ${matchups.slice(0, 4).map((mu) => matchupCard(mu)).join('')}
      ${matchups.length > 4 ? `<p class="small muted">+ ${matchups.length - 4} more in your leagues and tournaments.</p>` : ''}` : ''}

    ${sugg.length ? `
      <div class="sechead"><h2 class="sec">Suggested for you</h2><a class="small" href="#/suggestions">More ›</a></div>
      <p class="small muted">Close to your level and free when you are.</p>
      <div class="hscroll">${sugg.map(suggestionCard).join('')}</div>`
    : !(m.availability || []).length ? `
      <a class="alert card info" href="#/me"><b>Get match suggestions</b><span>Add when you're usually free and we'll suggest players at your level every week.</span></a>` : ''}

    ${mine.length ? `
      <h2 class="sec">Your upcoming games</h2>
      ${groupByDay(mine).map((grp) => `<h3 class="day">${grp.label}</h3>${grp.items.map((g) => gameCard(g)).join('')}`).join('')}` : ''}

    <div class="sechead">
      <h2 class="sec">Open courts</h2>
      <a href="#/new-game" class="btn primary sm">+ Post a court</a>
    </div>
    <div class="chips">
      ${chips.map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-action="playFilter" data-f="${k}">${l}</button>`).join('')}
    </div>
    ${open.length
      ? groupByDay(open).map((grp) => `<h3 class="day">${grp.label}</h3>${grp.items.map((g) => gameCard(g)).join('')}`).join('')
      : empty('No open courts match that filter right now.', `<a href="#/new-game" class="btn primary">Post a court</a>`)}
  `, '');
}

// ---------------------------------------------------------------------
// Game detail
// ---------------------------------------------------------------------
function icsFor(g) {
  const host = P(g.host_id);
  const joiner = g.joiner_id ? P(g.joiner_id) : null;
  const dt = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = ts(g.starts_at) + g.duration_min * 60000;
  const isHostOpen = g.host_id === S.data.uid && !g.joiner_id;
  const tx = (v) => String(v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Moorgate Squash//EN', 'BEGIN:VEVENT',
    `UID:${g.id}@moorgate-squash`, `DTSTAMP:${dt(now())}`, `DTSTART:${dt(g.starts_at)}`, `DTEND:${dt(end)}`,
    `SUMMARY:${tx(`Squash${joiner ? ` – ${host.name} v ${joiner.name}` : ` (open court, host ${host.name})`}`)}`,
    `LOCATION:${tx(`${CONFIG.clubName}${g.court ? ' – ' + g.court : ''}`)}`,
    `URL:${location.origin + location.pathname}#/game/${g.id}`,
    'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:Squash in 1 hour', 'END:VALARM',
  ];
  if (isHostOpen) {
    lines.push('BEGIN:VALARM', 'TRIGGER:-PT25H', 'ACTION:DISPLAY',
      'DESCRIPTION:Has anyone joined your squash court? If not\\, cancel it in the Virgin Active app.', 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(lines.join('\r\n'));
}

function gameView(id) {
  const g = byId(S.data.games, id);
  if (!g) return layout(backLink('#/') + empty('That game is no longer listed.'), '');
  const m = me();
  const host = P(g.host_id);
  const joiner = g.joiner_id ? P(g.joiner_id) : null;
  const iHost = g.host_id === m.id;
  const iJoined = g.joiner_id === m.id;
  const started = ts(g.starts_at) < now();
  const cancelled = g.status === 'cancelled';
  const league = g.league_id ? byId(S.data.leagues, g.league_id) : null;
  const shareUrl = `${location.origin + location.pathname}#/game/${g.id}`;
  const shareText = `Squash at ${CONFIG.clubName}: ${fmtWhen(g.starts_at)}, levels ${lv(g.level_min)}–${lv(g.level_max)}${g.competitive ? ' (competitive)' : ' (friendly)'}. Join here: ${shareUrl}`;
  const reported = S.data.matches.find((x) => x.game_id === g.id);
  const invited = g.invited_id ? P(g.invited_id) : null;
  const iInvited = g.invited_id === m.id;
  const isPending = pendingInvite(g);
  const tm = g.tmatch_id ? byId(S.data.tmatches || [], g.tmatch_id) : null;
  const tourney = tm ? tourneyById(tm.tournament_id) : null;

  const playerCard = (p, role) => `
    <a class="pcard" href="#/player/${p.id}">
      ${avatar(p, 'lg')}
      <b>${esc(p.name)}</b>
      <span class="small muted">${role}</span>
      ${badge(p)}
    </a>`;

  let odds = '';
  if (joiner) {
    const e = expected(host.level, joiner.level);
    odds = `<p class="small muted center">Predicted: ${esc(host.name.split(' ')[0])} ${Math.round(e * 100)}% · ${esc(joiner.name.split(' ')[0])} ${Math.round((1 - e) * 100)}%</p>`;
  }

  const actions = [];
  if (cancelled) {
    // nothing
  } else if (!started) {
    if (isPending && iInvited) {
      actions.push(`<button class="btn primary wide" data-action="acceptInvite" data-id="${g.id}">Accept ${g.competitive ? 'challenge' : 'invite'}</button>`);
      actions.push(`<button class="btn wide" data-action="declineInvite" data-id="${g.id}">I can't make it</button>`);
    } else if (!iHost && !iJoined && !joiner && !isPending && !(g.invite_status === 'declined' && (g.fixture_id || g.tmatch_id))) {
      actions.push(`<button class="btn primary wide" data-action="joinGame" data-id="${g.id}" data-fit="${fitsLevel(g, m) ? 1 : 0}">Join this game</button>`);
    }
    if (iJoined) actions.push(`<button class="btn wide" data-action="leaveGame" data-id="${g.id}">Drop out</button>`);
    if (iHost && !joiner && !isPending) {
      const slot = (() => { const t = new Date(g.starts_at); return t.toLocaleDateString('en-GB', { weekday: 'short', timeZone: TZ }).toLowerCase().slice(0, 3) + '-' + t.toLocaleTimeString('en-GB', { hour: '2-digit', hour12: false, timeZone: TZ }).slice(0, 2); })();
      const n = S.data.profiles.filter((p) => p.id !== m.id && p.level >= g.level_min - 0.25 && p.level <= g.level_max + 0.25 && (p.availability || []).includes(slot)).length;
      actions.push(g.called_out_at ? `<div class="banner small">📣 Call-out sent ${ago(g.called_out_at)}.</div>`
        : !g.court_booked ? `<div class="banner small">📣 Book the court first, then you can call out to players who are free at this time.</div>`
        : n ? `<button class="btn wide callout" data-action="callOut" data-id="${g.id}">📣 Call out to ${n} player${n === 1 ? '' : 's'} free at this time</button>`
        : `<div class="banner small">📣 Nobody at this level has marked this time as free yet. Share it on WhatsApp instead.</div>`);
    }
    if (iHost) {
      if (!g.court_booked) actions.push(`<button class="btn wide" data-action="markBooked" data-id="${g.id}">I've booked the court</button>`);
      actions.push(`<button class="btn wide danger" data-action="cancelGame" data-id="${g.id}">Cancel game</button>`);
    }
    if (iHost || iJoined) actions.push(`<a class="btn wide" href="${icsFor(g)}" download="squash-${dayKey(g.starts_at)}.ics">Add to calendar</a>`);
    if (!joiner && !g.invited_id) actions.push(`<a class="btn wide whatsapp" href="https://wa.me/?text=${encodeURIComponent(shareText)}" target="_blank" rel="noopener">Share on WhatsApp</a>`);
  } else if (joiner && (iHost || iJoined)) {
    // a disputed result doesn't count: let them report it again
    const linked = (x) => x.game_id === g.id || (g.fixture_id && x.fixture_id === g.fixture_id) || (g.tmatch_id && x.tmatch_id === g.tmatch_id);
    const live = S.data.matches.find((x) => linked(x) && x.status !== 'disputed');
    const disputed = !live && S.data.matches.find((x) => linked(x) && x.status === 'disputed');
    if (live) actions.push(`<a class="btn wide" href="#/match/${live.id}">View result</a>`);
    else {
      actions.push(`<a class="btn primary wide" href="#/report?${g.fixture_id ? 'fixture=' + g.fixture_id : g.tmatch_id ? 'tm=' + g.tmatch_id : 'game=' + g.id}">Report result</a>`);
      if (disputed) actions.push(`<a class="btn wide" href="#/match/${disputed.id}">View the disputed result</a>`);
    }
  }

  return layout(`
    ${backLink('#/')}
    <section class="card gamehead">
      ${cancelled ? '<div class="banner err">This game was cancelled</div>' : ''}
      <p class="muted">${fmtDay(g.starts_at)}</p>
      <h1>${fmtTime(g.starts_at)} <span class="muted small">· ${g.duration_min} min${g.court ? ' · ' + esc(g.court) : ''}</span></h1>
      <div class="meta">
        <span class="tag ${g.competitive ? 'comp' : 'friendly'}">${g.competitive ? 'Competitive – counts for levels' : 'Friendly – levels unchanged'}</span>
        ${g.invited_id ? '' : `<span>Levels ${lv(g.level_min)}–${lv(g.level_max)}</span>`}
        ${league ? `<a class="tag league" href="#/league/${league.id}">${esc(league.name)}</a>` : ''}
        ${tourney ? `<a class="tag league" href="#/tournament/${tourney.id}">${esc(tourney.name)}</a>` : ''}
      </div>
      ${isPending ? `<div class="banner invite">${iInvited ? `${esc(host.name)} ${g.competitive ? 'challenged you' : 'invited you'}. Only you can accept.` : iHost ? `Private invite: waiting for ${esc(invited.name)} to reply.` : `Private invite for ${esc(invited.name)}.`}</div>` : ''}
      ${g.invite_status === 'declined' && invited ? `<div class="banner">${esc(invited.name)} can't make this time${g.fixture_id || g.tmatch_id ? '.' : ', so it\'s open to anyone.'}</div>` : ''}
      <div class="pcards">
        ${playerCard(host, 'Host')}
        <span class="vs big">vs</span>
        ${joiner ? playerCard(joiner, 'Joined') : isPending ? playerCard(invited, 'Invited') : `<div class="pcard open"><span class="av lg">?</span><b>Open spot</b><span class="small muted">${started ? '' : 'Starts in ' + until(g.starts_at)}</span></div>`}
      </div>
      ${odds}
      ${g.notes ? `<p class="notes">“${esc(g.notes)}”</p>` : ''}
      ${!started && !cancelled && !joiner && !iHost && !g.invited_id && !fitsLevel(g, m) ? `<p class="small warntext">Your level (${lv(m.level)}) is outside the range the host asked for. You can still join, but check with them first.</p>` : ''}
      ${g.court_booked ? '' : `<p class="small warntext">The host hasn't booked a court yet.</p>`}
    </section>
    <div class="stack">${actions.join('')}</div>
    ${(iHost || iJoined) && joiner ? `
      <section class="card">
        <h3>Contact</h3>
        ${[host, joiner].filter((p) => p.id !== m.id).map((p) => p.contact
          ? `<p>${esc(p.name)}: ${contactLink(p.contact)}</p>`
          : `<p class="muted small">${esc(p.name)} hasn't added contact details.</p>`).join('')}
      </section>` : ''}
    ${iHost && !cancelled && !started ? `<p class="small muted center"><a href="${bookingLink(g.starts_at)}" target="_blank" rel="noopener">Manage your booking in the Virgin Active booking site ↗</a></p>` : ''}
  `, '');
}

// ---------------------------------------------------------------------
// New game
// ---------------------------------------------------------------------
function newGameView(q) {
  const m = me();
  const myLeagues = S.data.leagues.filter((l) => l.status === 'active' && l.format !== 'box' && S.data.members.some((x) => x.league_id === l.id && x.player_id === m.id));
  const tomorrow = dayKey(now() + 864e5);
  const lo = Math.max(0.5, Math.round((m.level - 0.75) * 4) / 4);
  const hi = Math.min(7, Math.round((m.level + 0.75) * 4) / 4);

  // Private invites: a challenge to a player, or proposing a time for a league / tournament match
  const fx = q.fixture ? byId(S.data.fixtures || [], q.fixture) : null;
  const tm = q.tm ? byId(S.data.tmatches || [], q.tm) : null;
  let opp = null, title = 'Post a court', intro = '', comp = q.type !== 'friendly', lockType = false, due = null;
  if (fx) {
    const l = byId(S.data.leagues, fx.league_id);
    opp = P(fx.p1_id === m.id ? fx.p2_id : fx.p1_id); title = `Propose a time vs ${opp.name}`;
    intro = `${esc(l.name)} match. ${esc(opp.name.split(' ')[0])} gets an invite to accept or decline.`; comp = l.rated; lockType = true; due = fx.due_by;
  } else if (tm) {
    const t = tourneyById(tm.tournament_id);
    opp = P(tm.p1_id === m.id ? tm.p2_id : tm.p1_id); title = `Propose a time vs ${opp.name}`;
    intro = `${esc(t.name)} match. ${esc(opp.name.split(' ')[0])} gets an invite to accept or decline.`; comp = t.rated; lockType = true; due = tm.due_by;
  } else if (q.invite) {
    opp = P(q.invite);
    title = comp ? `Challenge ${opp.name}` : `Invite ${opp.name} to play`;
    intro = `Only ${esc(opp.name.split(' ')[0])} can accept. If they can't make it, the court opens up to everyone.`;
  }
  const both = opp ? sharedTimes(m.availability, opp.availability) : [];

  return layout(`
    ${backLink(opp ? 'back' : '#/')}
    <h1>${esc(title)}</h1>
    ${opp ? `<p class="muted small">${intro}</p>
      <p class="small">${both.length ? `<b>You're both usually free:</b> ${esc(both.slice(0, 5).join(', '))}` : 'No shared free times on your profiles yet.'}${due ? ` · <b>Play by ${fmtDate(due)}</b>` : ''}</p>`
    : `<p class="muted small">Book a court on the Virgin Active app first, then post it here so another member can join.
      <a href="${bookingLink()}" target="_blank" rel="noopener">Open booking ↗</a></p>`}
    <form data-form="newGame" class="card form" data-invite="${opp ? opp.id : ''}" data-fixture="${fx ? fx.id : ''}" data-tm="${tm ? tm.id : ''}">
      <div class="two">
        <label>Date <input type="date" name="date" required value="${tomorrow}" min="${dayKey(now())}" ${due ? `max="${due}"` : ''}></label>
        <label>Time <input type="time" name="time" required value="07:00" step="900"></label>
      </div>
      <div class="two">
        <label>Length
          <select name="duration">${[30, 40, 45, 60].map((d) => `<option ${d === CONFIG.defaultDuration ? 'selected' : ''} value="${d}">${d} min</option>`).join('')}</select>
        </label>
        <label>Court
          <select name="court"><option value="">Not sure yet</option>${CONFIG.courts.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
        </label>
      </div>
      <label class="check"><input type="checkbox" name="booked" ${opp ? '' : 'checked'}> I've already booked the court</label>
      ${opp ? `<p class="small muted">Tip: book the court once they accept. <a href="${bookingLink()}" target="_blank" rel="noopener">Open booking ↗</a></p>` : `
      <div class="two">
        <label>Lowest level <input type="number" name="lmin" step="0.25" min="0.5" max="7" value="${lo}"></label>
        <label>Highest level <input type="number" name="lmax" step="0.25" min="0.5" max="7" value="${hi}"></label>
      </div>
      <p class="small muted">Your level is ${lv(m.level)}. The range is a guide: anyone can still join.</p>`}
      ${lockType ? `<input type="hidden" name="type" value="${comp ? 'comp' : 'friendly'}">` : `
      <fieldset class="seg">
        <legend>Match type</legend>
        <label><input type="radio" name="type" value="comp" ${comp ? 'checked' : ''}><span>Competitive<small>Result changes levels</small></span></label>
        <label><input type="radio" name="type" value="friendly" ${comp ? '' : 'checked'}><span>Friendly<small>Just for fun</small></span></label>
      </fieldset>`}
      ${myLeagues.length && !opp ? `
        <label>League match?
          <select name="league"><option value="">No</option>
            ${myLeagues.map((l) => `<option value="${l.id}" ${q.league === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
          </select>
        </label>` : ''}
      <label>Message <input name="notes" maxlength="140" placeholder="${opp ? 'e.g. Up for a rematch?' : 'e.g. Looking for a hard hit, happy to coach'}"></label>
      <button class="btn primary wide">${opp ? 'Send invite' : 'Post court'}</button>
    </form>
  `, '');
}

// ---------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------
function availabilityGrid(selected = [], editable = false) {
  const sel = new Set(normAvail(selected));
  const weekend = (d) => (d === 'sat' || d === 'sun' ? ' wknd' : '');
  const head = DAYS.map(([d, l]) => editable
    ? `<button type="button" class="dh${weekend(d)}" data-col="${d}" title="Select all of ${l}">${l}</button>`
    : `<span class="dh${weekend(d)}">${l.slice(0, editable ? 3 : 1)}</span>`).join('');
  const rows = HOURS.map((h) => {
    const label = rowLabel(h);
    const showLabel = editable || h === HOURS[0] || h % 3 === 0;
    const lab = editable
      ? `<button type="button" class="sh" data-row="${hh(h)}" title="Select ${label} on every day">${label}</button>`
      : `<span class="sh">${showLabel ? label : ''}</span>`;
    const cells = DAYS.map(([d, l]) => {
      if (!isOpen(d, h)) return `<span class="cell shut" title="Courts closed"></span>`;
      const key = `${d}-${hh(h)}`;
      const on = sel.has(key);
      const time = `${fmtClock(slotStart(d, h))}–${fmtClock(slotEnd(d, h))}`;
      return editable
        ? `<button type="button" class="cell${on ? ' on' : ''}" data-cell="${key}" aria-pressed="${on}" aria-label="${l} ${time}" title="${l} ${time}"></button>`
        : `<span class="cell${on ? ' on' : ''}" title="${l} ${time}"></span>`;
    }).join('');
    return lab + cells;
  }).join('');
  return `
    <div class="availwrap">
      <div class="avail ${editable ? 'edit' : 'view'}"><span class="corner"></span>${head}${rows}</div>
      <div class="availkey small muted">
        <span><i class="sw on"></i>Free</span><span><i class="sw"></i>Not free</span><span><i class="sw shut"></i>Courts closed</span>
        ${editable ? '<button type="button" class="linkbtn" data-avail-clear>Clear all</button>' : ''}
      </div>
      ${editable ? '<p class="small muted availhint">Tap an hour to choose it. Tap a day or a time to fill the whole column or row. On a computer you can click and drag.</p>' : ''}
    </div>`;
}

function playersView() {
  const m = me();
  const q = S.playerSearch.toLowerCase();
  const f = S.playerFilter;
  let list = S.data.profiles.filter((p) => p.id !== m.id);
  if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
  if (f === 'level') list = list.filter((p) => Math.abs(p.level - m.level) <= 0.75);
  if (f === 'friends') list = list.filter((p) => isFriend(p.id));
  if (f === 'overlap') list = list.filter((p) => (p.availability || []).some((a) => (m.availability || []).includes(a)));
  if (DAYS.some(([d]) => d === f)) list = list.filter((p) => (p.availability || []).some((a) => a.startsWith(f)));
  list.sort((a, b) => Math.abs(a.level - m.level) - Math.abs(b.level - m.level));

  return layout(`
    <h1>Players</h1>
    <input class="search" type="search" placeholder="Search by name" value="${esc(S.playerSearch)}" data-input="playerSearch">
    <div class="chips">
      ${[['all', 'Everyone'], ['friends', '★ Friends'], ['level', 'Near my level'], ['overlap', 'Free when I am']].map(([k, l]) =>
        `<button class="chip ${f === k ? 'on' : ''}" data-action="playerFilter" data-f="${k}">${l}</button>`).join('')}
      ${DAYS.map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-action="playerFilter" data-f="${k}">${l}</button>`).join('')}
    </div>
    ${f === 'overlap' && !(m.availability || []).length ? `<p class="small warntext">Add your availability on <a href="#/me">your profile</a> to use this filter.</p>` : ''}
    <div class="list">
      ${list.length ? list.map((p) => `
        <a class="row card" href="#/player/${p.id}">
          ${avatar(p)}
          <span class="grow"><b>${esc(p.name)}</b>${isFriend(p.id) ? ' <span class="star" title="Friend">★</span>' : ''}<br>
            <span class="small muted">${levelLabel(p.level)} · ${p.wins}W ${p.losses}L${(p.availability || []).length ? ' · ' + summariseAvail(p.availability) : ''}</span></span>
          ${badge(p)}
        </a>`).join('') : empty('No players match.')}
    </div>
  `, 'players');
}

function summariseAvail(av) {
  const days = DAYS.filter(([d]) => av.some((a) => a.startsWith(d))).map(([, l]) => l);
  return days.length > 3 ? `${days.length} days a week` : days.join(', ');
}

function sharedTimes(a, b) {
  const set = new Set(b || []);
  return describeAvail((a || []).filter((k) => set.has(k)));
}

function sparkline(pts) {
  if (pts.length < 2) return '<p class="small muted">Play a competitive match to start your level chart.</p>';
  const W = 320, H = 110, pad = 10;
  const ls = pts.map((p) => p.l);
  let lo = Math.min(...ls), hi = Math.max(...ls);
  if (hi - lo < 0.4) { const mid = (hi + lo) / 2; lo = mid - 0.2; hi = mid + 0.2; }
  const x = (i) => pad + (i / (pts.length - 1)) * (W - pad * 2);
  const y = (l) => H - pad - ((l - lo) / (hi - lo)) * (H - pad * 2);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.l).toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  return `
    <svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Level history">
      <path d="${d} L${x(pts.length - 1)},${H} L${x(0)},${H}Z" class="area"/>
      <path d="${d}" class="line"/>
      <circle cx="${x(pts.length - 1)}" cy="${y(last.l)}" r="4" class="pt"/>
    </svg>
    <div class="sparkaxis small muted"><span>${lv(pts[0].l)} at start</span><span>${pts.length - 1} rated matches</span><span>now ${lv(last.l)}</span></div>`;
}

function matchRow(x, pid) {
  const v = view(x, pid);
  const opp = P(v.oppId);
  const delta = x.status === 'confirmed' && x.competitive && v.before != null ? Number(v.after) - Number(v.before) : null;
  const league = x.league_id ? byId(S.data.leagues, x.league_id) : null;
  return `
    <a class="row card match" href="#/match/${x.id}">
      <span class="res ${x.status !== 'confirmed' ? 'pend' : v.won ? 'w' : 'l'}">${x.status !== 'confirmed' ? '?' : v.won ? 'W' : 'L'}</span>
      <span class="grow"><b>${v.my}–${v.their}</b> vs ${esc(opp.name)}<br>
        <span class="small muted">${fmtDay(x.played_at)}${league ? ' · ' + esc(league.name) : ''}${!x.competitive ? ' · friendly' : ''}${x.status === 'pending' ? ' · awaiting confirmation' : x.status === 'disputed' ? ' · disputed' : ''}</span></span>
      ${delta != null ? `<span class="delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}">${delta > 0 ? '+' : ''}${delta.toFixed(2)}</span>` : ''}
    </a>`;
}

function playerView(id) {
  const p = byId(S.data.profiles, id);
  if (!p) return layout(backLink('#/players') + empty('Player not found.'), 'players');
  const m = me();
  const isMe = p.id === m.id;
  const all = matchesOf(p.id, { confirmedOnly: false }).filter((x) => x.status === 'confirmed' || isMe);
  const h2h = isMe ? [] : matchesOf(p.id).filter((x) => x.reporter_id === m.id || x.opponent_id === m.id);
  const h2hW = h2h.filter((x) => view(x, m.id).won).length;
  const rank = S.data.profiles.filter((x) => x.level > p.level).length + 1;
  const leagues = S.data.leagues.filter((l) => S.data.members.some((x) => x.league_id === l.id && x.player_id === p.id));
  const e = expected(m.level, p.level);

  return layout(`
    ${backLink(isMe ? '#/me' : '#/players')}
    <section class="card profile">
      ${avatar(p, 'xl')}
      <h1>${esc(p.name)}</h1>
      <p class="muted small">Member since ${new Date(p.created_at).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}${p.hand ? ` · ${p.hand}-handed` : ''}</p>
      <div class="bigstats">
        <div>${badge(p, 'lg')}<span>${levelLabel(p.level)}</span></div>
        <div><b>${p.reliability}%</b><span>${reliabilityLabel(p.reliability)}</span></div>
        <div><b>#${rank}</b><span>Club rank</span></div>
        <div><b>${p.wins}–${p.losses}</b><span>W–L</span></div>
      </div>
      <div class="relbar"><span style="width:${p.reliability}%"></span></div>
      ${p.bio ? `<p class="notes">“${esc(p.bio)}”</p>` : ''}
    </section>
    ${!isMe ? `
      <section class="card">
        <h3>You vs ${esc(p.name.split(' ')[0])}</h3>
        <p>${h2h.length ? `Head to head: <b>${h2hW}–${h2h.length - h2hW}</b>` : "You haven't played each other yet."}
          <span class="muted small"> · Your predicted chance: ${Math.round(e * 100)}%</span></p>
        ${(() => {
          const both = sharedTimes(m.availability, p.availability);
          if (!(m.availability || []).length || !(p.availability || []).length) return '';
          return both.length
            ? `<p class="small"><b>You're both usually free:</b> ${esc(both.slice(0, 6).join(', '))}${both.length > 6 ? '…' : ''}</p>`
            : '<p class="small muted">Your usual free times don\'t overlap.</p>';
        })()}
        <div class="btns">
          <a class="btn sm primary" href="#/new-game?invite=${p.id}&type=comp">Challenge</a>
          <a class="btn sm" href="#/new-game?invite=${p.id}&type=friendly">Invite to a friendly</a>
          <a class="btn sm ghost" href="#/report?opp=${p.id}">Report a result</a>
        </div>
        <div class="btns">
          ${isFriend(p.id)
            ? `<button class="btn sm ghost" data-action="removeFriend" data-id="${p.id}">★ Friends${addedMe(p.id) ? '' : ' (added)'} · remove</button>`
            : `<button class="btn sm" data-action="addFriend" data-id="${p.id}">☆ Add friend</button>`}
          ${addedMe(p.id) && !isFriend(p.id) ? '<span class="small muted">Added you as a friend</span>' : ''}
        </div>
        ${p.contact ? `<p class="small">Contact: ${esc(p.contact)}</p>` : ''}
      </section>` : ''}
    <section class="card"><h3>Level history</h3>${sparkline(levelHistory(p))}</section>
    ${(p.availability || []).length ? `<section class="card"><h3>Usually free</h3>${availabilityGrid(p.availability)}</section>` : ''}
    ${leagues.length ? `<section class="card"><h3>Leagues</h3>${leagues.map((l) => `<a class="tag league" href="#/league/${l.id}">${esc(l.name)}</a>`).join(' ')}</section>` : ''}
    <h2 class="sec">Recent matches</h2>
    <div class="list">${all.length ? all.slice(0, 15).map((x) => matchRow(x, p.id)).join('') : empty('No matches yet.')}</div>
  `, isMe ? 'me' : 'players');
}

// ---------------------------------------------------------------------
// Rankings
// ---------------------------------------------------------------------
function rankingsView() {
  const m = me();
  const f = S.rankFilter;
  let list = [...S.data.profiles].sort((a, b) => b.level - a.level);
  if (f === 'established') list = list.filter((p) => p.reliability >= 30);
  if (f === 'month') {
    const since = now() - 30 * 864e5;
    const count = (p) => S.data.matches.filter((x) => x.status === 'confirmed' && ts(x.played_at) > since && (x.reporter_id === p.id || x.opponent_id === p.id)).length;
    list = list.map((p) => ({ ...p, _n: count(p) })).filter((p) => p._n > 0).sort((a, b) => b._n - a._n || b.level - a.level);
  }
  return layout(`
    <h1>Rankings</h1>
    <div class="chips">
      ${[['all', 'All players'], ['established', 'Established levels'], ['month', 'Most active (30 days)']].map(([k, l]) =>
        `<button class="chip ${f === k ? 'on' : ''}" data-action="rankFilter" data-f="${k}">${l}</button>`).join('')}
    </div>
    <div class="card table">
      ${list.length ? list.map((p, i) => `
        <a class="trow ${p.id === m.id ? 'me' : ''}" href="#/player/${p.id}">
          <span class="rk">${i + 1}</span>
          ${avatar(p, 'sm')}
          <span class="grow"><b>${esc(p.name)}</b>
            <span class="small muted">${f === 'month' ? `${p._n} matches` : `${p.wins}W ${p.losses}L`}${p.reliability < 30 ? ' · provisional' : ''}</span></span>
          ${badge(p)}
        </a>`).join('') : empty('Nobody yet.')}
    </div>
    <details class="card explain">
      <summary>How levels work</summary>
      <p>Levels run from 0.5 to 7.0, like padel. Your starting level comes from the sign-up questions.</p>
      <p>After each <b>competitive</b> match (confirmed by your opponent), your level moves based on how likely the result was: beating a higher-rated player moves you up more than beating a lower-rated one, and a 3–0 counts for more than a 3–2. A winner never goes down and a loser never goes up.</p>
      <p><b>Reliability</b> shows how settled your level is. New players move quickly; once you've played plenty of matches (especially against established players) your level becomes steadier. Players below 30% are marked provisional.</p>
      <p>Friendly matches count towards your record but don't change levels.</p>
    </details>
  `, 'rankings');
}

// ---------------------------------------------------------------------
// Leagues
// ---------------------------------------------------------------------
function leagueCard(l) {
  const n = S.data.members.filter((x) => x.league_id === l.id).length;
  const mine = S.data.members.some((x) => x.league_id === l.id && x.player_id === S.data.uid);
  return `
    <a class="card league-card" href="#/league/${l.id}">
      <div class="lc-top"><b>${l.private ? '🔒 ' : ''}${esc(l.name)}</b>${mine ? '<span class="tag in">You\'re in</span>' : ''}</div>
      <div class="meta">
        <span class="tag fmt">${l.format === 'box' ? `Box league${l.current_round ? ' · round ' + l.current_round : ' · not started'}` : l.format === 'team' ? `Team league · ${teamsOf(l.id).length} teams` : 'Round robin'}</span>
        <span>${l.day_of_week === 'Any' ? 'Any day' : esc(l.day_of_week)} · ${l.session === 'Any' ? 'any time' : esc(l.session)}</span>
        <span>Levels ${lv(l.level_min)}–${lv(l.level_max)}</span>
        <span>${n}/${l.max_players} players</span>
        <span class="tag ${l.rated ? 'comp' : 'friendly'}">${l.rated ? 'Rated' : 'Friendly'}</span>
        ${l.status === 'finished' ? '<span class="tag">Finished</span>' : ''}
      </div>
    </a>`;
}

function tournamentCard(t) {
  const n = (S.data.entries || []).filter((e) => e.tournament_id === t.id).length;
  const mine = (S.data.entries || []).some((e) => e.tournament_id === t.id && e.player_id === S.data.uid);
  const status = t.status === 'entry' ? `Entries open · ${n}/${t.max_players}` : t.status === 'in_progress' ? 'In progress' : `Won by ${esc(P(t.winner_id).name)}`;
  return `
    <a class="card league-card" href="#/tournament/${t.id}">
      <div class="lc-top"><b>${t.private ? '🔒 ' : ''}${esc(t.name)}</b>${mine ? '<span class="tag in">Entered</span>' : ''}</div>
      <div class="meta">
        <span class="tag fmt">Knockout</span>
        <span>${status}</span>
        <span>Levels ${lv(t.level_min)}–${lv(t.level_max)}</span>
        <span class="tag ${t.rated ? 'comp' : 'friendly'}">${t.rated ? 'Rated' : 'Friendly'}</span>
      </div>
    </a>`;
}

function leaguesView() {
  const uid = S.data.uid;
  const mine = S.data.leagues.filter((l) => S.data.members.some((x) => x.league_id === l.id && x.player_id === uid));
  const others = S.data.leagues.filter((l) => !mine.includes(l) && l.status === 'active' && canSeeComp('league', l));
  const finished = S.data.leagues.filter((l) => !mine.includes(l) && l.status === 'finished' && canSeeComp('league', l));
  const ts_ = (S.data.tournaments || []).filter((t) => canSeeComp('tournament', t));
  const myT = ts_.filter((t) => (S.data.entries || []).some((e) => e.tournament_id === t.id && e.player_id === uid) && t.status !== 'finished');
  const openT = ts_.filter((t) => !myT.includes(t) && t.status !== 'finished');
  const doneT = ts_.filter((t) => !myT.includes(t) && t.status === 'finished');
  const matchups = myMatchups();
  return layout(`
    <h1>Compete</h1>
    <div class="btns toprow">
      <a href="#/new-league" class="btn primary sm">+ League</a>
      <a href="#/new-tournament" class="btn sm">+ Knockout tournament</a>
    </div>
    <form data-form="joinCode" class="codebar">
      <input name="code" required maxlength="8" autocapitalize="characters" placeholder="Have a join code? e.g. FERN42">
      <button class="btn sm">Join</button>
    </form>
    ${matchups.length || myTeamFixtures().length ? `<h2 class="sec">Matches to play</h2>${myTeamFixtures().map((f) => teamFixtureCard(f)).join('')}${matchups.map((mu) => matchupCard(mu)).join('')}` : ''}
    ${mine.length || myT.length ? `<h2 class="sec">You're in</h2>${mine.map(leagueCard).join('')}${myT.map(tournamentCard).join('')}` : ''}
    <h2 class="sec">Leagues to join</h2>
    ${others.length ? others.map(leagueCard).join('') : empty('No other leagues right now. Start one!')}
    <h2 class="sec">Tournaments</h2>
    ${openT.length ? openT.map(tournamentCard).join('') : empty('No tournaments yet. Run a knockout!')}
    ${finished.length || doneT.length ? `<details class="card"><summary>Finished</summary><div class="stackgap">${finished.map(leagueCard).join('')}${doneT.map(tournamentCard).join('')}</div></details>` : ''}
  `, 'leagues');
}

// ----- box leagues -----
function boxStandings(l, boxId) {
  const ids = (S.data.boxMembers || []).filter((x) => x.box_id === boxId).map((x) => x.player_id);
  const rows = Object.fromEntries(ids.map((id) => [id, { id, p: 0, w: 0, l: 0, gd: 0, pts: 0 }]));
  for (const f of (S.data.fixtures || []).filter((x) => x.box_id === boxId && x.match_id)) {
    const mm = byId(S.data.matches, f.match_id);
    if (!mm || mm.status !== 'confirmed') continue;
    for (const [pid, my, their] of [[mm.reporter_id, mm.reporter_games, mm.opponent_games], [mm.opponent_id, mm.opponent_games, mm.reporter_games]]) {
      const r = rows[pid]; if (!r) continue;
      r.p++; r.gd += my - their;
      if (my > their) { r.w++; r.pts += l.points_win; } else { r.l++; r.pts += l.points_loss; }
      r.pts += my * (l.points_per_game || 0);
    }
  }
  return Object.values(rows).sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.w - a.w || P(b.id).level - P(a.id).level);
}

function boxTable(l, box, nBoxes, sizes, highlight) {
  const rows = boxStandings(l, box.id);
  const kUp = box.box_no > 1 ? Math.min(l.move_count, Math.floor(rows.length / 2), Math.floor(sizes[box.box_no - 2] / 2)) : 0;
  const kDown = box.box_no < nBoxes ? Math.min(l.move_count, Math.floor(rows.length / 2), Math.floor(sizes[box.box_no] / 2)) : 0;
  const mv = (pid) => (S.data.boxMembers || []).find((x) => x.box_id === box.id && x.player_id === pid)?.movement;
  const roundNo = (S.data.rounds || []).find((r) => r.id === box.round_id)?.number || 1;
  const arrow = { up: '<span class="mv up" title="Promoted last round">▲</span>', down: '<span class="mv down" title="Relegated last round">▼</span>',
    new: roundNo > 1 ? '<span class="mv new" title="New this round">●</span>' : '' };
  const fixtures = (S.data.fixtures || []).filter((f) => f.box_id === box.id);
  return `
    <div class="card table standings boxcard ${highlight ? 'mybox' : ''}">
      <div class="boxhead"><b>Box ${box.box_no}</b><span class="small muted">${fixtures.filter((f) => f.status === 'played').length}/${fixtures.length} played</span></div>
      <div class="thead"><span class="rk">#</span><span class="grow">Player</span><span>P</span><span>W</span><span>L</span><span>+/-</span><span><b>Pts</b></span></div>
      ${rows.map((r, i) => `
        <a class="trow ${r.id === S.data.uid ? 'me' : ''} ${i < kUp ? 'zone-up' : ''} ${i >= rows.length - kDown ? 'zone-down' : ''}" href="#/player/${r.id}">
          <span class="rk">${i + 1}</span>
          <span class="grow"><span class="nm">${esc(shortName(P(r.id).name))}</span> ${arrow[mv(r.id)] || ''}</span>
          <span>${r.p}</span><span>${r.w}</span><span>${r.l}</span><span>${r.gd > 0 ? '+' : ''}${r.gd}</span><span><b>${r.pts}</b></span>
        </a>`).join('')}
    </div>`;
}

function teamLeagueView(l) {
  const m = me();
  const isOrg = l.created_by === m.id || m.is_admin;
  const teams = teamsOf(l.id);
  const mine = myTeamIn(l.id);
  const started = l.current_round > 0;
  const locked = l.private && !isOrg && !mine && !S.codes[l.id];
  const weeks = l.round_days % 7 === 0 ? `${l.round_days / 7} week${l.round_days === 7 ? '' : 's'}` : `${l.round_days} days`;
  const nPlayers = S.data.members.filter((x) => x.league_id === l.id).length;
  const fixtures = (S.data.teamFixtures || []).filter((f) => f.league_id === l.id);
  const myFx = mine ? fixtures.filter((f) => f.status === 'open' && f.announced && [f.home_team_id, f.away_team_id].includes(mine.id)) : [];
  const table = teamTable(l);
  const matchdays = [...new Set(fixtures.map((f) => f.matchday))].sort((a, b) => a - b);

  const teamCard = (t) => {
    const members = teamMembersOf(t.id);
    const isCap = t.captain_id === m.id;
    const amIn = members.some((x) => x.player_id === m.id);
    return `
      <div class="card teamcard ${amIn ? 'mybox' : ''}">
        <div class="boxhead"><b>${esc(t.name)}</b><span class="small muted">${members.length} player${members.length === 1 ? '' : 's'}</span></div>
        <div class="list">
          ${members.map((x, i) => {
            const p = P(x.player_id);
            return `<div class="row tm">
              <span class="rno">${i + 1}</span>${avatar(p, 'sm')}
              <a class="grow plink" href="#/player/${p.id}">${esc(p.name)}${p.id === t.captain_id ? ' <span class="tag">Captain</span>' : ''}${i >= l.team_size ? ' <span class="small muted">reserve</span>' : ''}</a>
              ${badge(p, 'sm')}
              ${isCap ? `<span class="ord">
                <button class="btn xs ghost" data-action="moveMember" data-team="${t.id}" data-pid="${p.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
                <button class="btn xs ghost" data-action="moveMember" data-team="${t.id}" data-pid="${p.id}" data-dir="1" ${i === members.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
                ${p.id !== t.captain_id ? `<button class="btn xs ghost" data-action="removeTeamMember" data-team="${t.id}" data-pid="${p.id}" aria-label="Remove">✕</button>` : ''}
              </span>` : ''}
            </div>`;
          }).join('')}
        </div>
        <div class="btns">
          ${!mine && !locked && l.status === 'active' ? `<button class="btn sm primary" data-action="joinTeam" data-id="${t.id}" data-league="${l.id}">Join ${esc(t.name)}</button>` : ''}
          ${amIn ? `<button class="btn sm ghost" data-action="leaveTeam" data-id="${t.id}">Leave team</button>` : ''}
        </div>
        ${isCap ? '<p class="small muted">You\'re captain: use ↑ ↓ to set the playing order. No.1 plays rubber 1.</p>' : ''}
      </div>`;
  };

  return layout(`
    ${backLink('#/leagues', 'Compete')}
    <section class="card">
      <h1>${l.private ? '🔒 ' : ''}${esc(l.name)}</h1>
      <p class="small muted">Team league organised by ${playerLink(P(l.created_by))}</p>
      ${l.description ? `<p>${esc(l.description)}</p>` : ''}
      <div class="rules">
        <div><span>Format</span><b>Team v team, everyone plays everyone</b></div>
        <div><span>Each fixture</span><b>${l.team_size} rubber${l.team_size === 1 ? '' : 's'}: No.1 v No.1…</b></div>
        <div><span>Matchdays</span><b>Every ${weeks}</b></div>
        <div><span>Points</span><b>${l.points_win} win / ${Math.round((l.points_win + l.points_loss) / 2)} draw / ${l.points_loss} loss</b></div>
        <div><span>Rubbers</span><b>Best of ${l.best_of}${l.rated ? ', rated' : ', friendly'}</b></div>
        <div><span>Teams</span><b>${teams.length} · ${nPlayers}/${l.max_players} players</b></div>
      </div>
      ${l.rules ? `<p class="small"><b>Rules:</b> ${esc(l.rules)}</p>` : ''}
      ${l.status === 'finished' ? '<div class="banner">This league has finished.</div>' : ''}
      ${privateBox('league', l)}
    </section>
    ${locked ? codeForm('league', l) : ''}

    ${started ? `
      ${myFx.length ? `<h2 class="sec">Your team's matches</h2>${myFx.map((f) => teamFixtureCard(f, { showTitle: false })).join('')}` : ''}
      <h2 class="sec">Table</h2>
      <div class="card table standings teamtable">
        <div class="thead"><span class="rk">#</span><span class="grow">Team</span><span>P</span><span>W</span>${l.team_size % 2 ? '' : '<span>D</span>'}<span>L</span><span>+/-</span><span><b>Pts</b></span></div>
        ${table.map((r, i) => `
          <div class="trow ${mine && r.id === mine.id ? 'me' : ''}">
            <span class="rk">${i + 1}</span><span class="grow"><span class="tname">${esc(teamName(r.id))}</span></span>
            <span>${r.p}</span><span>${r.w}</span>${l.team_size % 2 ? '' : `<span>${r.d}</span>`}<span>${r.l}</span><span>${r.rf - r.ra > 0 ? '+' : ''}${r.rf - r.ra}</span><span><b>${r.pts}</b></span>
          </div>`).join('')}
      </div>
      <h2 class="sec">Fixtures</h2>
      ${matchdays.map((md) => {
        const fx = fixtures.filter((f) => f.matchday === md);
        return `<div class="card mdcard"><div class="boxhead"><b>Matchday ${md}</b><span class="small muted">by ${fmtDate(fx[0].due_by)}</span></div>
          ${fx.map((f) => `<div class="fxrow ${mine && [f.home_team_id, f.away_team_id].includes(mine.id) ? 'mine' : ''}">
            <span class="grow ${f.status === 'played' && f.home_rubbers > f.away_rubbers ? 'bold' : ''}">${esc(teamName(f.home_team_id))}</span>
            <span class="fxscore ${f.status}">${f.status === 'played' || f.home_rubbers + f.away_rubbers ? `${f.home_rubbers}–${f.away_rubbers}` : 'v'}</span>
            <span class="grow right ${f.status === 'played' && f.away_rubbers > f.home_rubbers ? 'bold' : ''}">${esc(teamName(f.away_team_id))}</span>
          </div>`).join('')}
          ${teams.length % 2 ? `<p class="small muted">${esc(teamName(teams.find((t) => !fx.some((f) => [f.home_team_id, f.away_team_id].includes(t.id)))?.id))} rest this matchday.</p>` : ''}
        </div>`;
      }).join('')}` : `
      <div class="banner">${teams.length} team${teams.length === 1 ? '' : 's'} entered. The fixture list is made when ${isOrg ? 'you start' : 'the organiser starts'} the season.</div>
      ${isOrg && l.status === 'active' ? `<button class="btn primary wide" data-action="startTeamLeague" data-id="${l.id}" ${teams.length < 2 ? 'disabled' : ''}>Start the season</button>` : ''}
      ${!mine && !locked && l.status === 'active' ? `
        <form data-form="createTeam" class="card form" data-league="${l.id}">
          <b>Enter your company</b>
          <span class="small muted">Create a team and you'll be its captain. Colleagues can then join it from this page.</span>
          <div class="inline"><input name="name" required maxlength="40" placeholder="e.g. Fernhill Partners"><button class="btn primary">Create team</button></div>
        </form>` : ''}`}

    <h2 class="sec">Teams</h2>
    ${teams.length ? teams.map(teamCard).join('') : empty('No teams yet.')}

    ${isOrg ? `
      <details class="card">
        <summary>Organiser tools</summary>
        <div class="btns">
          ${l.status === 'active'
            ? `<button class="btn sm" data-action="finishLeague" data-id="${l.id}">End the season</button>`
            : `<button class="btn sm" data-action="reopenLeague" data-id="${l.id}">Reopen</button>`}
          <button class="btn sm danger" data-action="deleteLeague" data-id="${l.id}">Delete league</button>
        </div>
      </details>` : ''}
  `, 'leagues');
}

function boxLeagueView(l) {
  const m = me();
  const memberIds = S.data.members.filter((x) => x.league_id === l.id).map((x) => x.player_id);
  const inL = memberIds.includes(m.id);
  const isOrg = l.created_by === m.id || m.is_admin;
  const round = (S.data.rounds || []).find((r) => r.league_id === l.id && r.number === l.current_round);
  const boxes = round ? (S.data.boxes || []).filter((b) => b.round_id === round.id).sort((a, b) => a.box_no - b.box_no) : [];
  const sizes = boxes.map((b) => (S.data.boxMembers || []).filter((x) => x.box_id === b.id).length);
  const myBox = boxes.find((b) => (S.data.boxMembers || []).some((x) => x.box_id === b.id && x.player_id === m.id));
  const myFx = myMatchups().filter((mu) => mu.kind === 'fixture' && byId(S.data.fixtures, mu.id)?.round_id === round?.id);
  const playedFx = myBox ? (S.data.fixtures || []).filter((f) => f.box_id === myBox.id && f.status === 'played' && [f.p1_id, f.p2_id].includes(m.id)) : [];
  const weeks = l.round_days % 7 === 0 ? `${l.round_days / 7} week${l.round_days === 7 ? '' : 's'}` : `${l.round_days} days`;
  const left = round ? daysLeft(round.ends_on) : null;
  const history = (S.data.rounds || []).filter((r) => r.league_id === l.id && r.status === 'complete').sort((a, b) => b.number - a.number);
  const ptsRule = `${l.points_win} win / ${l.points_loss} loss${l.points_per_game ? ` / +${l.points_per_game} a game` : ''}`;

  return layout(`
    ${backLink('#/leagues', 'Compete')}
    <section class="card">
      <h1>${esc(l.name)}</h1>
      <p class="small muted">Box league organised by ${playerLink(P(l.created_by))}</p>
      ${l.description ? `<p>${esc(l.description)}</p>` : ''}
      <div class="rules">
        <div><span>Boxes</span><b>Up to ${l.box_size} players, by level</b></div>
        <div><span>Each round</span><b>${weeks}</b></div>
        <div><span>Movement</span><b>${l.move_count ? `Top ${l.move_count} up, bottom ${l.move_count} down` : 'No movement'}</b></div>
        <div><span>Points</span><b>${ptsRule}</b></div>
        <div><span>Matches</span><b>Best of ${l.best_of}${l.rated ? ', rated' : ', friendly'}</b></div>
        <div><span>Players</span><b>${memberIds.length} / ${l.max_players}</b></div>
      </div>
      ${l.rules ? `<p class="small"><b>Rules:</b> ${esc(l.rules)}</p>` : ''}
      ${l.status === 'finished' ? '<div class="banner">This league has finished.</div>' : ''}
      ${privateBox('league', l)}
      <div class="btns">
        ${!inL && l.status === 'active' && (!l.private || S.codes[l.id] || isOrg) ? (memberIds.length >= l.max_players ? '<span class="muted">League is full</span>' : `<button class="btn primary" data-action="joinLeague" data-id="${l.id}" data-fit="${m.level >= l.level_min - 0.001 && m.level <= l.level_max + 0.001 ? 1 : 0}">Join league</button>`) : ''}
        ${inL ? `<button class="btn ghost" data-action="leaveLeague" data-id="${l.id}">Leave</button>` : ''}
      </div>
    </section>

    ${l.private && !inL && !isOrg && !S.codes[l.id] ? codeForm('league', l) : ''}
    ${!round ? `
      <div class="banner">Not started yet. ${memberIds.length} player${memberIds.length === 1 ? '' : 's'} signed up. Players are sorted into boxes by level when ${isOrg ? 'you start' : 'the organiser starts'} round 1.</div>
      ${isOrg && l.status === 'active' ? `<button class="btn primary wide" data-action="startBoxLeague" data-id="${l.id}" ${memberIds.length < 2 ? 'disabled' : ''}>Start round 1</button>` : ''}
      <h2 class="sec">Players</h2>
      <div class="list">${memberIds.map(P).sort((a, b) => b.level - a.level).map((p) => `
        <a class="row card" href="#/player/${p.id}">${avatar(p)}<span class="grow"><b>${esc(p.name)}</b></span>${badge(p)}</a>`).join('') || empty('Nobody yet.')}</div>`
    : `
      <div class="roundbar">
        <div><b>Round ${round.number}</b><span>${fmtDate(round.starts_on)} – ${fmtDate(round.ends_on)}</span></div>
        <span class="due ${left <= 2 ? 'soon' : ''}">${left < 0 ? 'Ending' : left === 0 ? 'Last day' : left + ' days left'}</span>
      </div>
      ${l.auto_advance ? `<p class="small muted">When the round ends, players move between boxes automatically and everyone gets their new matchups.</p>` : ''}
      ${myBox ? `
        <h2 class="sec">Your box</h2>
        ${boxTable(l, myBox, boxes.length, sizes, true)}
        ${myFx.length ? `<h3 class="subsec">Still to play</h3>${myFx.map((mu) => matchupCard(mu, { showTitle: false })).join('')}` : '<p class="muted">You\'ve played all your matches this round.</p>'}
        ${playedFx.length ? `<h3 class="subsec">Played</h3><div class="list">${playedFx.map((f) => byId(S.data.matches, f.match_id)).filter(Boolean).map((x) => matchRow(x, m.id)).join('')}</div>` : ''}`
      : inL ? `<div class="banner">You'll be placed in a box when round ${round.number + 1} starts.</div>` : ''}
      <h2 class="sec">${myBox ? 'All boxes' : 'Boxes'}</h2>
      <p class="small muted"><span class="key up"></span>promotion zone <span class="key down"></span>relegation zone · ▲▼ moved last round</p>
      ${boxes.map((b) => boxTable(l, b, boxes.length, sizes, b === myBox)).join('')}
      ${history.length ? `
        <details class="card"><summary>Previous rounds</summary>
          ${history.map((r) => {
            const bx = (S.data.boxes || []).filter((b) => b.round_id === r.id).sort((a, b) => a.box_no - b.box_no);
            return `<p class="small"><b>Round ${r.number}</b> (${fmtDate(r.starts_on)} – ${fmtDate(r.ends_on)}): ${bx.map((b) => {
              const top = boxStandings(l, b.id)[0];
              return `Box ${b.box_no} won by ${top ? esc(P(top.id).name) : '–'}`;
            }).join(' · ')}</p>`;
          }).join('')}
        </details>` : ''}`}

    ${isOrg ? `
      <details class="card">
        <summary>Organiser tools</summary>
        ${round && l.status === 'active' ? `
          <p class="small">End round ${round.number} now: players move between boxes and round ${round.number + 1} starts today.</p>
          <div class="btns"><button class="btn sm" data-action="advanceBoxLeague" data-id="${l.id}">End round &amp; move players</button></div>
          <label class="check small"><input type="checkbox" data-action="toggleAutoAdvance" data-id="${l.id}" ${l.auto_advance ? 'checked' : ''}> Start the next round automatically when each round ends</label>` : ''}
        <div class="list">
          ${memberIds.filter((pid) => pid !== m.id).map((pid) => `
            <div class="row"><span class="grow">${esc(P(pid).name)}</span>
              <button class="btn sm ghost" data-action="removeMember" data-id="${l.id}" data-pid="${pid}">Remove</button></div>`).join('')}
        </div>
        <div class="btns">
          ${l.status === 'active'
            ? `<button class="btn sm" data-action="finishLeague" data-id="${l.id}">End the season</button>`
            : `<button class="btn sm" data-action="reopenLeague" data-id="${l.id}">Reopen</button>`}
          <button class="btn sm danger" data-action="deleteLeague" data-id="${l.id}">Delete league</button>
        </div>
      </details>` : ''}
  `, 'leagues');
}

function leagueView(id) {
  const l = byId(S.data.leagues, id);
  if (!l) return layout(backLink('#/leagues') + empty('League not found.'), 'leagues');
  if (l.format === 'box') return boxLeagueView(l);
  if (l.format === 'team') return teamLeagueView(l);
  const m = me();
  const memberIds = S.data.members.filter((x) => x.league_id === l.id).map((x) => x.player_id);
  const inL = memberIds.includes(m.id);
  const isOrg = l.created_by === m.id || m.is_admin;
  const table = leagueTable(l);
  const results = S.data.matches.filter((x) => x.league_id === l.id && x.status === 'confirmed');
  const played = new Set(S.data.matches.filter((x) => x.league_id === l.id && x.status !== 'disputed')
    .map((x) => [x.reporter_id, x.opponent_id].sort().join('|')));
  const remaining = inL ? memberIds.filter((pid) => pid !== m.id && !played.has([pid, m.id].sort().join('|'))) : [];
  const full = memberIds.length >= l.max_players;
  const ptsRule = `${l.points_win} for a win, ${l.points_loss} for a loss${l.points_per_game ? `, +${l.points_per_game} per game won` : ''}`;

  return layout(`
    ${backLink('#/leagues', 'Compete')}
    <section class="card">
      <h1>${esc(l.name)}</h1>
      <p class="small muted">Organised by ${playerLink(P(l.created_by))}${l.start_date ? ` · ${new Date(l.start_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}${l.end_date ? ` – ${new Date(l.end_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}</p>
      ${l.description ? `<p>${esc(l.description)}</p>` : ''}
      <div class="rules">
        <div><span>When</span><b>${l.day_of_week === 'Any' ? 'Any day' : esc(l.day_of_week)} · ${l.session === 'Any' ? 'Any time' : esc(l.session)}</b></div>
        <div><span>Levels</span><b>${lv(l.level_min)}–${lv(l.level_max)}</b></div>
        <div><span>Format</span><b>Round robin, best of ${l.best_of}</b></div>
        <div><span>Points</span><b>${ptsRule}</b></div>
        <div><span>Levels change?</span><b>${l.rated ? 'Yes – rated' : 'No – friendly'}</b></div>
        <div><span>Players</span><b>${memberIds.length} / ${l.max_players}</b></div>
      </div>
      ${l.rules ? `<p class="small"><b>Rules:</b> ${esc(l.rules)}</p>` : ''}
      ${l.status === 'finished' ? '<div class="banner">This league has finished.</div>' : ''}
      ${privateBox('league', l)}
      <div class="btns">
        ${!inL && l.status === 'active' && (!l.private || S.codes[l.id] || isOrg) ? (full ? '<span class="muted">League is full</span>' : `<button class="btn primary" data-action="joinLeague" data-id="${l.id}" data-fit="${m.level >= l.level_min - 0.001 && m.level <= l.level_max + 0.001 ? 1 : 0}">Join league</button>`) : ''}
        ${inL && l.status === 'active' ? `<a class="btn primary" href="#/report?league=${l.id}">Report a league result</a>` : ''}
        ${inL ? `<button class="btn ghost" data-action="leaveLeague" data-id="${l.id}">Leave</button>` : ''}
      </div>
    </section>
    ${l.private && !inL && !isOrg && !S.codes[l.id] ? codeForm('league', l) : ''}

    <h2 class="sec">Standings</h2>
    <div class="card table standings">
      <div class="thead"><span class="rk">#</span><span class="grow">Player</span><span>P</span><span>W</span><span>L</span><span>+/-</span><span><b>Pts</b></span></div>
      ${table.length ? table.map((r, i) => `
        <a class="trow ${r.id === m.id ? 'me' : ''}" href="#/player/${r.id}">
          <span class="rk">${i + 1}</span><span class="grow"><span class="nm">${esc(shortName(P(r.id).name))}</span> ${badge(P(r.id), 'sm')}</span>
          <span>${r.p}</span><span>${r.w}</span><span>${r.l}</span><span>${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}</span><span><b>${r.pts}</b></span>
        </a>`).join('') : '<p class="muted small pad">No players yet.</p>'}
    </div>

    ${inL && l.status === 'active' ? `
      <h2 class="sec">Your remaining fixtures</h2>
      ${remaining.length ? `<div class="list">${remaining.map((pid) => `
        <div class="row card">
          ${avatar(P(pid))}<span class="grow"><b>${esc(P(pid).name)}</b><br><span class="small muted">${P(pid).contact ? esc(P(pid).contact) : 'Message via a posted court'}</span></span>
          <a class="btn sm" href="#/report?league=${l.id}&opp=${pid}">Result</a>
        </div>`).join('')}</div>
        <p class="small muted">Arrange a time, book a court, then <a href="#/new-game?league=${l.id}">post it as a league game</a>.</p>`
        : '<p class="muted">You\'ve played everyone. Nice work!</p>'}` : ''}

    <h2 class="sec">Results</h2>
    <div class="list">
      ${results.length ? results.map((x) => {
        const a = P(x.reporter_id), b = P(x.opponent_id);
        const aw = x.reporter_games > x.opponent_games;
        return `<a class="row card" href="#/match/${x.id}"><span class="grow">
          <span class="${aw ? 'bold' : ''}">${esc(a.name)}</span> <b>${x.reporter_games}–${x.opponent_games}</b> <span class="${aw ? '' : 'bold'}">${esc(b.name)}</span>
          <br><span class="small muted">${fmtDay(x.played_at)}</span></span></a>`;
      }).join('') : empty('No results yet.')}
    </div>

    ${isOrg ? `
      <details class="card">
        <summary>Organiser tools</summary>
        <div class="list">
          ${memberIds.filter((pid) => pid !== m.id).map((pid) => `
            <div class="row"><span class="grow">${esc(P(pid).name)}</span>
              <button class="btn sm ghost" data-action="removeMember" data-id="${l.id}" data-pid="${pid}">Remove</button></div>`).join('')}
        </div>
        <div class="btns">
          ${l.status === 'active'
            ? `<button class="btn sm" data-action="finishLeague" data-id="${l.id}">Mark as finished</button>`
            : `<button class="btn sm" data-action="reopenLeague" data-id="${l.id}">Reopen</button>`}
          <button class="btn sm danger" data-action="deleteLeague" data-id="${l.id}">Delete league</button>
        </div>
      </details>` : ''}
  `, 'leagues');
}

function newLeagueView() {
  const m = me();
  const today = dayKey(now());
  const in6w = dayKey(now() + 42 * 864e5);
  return layout(`
    ${backLink('#/leagues', 'Compete')}
    <h1>Create a league</h1>
    <form data-form="newLeague" class="card form fmt-rr">
      <fieldset class="seg">
        <legend>Format</legend>
        <label><input type="radio" name="format" value="round_robin" checked data-format><span>Round robin<small>Everyone plays everyone</small></span></label>
        <label><input type="radio" name="format" value="box" data-format><span>Box league<small>Boxes by level, promotion &amp; relegation</small></span></label>
        <label class="span2"><input type="radio" name="format" value="team" data-format><span>Team league<small>Company v company: teams of ranked players, No.1 v No.1 and so on</small></span></label>
      </fieldset>
      <label>League name <input name="name" required maxlength="60" placeholder="e.g. Tuesday AM Squash League – Intermediate"></label>
      <label>Description <textarea name="description" rows="2" maxlength="300" placeholder="Who it's for and how it works"></textarea></label>
      <div class="box-only">
        <div class="two">
          <label>Players per box
            <select name="boxSize">${[3, 4, 5, 6, 7, 8].map((n) => `<option ${n === 5 ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <label>Round length
            <select name="roundDays">${[[7, '1 week'], [14, '2 weeks'], [21, '3 weeks'], [28, '4 weeks'], [42, '6 weeks']].map(([v, t]) => `<option value="${v}" ${v === 14 ? 'selected' : ''}>${t}</option>`).join('')}</select>
          </label>
        </div>
        <label>Promotion &amp; relegation
          <select name="moveCount"><option value="1" selected>Top 1 up, bottom 1 down</option><option value="2">Top 2 up, bottom 2 down</option><option value="0">No movement</option></select>
        </label>
        <label class="check"><input type="checkbox" name="autoAdvance" checked> Start each new round automatically</label>
        <p class="small muted">Players are grouped into boxes by level. Everyone in a box plays each other within the round. Each player gets their matchups, a play-by date and the times they're both usually free.</p>
      </div>
      <div class="team-only">
        <div class="two">
          <label>Rubbers per fixture
            <select name="teamSize">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <label>Time per matchday
            <select name="teamDays">${[[7, '1 week'], [14, '2 weeks'], [21, '3 weeks'], [28, '4 weeks']].map(([v, t]) => `<option value="${v}" ${v === 14 ? 'selected' : ''}>${t}</option>`).join('')}</select>
          </label>
        </div>
        <p class="small muted">Companies enter a team and their captain ranks the players. In each fixture No.1 plays No.1, No.2 plays No.2 and so on; the team winning most rubbers wins the fixture. Extra players are reserves.</p>
      </div>
      <div class="two">
        <label>Day
          <select name="day"><option>Any</option>${DAYS.map(([, d]) => `<option>${d}</option>`).join('')}</select>
        </label>
        <label>Time of day
          <select name="session"><option>Any</option><option>AM</option><option>Lunch</option><option>PM</option></select>
        </label>
      </div>
      <div class="two">
        <label>Lowest level <input type="number" name="lmin" step="0.25" min="0.5" max="7" value="${Math.max(0.5, Math.floor((m.level - 1) * 4) / 4)}"></label>
        <label>Highest level <input type="number" name="lmax" step="0.25" min="0.5" max="7" value="${Math.min(7, Math.ceil((m.level + 1) * 4) / 4)}"></label>
      </div>
      <div class="two">
        <label>Max players <input type="number" name="max" min="2" max="40" value="8" data-max></label>
        <label>Matches
          <select name="bestOf"><option value="5">Best of 5</option><option value="3">Best of 3</option></select>
        </label>
      </div>
      <div class="three">
        <label>Pts for win <input type="number" name="pw" min="0" max="10" value="3"></label>
        <label>Pts for loss <input type="number" name="pl" min="0" max="10" value="1"></label>
        <label>Bonus / game <input type="number" name="pg" min="0" max="5" value="0"></label>
      </div>
      <div class="two">
        <label>Starts <input type="date" name="start" value="${today}"></label>
        <label class="rr-only">Ends <input type="date" name="end" value="${in6w}"></label>
      </div>
      <label class="check"><input type="checkbox" name="rated" checked> Results change players' levels (rated)</label>
      <label>Rules <textarea name="rules" rows="3" maxlength="600" placeholder="e.g. Book your own court. Report results within 24 hours. Walkovers count 3–0."></textarea></label>
      <label class="check"><input type="checkbox" name="private"> Private: only people with a join code can enter (e.g. a company competition)</label>
      <label class="check notteam"><input type="checkbox" name="joinSelf" checked> I'm playing in this league</label>
      <p class="small muted team-only-text">You'll create or join a team after the league is set up.</p>
      <button class="btn primary wide">Create league</button>
    </form>
  `, 'leagues');
}

function suggestionsView() {
  const m = me();
  const list = suggestions(10);
  return layout(`
    ${backLink('#/')}
    <h1>Suggested opponents</h1>
    <p class="muted small">Players within a level of you who are usually free at the same times. Friends get a small boost; anyone you've played in the last two weeks drops down. ${m.weekly_suggestions === false ? 'Weekly suggestion notifications are off (turn them on in Me).' : 'You also get these every Monday morning.'}</p>
    ${!(m.availability || []).length ? empty("Add when you're usually free to get suggestions.", '<a class="btn primary" href="#/me">Set my availability</a>')
      : list.length ? list.map(suggestionCard).join('') : empty('No close matches yet. Try adding more free times.')}
  `, '');
}

// ---------------------------------------------------------------------
// Knockout tournaments
// ---------------------------------------------------------------------
function tournamentView(id) {
  const t = tourneyById(id);
  if (!t) return layout(backLink('#/leagues', 'Compete') + empty('Tournament not found.'), 'leagues');
  const m = me();
  const isOrg = t.created_by === m.id || m.is_admin;
  const entries = (S.data.entries || []).filter((e) => e.tournament_id === t.id);
  const entered = entries.some((e) => e.player_id === m.id);
  const tms = (S.data.tmatches || []).filter((x) => x.tournament_id === t.id);
  const last = tms.length ? Math.max(...tms.map((x) => x.round)) : 0;
  const seedOf = (pid) => entries.find((e) => e.player_id === pid)?.seed;
  const myMu = myMatchups().filter((mu) => mu.kind === 'tm' && byId(S.data.tmatches, mu.id)?.tournament_id === t.id);
  const closed = t.entry_closes && t.entry_closes < dayKey(now());

  const slot = (pid, x, isWinner) => {
    if (!pid) return `<div class="bslot tbd">${x.round === 1 ? 'Bye' : 'TBD'}</div>`;
    const p = P(pid);
    return `<a class="bslot ${isWinner ? 'won' : x.winner_id ? 'lost' : ''} ${pid === m.id ? 'me' : ''}" href="#/player/${pid}">
      ${seedOf(pid) ? `<span class="seed">${seedOf(pid)}</span>` : ''}<span class="nm">${esc(shortName(p.name))}</span>${badge(p, 'sm')}</a>`;
  };
  const score = (x) => {
    const mm = x.match_id ? byId(S.data.matches, x.match_id) : null;
    if (mm) {
      const w = x.winner_id === mm.reporter_id;
      return `<a class="bscore" href="#/match/${mm.id}">${w ? mm.reporter_games : mm.opponent_games}–${w ? mm.opponent_games : mm.reporter_games}</a>`;
    }
    if (x.walkover && x.p1_id && x.p2_id) return '<span class="bscore">w/o</span>';
    if (!x.winner_id && x.due_by) return `<span class="bscore muted">by ${fmtDate(x.due_by)}</span>`;
    return '';
  };
  const bracket = tms.length ? `
    <div class="bracket">
      ${Array.from({ length: last }, (_, i) => i + 1).map((r) => `
        <div class="bround">
          <div class="bhead"><b>${roundName(r, last)}</b></div>
          <div class="bcol">
            ${tms.filter((x) => x.round === r).sort((a, b) => a.slot - b.slot).map((x) => `
              <div class="bmatch ${[x.p1_id, x.p2_id].includes(m.id) && !x.winner_id ? 'mine' : ''}">
                ${slot(x.p1_id, x, x.winner_id && x.winner_id === x.p1_id)}
                ${slot(x.p2_id, x, x.winner_id && x.winner_id === x.p2_id)}
                ${score(x)}
              </div>`).join('')}
          </div>
        </div>`).join('')}
      ${t.status === 'finished' ? `<div class="bround champ"><div class="bhead"><b>Champion</b></div><div class="bcol"><div class="bmatch winner">🏆 ${esc(P(t.winner_id).name)}</div></div></div>` : ''}
    </div>` : '';

  return layout(`
    ${backLink('#/leagues', 'Compete')}
    <section class="card">
      <h1>${esc(t.name)}</h1>
      <p class="small muted">Knockout organised by ${playerLink(P(t.created_by))}</p>
      ${t.description ? `<p>${esc(t.description)}</p>` : ''}
      <div class="rules">
        <div><span>Draw</span><b>Up to ${t.max_players} players</b></div>
        <div><span>Seeding</span><b>${t.seeding === 'random' ? 'Random draw' : 'Seeded by level'}</b></div>
        <div><span>Each round</span><b>${t.round_days} day${t.round_days === 1 ? '' : 's'}</b></div>
        <div><span>Matches</span><b>Best of ${t.best_of}${t.rated ? ', rated' : ', friendly'}</b></div>
        <div><span>Levels</span><b>${lv(t.level_min)}–${lv(t.level_max)}</b></div>
        <div><span>${t.status === 'entry' ? 'Entries' : 'Started'}</span><b>${t.status === 'entry' ? `${entries.length} / ${t.max_players}${t.entry_closes ? ` · close ${fmtDate(t.entry_closes)}` : ''}` : fmtDate(t.starts_on)}</b></div>
      </div>
      ${t.rules ? `<p class="small"><b>Rules:</b> ${esc(t.rules)}</p>` : ''}
      ${t.status === 'finished' ? `<div class="banner champion">🏆 ${esc(P(t.winner_id).name)} won ${esc(t.name)}</div>` : ''}
      ${privateBox('tournament', t)}
      ${t.status === 'entry' ? `<div class="btns">
        ${entered ? `<button class="btn ghost" data-action="leaveTournament" data-id="${t.id}">Withdraw</button>`
          : closed ? '<span class="muted">Entries have closed</span>'
          : t.private && !isOrg && !S.codes[t.id] ? ''
          : entries.length >= t.max_players ? '<span class="muted">Tournament is full</span>'
          : `<button class="btn primary" data-action="joinTournament" data-id="${t.id}" data-fit="${m.level >= t.level_min - 0.001 && m.level <= t.level_max + 0.001 ? 1 : 0}">Enter tournament</button>`}
        ${!t.private && (!entered || isOrg) ? `<a class="btn whatsapp" href="https://wa.me/?text=${encodeURIComponent(`Enter the ${t.name} squash knockout: ${location.origin + location.pathname}#/tournament/${t.id}`)}" target="_blank" rel="noopener">Share</a>` : ''}
      </div>` : ''}
    </section>
    ${t.private && !entered && !isOrg && !S.codes[t.id] && t.status === 'entry' ? codeForm('tournament', t) : ''}

    ${myMu.length ? `<h2 class="sec">Your match</h2>${myMu.map((mu) => matchupCard(mu, { showTitle: false })).join('')}` : ''}

    ${t.status === 'entry' ? `
      ${isOrg ? `<button class="btn primary wide" data-action="startTournament" data-id="${t.id}" ${entries.length < 2 ? 'disabled' : ''}>Make the draw (${entries.length} players)</button>
        <p class="small muted">${t.seeding === 'random' ? 'Players are drawn at random.' : 'The strongest players are seeded apart.'} Byes go to the top seeds if the numbers aren't a power of two. Everyone gets their first opponent, deadline and shared free times.</p>` : ''}
      <h2 class="sec">Entries</h2>
      <div class="list">${entries.map((e) => P(e.player_id)).sort((a, b) => b.level - a.level).map((p) => `
        <div class="row card">${avatar(p)}<a class="grow plink" href="#/player/${p.id}"><b>${esc(p.name)}</b></a>${badge(p)}
          ${isOrg && p.id !== m.id ? `<button class="btn sm ghost" data-action="removeEntry" data-id="${t.id}" data-pid="${p.id}">Remove</button>` : ''}</div>`).join('') || empty('No entries yet.')}</div>`
    : `<h2 class="sec">Draw</h2>${bracket}`}

    ${isOrg ? `
      <details class="card">
        <summary>Organiser tools</summary>
        ${t.status === 'in_progress' ? `
          <p class="small">Award a walkover if a match isn't played by its deadline:</p>
          <div class="list">${tms.filter((x) => !x.winner_id && x.p1_id && x.p2_id).map((x) => `
            <div class="row small"><span class="grow">${roundName(x.round, last)}: ${esc(P(x.p1_id).name)} v ${esc(P(x.p2_id).name)}</span>
              <button class="btn sm ghost" data-action="walkover" data-id="${x.id}" data-pid="${x.p1_id}">${esc(P(x.p1_id).name.split(' ')[0])} wins</button>
              <button class="btn sm ghost" data-action="walkover" data-id="${x.id}" data-pid="${x.p2_id}">${esc(P(x.p2_id).name.split(' ')[0])} wins</button>
            </div>`).join('') || '<p class="small muted">No matches waiting.</p>'}</div>` : ''}
        <div class="btns"><button class="btn sm danger" data-action="deleteTournament" data-id="${t.id}">Delete tournament</button></div>
      </details>` : ''}
  `, 'leagues');
}

function newTournamentView() {
  const m = me();
  return layout(`
    ${backLink('#/leagues', 'Compete')}
    <h1>Run a knockout</h1>
    <form data-form="newTournament" class="card form">
      <label>Tournament name <input name="name" required maxlength="60" placeholder="e.g. Winter Knockout"></label>
      <label>Description <textarea name="description" rows="2" maxlength="300" placeholder="Who it's for, any prizes"></textarea></label>
      <div class="two">
        <label>Draw size
          <select name="max">${[4, 8, 16, 32].map((n) => `<option ${n === 16 ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </label>
        <label>Matches
          <select name="bestOf"><option value="5">Best of 5</option><option value="3">Best of 3</option></select>
        </label>
      </div>
      <div class="two">
        <label>Lowest level <input type="number" name="lmin" step="0.25" min="0.5" max="7" value="0.5"></label>
        <label>Highest level <input type="number" name="lmax" step="0.25" min="0.5" max="7" value="7"></label>
      </div>
      <div class="two">
        <label>Time per round
          <select name="roundDays">${[[3, '3 days'], [5, '5 days'], [7, '1 week'], [10, '10 days'], [14, '2 weeks']].map(([v, t]) => `<option value="${v}" ${v === 7 ? 'selected' : ''}>${t}</option>`).join('')}</select>
        </label>
        <label>Draw
          <select name="seeding"><option value="level">Seeded by level</option><option value="random">Random</option></select>
        </label>
      </div>
      <div class="two">
        <label>Entries close <input type="date" name="closes" value="${dayKey(now() + 7 * 864e5)}"></label>
        <label>First round starts <input type="date" name="starts" value="${dayKey(now() + 7 * 864e5)}"></label>
      </div>
      <label class="check"><input type="checkbox" name="rated" checked> Results change players' levels (rated)</label>
      <label>Rules <textarea name="rules" rows="3" maxlength="600" placeholder="e.g. Book your own court. Walkover if not played by the deadline."></textarea></label>
      <label class="check"><input type="checkbox" name="private"> Private: only people with a join code can enter</label>
      <label class="check"><input type="checkbox" name="joinSelf" checked> I'm entering</label>
      <p class="small muted">You make the draw when entries close. Players get their opponent, a deadline and the times they're both usually free.</p>
      <button class="btn primary wide">Create tournament</button>
    </form>
  `, 'leagues');
}

// ---------------------------------------------------------------------
// Report + match detail
// ---------------------------------------------------------------------
function reportView(q) {
  const m = me();
  const g = q.game ? byId(S.data.games, q.game) : null;
  const fx = q.fixture ? byId(S.data.fixtures || [], q.fixture) : null;
  const tmx = q.tm ? byId(S.data.tmatches || [], q.tm) : null;
  const tny = tmx ? tourneyById(tmx.tournament_id) : null;
  const tfx = q.tf ? byId(S.data.teamFixtures || [], q.tf) : null;
  let leagueId = tfx?.league_id || fx?.league_id || q.league || g?.league_id || '';
  const l = leagueId ? byId(S.data.leagues, leagueId) : null;
  const locked = fx || tmx;
  let opps;
  let rubbers = [];
  if (tfx) {
    const mineT = myTeamIn(tfx.league_id);
    const oppT = mineT && mineT.id === tfx.home_team_id ? tfx.away_team_id : tfx.home_team_id;
    opps = teamMembersOf(oppT).map((x) => x.player_id);
    const used = S.data.matches.filter((x) => x.team_fixture_id === tfx.id && x.status !== 'disputed').map((x) => x.rubber);
    rubbers = Array.from({ length: l ? l.team_size : 3 }, (_, i) => i + 1).filter((k) => !used.includes(k));
  } else if (fx) opps = [fx.p1_id === m.id ? fx.p2_id : fx.p1_id];
  else if (tmx) opps = [tmx.p1_id === m.id ? tmx.p2_id : tmx.p1_id];
  else if (g) opps = [g.host_id === m.id ? g.joiner_id : g.host_id].filter(Boolean);
  else if (l) opps = S.data.members.filter((x) => x.league_id === l.id && x.player_id !== m.id).map((x) => x.player_id);
  else opps = S.data.profiles.filter((p) => p.id !== m.id).map((p) => p.id);
  opps = opps.map(P).sort((a, b) => a.name.localeCompare(b.name));
  const bestOf = tny ? tny.best_of : l ? l.best_of : 5;
  const playedAt = g ? g.starts_at : new Date().toISOString();
  const ctxName = tny ? tny.name : l ? l.name + (tfx ? ` · ${teamName(tfx.home_team_id)} v ${teamName(tfx.away_team_id)}` : '') : null;
  const rated = tny ? tny.rated : l ? l.rated : null;
  const localDT = new Date(ts(playedAt) - new Date(playedAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  return layout(`
    ${backLink(tny ? `#/tournament/${tny.id}` : g ? `#/game/${g.id}` : l ? `#/league/${l.id}` : '#/')}
    <h1>Report a result</h1>
    ${ctxName ? `<p class="muted">${tny ? 'Tournament' : tfx ? 'Team' : 'League'} match · ${esc(ctxName)}</p>` : ''}
    <form data-form="report" class="card form" data-game="${g ? g.id : ''}" data-league="${fx || tmx ? '' : leagueId}" data-fixture="${fx ? fx.id : ''}" data-tm="${tmx ? tmx.id : ''}" data-tf="${tfx ? tfx.id : ''}" data-bestof="${bestOf}">
      ${tfx ? `<label>Rubber
        <select name="rubber" required>${rubbers.map((k) => `<option value="${k}" ${String(k) === q.rubber ? 'selected' : ''}>Rubber ${k} (No.${k} v No.${k})</option>`).join('')}</select>
      </label>` : ''}
      <label>Opponent
        <select name="opp" required ${g || locked ? 'disabled' : ''}>
          ${g || locked ? '' : '<option value="">Choose a player…</option>'}
          ${opps.map((p) => `<option value="${p.id}" ${q.opp === p.id || g || locked ? 'selected' : ''}>${esc(p.name)} (${lv(p.level)})</option>`).join('')}
        </select>
      </label>
      ${l || tny ? '' : `
        <label>Format
          <select name="bestOf" data-bestof-select><option value="5">Best of 5</option><option value="3">Best of 3</option></select>
        </label>`}
      <div class="scoreboard">
        <div><span>You</span><select name="my" data-games>${[0, 1, 2, 3].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <span class="dash">–</span>
        <div><span>Them</span><select name="their" data-games>${[0, 1, 2, 3].map((n) => `<option ${n === 1 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      </div>
      <label>Game scores <span class="muted small">(optional, your score first)</span>
        <input name="scores" placeholder="e.g. 11-7, 9-11, 11-5, 11-8" pattern="^\\s*(\\d{1,2}\\s*-\\s*\\d{1,2}\\s*,?\\s*){0,5}$"></label>
      <label>Played <input type="datetime-local" name="playedAt" value="${localDT}" max="${new Date(now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}"></label>
      ${ctxName ? `<p class="small muted">${rated ? 'This match is rated: levels update once your opponent confirms.' : 'This competition is friendly: levels won\'t change.'}</p>` : `
        <fieldset class="seg">
          <legend>Match type</legend>
          <label><input type="radio" name="type" value="comp" ${!g || g.competitive ? 'checked' : ''}><span>Competitive<small>Changes levels</small></span></label>
          <label><input type="radio" name="type" value="friendly" ${g && !g.competitive ? 'checked' : ''}><span>Friendly<small>Record only</small></span></label>
        </fieldset>`}
      <p class="small muted">Your opponent gets a notification to confirm. Levels only change once they do.</p>
      <button class="btn primary wide">Submit result</button>
    </form>
  `, '');
}

function matchView(id) {
  const x = byId(S.data.matches, id);
  if (!x) return layout(backLink('#/') + empty('That result was deleted.'), '');
  const m = me();
  const a = P(x.reporter_id), b = P(x.opponent_id);
  const aw = x.reporter_games > x.opponent_games;
  const l = x.league_id ? byId(S.data.leagues, x.league_id) : null;
  const tny = x.tmatch_id ? tourneyById(byId(S.data.tmatches || [], x.tmatch_id)?.tournament_id) : null;
  const ch = (before, after) => {
    if (before == null || !x.competitive) return '';
    const d = Number(after) - Number(before);
    return `<span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${lv(before)} → ${lv(after)} (${d >= 0 ? '+' : ''}${d.toFixed(2)})</span>`;
  };
  return layout(`
    ${backLink('back')}
    <section class="card matchhead">
      <p class="muted small">${fmtWhen(x.played_at)}${l ? ` · <a href="#/league/${l.id}">${esc(l.name)}</a>` : ''}${tny ? ` · <a href="#/tournament/${tny.id}">${esc(tny.name)}</a>` : ''} · ${x.competitive ? 'Competitive' : 'Friendly'}</p>
      <div class="mscore">
        <a href="#/player/${a.id}" class="${aw ? 'win' : ''}">${avatar(a, 'lg')}<b>${esc(a.name)}</b>${ch(x.reporter_level_before, x.reporter_level_after)}</a>
        <div class="big">${x.reporter_games}<span>–</span>${x.opponent_games}</div>
        <a href="#/player/${b.id}" class="${aw ? '' : 'win'}">${avatar(b, 'lg')}<b>${esc(b.name)}</b>${ch(x.opponent_level_before, x.opponent_level_after)}</a>
      </div>
      ${Array.isArray(x.scores) && x.scores.length ? `<p class="center">${x.scores.map((gs) => `<span class="gs">${esc(gs?.[0])}-${esc(gs?.[1])}</span>`).join(' ')}</p>` : ''}
      <p class="center status ${x.status}">${x.status === 'confirmed' ? '✓ Confirmed' : x.status === 'pending' ? `Waiting for ${esc(b.name)} to confirm` : 'Disputed'}</p>
    </section>
    <div class="stack">
      ${x.opponent_id === m.id && x.status === 'pending' ? `
        <button class="btn primary wide" data-action="confirmMatch" data-id="${x.id}">Confirm result</button>
        <button class="btn wide" data-action="disputeMatch" data-id="${x.id}">That's not right</button>` : ''}
      ${x.status === 'disputed' ? `<p class="small muted center">${x.reporter_id === m.id ? 'Delete this result, agree the score, then report it again.' : `${esc(a.name)} needs to delete this result and report it again. You can also report it yourself.`}</p>` : ''}
      ${x.reporter_id === m.id && x.status !== 'confirmed' ? `<button class="btn wide danger" data-action="deleteMatch" data-id="${x.id}">Delete this result</button>` : ''}
    </div>
  `, '');
}

// ---------------------------------------------------------------------
// Me + notifications
// ---------------------------------------------------------------------
function meView() {
  const m = me();
  const mine = matchesOf(m.id, { confirmedOnly: false });
  const pending = mine.filter((x) => x.status !== 'confirmed');
  return layout(`
    <section class="card profile">
      ${avatar(m, 'xl')}
      <h1>${esc(m.name)}</h1>
      ${m.member_no ? `<p class="muted small">Member ${esc(m.member_no)}</p>` : ''}
      <div class="bigstats">
        <div>${badge(m, 'lg')}<span>${levelLabel(m.level)}</span></div>
        <div><b>${m.reliability}%</b><span>${reliabilityLabel(m.reliability)}</span></div>
        <div><b>${m.wins}–${m.losses}</b><span>W–L</span></div>
      </div>
      <a class="btn sm" href="#/player/${m.id}">View my public profile & level chart</a>
    </section>

    ${installCard()}

    ${pending.length ? `<h2 class="sec">Waiting on confirmation</h2><div class="list">${pending.map((x) => matchRow(x, m.id)).join('')}</div>` : ''}

    ${pushCard()}
    ${calendarCard()}

    <h2 class="sec">Friends</h2>
    ${(() => {
      const mine = (S.data.friends || []).filter((f) => f.user_id === m.id).map((f) => P(f.friend_id));
      const fans = (S.data.friends || []).filter((f) => f.friend_id === m.id && !isFriend(f.user_id)).map((f) => P(f.user_id));
      return `${mine.length ? `<div class="list">${mine.map((p) => `
          <a class="row card" href="#/player/${p.id}">${avatar(p)}<span class="grow"><b>${esc(p.name)}</b>${addedMe(p.id) ? '' : '<br><span class="small muted">Hasn\'t added you back yet</span>'}</span>${badge(p)}</a>`).join('')}</div>`
        : '<p class="muted small">Add friends from their profile to see their open courts first and challenge them quickly.</p>'}
        ${fans.length ? `<p class="small"><b>Added you:</b> ${fans.map((p) => `<a href="#/player/${p.id}">${esc(p.name)}</a>`).join(', ')}</p>` : ''}`;
    })()}


    <h2 class="sec">Edit profile</h2>
    <form data-form="profile" class="card form">
      <label>Name <input name="name" required maxlength="40" value="${esc(m.name)}"></label>
      <label>Contact <span class="muted small">(phone or WhatsApp, visible to members)</span>
        <input name="contact" maxlength="40" value="${esc(m.contact || '')}" placeholder="Optional"></label>
      <label>About you <input name="bio" maxlength="140" value="${esc(m.bio || '')}" placeholder="e.g. Prefer early mornings, love a long rally"></label>
      <label>Plays
        <select name="hand"><option value="">–</option>
          <option value="right" ${m.hand === 'right' ? 'selected' : ''}>Right-handed</option>
          <option value="left" ${m.hand === 'left' ? 'selected' : ''}>Left-handed</option></select>
      </label>
      <div><b class="lab">When are you usually free?</b>${availabilityGrid(m.availability || [], true)}</div>
      <label class="check"><input type="checkbox" name="weekly" ${m.weekly_suggestions === false ? '' : 'checked'}> Send me match suggestions every Monday</label>
      <button class="btn primary wide">Save profile</button>
    </form>

    <div class="stack">
      <button class="btn wide" data-action="signOut">Sign out</button>
      ${DEMO ? '<button class="btn wide ghost" data-action="resetDemo">Reset demo data</button>' : ''}
    </div>
  `, 'me');
}

function notificationsView() {
  const list = S.data.notifications;
  const unread = list.filter((n) => !n.read);
  if (unread.length) {
    S.justRead = new Set(unread.map((n) => n.id));   // keep them highlighted while you're looking
    unread.forEach((n) => { n.read = true; });       // clears the badge straight away
    store.markNotificationsRead().catch(() => {});
  } else if (!S.justRead) S.justRead = new Set();
  const icon = { joined: '🎾', left: '↩︎', cancelled: '✕', confirm: '?', confirmed: '✓', disputed: '!', reminder: '⏰', league: '🏆',
    invite: '⚔︎', invite_reply: '✉︎', friend: '★', matchup: '🆚', due: '⏳', tournament: '🏆', suggest: '💡', callout: '📣', team: '👥' };
  return layout(`
    <h1>Notifications</h1>
    <div class="list">
      ${list.length ? list.map((n) => `
        <a class="row card notif ${S.justRead?.has(n.id) ? 'unread' : ''}" href="${esc(safeLink(n.link))}">
          <span class="nicon">${icon[n.kind] || '•'}</span>
          <span class="grow">${esc(n.body)}<br><span class="small muted">${ago(n.created_at)}</span></span>
        </a>`).join('') : empty("You're all caught up.")}
    </div>
  `, '');
}

// ---------------------------------------------------------------------
// Push notifications (Web Push; iPhone needs the app on the home screen, iOS 16.4+)
// ---------------------------------------------------------------------
const isIOSDevice = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
function pushSupport() {
  if (DEMO || !CONFIG.VAPID_PUBLIC_KEY) return 'unavailable';
  if (isIOSDevice() && !isStandalone()) return 'install-first';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' ? 'granted' : 'ask';
}
function b64uToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function currentSubscription() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function enablePush() {
  const st = pushSupport();
  if (st === 'install-first') throw new Error('On iPhone, add the app to your home screen first (Share → Add to Home Screen), then open it from there.');
  if (st === 'unavailable') throw new Error('Push notifications work once the app is connected to Supabase.');
  if (st === 'unsupported') throw new Error("This browser doesn't support push notifications.");
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked. Allow them in your phone settings for this app.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(CONFIG.VAPID_PUBLIC_KEY) }));
  const j = sub.toJSON();
  await store.savePushSubscription(j.endpoint, j.keys.p256dh, j.keys.auth);
  S.pushOn = true;
}
async function disablePush() {
  const sub = await currentSubscription();
  if (sub) {
    await store.removePushSubscription(sub.endpoint).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  S.pushOn = false;
}
/** Re-links this device to whoever is signed in (e.g. after switching accounts). */
async function syncPush() {
  try {
    if (pushSupport() !== 'granted') return;
    const sub = await currentSubscription();
    S.pushOn = !!sub;
    if (sub) { const j = sub.toJSON(); await store.savePushSubscription(j.endpoint, j.keys.p256dh, j.keys.auth); }
    if (S.data) softRender();
  } catch { /* ignore */ }
}
function pushCard() {
  const st = pushSupport();
  const body = {
    unavailable: '<p class="small muted">Push notifications work once the app is connected to Supabase.</p>',
    unsupported: '<p class="small muted">This browser doesn\'t support push notifications. Try Chrome on Android or Safari on iPhone.</p>',
    'install-first': '<p class="small">On iPhone, first add the app to your home screen (Share → <b>Add to Home Screen</b>), open it from there, then turn notifications on here.</p>',
    denied: '<p class="small">Notifications are blocked for this app. Turn them on in your phone\'s settings, then come back.</p>',
    ask: '<p class="small">Get a buzz when someone joins your game, challenges you, or you have a new league or tournament match.</p><button class="btn primary sm" data-action="enablePush">Turn on notifications</button>',
    granted: S.pushOn
      ? '<p class="small">✓ Notifications are on for this device.</p><button class="btn sm ghost" data-action="disablePush">Turn off</button>'
      : '<p class="small">Get a buzz when someone joins your game, challenges you, or you have a new match.</p><button class="btn primary sm" data-action="enablePush">Turn on notifications</button>',
  }[st];
  return `<section class="card pushcard"><h3>Notifications</h3>${body}</section>`;
}
function calendarCard() {
  if (DEMO) return '<section class="card calcard"><h3>Calendar</h3><p class="small muted">Once the app is connected to Supabase, your games and play-by dates can appear in your phone\'s calendar automatically.</p></section>';
  if (S.calToken === undefined) {
    S.calToken = null;
    store.calendarToken().then((t) => { S.calToken = t; softRender(); }).catch((e) => { S.calToken = 'error'; S.calError = e.message; softRender(); });
  }
  if (!S.calToken) return '<section class="card calcard"><h3>Calendar</h3><p class="small muted">Loading your calendar link…</p></section>';
  if (S.calToken === 'error') return `<section class="card calcard"><h3>Calendar</h3><p class="small muted">Calendar feed isn't set up yet (${esc(S.calError || '')}).</p></section>`;
  const https = `${CONFIG.SUPABASE_URL}/functions/v1/calendar?token=${S.calToken}`;
  const webcal = https.replace(/^https:/, 'webcal:');
  const name = encodeURIComponent(CONFIG.appName);
  const ua = navigator.userAgent;
  const apple = /iphone|ipad|ipod|macintosh/i.test(ua);
  const android = /android/i.test(ua);
  // One-tap subscribe links. The Outlook buttons also copy the link, in case Outlook doesn't pre-fill it.
  const opts = {
    apple: `<a class="btn sm calbtn" href="${webcal}">Apple Calendar</a>`,
    google: `<a class="btn sm calbtn" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Google Calendar</a>`,
    outlook: `<a class="btn sm calbtn" data-copy="${esc(https)}" href="https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${name}" target="_blank" rel="noopener">Outlook (personal)</a>`,
    work: `<a class="btn sm calbtn" data-copy="${esc(https)}" href="https://outlook.office.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${name}" target="_blank" rel="noopener">Outlook (work / Microsoft 365)</a>`,
  };
  const order = apple ? ['apple', 'google', 'outlook', 'work'] : android ? ['google', 'outlook', 'work', 'apple'] : ['outlook', 'work', 'google', 'apple'];
  return `
    <section class="card calcard">
      <h3>Add your games to your calendar</h3>
      <p class="small">Pick the calendar you use. Booked games, open courts and play-by dates then appear automatically and stay up to date on your phone and computer.</p>
      <div class="calbtns">${order.map((k, i) => opts[k].replace('btn sm calbtn', `btn sm calbtn${i === 0 ? ' primary' : ''}`)).join('')}</div>
      <details class="small"><summary>Trouble adding it?</summary>
        <p><b>Google:</b> confirm with <b>Add</b> in the box that opens. On a phone, if the Google page won't open properly, do it once on a computer; it then syncs to the Google Calendar app.</p>
        <p><b>Outlook:</b> the link is also copied, so if the box opens empty, paste it in (<b>Add calendar → Subscribe from web</b>) and choose <b>Import</b>. It then appears in the Outlook app on your phone too.</p>
        <p><button class="linkbtn" data-action="copyText" data-text="${esc(https)}">Copy my calendar link</button> for any other calendar app.</p>
        <p>Keep the link private: anyone with it can see your squash games. <button class="linkbtn" data-action="resetCalendar">Make a new link</button></p>
      </details>
    </section>`;
}

// ---------------------------------------------------------------------
// "Get the app" card: hidden once the app is installed
// ---------------------------------------------------------------------
const ICON = {
  share: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>',
  add: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8.5v7M8.5 12h7"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>',
  home: '<svg viewBox="0 0 24 24"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>',
  tick: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
};
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; if (S.data) softRender(); });
window.addEventListener('appinstalled', () => { markInstalled(); });
function markInstalled() { try { localStorage.setItem('msq-installed', '1'); } catch { /* ignore */ } deferredInstall = null; if (S.data) softRender(); }
function appInstalled() {
  if (isStandalone()) { try { localStorage.setItem('msq-installed', '1'); } catch { /* ignore */ } return true; }
  try { return localStorage.getItem('msq-installed') === '1'; } catch { return false; }
}
// Android Chrome can tell us if the app is already installed
if (navigator.getInstalledRelatedApps) {
  navigator.getInstalledRelatedApps().then((apps) => { if (apps && apps.length) markInstalled(); }).catch(() => {});
}

function installCard({ dismissable = false } = {}) {
  if (appInstalled()) return '';
  if (dismissable) { try { if (localStorage.getItem('msq-install-hidden') === '1') return ''; } catch { /* ignore */ } }
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const android = /android/i.test(ua);
  const step = (n, icon, html) => `<li><span class="istep">${n}</span><span class="iicon">${icon}</span><span class="grow">${html}</span></li>`;
  let how;
  if (ios) {
    how = `<ol class="isteps">
      ${step(1, ICON.share, `Tap the <b>Share</b> button ${/ipad/i.test(ua) ? 'at the top' : 'at the bottom'} of Safari`)}
      ${step(2, ICON.add, 'Scroll down and tap <b>Add to Home Screen</b>')}
      ${step(3, ICON.tick, 'Tap <b>Add</b>, then open it from your home screen')}
    </ol>`;
  } else if (android && deferredInstall) {
    how = `<button class="btn primary wide ibtn" data-action="installApp">${ICON.home} Install the app</button>`;
  } else if (android) {
    how = `<ol class="isteps">
      ${step(1, ICON.dots, 'Tap the <b>⋮ menu</b> at the top right of Chrome')}
      ${step(2, ICON.add, 'Tap <b>Add to Home screen</b> or <b>Install app</b>')}
      ${step(3, ICON.tick, 'Tap <b>Install</b>, then open it from your home screen')}
    </ol>`;
  } else {
    how = `<p class="ilead">Open <b>${esc(location.host)}</b> on your phone and you'll get a one-minute guide to add it to your home screen.</p>`;
  }
  return `
    <section class="installcard">
      <div class="ihead">
        <img src="icons/icon-192.png" alt="" class="iappicon">
        <div class="grow"><b>Get the app on your phone</b><span>Free · no app store needed</span></div>
        ${dismissable ? '<button class="iclose" data-action="hideInstall" aria-label="Hide">✕</button>' : ''}
      </div>
      <div class="iperks"><span>📲 Opens full-screen</span><span>🔔 Game notifications</span><span>⚡ One tap away</span></div>
      ${how}
      ${ios || android ? '<button class="linkbtn idone" data-action="installedApp">I\'ve added it – hide this</button>' : ''}
    </section>`;
}

function pushPrompt() {
  const st = pushSupport();
  let dismissed = false;
  try { dismissed = localStorage.getItem('msq-push-dismissed') === '1'; } catch { /* ignore */ }
  // On iPhone in Safari the install card already explains notifications need the home-screen app
  if (dismissed || S.pushOn || !['ask', 'granted'].includes(st)) return '';
  return `
    <div class="alert card pushprompt">
      <b>Never miss a game</b>
      <span>${st === 'install-first' ? 'Add the app to your home screen (Share → Add to Home Screen) to get notifications on iPhone.' : 'Turn on notifications for invites, new matchups and reminders.'}</span>
      <div class="btns">
        ${st === 'install-first' ? '' : '<button class="btn sm primary" data-action="enablePush">Turn on</button>'}
        <button class="btn sm ghost" data-action="dismissPush">Not now</button>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------
function joinView(code) {
  if (S.joining !== code) {
    S.joining = code;
    act(() => store.joinByCode(code), null, (res) => {
      if (!res) return;
      S.codes[res.id] = res.code;
      toast(res.kind === 'league' && res.format === 'team' ? 'Code accepted. Create or join your company\'s team.' : "You're in!");
      history.replaceState(null, '', location.pathname + `#/${res.kind}/${res.id}`);
      render();
    }).then(() => {
      S.joining = null;
      if (route().view === 'join') go('#/leagues');   // the code didn't work: back to Compete
    });
  }
  return layout(`<div class="empty"><p>Joining with code ${esc(code.toUpperCase())}…</p></div>`, 'leagues');
}

function render() {
  if (!S.data || S.authMode === 'recovery') {
    app.innerHTML = authView();
    updateStartLevel();
    return;
  }
  const r = route();
  const views = {
    '': () => playView(),
    game: () => gameView(r.id),
    'new-game': () => newGameView(r.q),
    players: () => playersView(),
    player: () => playerView(r.id),
    rankings: () => rankingsView(),
    leagues: () => leaguesView(),
    league: () => leagueView(r.id),
    'new-league': () => newLeagueView(),
    tournament: () => tournamentView(r.id),
    suggestions: () => suggestionsView(),
    join: () => joinView(r.id),
    'new-tournament': () => newTournamentView(),
    report: () => reportView(r.q),
    match: () => matchView(r.id),
    me: () => meView(),
    notifications: () => notificationsView(),
  };
  app.innerHTML = (views[r.view] || views[''])();
}

// ---------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------
const actions = {
  authMode: (el) => { S.authMode = el.dataset.mode; render(); },
  back: () => { if (S.navs > 0) history.back(); else go('#/'); },
  demoLogin: (el) => act(() => store.signIn(el.dataset.id, store.demoPassword), null, () => go('#/')),
  playFilter: (el) => { S.playFilter = el.dataset.f; render(); },
  playerFilter: (el) => { S.playerFilter = el.dataset.f; render(); },
  rankFilter: (el) => { S.rankFilter = el.dataset.f; render(); },
  joinGame: async (el) => {
    if (el.dataset.fit === '0' && !(await ask("Your level is outside the host's range. Join anyway?", 'Join anyway'))) return;
    act(() => store.joinGame(el.dataset.id), "You're in! The host has been notified.");
  },
  leaveGame: async (el) => (await ask('Drop out of this game? The host will be told.')) && act(() => store.leaveGame(el.dataset.id), 'You dropped out.'),
  cancelGame: async (el) => (await ask('Cancel this game? Remember to cancel the court in the Virgin Active app too.'))
    && act(() => store.updateGame(el.dataset.id, { status: 'cancelled' }), 'Game cancelled.'),
  markBooked: (el) => act(() => store.updateGame(el.dataset.id, { court_booked: true }), 'Marked as booked.'),
  confirmMatch: (el) => act(() => store.confirmMatch(el.dataset.id), 'Result confirmed. Levels updated.'),
  disputeMatch: async (el) => (await ask('Mark this result as wrong? The reporter will be asked to fix it.'))
    && act(() => store.disputeMatch(el.dataset.id), 'Result disputed.'),
  deleteMatch: async (el) => (await ask('Delete this result?')) && act(() => store.deleteMatch(el.dataset.id), 'Result deleted.', () => go('#/me')),
  joinLeague: async (el) => {
    if (el.dataset.fit === '0' && !(await ask("Your level is outside this league's range. Join anyway?", 'Join anyway'))) return;
    act(() => store.joinLeague(el.dataset.id), 'Welcome to the league!');
  },
  leaveLeague: async (el) => (await ask('Leave this league? Your results stay in the table.')) && act(() => store.leaveLeague(el.dataset.id), 'You left the league.'),
  removeMember: async (el) => (await ask(`Remove ${P(el.dataset.pid).name} from the league?`)) && act(() => store.leaveLeague(el.dataset.id, el.dataset.pid), 'Player removed.'),
  finishLeague: (el) => act(() => store.updateLeague(el.dataset.id, { status: 'finished' }), 'League finished.'),
  reopenLeague: (el) => act(() => store.updateLeague(el.dataset.id, { status: 'active' }), 'League reopened.'),
  deleteLeague: async (el) => (await ask('Delete this league for everyone? Results stay on player records.'))
    && act(() => store.deleteLeague(el.dataset.id), 'League deleted.', () => go('#/leagues')),
  acceptInvite: (el) => act(() => store.respondInvite(el.dataset.id, true), "You're in! The host has been told."),
  declineInvite: async (el) => (await ask("Let them know you can't make it?", "Can't make it", 'Back'))
    && act(() => store.respondInvite(el.dataset.id, false), 'Declined. They have been told.'),
  addFriend: (el) => act(() => store.addFriend(el.dataset.id), 'Added to your friends.'),
  removeFriend: async (el) => (await ask(`Remove ${P(el.dataset.id).name} from your friends?`, 'Remove'))
    && act(() => store.removeFriend(el.dataset.id), 'Removed from friends.'),
  startBoxLeague: async (el) => (await ask('Start round 1? Players are sorted into boxes by level and get their matchups now.', 'Start'))
    && act(() => store.startBoxLeague(el.dataset.id), 'Round 1 has started. Everyone has their matchups.'),
  advanceBoxLeague: async (el) => (await ask('End this round now? Players move between boxes and the next round starts today.', 'End round'))
    && act(() => store.advanceBoxLeague(el.dataset.id), 'New round started. Players have been told.'),
  toggleAutoAdvance: (el) => act(() => store.updateLeague(el.dataset.id, { auto_advance: el.checked }), el.checked ? 'Rounds will start automatically.' : 'You\'ll start each round yourself.'),
  joinTournament: async (el) => {
    if (el.dataset.fit === '0' && !(await ask("Your level is outside this tournament's range. Enter anyway?", 'Enter anyway'))) return;
    act(() => store.joinTournament(el.dataset.id), "You're entered. Good luck!");
  },
  leaveTournament: async (el) => (await ask('Withdraw from this tournament?', 'Withdraw')) && act(() => store.leaveTournament(el.dataset.id), 'Withdrawn.'),
  removeEntry: async (el) => (await ask(`Remove ${P(el.dataset.pid).name} from the tournament?`, 'Remove'))
    && act(() => store.leaveTournament(el.dataset.id, el.dataset.pid), 'Entry removed.'),
  startTournament: async (el) => (await ask("Make the draw now? Entries close and everyone gets their first opponent.", 'Make the draw'))
    && act(() => store.startTournament(el.dataset.id), 'The draw is out!'),
  walkover: async (el) => (await ask(`Award this match to ${P(el.dataset.pid).name} as a walkover?`, 'Award walkover'))
    && act(() => store.awardWalkover(el.dataset.id, el.dataset.pid), 'Walkover awarded.'),
  deleteTournament: async (el) => (await ask('Delete this tournament for everyone?', 'Delete'))
    && act(() => store.deleteTournament(el.dataset.id), 'Tournament deleted.', () => go('#/leagues')),
  copyText: async (el) => {
    try { await navigator.clipboard.writeText(el.dataset.text); toast('Copied.'); }
    catch { await ask(el.dataset.text, 'OK', 'Close'); }
  },
  newJoinCode: async (el) => (await ask('Make a new join code? The old code and links stop working.', 'New code'))
    && act(() => store.newJoinCode(el.dataset.kind, el.dataset.id), 'New join code made.'),
  joinTeam: async (el) => act(() => store.joinTeam(el.dataset.id, S.codes[el.dataset.league]), "You're on the team! Your captain has been told."),
  leaveTeam: async (el) => (await ask('Leave this team?', 'Leave')) && act(() => store.leaveTeam(el.dataset.id), 'You left the team.'),
  removeTeamMember: async (el) => (await ask(`Remove ${P(el.dataset.pid).name} from the team?`, 'Remove'))
    && act(() => store.removeTeamMember(el.dataset.team, el.dataset.pid), 'Player removed.'),
  moveMember: (el) => {
    const ids = teamMembersOf(el.dataset.team).map((x) => x.player_id);
    const i = ids.indexOf(el.dataset.pid), j = i + Number(el.dataset.dir);
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    act(() => store.setTeamOrder(el.dataset.team, ids), 'Playing order updated.');
  },
  startTeamLeague: async (el) => (await ask('Start the season? The fixture list is made and every player gets their first matchday.', 'Start season'))
    && act(() => store.startTeamLeague(el.dataset.id), 'Season started. Fixtures are out!'),
  callOut: (el) => act(() => store.callOut(el.dataset.id), null, (n) => toast(n ? `Sent to ${n} player${n === 1 ? '' : 's'}. First to join plays!` : 'Nobody matched this time yet.')),
  resetCalendar: async () => (await ask('Make a new calendar link? The old one stops working, so you\'ll need to re-add it to your calendar.', 'New link'))
    && act(async () => { S.calToken = await store.resetCalendarToken(); }, 'New calendar link made.'),
  installApp: async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice.catch(() => null);
    if (choice?.outcome === 'accepted') { markInstalled(); toast('Installed! Open it from your home screen.'); }
  },
  installedApp: () => { markInstalled(); toast("Great – open it from your home screen. Turn on notifications in Me."); },
  hideInstall: () => { try { localStorage.setItem('msq-install-hidden', '1'); } catch { /* ignore */ } render(); },
  enablePush: () => act(enablePush, 'Notifications are on for this device.'),
  disablePush: () => act(disablePush, 'Notifications turned off for this device.'),
  dismissPush: () => { try { localStorage.setItem('msq-push-dismissed', '1'); } catch { /* ignore */ } render(); },
  signOut: () => act(async () => { S.authMode = 'signin'; await disablePush().catch(() => {}); await store.signOut(); }, null, () => go('#/')),
  resetDemo: async () => (await ask('Reset all demo data?')) && act(async () => { store.resetDemo(); }, 'Demo reset.', () => go('#/')),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  if (el.type !== 'checkbox') e.preventDefault();
  actions[el.dataset.action]?.(el);
});

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-copy]');
  if (a && navigator.clipboard) navigator.clipboard.writeText(a.dataset.copy).then(() => toast('Calendar link copied too, in case you need to paste it.')).catch(() => {});
});

const markDirty = (el) => {
  const f = el.closest?.('form[data-form]');
  if (f && !['joinCode'].includes(f.dataset.form)) S.formDirty = true;
};
document.addEventListener('input', (e) => {
  const el = e.target;
  markDirty(el);
  if (el.matches('[data-assess]')) updateStartLevel();
  if (el.dataset.input === 'playerSearch') {
    S.playerSearch = el.value;
    const pos = el.selectionStart;
    render();
    const again = document.querySelector('[data-input="playerSearch"]');
    again.focus();
    again.setSelectionRange(pos, pos);
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  markDirty(el);
  if (el.matches('[data-assess]')) updateStartLevel();
  if (el.matches('[data-format]')) {
    const form = el.closest('form');
    form.classList.toggle('fmt-box', el.value === 'box');
    form.classList.toggle('fmt-team', el.value === 'team');
    form.classList.toggle('fmt-rr', el.value === 'round_robin');
    const max = form.querySelector('[data-max]');
    if (max && el.value !== 'round_robin' && Number(max.value) < 10) max.value = el.value === 'team' ? 40 : 20;
  }
  if (el.matches('[data-bestof-select]')) {
    const max = el.value === '3' ? 2 : 3;
    document.querySelectorAll('[data-games]').forEach((s, i) => {
      s.innerHTML = Array.from({ length: max + 1 }, (_, n) => `<option ${n === (i === 0 ? max : 1) ? 'selected' : ''}>${n}</option>`).join('');
    });
  }
});

// ----- availability grid editing -----
function setCell(c, on) { c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); markDirty(c); }
let paint = null;        // true/false while dragging with a mouse
let skipClick = false;   // the mouse already toggled on pointerdown
document.addEventListener('pointerdown', (e) => {
  const c = e.target.closest('.avail.edit [data-cell]');
  if (!c || e.pointerType !== 'mouse') return;
  paint = !c.classList.contains('on');
  setCell(c, paint);
  skipClick = true;
  e.preventDefault();
});
document.addEventListener('pointerover', (e) => {
  if (paint === null) return;
  const c = e.target.closest('.avail.edit [data-cell]');
  if (c) setCell(c, paint);
});
document.addEventListener('pointerup', () => { paint = null; });
document.addEventListener('click', (e) => {
  const grid = e.target.closest('.avail.edit');
  if (e.target.closest('[data-avail-clear]')) {
    document.querySelectorAll('.avail.edit [data-cell]').forEach((c) => setCell(c, false));
    return;
  }
  if (!grid) return;
  const cell = e.target.closest('[data-cell]');
  if (cell) {
    if (skipClick) { skipClick = false; return; }
    setCell(cell, !cell.classList.contains('on'));
    return;
  }
  const row = e.target.closest('[data-row]');
  const col = e.target.closest('[data-col]');
  const sel = row ? `[data-cell$="-${row.dataset.row}"]` : col ? `[data-cell^="${col.dataset.col}-"]` : null;
  if (!sel) return;
  const cells = [...grid.querySelectorAll(sel)];
  const allOn = cells.every((c) => c.classList.contains('on'));
  cells.forEach((c) => setCell(c, !allOn));
});

function parseScores(str) {
  if (!str?.trim()) return null;
  return str.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.split('-').map((n) => parseInt(n.trim(), 10)));
}

const forms = {
  // stay on the page they were opening (a join link, a notification), otherwise go home
  signin: (f) => act(() => store.signIn(f.id.value, f.password.value), null, () => { if (['', 'me'].includes(route().view)) go('#/'); }),
  signup: (f) => {
    const level = updateStartLevel();
    act(() => store.signUp({ memberNo: f.memberNo.value, name: f.name.value, email: f.email.value, password: f.password.value, level }),
      'Welcome to the club!', () => { if (route().view !== 'join') go('#/me'); });
  },
  forgot: (f) => act(() => store.resetPassword(f.email.value), 'If that email has an account, a reset link is on its way.'),
  newpass: (f) => act(async () => { await store.setNewPassword(f.password.value); S.authMode = 'signin'; }, 'Password updated.',
    () => { history.replaceState(null, '', location.pathname + '#/'); render(); }),

  newGame: (f) => {
    const starts = clubTime(f.date.value, f.time.value);
    if (starts.getTime() < now()) return toast('That time has already passed.', 'err');
    const lmin = f.lmin ? Number(f.lmin.value) : 0.5, lmax = f.lmax ? Number(f.lmax.value) : 7;
    if (lmin > lmax) return toast('Lowest level must be below highest level.', 'err');
    const invite = f.dataset.invite || null;
    act(() => store.createGame({
      starts_at: starts.toISOString(), duration_min: Number(f.duration.value), court: f.court.value || null,
      court_booked: f.booked.checked, level_min: lmin, level_max: lmax,
      competitive: f.type.value === 'comp', notes: f.notes.value.trim() || null, league_id: f.league?.value || null,
      invited_id: f.dataset.fixture || f.dataset.tm ? null : invite,
      fixture_id: f.dataset.fixture || null, tmatch_id: f.dataset.tm || null,
    }), invite ? `Invite sent to ${P(invite).name.split(' ')[0]}.` : 'Court posted! Share it to find a partner faster.', (id) => go(`#/game/${id}`));
  },

  newLeague: (f) => {
    if (Number(f.lmin.value) > Number(f.lmax.value)) return toast('Lowest level must be below highest level.', 'err');
    const box = f.format.value !== 'round_robin';
    act(() => store.createLeague({
      name: f.name.value.trim(), description: f.description.value.trim() || null,
      day_of_week: f.day.value, session: f.session.value,
      level_min: Number(f.lmin.value), level_max: Number(f.lmax.value), max_players: Number(f.max.value),
      best_of: Number(f.bestOf.value), points_win: Number(f.pw.value), points_loss: Number(f.pl.value), points_per_game: Number(f.pg.value),
      rated: f.rated.checked, rules: f.rules.value.trim() || null,
      start_date: f.start.value || null, end_date: box ? null : f.end.value || null,
      format: f.format.value,
      box_size: Number(f.boxSize.value), move_count: Number(f.moveCount.value), auto_advance: f.autoAdvance.checked,
      round_days: Number(f.format.value === 'team' ? f.teamDays.value : f.roundDays.value),
      team_size: Number(f.teamSize.value), private: f.private.checked,
    }, f.format.value !== 'team' && f.joinSelf.checked), f.private.checked ? 'Private league created. Share the join code with your players.' : 'League created.', (id) => go(`#/league/${id}`));
  },

  joinCode: (f) => {
    const code = f.code.value.trim().toUpperCase();
    if (!code) return;
    act(() => store.joinByCode(code), null, (res) => {
      S.codes[res.id] = res.code;
      toast(res.kind === 'league' && res.format === 'team' ? 'Code accepted. Create or join your company\'s team.' : "You're in!");
      go(`#/${res.kind}/${res.id}`);
    });
  },
  createTeam: (f) => act(() => store.createTeam(f.dataset.league, f.name.value, S.codes[f.dataset.league]), "Team created. You're the captain.",
    () => render()),

  newTournament: (f) => {
    if (Number(f.lmin.value) > Number(f.lmax.value)) return toast('Lowest level must be below highest level.', 'err');
    act(() => store.createTournament({
      name: f.name.value.trim(), description: f.description.value.trim() || null,
      level_min: Number(f.lmin.value), level_max: Number(f.lmax.value), max_players: Number(f.max.value),
      best_of: Number(f.bestOf.value), rated: f.rated.checked, round_days: Number(f.roundDays.value),
      seeding: f.seeding.value, entry_closes: f.closes.value || null, starts_on: f.starts.value || null,
      rules: f.rules.value.trim() || null, private: f.private.checked,
    }, f.joinSelf.checked), f.private.checked ? 'Private tournament created. Share the join code.' : 'Tournament created. Share it so people enter!', (id) => go(`#/tournament/${id}`));
  },

  report: (f) => {
    const opp = f.opp.value;
    if (!opp) return toast('Choose your opponent.', 'err');
    if (f.dataset.tf && !f.rubber?.value) return toast('All rubbers in this fixture have been reported.', 'err');
    const bestOf = Number(f.bestOf?.value || f.dataset.bestof);
    const need = bestOf === 5 ? 3 : 2;
    const my = Number(f.my.value), their = Number(f.their.value);
    if (Math.max(my, their) !== need || Math.min(my, their) >= need) {
      return toast(`In best of ${bestOf}, the winner needs exactly ${need} games.`, 'err');
    }
    const scores = parseScores(f.scores.value);
    if (scores && scores.some((g) => g.length !== 2 || g.some((n) => !Number.isInteger(n) || n < 0 || n > 99) || g[0] === g[1])) {
      return toast('Write game scores like 11-7, 9-11, 11-5 (your points first).', 'err');
    }
    if (scores) {
      if (scores.length !== my + their) return toast(`You entered ${scores.length} game scores but ${my + their} games were played.`, 'err');
      const w = scores.filter(([a, b]) => a > b).length;
      if (w !== my) return toast("The game scores don't match the games you won.", 'err');
    }
    const playedAt = f.playedAt.value ? new Date(f.playedAt.value) : new Date();
    act(() => store.reportMatch({
      game_id: f.dataset.game || null, league_id: f.dataset.league || null, opponent_id: opp,
      ...(f.dataset.fixture ? { fixture_id: f.dataset.fixture } : {}), ...(f.dataset.tm ? { tmatch_id: f.dataset.tm } : {}),
      ...(f.dataset.tf ? { team_fixture_id: f.dataset.tf, rubber: Number(f.rubber.value), league_id: null } : {}),
      reporter_games: my, opponent_games: their, scores, competitive: f.type ? f.type.value === 'comp' : true,
      played_at: playedAt.toISOString(),
    }), 'Result sent for confirmation.', (id) => go(`#/match/${id}`));
  },

  profile: (f) => {
    const availability = [...f.querySelectorAll('.avail [data-cell].on')].map((x) => x.dataset.cell);
    act(() => store.updateProfile({
      name: f.name.value.trim(), contact: f.contact.value.trim() || null, bio: f.bio.value.trim() || null,
      hand: f.hand.value || null, availability, weekly_suggestions: f.weekly.checked,
    }), 'Profile saved.');
  },
};

document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  forms[f.dataset.form]?.(f);
});

window.addEventListener('hashchange', () => { S.navs++; S.formDirty = false; render(); window.scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.data) refresh({ soft: true }); });

store.onPasswordRecovery(() => { S.authMode = 'recovery'; render(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  // A push arrived while the app is open: fetch the news without disturbing what's on screen
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'push' && S.data) refresh({ soft: true }); });
}

await refresh();
