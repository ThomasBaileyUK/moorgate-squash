// Moorgate Squash: push notification sender (Supabase Edge Function named "push").
//
// The database calls this function (via pg_net) every time a notification is
// created. It encrypts the message for each of the player's devices and sends it
// to Apple / Google / Mozilla push services using the Web Push standard
// (RFC 8291 encryption + RFC 8292 VAPID). No libraries: only Web Crypto.
//
// Secrets to set in Supabase > Edge Functions > Secrets:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (e.g. mailto:you@example.com), PUSH_SECRET
// Turn OFF "Verify JWT" for this function (it checks PUSH_SECRET instead).

// ----- core -----
const enc = new TextEncoder();

function b64uToBytes(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function bytesToB64u(b: Uint8Array): string {
  let bin = '';
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** RFC 8291 "aes128gcm" encryption of one message for one subscription. */
export async function encryptPayload(payload: string, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = b64uToBytes(p256dh);
  const authSecret = b64uToBytes(auth);
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plaintext = concat(enc.encode(payload), new Uint8Array([2])); // 0x02 = last record, no padding
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ciphertext);
}

/** RFC 8292 VAPID Authorization header for a push endpoint. */
export async function vapidAuthorization(endpoint: string, publicKey: string, privateKey: string, subject: string): Promise<string> {
  const pub = b64uToBytes(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', d: privateKey, x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject,
  })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${bytesToB64u(sig)}, k=${publicKey}`;
}

type Sub = { endpoint: string; p256dh: string; auth: string };
type Vapid = { publicKey: string; privateKey: string; subject: string };

export async function sendPush(sub: Sub, payload: string, vapid: Vapid): Promise<number> {
  const body = await encryptPayload(payload, sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(sub.endpoint, vapid.publicKey, vapid.privateKey, vapid.subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    },
    body,
  });
  await res.body?.cancel();
  return res.status;
}
// ----- end core -----

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Moorgate Squash push function is running.');
  const secret = Deno.env.get('PUSH_SECRET');
  if (!secret || req.headers.get('x-push-secret') !== secret) return new Response('Forbidden', { status: 403 });

  const vapid = {
    publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
    subject: Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com',
  };
  if (!vapid.publicKey || !vapid.privateKey) return new Response('VAPID keys are not set', { status: 500 });

  const { title, body, url, tag, subscriptions = [] } = await req.json();
  const payload = JSON.stringify({ title, body, url, tag });
  const gone: string[] = [];
  const results = await Promise.all((subscriptions as Sub[]).map(async (s) => {
    if (!/^https:\/\//.test(s.endpoint ?? '')) return 'skipped';   // push services are always https
    try {
      const status = await sendPush(s, payload, vapid);
      if (status === 404 || status === 410) gone.push(s.endpoint); // device unsubscribed or app removed
      return status;
    } catch (e) {
      return String(e);
    }
  }));

  // Forget devices that no longer accept pushes (best effort)
  const supaUrl = Deno.env.get('SUPABASE_URL');
  // APP_PUBLIC_KEY (optional secret) = the app's publishable key, for when legacy anon keys are switched off
  const anon = Deno.env.get('APP_PUBLIC_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY');
  if (gone.length && supaUrl && anon) {
    try {
      await fetch(`${supaUrl}/rest/v1/rpc/prune_push_subscriptions`, {
        method: 'POST',
        headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_secret: secret, p_endpoints: gone }),
      });
    } catch { /* ignore */ }
  }
  return Response.json({ results, removed: gone.length });
});
