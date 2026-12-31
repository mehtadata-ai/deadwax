#!/usr/bin/env node
// Deadwax, hosted. Serves the turntable to any browser and follows each visitor's own music.
//   node host.js        settings come from the environment or a .env file next to this one (see .env.example)
// Spotify uses a real sign-in. Apple Music and TIDAL have no way to ask what is playing, so they report here instead:
// the Web Scrobbler browser extension, or `node server.js --send=<address>` on a Mac, posts to the visitor's private address.
// No packages needed. Node 18 or later.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

/* ---- settings ------------------------------------------------------------- */
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
} catch {}
const E = process.env, PORT = +E.PORT || 4748, HOST = E.HOST || '127.0.0.1';
const PUBLIC = new URL(E.PUBLIC_URL || `http://127.0.0.1:${PORT}`).origin, SECURE = PUBLIC.startsWith('https:');
const CLIENT_ID = E.SPOTIFY_CLIENT_ID || '', REDIRECT = PUBLIC + '/auth/spotify/callback';
const ACCOUNTS = E.SPOTIFY_ACCOUNTS_URL || 'https://accounts.spotify.com', API = E.SPOTIFY_API_URL || 'https://api.spotify.com/v1'; // only changed by tests
const DATA = E.DATA_DIR || path.join(__dirname, 'data'), STORE = path.join(DATA, 'sessions.json'), WEB = path.join(__dirname, 'web');
const EVERY = Math.max(3, +E.SPOTIFY_EVERY || 10) * 1000; // how often Spotify is asked what is playing, when nothing suggests it changed
// Cookies, saved settings and the 'runout' app id keep the project's first name, so nobody is signed out by the rename.
const DAY = 864e5, KEEP = 180 * DAY, MAX_SESSIONS = 2000, COOKIE = SECURE ? '__Host-runout' : 'runout';
const log = (...a) => console.log('[deadwax]', ...a), rand = n => crypto.randomBytes(n).toString('base64url');

/* ---- the client ID, when this only serves the computer it runs on ----
   Everyone here is the same person, so an ID added in one browser is kept for all of them. On a public address each browser keeps its own. */
const LOOP = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(PUBLIC).hostname), LOCAL = LOOP && !CLIENT_ID, IDFILE = path.join(DATA, 'client-id'), isId = v => /^[0-9a-f]{32}$/i.test(v);
let localId = '';
function keepId(v) { if (!LOCAL || v === localId) return; localId = v; try { if (v) fs.writeFileSync(IDFILE, v, { mode: 0o600 }); else fs.rmSync(IDFILE, { force: true }); } catch (e) { log(`Could not save the client ID: ${e.message}`); } }

/* ---- sessions: one per browser, made when that visitor first connects something ---- */
const sessions = new Map(), hooks = new Map(), pending = new Map();
function makeSession(id, saved = {}) {
  const s = { id, hook: saved.hook || rand(24), spotify: saved.spotify || null, seen: saved.seen || Date.now(), clients: new Set(), src: {}, active: '', art: { key: '', buf: null, type: '' }, arts: new Map(), timer: 0, quick: 0, note: '' };
  sessions.set(id, s); hooks.set(s.hook, s); return s;
}
function dropSession(s) { clearTimeout(s.timer); for (const c of s.clients) c.end(); sessions.delete(s.id); hooks.delete(s.hook); }
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
try { for (const [id, v] of Object.entries(JSON.parse(fs.readFileSync(STORE, 'utf8')))) if (Date.now() - v.seen < KEEP) makeSession(id, v); } catch (e) { if (e.code !== 'ENOENT') { log(`Could not read ${STORE}: ${e.message}`); process.exit(1); } }
if (LOCAL) { try { const v = fs.readFileSync(IDFILE, 'utf8').trim(); if (isId(v)) localId = v; } catch {} // otherwise take it from the latest sign-in
  if (!localId) keepId([...sessions.values()].sort((a, b) => b.seen - a.seen).map(s => s.spotify?.client || '').find(isId) || ''); }
