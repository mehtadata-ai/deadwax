// node --test test/host.test.js
'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { srv, st } = require('./fake-spotify.js')(), PORT = +process.env.TEST_PORT || 4871, U = `http://127.0.0.1:${PORT}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deadwax-')); let child, jar = {};
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (f, ms = 6000) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out: ' + f); await wait(40); } };
const start = async (more = {}) => { child = spawn(process.execPath, [path.join(__dirname, '../host.js')], { env: { ...process.env, PORT, HOST: '127.0.0.1', PUBLIC_URL: U, SPOTIFY_CLIENT_ID: 'test', DATA_DIR: dir, SPOTIFY_EVERY: 3, SPOTIFY_ACCOUNTS_URL: `http://127.0.0.1:${srv.address().port}`, SPOTIFY_API_URL: `http://127.0.0.1:${srv.address().port}/v1`, ...more }, stdio: 'inherit' }); for (let i = 0; i < 60; i++) { try { await fetch(U + '/healthz'); return; } catch { await wait(50); } } };
const stop = () => new Promise(r => { child.once('exit', r); child.kill(); });
const req = async (p, o = {}, j = jar) => { const r = await fetch(U + p, { redirect: 'manual', ...o, headers: { cookie: Object.entries(j).map(e => e.join('=')).join('; '), ...o.headers } }); for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); j[k] = v; } return r; };
const post = (p, b = {}, j = jar, origin = U) => req(p, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(b) }, j);
const listen = async (j = jar) => { const ac = new AbortController(), r = await req('/events', { signal: ac.signal }, j), got = { track: null, status: null, close: () => ac.abort() }; (async () => { let b = ''; const d = new TextDecoder(); try { for await (const c of r.body) { b += d.decode(c, { stream: true }); let i; while ((i = b.indexOf('\n\n')) >= 0) { const m = b.slice(0, i).match(/^event: (\w+)\ndata: (.*)$/s); if (m) got[m[1]] = JSON.parse(m[2]); b = b.slice(i + 2); } } } catch {} })(); return got; };
const signIn = async (j = jar) => { const { go } = await (await post('/connect/spotify', {}, j)).json(), a = await fetch(go, { redirect: 'manual' }); return a.headers.get('location').slice(U.length); };
const web = (eventName, app, track, extra = {}, data = {}) => ({ eventName, time: Date.now(), data: { ...data, song: { connector: { label: app }, parsed: { track, artist: 'Someone', album: 'LP', duration: 180, currentTime: 10, ...extra }, processed: {}, metadata: {} } } });
before(async () => { await new Promise(r => srv.listen(0, '127.0.0.1', r)); await start(); }); after(async () => { await stop(); srv.close(); srv.closeAllConnections(); fs.rmSync(dir, { recursive: true }); });

test('a new visitor gets no cookie and no session', async () => { const j = {}, r = await req('/hello', {}, j), b = await r.json(); assert.equal(b.hosted, true); assert.equal(b.hook, ''); assert.deepEqual(j, {}); assert.equal((await req('/events', {}, j)).status, 401); });
test('sign-in is refused in a different browser', async () => { const back = await signIn({}), r = await req(back, {}, {}); assert.equal(r.headers.get('location'), '/#spotify-expired'); });
test('posts from other sites are refused', async () => { assert.equal((await post('/connect/hook', {}, {}, 'https://evil.example')).status, 403); });
test('Spotify: sign in, follow, control', async () => {
  const r = await req(await signIn()); assert.equal(r.headers.get('location'), '/#spotify-connected'); const e = await listen();
  await until(() => e.track?.title === 'First Song'); assert.equal(e.track.artist, 'Fake Band'); assert.ok(e.track.control && e.track.playing);
  await post('/command', { do: 'toggle' }); await until(() => e.track.playing === false); await post('/command', { do: 'toggle' }); await until(() => e.track.playing);
  await post('/command', { do: 'next' }); await until(() => e.track.title === 'Second Song'); await post('/command', { do: 'seek', to: 90 }); await until(() => Math.abs(e.track.position - 90) < 4); assert.ok(st.log.includes('PUT /v1/me/player/seek?position_ms=90000'));
  st.premium = false; await post('/command', { do: 'toggle' }); await until(() => /Premium/.test(e.status.note)); st.premium = true; e.close(); });
