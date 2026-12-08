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
};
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

async function refresh() {
  try {
    S.data = await store.load();
    if (S.data) S.data.profiles.forEach((p) => { p.availability = normAvail(p.availability); });
  } catch (e) {
    toast(e.message, 'err');
  }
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

// ---------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------
function layout(content, active) {
  const unread = S.data.notifications.filter((n) => !n.read).length;
  const tabs = [
    ['', 'Play', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 4v6l4 2'],
    ['players', 'Players', 'M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21c0-4 4-6 8-6s8 2 8 6'],
    ['leagues', 'Leagues', 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4'],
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
const backLink = (href, label = 'Back') => `<a class="back" href="${href}">‹ ${label}</a>`;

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
        <label>Membership number <input name="id" required autocomplete="username" inputmode="text" placeholder="e.g. 12345678"></label>
        <label>Password <input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn primary wide">Sign in</button>
        <p class="small center"><a href="#" data-action="authMode" data-mode="forgot">Forgot password?</a></p>
      </form>
      <p class="center">New here? <a href="#" data-action="authMode" data-mode="signup"><b>Create an account</b></a></p>
      ${DEMO ? `
        <div class="card">
          <h3>Try the demo as a member</h3>
          <p class="small muted">Password for all demo players: <b>${store.demoPassword}</b></p>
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
        <label>Virgin Active membership number <input name="memberNo" required pattern="[A-Za-z0-9]{4,20}" title="4–20 letters or numbers" placeholder="This is your login ID"></label>
        <label>Email <span class="muted small">(only used to reset your password)</span>
          <input name="email" type="email" required autocomplete="email" ${DEMO ? 'value="demo@example.com"' : ''}></label>
        <label>Password <input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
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
          <span>Levels ${lv(g.level_min)}–${lv(g.level_max)}</span>
          <span class="tag ${g.competitive ? 'comp' : 'friendly'}">${g.competitive ? 'Competitive' : 'Friendly'}</span>
          ${league ? `<span class="tag league">${esc(league.name)}</span>` : ''}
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

  let open = future.filter((g) => !g.joiner_id && !isPlayer(g, m.id));
  const f = S.playFilter;
  if (f === 'level') open = open.filter((g) => fitsLevel(g, m));
  if (f === 'friendly') open = open.filter((g) => !g.competitive);
  if (f === 'competitive') open = open.filter((g) => g.competitive);
  if (f === 'today') open = open.filter((g) => dayKey(g.starts_at) === dayKey(now()) || dayKey(g.starts_at) === dayKey(now() + 864e5));

  const chips = [['all', 'All'], ['level', 'My level'], ['today', 'Today & tomorrow'], ['competitive', 'Competitive'], ['friendly', 'Friendly']];

  return layout(`
    <section class="hello">
      <div>
        <p class="muted small">Hi ${esc(m.name.split(' ')[0])}</p>
        <h1>Find a game</h1>
      </div>
      <a href="#/player/${m.id}" class="mylvl">${badge(m, 'lg')}<span class="small muted">${reliabilityLabel(m.reliability)}</span></a>
    </section>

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
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Moorgate Squash//EN', 'BEGIN:VEVENT',
    `UID:${g.id}@moorgate-squash`, `DTSTAMP:${dt(now())}`, `DTSTART:${dt(g.starts_at)}`, `DTEND:${dt(end)}`,
    `SUMMARY:Squash${joiner ? ` – ${host.name} v ${joiner.name}` : ` (open court, host ${host.name})`}`,
    `LOCATION:${CONFIG.clubName}${g.court ? ' – ' + g.court : ''}`,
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
    if (!iHost && !iJoined && !joiner) {
      actions.push(`<button class="btn primary wide" data-action="joinGame" data-id="${g.id}" data-fit="${fitsLevel(g, m) ? 1 : 0}">Join this game</button>`);
    }
    if (iJoined) actions.push(`<button class="btn wide" data-action="leaveGame" data-id="${g.id}">Drop out</button>`);
    if (iHost) {
      if (!g.court_booked) actions.push(`<button class="btn wide" data-action="markBooked" data-id="${g.id}">I've booked the court</button>`);
      actions.push(`<button class="btn wide danger" data-action="cancelGame" data-id="${g.id}">Cancel game</button>`);
    }
    if (iHost || iJoined) actions.push(`<a class="btn wide" href="${icsFor(g)}" download="squash-${dayKey(g.starts_at)}.ics">Add to calendar</a>`);
    if (!joiner) actions.push(`<a class="btn wide whatsapp" href="https://wa.me/?text=${encodeURIComponent(shareText)}" target="_blank" rel="noopener">Share on WhatsApp</a>`);
  } else if (joiner && (iHost || iJoined)) {
    actions.push(reported
      ? `<a class="btn wide" href="#/match/${reported.id}">View result</a>`
      : `<a class="btn primary wide" href="#/report?game=${g.id}">Report result</a>`);
  }

  return layout(`
    ${backLink('#/')}
    <section class="card gamehead">
      ${cancelled ? '<div class="banner err">This game was cancelled</div>' : ''}
      <p class="muted">${fmtDay(g.starts_at)}</p>
      <h1>${fmtTime(g.starts_at)} <span class="muted small">· ${g.duration_min} min${g.court ? ' · ' + esc(g.court) : ''}</span></h1>
      <div class="meta">
        <span class="tag ${g.competitive ? 'comp' : 'friendly'}">${g.competitive ? 'Competitive – counts for levels' : 'Friendly – levels unchanged'}</span>
        <span>Levels ${lv(g.level_min)}–${lv(g.level_max)}</span>
        ${league ? `<a class="tag league" href="#/league/${league.id}">${esc(league.name)}</a>` : ''}
      </div>
      <div class="pcards">
        ${playerCard(host, 'Host')}
        <span class="vs big">vs</span>
        ${joiner ? playerCard(joiner, 'Joined') : `<div class="pcard open"><span class="av lg">?</span><b>Open spot</b><span class="small muted">${started ? '' : 'Starts in ' + until(g.starts_at)}</span></div>`}
      </div>
      ${odds}
      ${g.notes ? `<p class="notes">“${esc(g.notes)}”</p>` : ''}
      ${!started && !cancelled && !joiner && !iHost && !fitsLevel(g, m) ? `<p class="small warntext">Your level (${lv(m.level)}) is outside the range the host asked for. You can still join, but check with them first.</p>` : ''}
      ${g.court_booked ? '' : `<p class="small warntext">The host hasn't booked a court yet.</p>`}
    </section>
    <div class="stack">${actions.join('')}</div>
    ${(iHost || iJoined) && joiner ? `
      <section class="card">
        <h3>Contact</h3>
        ${[host, joiner].filter((p) => p.id !== m.id).map((p) => p.contact
          ? `<p>${esc(p.name)}: <a href="${/^[+\d\s()-]+$/.test(p.contact) ? 'tel:' + p.contact.replace(/\s/g, '') : '#'}">${esc(p.contact)}</a></p>`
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
  const myLeagues = S.data.leagues.filter((l) => l.status === 'active' && S.data.members.some((x) => x.league_id === l.id && x.player_id === m.id));
  const tomorrow = dayKey(now() + 864e5);
  const lo = Math.max(0.5, Math.round((m.level - 0.75) * 4) / 4);
  const hi = Math.min(7, Math.round((m.level + 0.75) * 4) / 4);
  return layout(`
    ${backLink('#/')}
    <h1>Post a court</h1>
    <p class="muted small">Book a court on the Virgin Active app first, then post it here so another member can join.
      <a href="${bookingLink()}" target="_blank" rel="noopener">Open booking ↗</a></p>
    <form data-form="newGame" class="card form">
      <div class="two">
        <label>Date <input type="date" name="date" required value="${tomorrow}" min="${dayKey(now())}"></label>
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
      <label class="check"><input type="checkbox" name="booked" checked> I've already booked the court</label>
      <div class="two">
        <label>Lowest level <input type="number" name="lmin" step="0.25" min="0.5" max="7" value="${lo}"></label>
        <label>Highest level <input type="number" name="lmax" step="0.25" min="0.5" max="7" value="${hi}"></label>
      </div>
      <p class="small muted">Your level is ${lv(m.level)}. The range is a guide: anyone can still join.</p>
      <fieldset class="seg">
        <legend>Match type</legend>
        <label><input type="radio" name="type" value="comp" checked><span>Competitive<small>Result changes levels</small></span></label>
        <label><input type="radio" name="type" value="friendly"><span>Friendly<small>Just for fun</small></span></label>
      </fieldset>
      ${myLeagues.length ? `
        <label>League match?
          <select name="league"><option value="">No</option>
            ${myLeagues.map((l) => `<option value="${l.id}" ${q.league === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
          </select>
        </label>` : ''}
      <label>Notes <input name="notes" maxlength="140" placeholder="e.g. Looking for a hard hit, happy to coach"></label>
      <button class="btn primary wide">Post court</button>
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
  if (f === 'overlap') list = list.filter((p) => (p.availability || []).some((a) => (m.availability || []).includes(a)));
  if (DAYS.some(([d]) => d === f)) list = list.filter((p) => (p.availability || []).some((a) => a.startsWith(f)));
  list.sort((a, b) => Math.abs(a.level - m.level) - Math.abs(b.level - m.level));

  return layout(`
    <h1>Players</h1>
    <input class="search" type="search" placeholder="Search by name" value="${esc(S.playerSearch)}" data-input="playerSearch">
    <div class="chips">
      ${[['all', 'Everyone'], ['level', 'Near my level'], ['overlap', 'Free when I am']].map(([k, l]) =>
        `<button class="chip ${f === k ? 'on' : ''}" data-action="playerFilter" data-f="${k}">${l}</button>`).join('')}
      ${DAYS.map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-action="playerFilter" data-f="${k}">${l}</button>`).join('')}
    </div>
    ${f === 'overlap' && !(m.availability || []).length ? `<p class="small warntext">Add your availability on <a href="#/me">your profile</a> to use this filter.</p>` : ''}
    <div class="list">
      ${list.length ? list.map((p) => `
        <a class="row card" href="#/player/${p.id}">
          ${avatar(p)}
          <span class="grow"><b>${esc(p.name)}</b><br>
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
          <a class="btn sm primary" href="#/report?opp=${p.id}">Report a result</a>
          <a class="btn sm" href="#/new-game">Post a court</a>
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
      <div class="lc-top"><b>${esc(l.name)}</b>${mine ? '<span class="tag in">You\'re in</span>' : ''}</div>
      <div class="meta">
        <span>${l.day_of_week === 'Any' ? 'Any day' : esc(l.day_of_week)} · ${l.session === 'Any' ? 'any time' : esc(l.session)}</span>
        <span>Levels ${lv(l.level_min)}–${lv(l.level_max)}</span>
        <span>${n}/${l.max_players} players</span>
        <span class="tag ${l.rated ? 'comp' : 'friendly'}">${l.rated ? 'Rated' : 'Friendly'}</span>
        ${l.status === 'finished' ? '<span class="tag">Finished</span>' : ''}
      </div>
    </a>`;
}

function leaguesView() {
  const uid = S.data.uid;
  const mine = S.data.leagues.filter((l) => S.data.members.some((x) => x.league_id === l.id && x.player_id === uid));
  const others = S.data.leagues.filter((l) => !mine.includes(l) && l.status === 'active');
  const finished = S.data.leagues.filter((l) => !mine.includes(l) && l.status === 'finished');
  return layout(`
    <div class="sechead"><h1>Leagues</h1><a href="#/new-league" class="btn primary sm">+ Create league</a></div>
    ${mine.length ? `<h2 class="sec">Your leagues</h2>${mine.map(leagueCard).join('')}` : ''}
    <h2 class="sec">Open to join</h2>
    ${others.length ? others.map(leagueCard).join('') : empty('No other leagues right now. Start one!')}
    ${finished.length ? `<h2 class="sec">Finished</h2>${finished.map(leagueCard).join('')}` : ''}
  `, 'leagues');
}

function leagueView(id) {
  const l = byId(S.data.leagues, id);
  if (!l) return layout(backLink('#/leagues') + empty('League not found.'), 'leagues');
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
    ${backLink('#/leagues', 'Leagues')}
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
      <div class="btns">
        ${!inL && l.status === 'active' ? (full ? '<span class="muted">League is full</span>' : `<button class="btn primary" data-action="joinLeague" data-id="${l.id}" data-fit="${m.level >= l.level_min - 0.001 && m.level <= l.level_max + 0.001 ? 1 : 0}">Join league</button>`) : ''}
        ${inL && l.status === 'active' ? `<a class="btn primary" href="#/report?league=${l.id}">Report a league result</a>` : ''}
        ${inL ? `<button class="btn ghost" data-action="leaveLeague" data-id="${l.id}">Leave</button>` : ''}
      </div>
    </section>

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
    ${backLink('#/leagues', 'Leagues')}
    <h1>Create a league</h1>
    <form data-form="newLeague" class="card form">
      <label>League name <input name="name" required maxlength="60" placeholder="e.g. Tuesday AM Squash League – Intermediate"></label>
      <label>Description <textarea name="description" rows="2" maxlength="300" placeholder="Who it's for and how it works"></textarea></label>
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
        <label>Max players <input type="number" name="max" min="2" max="40" value="8"></label>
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
        <label>Ends <input type="date" name="end" value="${in6w}"></label>
      </div>
      <label class="check"><input type="checkbox" name="rated" checked> Results change players' levels (rated)</label>
      <label>Rules <textarea name="rules" rows="3" maxlength="600" placeholder="e.g. Book your own court. Report results within 24 hours. Walkovers count 3–0."></textarea></label>
      <label class="check"><input type="checkbox" name="joinSelf" checked> I'm playing in this league</label>
      <button class="btn primary wide">Create league</button>
    </form>
  `, 'leagues');
}

// ---------------------------------------------------------------------
// Report + match detail
// ---------------------------------------------------------------------
function reportView(q) {
  const m = me();
  const g = q.game ? byId(S.data.games, q.game) : null;
  let leagueId = q.league || g?.league_id || '';
  const l = leagueId ? byId(S.data.leagues, leagueId) : null;
  let opps;
  if (g) opps = [g.host_id === m.id ? g.joiner_id : g.host_id].filter(Boolean);
  else if (l) opps = S.data.members.filter((x) => x.league_id === l.id && x.player_id !== m.id).map((x) => x.player_id);
  else opps = S.data.profiles.filter((p) => p.id !== m.id).map((p) => p.id);
  opps = opps.map(P).sort((a, b) => a.name.localeCompare(b.name));
  const bestOf = l ? l.best_of : 5;
  const playedAt = g ? g.starts_at : new Date().toISOString();
  const localDT = new Date(ts(playedAt) - new Date(playedAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  return layout(`
    ${backLink(g ? `#/game/${g.id}` : l ? `#/league/${l.id}` : '#/')}
    <h1>Report a result</h1>
    ${l ? `<p class="muted">League match · ${esc(l.name)}</p>` : ''}
    <form data-form="report" class="card form" data-game="${g ? g.id : ''}" data-league="${leagueId}" data-bestof="${bestOf}">
      <label>Opponent
        <select name="opp" required ${g ? 'disabled' : ''}>
          ${g ? '' : '<option value="">Choose a player…</option>'}
          ${opps.map((p) => `<option value="${p.id}" ${q.opp === p.id || g ? 'selected' : ''}>${esc(p.name)} (${lv(p.level)})</option>`).join('')}
        </select>
      </label>
      ${l ? '' : `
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
      ${l ? `<p class="small muted">${l.rated ? 'League results are rated: levels will update once confirmed.' : 'This league is friendly: levels won\'t change.'}</p>` : `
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
  const ch = (before, after) => {
    if (before == null || !x.competitive) return '';
    const d = Number(after) - Number(before);
    return `<span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${lv(before)} → ${lv(after)} (${d >= 0 ? '+' : ''}${d.toFixed(2)})</span>`;
  };
  return layout(`
    ${backLink('javascript:history.back()')}
    <section class="card matchhead">
      <p class="muted small">${fmtWhen(x.played_at)}${l ? ` · <a href="#/league/${l.id}">${esc(l.name)}</a>` : ''} · ${x.competitive ? 'Competitive' : 'Friendly'}</p>
      <div class="mscore">
        <a href="#/player/${a.id}" class="${aw ? 'win' : ''}">${avatar(a, 'lg')}<b>${esc(a.name)}</b>${ch(x.reporter_level_before, x.reporter_level_after)}</a>
        <div class="big">${x.reporter_games}<span>–</span>${x.opponent_games}</div>
        <a href="#/player/${b.id}" class="${aw ? '' : 'win'}">${avatar(b, 'lg')}<b>${esc(b.name)}</b>${ch(x.opponent_level_before, x.opponent_level_after)}</a>
      </div>
      ${x.scores?.length ? `<p class="center">${x.scores.map(([p, q]) => `<span class="gs">${p}-${q}</span>`).join(' ')}</p>` : ''}
      <p class="center status ${x.status}">${x.status === 'confirmed' ? '✓ Confirmed' : x.status === 'pending' ? `Waiting for ${esc(b.name)} to confirm` : 'Disputed'}</p>
    </section>
    <div class="stack">
      ${x.opponent_id === m.id && x.status !== 'confirmed' ? `
        <button class="btn primary wide" data-action="confirmMatch" data-id="${x.id}">Confirm result</button>
        ${x.status === 'pending' ? `<button class="btn wide" data-action="disputeMatch" data-id="${x.id}">That's not right</button>` : ''}` : ''}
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
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  return layout(`
    <section class="card profile">
      ${avatar(m, 'xl')}
      <h1>${esc(m.name)}</h1>
      <p class="muted small">Member ${esc(m.member_no)}</p>
      <div class="bigstats">
        <div>${badge(m, 'lg')}<span>${levelLabel(m.level)}</span></div>
        <div><b>${m.reliability}%</b><span>${reliabilityLabel(m.reliability)}</span></div>
        <div><b>${m.wins}–${m.losses}</b><span>W–L</span></div>
      </div>
      <a class="btn sm" href="#/player/${m.id}">View my public profile & level chart</a>
    </section>

    ${pending.length ? `<h2 class="sec">Waiting on confirmation</h2><div class="list">${pending.map((x) => matchRow(x, m.id)).join('')}</div>` : ''}

    ${!standalone ? `
      <section class="card install">
        <h3>Put it on your home screen</h3>
        ${isIOS
          ? '<p>In Safari, tap the <b>Share</b> button, then <b>Add to Home Screen</b>. It then opens full-screen like an app.</p>'
          : '<p>On iPhone, open this page in Safari, tap <b>Share</b> → <b>Add to Home Screen</b>. On Android, use the browser menu → <b>Install app</b>.</p>'}
      </section>` : ''}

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
  if (list.some((n) => !n.read)) setTimeout(() => store.markNotificationsRead().catch(() => {}), 1500);
  const icon = { joined: '🎾', left: '↩︎', cancelled: '✕', confirm: '?', confirmed: '✓', disputed: '!', reminder: '⏰', league: '🏆' };
  return layout(`
    <h1>Notifications</h1>
    <div class="list">
      ${list.length ? list.map((n) => `
        <a class="row card notif ${n.read ? '' : 'unread'}" href="${esc(n.link || '#/')}">
          <span class="nicon">${icon[n.kind] || '•'}</span>
          <span class="grow">${esc(n.body)}<br><span class="small muted">${ago(n.created_at)}</span></span>
        </a>`).join('') : empty("You're all caught up.")}
    </div>
  `, '');
}

// ---------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------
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
  signOut: () => act(async () => { S.authMode = 'signin'; await store.signOut(); }, null, () => go('#/')),
  resetDemo: async () => (await ask('Reset all demo data?')) && act(async () => { store.resetDemo(); }, 'Demo reset.', () => go('#/')),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  e.preventDefault();
  actions[el.dataset.action]?.(el);
});

document.addEventListener('input', (e) => {
  const el = e.target;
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
  if (el.matches('[data-assess]')) updateStartLevel();
  if (el.matches('[data-bestof-select]')) {
    const max = el.value === '3' ? 2 : 3;
    document.querySelectorAll('[data-games]').forEach((s, i) => {
      s.innerHTML = Array.from({ length: max + 1 }, (_, n) => `<option ${n === (i === 0 ? max : 1) ? 'selected' : ''}>${n}</option>`).join('');
    });
  }
});

// ----- availability grid editing -----
function setCell(c, on) { c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); }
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
  signin: (f) => act(() => store.signIn(f.id.value, f.password.value), null, () => go('#/')),
  signup: (f) => {
    const level = updateStartLevel();
    act(() => store.signUp({ memberNo: f.memberNo.value, name: f.name.value, email: f.email.value, password: f.password.value, level }),
      'Welcome to the club!', () => go('#/me'));
  },
  forgot: (f) => act(() => store.resetPassword(f.email.value), 'If that email has an account, a reset link is on its way.'),
  newpass: (f) => act(async () => { await store.setNewPassword(f.password.value); S.authMode = 'signin'; }, 'Password updated.',
    () => { history.replaceState(null, '', location.pathname + '#/'); render(); }),

  newGame: (f) => {
    const starts = new Date(`${f.date.value}T${f.time.value}`);
    if (starts.getTime() < now()) return toast('That time has already passed.', 'err');
    const lmin = Number(f.lmin.value), lmax = Number(f.lmax.value);
    if (lmin > lmax) return toast('Lowest level must be below highest level.', 'err');
    act(() => store.createGame({
      starts_at: starts.toISOString(), duration_min: Number(f.duration.value), court: f.court.value || null,
      court_booked: f.booked.checked, level_min: lmin, level_max: lmax,
      competitive: f.type.value === 'comp', notes: f.notes.value.trim() || null, league_id: f.league?.value || null,
    }), 'Court posted! Share it to find a partner faster.', (id) => go(`#/game/${id}`));
  },

  newLeague: (f) => {
    if (Number(f.lmin.value) > Number(f.lmax.value)) return toast('Lowest level must be below highest level.', 'err');
    act(() => store.createLeague({
      name: f.name.value.trim(), description: f.description.value.trim() || null,
      day_of_week: f.day.value, session: f.session.value,
      level_min: Number(f.lmin.value), level_max: Number(f.lmax.value), max_players: Number(f.max.value),
      best_of: Number(f.bestOf.value), points_win: Number(f.pw.value), points_loss: Number(f.pl.value), points_per_game: Number(f.pg.value),
      rated: f.rated.checked, rules: f.rules.value.trim() || null,
      start_date: f.start.value || null, end_date: f.end.value || null,
    }, f.joinSelf.checked), 'League created.', (id) => go(`#/league/${id}`));
  },

  report: (f) => {
    const opp = f.opp.value;
    if (!opp) return toast('Choose your opponent.', 'err');
    const bestOf = Number(f.bestOf?.value || f.dataset.bestof);
    const need = bestOf === 5 ? 3 : 2;
    const my = Number(f.my.value), their = Number(f.their.value);
    if (Math.max(my, their) !== need || Math.min(my, their) >= need) {
      return toast(`In best of ${bestOf}, the winner needs exactly ${need} games.`, 'err');
    }
    const scores = parseScores(f.scores.value);
    if (scores) {
      if (scores.length !== my + their) return toast(`You entered ${scores.length} game scores but ${my + their} games were played.`, 'err');
      const w = scores.filter(([a, b]) => a > b).length;
      if (w !== my) return toast("The game scores don't match the games you won.", 'err');
    }
    const playedAt = f.playedAt.value ? new Date(f.playedAt.value) : new Date();
    act(() => store.reportMatch({
      game_id: f.dataset.game || null, league_id: f.dataset.league || null, opponent_id: opp,
      reporter_games: my, opponent_games: their, scores, competitive: f.type ? f.type.value === 'comp' : true,
      played_at: playedAt.toISOString(),
    }), 'Result sent for confirmation.', (id) => go(`#/match/${id}`));
  },

  profile: (f) => {
    const availability = [...f.querySelectorAll('.avail [data-cell].on')].map((x) => x.dataset.cell);
    act(() => store.updateProfile({
      name: f.name.value.trim(), contact: f.contact.value.trim() || null, bio: f.bio.value.trim() || null,
      hand: f.hand.value || null, availability,
    }), 'Profile saved.');
  },
};

document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  forms[f.dataset.form]?.(f);
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.data) refresh(); });

store.onPasswordRecovery(() => { S.authMode = 'recovery'; render(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

await refresh();