// Holds Spotify refresh tokens, so only this user may read it. Written to one side first so a crash cannot leave half a file.
function save() {
  const o = {}; for (const [id, s] of sessions) o[id] = { hook: s.hook, spotify: s.spotify, seen: s.seen };
  try { fs.writeFileSync(STORE + '.tmp', JSON.stringify(o), { mode: 0o600 }); fs.renameSync(STORE + '.tmp', STORE); } catch (e) { log(`Could not save sessions: ${e.message}`); }
}
setInterval(() => {
  const now = Date.now(); for (const [k, p] of pending) if (now > p.until) pending.delete(k);
  let gone = 0; for (const s of [...sessions.values()]) if (!s.clients.size && now - s.seen > KEEP) { dropSession(s); gone++; } if (gone) save();
}, 6e5).unref();

/* ---- what is playing ------------------------------------------------------ */
// Each source keeps its last report in s.src[name]. The one that started playing most recently is shown.
const at = t => Math.min(t.position + (t.playing ? (Date.now() - t.stamp) / 1000 : 0), t.duration || 1e9);
const send = (c, ev, o) => c.write(`event: ${ev}\ndata: ${JSON.stringify(o)}\n\n`), all = (s, ev, o) => s.clients.forEach(c => send(c, ev, o));
// own: the client ID this browser brought along, if any. It wins over the server's.
// limited: seconds until Spotify's own request limit lets this app ask again.
const status = (s, own = '') => ({ app: 'runout', hosted: true, spotify: { ready: !!(own || localId || CLIENT_ID), on: !!s?.spotify, own: own || localId, local: LOCAL, shared: !!CLIENT_ID, redirect: REDIRECT, here: !!s?.spotify?.here }, hook: s ? `${PUBLIC}/hook/${s.hook}` : '', heard: s ? Object.keys(s.src).filter(k => k !== 'Spotify') : [], note: s?.note || '', limited: s?.spotify ? Math.ceil(Math.max(0, held(s) - Date.now()) / 1000) : 0 });
const pushStatus = s => s.clients.forEach(c => send(c, 'status', status(s, c.own)));
function shown(s) { const t = s.src[s.active]; return t?.title ? { app: t.app, title: t.title, artist: t.artist, album: t.album, duration: t.duration, position: at(t), playing: t.playing, key: t.key, control: t.control, art: t.art || '', next: t.next } : {}; }

function report(s, name, t) {
  const old = s.src[name];
  if (!t) { if (!old) return; delete s.src[name]; if (s.active === name) choose(s, true); return; }
  const key = [name, t.id || '', t.title, t.artist, t.album].join('|'), same = old?.key === key;
  const jumped = !same || Math.abs(t.position - at(old)) > .4, // the page eases small corrections in
     flipped = !same || old.playing !== t.playing;
  s.src[name] = { app: name, title: t.title, artist: t.artist, album: t.album, duration: t.duration, position: t.position, playing: t.playing, control: !!t.control, key, stamp: Date.now(), since: t.playing && (!old?.playing) ? Date.now() : old?.since || Date.now(), art: same ? old.art : '', next: same ? old.next : name === 'Spotify' ? undefined : null };
  if (!old && name !== 'Spotify') pushStatus(s);
  choose(s, jumped || flipped);
  if (!same) findArt(t).catch(() => null).then(a => {
    const cur = s.src[name]; if (!a || cur?.key !== key) return; const k = rand(8); s.arts.set(k, a);
    while (s.arts.size > 8) s.arts.delete(s.arts.keys().next().value);
    cur.art = 'art/' + k; if (s.active === name) all(s, 'track', shown(s));
  });
}
function choose(s, changed) {
  const L = Object.values(s.src).sort((a, b) => b.playing - a.playing || (a.playing ? 0 : (b.app === s.active) - (a.app === s.active)) || b.since - a.since), top = L[0]?.app || '';
  if (top !== s.active) { s.active = top; changed = true; } if (changed) all(s, 'track', shown(s));
}
// A closed tab never says goodbye, so a reported song stops when it should have ended.
setInterval(() => { for (const s of sessions.values()) for (const t of Object.values(s.src)) if (t.app !== 'Spotify' && t.playing && (Date.now() - t.stamp) / 1000 > (t.duration ? t.duration - t.position : 900) + 20) { t.position = at(t); t.stamp = Date.now(); t.playing = false; choose(s, true); } }, 5000).unref();