test('the next song in the queue is sent along', async () => { st.i = 0; const e = await listen(); await until(() => e.track?.next?.title === 'Second Song'); await post('/command', { do: 'next' }); await until(() => e.track.title === 'Second Song' && e.track.next === null); e.close(); });
test('playing in the page is off until its permission is given', async () => {
  assert.equal((await post('/player')).status, 403); await post('/command', { do: 'here', to: 'device-1234567' }); assert.equal(st.here, '');
  const j = {}, { go } = await (await post('/connect/spotify', { here: true }, j)).json(); assert.match(new URL(go).searchParams.get('scope'), /streaming/); const a = await fetch(go, { redirect: 'manual' }); await req(a.headers.get('location').slice(U.length), {}, j);
  assert.equal((await (await req('/hello', {}, j)).json()).spotify.here, true); assert.equal((await (await post('/player', {}, j)).json()).token, st.access); assert.equal((await post('/player', {}, j, 'https://evil.example')).status, 403);
  await post('/command', { do: 'here', to: 'device-1234567' }, j); assert.equal(st.here, 'device-1234567'); await post('/disconnect', { what: 'all' }, j); await req(await signIn()); });
test('the page can become the speaker and hand the sound back', async () => {
  const j = {}, me = 'page-player-01', { go } = await (await post('/connect/spotify', { here: true }, j)).json(), a = await fetch(go, { redirect: 'manual' }); st.device = 'kitchen-speaker'; st.playing = true; await req(a.headers.get('location').slice(U.length), {}, j);
  const e = await listen(j); await until(() => e.track?.playing); await post('/command', { do: 'here', to: me }, j); assert.equal(st.device, me); const n = st.polls; await until(() => st.polls > n);
  await post('/command', { do: 'away' }, j); assert.equal(st.device, 'kitchen-speaker'); assert.equal(st.playing, true);
  await post('/command', { do: 'here', to: me }, j); st.gone = true; await post('/command', { do: 'away' }, j); assert.equal(st.device, me); assert.equal(st.playing, false); // that speaker is off now, so it pauses
  st.gone = false; st.playing = true; e.close(); await post('/disconnect', { what: 'all' }, j); await req(await signIn()); });
test('a browser can bring its own client ID', async () => {
  const j = {}, id = 'ab'.repeat(16); assert.equal((await post('/client', { id: 'nope; Path=/' }, j)).status, 400); assert.equal((await (await post('/client', { id }, j)).json()).spotify.own, id);
  await req(await signIn(j), {}, j); assert.equal(st.client, id); await post('/client', { id: '' }, j); st.access = 'gone'; const e = await listen(j); await until(() => e.track?.title); assert.equal(st.client, id); e.close();
  await post('/disconnect', { what: 'all' }, j); await req(await signIn()); assert.equal(st.client, 'test'); });
test('Spotify is asked now and then, and more often right after a button', async () => {
  st.i = 0; st.pos = 30000; const e = await listen(); await until(() => e.track?.title === 'First Song'); await wait(5000); let n = st.polls; await wait(3300); assert.ok(st.polls - n <= 2, 'quiet: ' + (st.polls - n));
  n = st.polls; await post('/command', { do: 'seek', to: 40 }); await wait(3300); assert.ok(st.polls - n >= 3, 'after a button: ' + (st.polls - n)); e.close(); });
test('Spotify’s request limit is reported, respected and cleared', async () => {
  const e = await listen(); await until(() => e.track?.title); st.status = 429; st.retry = 6; await post('/command', { do: 'sync' }); await until(() => e.status.limited > 0); assert.ok(e.status.limited <= 6);
  const n = st.polls, l = st.log.length; await post('/command', { do: 'next' }); await post('/command', { do: 'sync' }); await wait(1500); assert.equal(st.polls, n); assert.equal(st.log.length, l, 'buttons wait too');
  st.status = 200; await until(() => e.status.limited === 0, 9000); assert.ok(st.polls > n); st.i = 1; e.close(); });
