// Moorgate Squash: personal calendar feed (Supabase Edge Function named "calendar").
//
// Each player gets a private link like
//   https://<project>.supabase.co/functions/v1/calendar?token=<secret>
// Calendar apps (iPhone, Google, Outlook) subscribe to it and refresh it
// regularly, so booked games and "play by" deadlines appear automatically.
//
// Turn OFF "Verify JWT" for this function: calendar apps can't sign in, so the
// secret token in the link is what protects it. No extra secrets are needed.

// ----- core -----
type Game = {
  id: string; starts_at: string; duration_min: number; court: string | null;
  opponent: string | null; invitee: string | null; is_host: boolean; competitive: boolean;
};
type Deadline = { id: string; due_by: string; title: string };
type Feed = { name: string; games: Game[]; deadlines: Deadline[] };

const CLUB = 'Virgin Active Moorgate';

/** Escape text values (RFC 5545 §3.3.11). */
function esc(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold lines longer than 75 bytes (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let curLen = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (curLen + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; curLen = 0; }
    cur += ch; curLen += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const ymd = (iso: string) => iso.replace(/-/g, '');
function nextDay(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

export function buildIcs(feed: Feed, appUrl: string): string {
  const now = utc(new Date());
  const L: string[] = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Moorgate Squash//Calendar feed//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc('Squash – ' + feed.name)}`, 'X-WR-TIMEZONE:Europe/London',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  for (const g of feed.games) {
    const start = new Date(g.starts_at);
    const end = new Date(start.getTime() + g.duration_min * 60000);
    const summary = g.opponent
      ? `Squash v ${g.opponent}`
      : g.invitee ? `Squash – waiting for ${g.invitee} to reply` : 'Squash – open court (no partner yet)';
    const desc = [
      g.competitive ? 'Competitive match (counts for levels).' : 'Friendly game.',
      g.is_host && !g.opponent ? 'If nobody joins, cancel the court in the Virgin Active app.' : '',
      `${appUrl}#/game/${g.id}`,
    ].filter(Boolean).join('\n');
    L.push('BEGIN:VEVENT', `UID:game-${g.id}@moorgate-squash`, `DTSTAMP:${now}`, `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`,
      `SUMMARY:${esc(summary)}`, `LOCATION:${esc(CLUB + (g.court ? ' – ' + g.court : ''))}`, `DESCRIPTION:${esc(desc)}`,
      `URL:${appUrl}#/game/${g.id}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT1H', `DESCRIPTION:${esc(summary + ' in 1 hour')}`, 'END:VALARM',
      'END:VEVENT');
  }
  for (const d of feed.deadlines) {
    L.push('BEGIN:VEVENT', `UID:due-${d.id}@moorgate-squash`, `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${ymd(d.due_by)}`, `DTEND;VALUE=DATE:${nextDay(d.due_by)}`,
      `SUMMARY:${esc(d.title)}`, 'TRANSP:TRANSPARENT', `DESCRIPTION:${esc('Last day to play and report this match.\n' + appUrl)}`,
      'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
// ----- end core -----

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(token)) return new Response('Missing or invalid calendar link', { status: 400 });

  const supaUrl = Deno.env.get('SUPABASE_URL')!;
  // APP_PUBLIC_KEY (optional secret) = the app's publishable key, for when legacy anon keys are switched off
  const anon = Deno.env.get('APP_PUBLIC_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY')!;
  const res = await fetch(`${supaUrl}/rest/v1/rpc/calendar_feed`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
  });
  if (!res.ok) return new Response('Calendar unavailable', { status: 502 });
  const feed = await res.json();
  if (!feed) return new Response('This calendar link has been reset. Get the new one from the app.', { status: 404 });

  const appUrl = Deno.env.get('APP_URL') ?? 'https://moorgate-squash.pages.dev/';
  return new Response(buildIcs(feed as Feed, appUrl), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="moorgate-squash.ics"',
      'Cache-Control': 'private, max-age=900',
    },
  });
});