/* Covers. Addresses can come from outside, so only the services' own picture servers are ever contacted. */
const ART_HOST = /(^|\.)(scdn\.co|spotifycdn\.com|mzstatic\.com|dzcdn\.net)$/;
async function picture(url) {
  const u = new URL(url); if (u.protocol !== 'https:' || u.port || !ART_HOST.test(u.hostname)) throw new Error('unknown picture host');
  const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(9000) }), type = (r.headers.get('content-type') || '').split(';')[0];
  if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type) || +r.headers.get('content-length') > 8e6) throw new Error('not a usable picture');
  const parts = []; let n = 0; for await (const c of r.body) { n += c.length; if (n > 8e6) throw new Error('too large'); parts.push(c); } return { buf: Buffer.concat(parts), type };
}
async function findArt(t) {
  if (t.artUrl) try { return await picture(t.artUrl); } catch {}
  const want = x => (x || '').toLowerCase().replace(/\(.*?\)|\[.*?\]|[^\p{L}\p{N}]/gu, ''), who = want(t.artist); if (!who) return null;
  const r = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ term: `${t.artist} ${t.title}`, entity: 'song', limit: '10' }), { signal: AbortSignal.timeout(9000) }); if (!r.ok) return null;
  const L = ((await r.json()).results || []).filter(x => want(x.artistName).includes(who.slice(0, 12)) || who.includes(want(x.artistName))), hit = L.find(x => want(x.collectionName) === want(t.album)) || L[0];
  return hit?.artworkUrl100 ? picture(hit.artworkUrl100.replace('100x100bb', '1000x1000bb')) : null;
}