test('nothing is asked of Spotify while no page is open', async () => { await wait(300); const n = st.polls; await wait(3600); assert.equal(st.polls, n); });
test('an expired access token is refreshed, and a restart keeps the sign-in', async () => {
  st.access = 'gone'; let e = await listen(); await until(() => e.track?.title); e.close(); assert.equal(fs.statSync(path.join(dir, 'sessions.json')).mode & 0o777, 0o600);
  await stop(); await start(); e = await listen(); await until(() => e.track?.title === 'Second Song'); e.close(); });
test('Apple Music and TIDAL arrive at the private address', async () => {
  const j = {}, { hook } = await (await post('/connect/hook', {}, j)).json(), h = hook.slice(U.length), say = b => fetch(U + h, { method: 'POST', body: JSON.stringify(b) }), e = await listen(j);
  assert.equal((await say(web('nowplaying', 'Tidal', 'Chanson'))).status, 200); await until(() => e.track?.title === 'Chanson'); assert.equal(e.track.app, 'TIDAL'); assert.equal(e.track.control, false); assert.deepEqual(e.status.heard, ['TIDAL']);
  await wait(1200); await say(web('paused', 'Tidal', 'Chanson')); await until(() => e.track.playing === false); assert.ok(e.track.position > 11, 'pausing keeps the running time'); await say(web('resumedplaying', 'Tidal', 'Chanson')); await until(() => e.track.playing);
  await say(web('nowplaying', 'Apple Music', 'Tune')); await until(() => e.track.app === 'Apple Music'); await say(web('paused', 'Apple Music', 'Tune')); await until(() => e.track.app === 'TIDAL');
  await say(web('paused', 'Tidal', 'Chanson', { currentTime: 99 }, { exact: true })); await until(() => Math.abs(e.track.position - 99) < 1);
  const other = await listen(); await wait(200); assert.notEqual(other.track?.app, 'TIDAL', 'visitors never see each other'); other.close(); e.close(); });
test('bad reports are turned away', async () => { assert.equal((await fetch(U + '/hook/wrong', { method: 'POST', body: '{}' })).status, 404); const { hook } = await (await req('/hello')).json(); assert.equal((await fetch(hook, { method: 'POST', body: 'x' })).status, 400); assert.equal((await fetch(hook, { method: 'POST', body: '"' + 'x'.repeat(4e5) + '"' })).status, 413); assert.equal((await fetch(hook, { method: 'POST', body: 'null' })).status, 200); });
test('only page files are served', async () => { for (const p of ['/host.js', '/.env', '/data/sessions.json', '/..%2fhost.js']) assert.equal((await req(p)).status, 404); });
test('a revoked sign-in asks to connect again, and disconnect clears everything', async () => { st.access = 'x'; st.refresh = 'y'; const e = await listen(); await until(() => /connect again/.test(e.status?.note)); assert.equal(e.status.spotify.on, false); e.close(); const { hook } = await (await req('/hello')).json(); await post('/disconnect', { what: 'all' }); assert.equal((await fetch(hook, { method: 'POST', body: '{}' })).status, 404); });
test('on one computer, a client ID is entered once for every browser', async () => {
  const id = 'cd'.repeat(16), none = { SPOTIFY_CLIENT_ID: '' }, hello = async j => (await (await req('/hello', {}, j)).json()).spotify, a = {}; await stop(); await start(none);
  assert.equal((await hello({})).ready, false); await post('/client', { id }, a); assert.equal((await hello({})).own, id, 'another browser');
  await stop(); await start(none); assert.equal((await hello({})).own, id, 'after a restart'); const b = {}; await req(await signIn(b), {}, b); assert.equal(st.client, id);
  await stop(); fs.rmSync(path.join(dir, 'client-id')); await start(none); assert.equal((await hello({})).own, id, 'taken from an earlier sign-in');
  const r = await fetch(`http://localhost:${PORT}/?x=1`, { redirect: 'manual' }); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), U + '/?x=1');
  await post('/client', { id: '' }, a); assert.equal((await hello({})).ready, false, 'removed everywhere');
  await stop(); await start({ ...none, PUBLIC_URL: 'https://deck.example' }); await post('/client', { id }, {}, 'https://deck.example'); assert.equal((await hello({})).own, '', 'visitors to a public address keep their own');
  await stop(); await start(); });