/* ---- Spotify: authorization code with PKCE, so there is no client secret to keep ---- */
const form = o => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o), signal: AbortSignal.timeout(10000) });
const access = new WeakMap(), refreshing = new WeakMap(); // access tokens live in memory only
function keepTokens(s, j, fresh, client) { access.set(s, { token: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 }); if (fresh) s.spotify = { client, here: / streaming /.test(` ${j.scope} `) }; if (j.refresh_token && j.refresh_token !== s.spotify.refresh) { s.spotify.refresh = j.refresh_token; save(); } } // a new object means a new sign-in, so a renewal changes it in place
function token(s) {
  const a = access.get(s); if (a && Date.now() < a.until) return Promise.resolve(a.token);
  if (!refreshing.has(s)) refreshing.set(s, (async () => {
    const mine = s.spotify, r = await fetch(ACCOUNTS + '/api/token', form({ grant_type: 'refresh_token', refresh_token: mine.refresh, client_id: mine.client || CLIENT_ID })), j = await r.json().catch(() => ({}));
    if (s.spotify !== mine) throw new Error('disconnected');
    if (j.error === 'invalid_grant') { forget(s, 'Spotify needs you to connect again.'); throw new Error('expired'); }
    if (!r.ok) throw Object.assign(new Error('refresh failed ' + r.status), { wait: +r.headers.get('retry-after') }); keepTokens(s, j); return j.access_token;
  })().finally(() => refreshing.delete(s))); return refreshing.get(s);
}
function forget(s, note = '') { s.spotify = null; s.note = note; access.delete(s); clearTimeout(s.timer); s.timer = 0; save(); report(s, 'Spotify', null); pushStatus(s); }
async function spotify(s, method, p, retry = true, data) {
  const r = await fetch(API + p, { method, headers: { authorization: 'Bearer ' + await token(s), ...(data && { 'content-type': 'application/json' }) }, body: data && JSON.stringify(data), signal: AbortSignal.timeout(10000) });
  if (r.status === 401 && retry) { access.delete(s); return spotify(s, method, p, false, data); } return r;
}
// Spotify counts requests per app, not per person, so everyone using the same client ID waits together.
const limits = new Map(), clientOf = s => s.spotify?.client || CLIENT_ID, held = s => limits.get(clientOf(s)) || 0;
function limited(s, r) { const n = Math.min(86400, Math.max(5, +r.headers.get('retry-after') || 30)); if (Date.now() + n * 1000 > held(s)) { limits.set(clientOf(s), Date.now() + n * 1000); log(`Spotify's request limit is reached. Waiting ${n} seconds.`); } pushStatus(s); }
const note = (s, m) => { if (s.note !== m) { s.note = m; pushStatus(s); } };
// Asks only while someone has the page open: every EVERY ms, right as the song ends, and quickly for a moment after a button press.
function poll(s, ms = 0) { clearTimeout(s.timer); s.timer = 0; if (s.spotify && s.clients.size) s.timer = setTimeout(() => ask(s), Math.max(ms, held(s) - Date.now())); }
async function ask(s) {
  const mine = s.spotify; let next = EVERY; if (held(s) > Date.now()) { pushStatus(s); return poll(s); } // someone else on this client ID reached the limit
  try {
    const r = await spotify(s, 'GET', '/me/player?additional_types=track,episode'); if (s.spotify !== mine) return;
    if (r.status !== 429 && limits.delete(clientOf(s))) pushStatus(s);
    if (r.status === 429) limited(s, r);
    else if (r.status === 403) { note(s, 'Spotify refused this account. Its owner needs to add you as a user of this app in the Spotify dashboard.'); next = 60000; }
    else if (r.status === 204) { note(s, ''); report(s, 'Spotify', null); }
    else if (r.ok) {
      const j = await r.json(), i = j.item; if (s.spotify !== mine) return; note(s, s.sticky > Date.now() ? s.note : ''); if (j.device?.id && !s.pages?.has(j.device.id)) s.back = j.device.id; // where to return the sound
      if (i) { const t = { id: i.id || i.uri, title: i.name, artist: (i.artists || []).map(a => a.name).join(', ') || i.show?.name || '', album: i.album?.name || i.show?.name || '', duration: i.duration_ms / 1000, position: (j.progress_ms || 0) / 1000, playing: !!j.is_playing, control: true, artUrl: (i.album?.images || i.images || [])[0]?.url };
        report(s, 'Spotify', t); queue(s).catch(() => {}); if (t.playing) next = Math.min(EVERY, Math.max(500, (t.duration - t.position) * 1000 + 300)); }
      else if (!j.is_playing) report(s, 'Spotify', null);
    } else next = 15000;
  } catch (e) { next = e.wait ? e.wait * 1000 : 15000; if (s.spotify) log('Spotify:', e.message); }
  if (s.spotify === mine) poll(s, Date.now() < s.quick ? Math.min(next, 1200) : next);
}
// The next song's cover. Asked for when the song changes, and now and then in case the queue was edited.
async function queue(s) {
  const mine = s.spotify, cur = s.src.Spotify; if (!cur || (s.qKey === cur.key && Date.now() < s.qAt)) return; s.qKey = cur.key; s.qAt = Date.now() + 20000;
  const r = await spotify(s, 'GET', '/me/player/queue'); if (r.status === 429) { limited(s, r); s.qAt = held(s) + 1000; return poll(s); } if (!r.ok) { s.qAt = Date.now() + 3e5; return; }
  const i = (await r.json()).queue?.[0], now = () => s.spotify === mine && s.src.Spotify?.key === cur.key ? s.src.Spotify : null, put = n => { const t = now(); if (!t) return; t.next = n; if (s.active === 'Spotify') all(s, 'track', shown(s)); };
  if (!i) { if (now()?.next !== null) put(null); return; }
  const n = { key: i.id || i.uri, title: i.name, artist: (i.artists || []).map(a => a.name).join(', ') || i.show?.name || '', album: i.album?.name || i.show?.name || '', art: '' }; if (now()?.next?.key === n.key) return;
  const a = await findArt({ ...n, artUrl: (i.album?.images || i.images || [])[0]?.url }).catch(() => null); if (a) { const k = rand(8); s.arts.set(k, a); n.art = 'art/' + k; } put(n);
}
// Players inside pages are remembered so the sound is never "given back" to one of them.
const pageId = (s, id) => { if (!/^[\w-]{10,80}$/.test(id || '')) return; s.pages ??= new Set(); if (s.pages.size > 50) s.pages.clear(); s.pages.add(id); if (s.back === id) s.back = ''; };
async function command(s, what, to) {
  if (held(s) > Date.now() && s.spotify) return pushStatus(s); // asking again now would only make the wait longer
  if (what === 'here') { // move Spotify's sound to the player inside this page
    if (!s.spotify?.here || !/^[\w-]{10,80}$/.test(to || '')) return; pageId(s, to); const r = await spotify(s, 'PUT', '/me/player', true, { device_ids: [to], play: true }); if (r.status === 429) return limited(s, r); s.quick = Date.now() + 5000;
    if (!r.ok) { s.sticky = Date.now() + 15000; note(s, r.status === 404 ? 'Spotify can’t see this page yet. Wait a few seconds, then try again.' : 'Spotify did not move the sound here.'); } return poll(s, 700); }
  if (what === 'away') { // give the sound back to the device that had it, or pause if that one is gone
    if (!s.spotify?.here) return; const play = !!s.src.Spotify?.playing; let r = s.back && await spotify(s, 'PUT', '/me/player', true, { device_ids: [s.back], play });
    if (!r || (!r.ok && r.status !== 429)) r = play ? await spotify(s, 'PUT', '/me/player/pause') : null; if (r?.status === 429) limited(s, r); s.quick = Date.now() + 5000; return poll(s, 700); }
  if (what === 'sync') { pageId(s, to); return poll(s, 300); }
  const t = s.src[s.active]; if (!t?.control || !s.spotify) return;
  const c = { toggle: ['PUT', t.playing ? '/me/player/pause' : '/me/player/play'], next: ['POST', '/me/player/next'], prev: ['POST', '/me/player/previous'], seek: ['PUT', '/me/player/seek?position_ms=' + Math.round(Math.max(0, Math.min(86400, Number(to) || 0)) * 1000)] }[what]; if (!c) return;
  const r = await spotify(s, ...c); if (r.status === 429) { limited(s, r); return poll(s); } s.quick = Date.now() + 4000; if (!r.ok) { s.sticky = Date.now() + 15000; const why = (await r.json().catch(() => ({})))?.error?.reason;
    note(s, why === 'PREMIUM_REQUIRED' ? 'Spotify only lets Premium accounts be controlled from here.' : r.status === 404 ? 'Spotify has no active player. Press play in Spotify first.' : 'Spotify did not accept that.'); }
  poll(s, 400);
}

/* ---- reports from Web Scrobbler, or from server.js --send ---- */
const text = v => typeof v === 'string' ? v.slice(0, 300) : '', num = v => Number.isFinite(+v) && +v > 0 ? Math.min(+v, 86400) : 0;
function heard(s, d) {
  const ev = d?.eventName, song = d?.data?.song, P = song?.parsed || {}, C = song?.processed || {}; if (!['nowplaying', 'paused', 'resumedplaying'].includes(ev)) return;
  const label = text(song?.connector?.label).slice(0, 40), name = label === 'Tidal' ? 'TIDAL' : label || 'Browser'; if (name === 'Spotify' && s.spotify) return; // the sign-in is better
  if (!s.src[name] && Object.keys(s.src).length > 8) return;
  const t = { id: text(P.uniqueID), title: text(C.track) || text(P.track), artist: text(C.artist) || text(P.artist), album: text(C.album) || text(P.album), duration: num(P.duration) || num(C.duration), position: num(P.currentTime), playing: ev !== 'paused', artUrl: text(P.trackArt) || text(song?.metadata?.trackArtUrl) }; if (!t.title) return;
  const old = s.src[name]; if (ev !== 'nowplaying' && !d.data.exact && old?.title === t.title && old.artist === t.artist) t.position = at(old); // the extension repeats the time the song was first seen
  report(s, name, t);
}

/* ---- web server ----------------------------------------------------------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg' }, FILES = new Set(['index.html', 'style.css', 'app.js', 'renderer.js', 'shaders.js', 'gear.js', 'sources.js', 'preview.jpg']), lyr = new Map();
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline' https://sdk.scdn.co; frame-src https://sdk.scdn.co; img-src 'self' data: blob:; media-src blob:; frame-ancestors 'none'; base-uri 'none'" };
const cookie = (q, k) => (q.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(k + '='))?.slice(k.length + 1) || '';
const CLIENT_COOKIE = (SECURE ? '__Host-' : '') + 'runout-client', ownClient = q => (cookie(q, CLIENT_COOKIE).match(/^[0-9a-f]{32}$/i) || [''])[0];
const setCookie = (id, age = KEEP / 1000) => `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${SECURE ? '; Secure' : ''}`;
async function body(q, max) { let n = 0; const L = []; for await (const c of q) { n += c.length; if (n > max) throw Object.assign(new Error('too long'), { code: 413 }); L.push(c); } return JSON.parse(Buffer.concat(L).toString('utf8')); }

http.createServer(async (q, r) => {
  const json = (o, c = 200, h = {}) => { r.writeHead(c, { ...SAFE, 'content-type': 'application/json', 'cache-control': 'no-store', ...h }); r.end(JSON.stringify(o)); }, go = (to, h = {}) => { r.writeHead(302, { ...SAFE, location: to, 'cache-control': 'no-store', ...h }); r.end(); };
  try {
    const u = new URL(q.url, 'http://x'), p = u.pathname.slice(1) || 'index.html', id = cookie(q, COOKIE); let s = sessions.get(id); const own = ownClient(q);
    if (p.startsWith('hook/')) { // no cookie here: the long random address is the key
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }; if (q.method === 'OPTIONS') { r.writeHead(204, cors); return r.end(); }
      const h = hooks.get(p.slice(5)); if (!h || q.method !== 'POST') return json({}, 404, cors); heard(h, await body(q, 3e5)); return json({ ok: true }, 200, cors); }
    if (p === 'healthz') return json({ ok: true });

    if (q.method === 'POST') {
      if (q.headers.origin !== PUBLIC || !/^application\/json/.test(q.headers['content-type'] || '')) return json({ error: `Open this page at ${PUBLIC}` }, 403);
      const d = await body(q, 4000), start = () => { if (sessions.size >= MAX_SESSIONS) throw Object.assign(new Error('full'), { code: 503 }); return makeSession(rand(32)); };
      if (p === 'connect/hook') { if (!s) { s = start(); save(); } return json(status(s, own), 200, { 'set-cookie': setCookie(s.id) }); }
      if (p === 'client') { // each browser may bring its own Spotify app; only its public ID is needed
        const v = String(d.id || '').trim(); if (v && !isId(v)) return json({ error: 'A client ID is 32 letters and numbers. Copy it from your app’s page on Spotify.' }, 400);
        keepId(v); if (s) for (const c of s.clients) c.own = v; return json(status(s, v), 200, { 'set-cookie': `${CLIENT_COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${v ? 34560000 : 0}${SECURE ? '; Secure' : ''}` }); }
      if (p === 'connect/spotify') {
        const client = own || localId || CLIENT_ID; if (!client) return json({ error: 'Add your Spotify client ID first.' }, 400); if (pending.size > 5000) return json({ error: 'busy' }, 503);
        const state = rand(24), verifier = rand(64), browser = rand(24); pending.set(state, { verifier, browser, client, until: Date.now() + 6e5 });
        return json({ go: ACCOUNTS + '/authorize?' + new URLSearchParams({ client_id: client, response_type: 'code', redirect_uri: REDIRECT, state, scope: 'user-read-playback-state user-read-currently-playing user-modify-playback-state' + (d.here ? ' streaming user-read-email user-read-private' : ''), code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }) }, 200, { 'set-cookie': `runout-auth=${browser}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${SECURE ? '; Secure' : ''}` }); }
      if (!s) return json({ error: 'not connected' }, 401);
      if (p === 'disconnect') { if (d.what === 'spotify') forget(s); else if (d.what === 'all') { dropSession(s); save(); return json({ ok: true }, 200, { 'set-cookie': setCookie('', 0) }); } return json(status(s, own)); }
      if (p === 'player') { if (!s.spotify?.here) return json({ error: 'not allowed' }, 403); return json({ token: await token(s) }); } // Spotify's in-page player needs a short-lived token
      if (p === 'command') { await command(s, d.do, d.to); return json({ ok: true }); }
      return json({}, 404);
    }
    if (q.method !== 'GET' && q.method !== 'HEAD') return json({}, 405);

    if (p === 'auth/spotify/callback') {
      const w = pending.get(u.searchParams.get('state') || ''), code = u.searchParams.get('code'); pending.delete(u.searchParams.get('state'));
      // The state must have been made by this same browser, or someone could sign a visitor in to the wrong account.
      if (!w || Date.now() > w.until || cookie(q, 'runout-auth') !== w.browser) return go('/#spotify-expired'); if (!code) return go('/#spotify-declined');
      const a = await fetch(ACCOUNTS + '/api/token', form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: w.client, code_verifier: w.verifier })), j = await a.json().catch(() => ({}));
      if (!a.ok || !j.refresh_token) { log('Spotify sign-in failed:', a.status, j.error || ''); return go('/#spotify-failed'); }
      if (!s) { if (sessions.size >= MAX_SESSIONS) return go('/#spotify-failed'); s = makeSession(rand(32)); } s.note = ''; keepTokens(s, j, true, w.client); s.qKey = ''; poll(s); return go('/#spotify-connected', { 'set-cookie': setCookie(s.id) }); }
    // Browsers keep localhost and 127.0.0.1 apart, and Spotify only accepts one of them, so there is a single address.
    if (p === 'index.html' && /^localhost(:|$)/.test(q.headers.host || '') && q.headers.host !== new URL(PUBLIC).host && LOOP) return go(PUBLIC + '/' + u.search);
    if (p === 'hello') { if (own && !localId) keepId(own); if (s && Date.now() - s.seen > DAY) { s.seen = Date.now(); save(); } return json(status(s, own), 200, s ? { 'set-cookie': setCookie(s.id) } : {}); }
    if (p === 'events') { if (!s) return json({ error: 'not connected' }, 401); if (s.clients.size >= 12) return json({ error: 'too many screens' }, 429);
      r.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); r.own = own; s.clients.add(r); r.on('close', () => { s.clients.delete(r); if (!s.clients.size) { clearTimeout(s.timer); s.timer = 0; } });
      send(r, 'status', status(s, own)); send(r, 'track', shown(s)); if (!s.timer) poll(s); return; }
    if (p.startsWith('art/')) { const a = s?.arts.get(p.slice(4)); if (!a) return json({}, 404); r.writeHead(200, { ...SAFE, 'content-type': a.type, 'cache-control': 'private, max-age=3600' }); return r.end(a.buf); }
    if (p === 'lyrics') { if (!s) return json({ error: 'not connected' }, 401); const g = k => (u.searchParams.get(k) || '').slice(0, 200), a = new URLSearchParams({ track_name: g('title'), artist_name: g('artist'), album_name: g('album'), duration: g('duration') }), k = String(a);
      if (!lyr.has(k)) { const x = await fetch('https://lrclib.net/api/get?' + k, { signal: AbortSignal.timeout(9000) }).catch(() => null); if (!x || (!x.ok && x.status !== 404)) return json({ error: 'unreachable' }, 502); if (lyr.size > 200) lyr.clear(); lyr.set(k, x.ok ? (await x.json()).syncedLyrics || '' : ''); } return json({ synced: lyr.get(k) }); }
    if (!FILES.has(p)) return json({}, 404); const f = fs.readFileSync(path.join(WEB, p)); // link previews want to know a picture's size up front
    r.writeHead(200, { ...SAFE, 'content-type': TYPES[path.extname(p)], 'content-length': f.length, 'cache-control': p.endsWith('.jpg') ? 'public, max-age=86400' : 'no-cache' }); r.end(q.method === 'HEAD' ? '' : f);
  } catch (e) { if (!r.headersSent) json({ error: 'failed' }, e.code >= 400 ? e.code : e instanceof SyntaxError ? 400 : 502, e.code === 413 ? { connection: 'close' } : {}); else r.end(); }
}).on('error', e => { log(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy.` : e.message); process.exit(1); })
  .listen(PORT, HOST, () => { log(`Open ${PUBLIC}`); log(`Spotify redirect address: ${REDIRECT}`); if (!CLIENT_ID) log('No SPOTIFY_CLIENT_ID set, so each visitor adds their own in Settings > Music.'); if (!SECURE && !/^http:\/\/(127\.0\.0\.1|\[::1\])(:|$)/.test(PUBLIC)) log('PUBLIC_URL must start with https:// for Spotify sign-in to work.'); });
setInterval(() => { for (const s of sessions.values()) for (const c of s.clients) c.write(': \n\n'); }, 20000).unref();
for (const x of ['SIGINT', 'SIGTERM']) process.on(x, () => { save(); process.exit(0); });
