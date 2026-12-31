#!/usr/bin/env node
// Deadwax helper. Serves the turntable page and tells it what this computer is playing.
//   node server.js            only this computer can open it
//   node server.js --send=URL also report what plays to a hosted Deadwax (host.js), at your private address there
//   node server.js --share    other devices on your network or tailnet can open it too
// No packages needed. Node 18 or later.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), { spawn, execFile } = require('child_process');
const PORT = +process.env.PORT || 4747, SHARE = process.argv.includes('--share'), FAKE = process.argv.includes('--fake'), WEB = path.join(__dirname, 'web');
const DATA = path.join(os.homedir(), '.runout'), CONF = path.join(DATA, 'settings.json'); fs.mkdirSync(DATA, { recursive: true });
let settings = {}; try { settings = JSON.parse(fs.readFileSync(CONF, 'utf8')); } catch {}
let now = {}, sig = '', art = { key: '', buf: null, type: '' }; const clients = new Set();
const send = (c, ev, o) => c.write(`event: ${ev}\ndata: ${JSON.stringify(o)}\n\n`), all = (ev, o) => clients.forEach(c => send(c, ev, o));
const log = (...a) => console.log('[deadwax]', ...a), once = new Set(), warn = m => { if (!once.has(m)) { once.add(m); log(m); } };

/* ---- what is playing ------------------------------------------------------ */
// Each reader calls update({ app, title, artist, album, duration, position, playing, id, artUrl | artB64 }) about once a second.
async function update(t) {
  if (!t || !t.title) { if (sig !== 'none') { sig = 'none'; now = {}; all('track', {}); } return; }
  const key = [t.app, t.id || '', t.title, t.artist, t.album].join('|'), stamp = Date.now(), expect = now.playing ? now.position + (stamp - now.stamp)/1000 : now.position;
  const changed = key !== now.key, s = key + t.playing, jumped = Math.abs((t.position || 0) - (expect || 0)) > 2;
  now = { app: t.app, title: t.title, artist: t.artist || '', album: t.album || '', duration: +t.duration || 0, position: +t.position || 0, playing: !!t.playing, key, stamp, art: changed ? '' : now.art };
  if (s !== sig || jumped) { sig = s; push(); }
  if (changed || (!now.art && t.artB64)) { const a = await findArt(t).catch(() => null); if (a && now.key === key) { art = { key: Date.now().toString(36), ...a }; now.art = 'art/' + art.key; push(); } }
}
const live = () => now.title ? { ...now, position: now.position + (now.playing ? (Date.now() - now.stamp)/1000 : 0) } : {}, push = () => { all('track', live()); report(); };
// --send: tell a hosted Deadwax, in the same shape the Web Scrobbler extension uses
const SEND = (process.argv.find(a => a.startsWith('--send=')) || '').slice(7); let told = '';
function report() { if (!SEND || !now.title) return; const t = live(), k = [t.key, t.playing, Math.round(t.position)].join(); if (k === told) return; told = k;
  fetch(SEND, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(9000), body: JSON.stringify({ eventName: t.playing ? 'nowplaying' : 'paused', time: Date.now(), data: { exact: true, song: { connector: { label: t.app }, parsed: { track: t.title, artist: t.artist, album: t.album, duration: t.duration, currentTime: t.position } } } }) })
    .then(r => { if (!r.ok) warn(`The hosted Deadwax answered ${r.status}. Copy your address from its settings again.`); }, e => warn(`Could not reach the hosted Deadwax: ${e.message}`)); }
async function get(url, json) { const r = await fetch(url, { headers: { 'user-agent': 'Deadwax turntable (personal project)' }, signal: AbortSignal.timeout(9000) }); if (!r.ok) throw new Error(r.status); if (json) return r.json(); const buf = Buffer.from(await r.arrayBuffer()), type = r.headers.get('content-type') || ''; if (!/^image\/(jpeg|png|webp|gif)/.test(type)) throw new Error('not an image'); return { buf, type }; }
async function findArt(t) {
  if (t.artB64) { const buf = Buffer.from(t.artB64, 'base64'); return { buf, type: buf[0] === 0x89 ? 'image/png' : 'image/jpeg' }; }
  if (/^https:/.test(t.artUrl || '')) try { return await get(t.artUrl); } catch {}
  if (t.app === 'Apple Music' && process.platform === 'darwin') { const a = await musicArt(); if (a) return a; }
  // streamed songs often carry no artwork, so ask Apple's public search for the cover
  const want = s => (s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]|[^\p{L}\p{N}]/gu, ''), j = await get('https://itunes.apple.com/search?' + new URLSearchParams({ term: `${t.artist} ${t.title}`, entity: 'song', limit: '10' }), true);
  const L = (j.results || []).filter(r => want(r.artistName).includes(want(t.artist).slice(0,12)) || want(t.artist).includes(want(r.artistName))), hit = L.find(r => want(r.collectionName) === want(t.album)) || L[0];
  return hit ? get(hit.artworkUrl100.replace('100x100bb', '1000x1000bb')) : null;
}

/* macOS: one long-running script asks Spotify and Music through Apple Events. It never launches them. */
const JXA = `function run(){var last='';while(true){var out={};try{var c=[];
['Spotify','Music'].forEach(function(n){try{var a=Application(n);if(!a.running())return;var st=a.playerState();if(st!=='playing'&&st!=='paused')return;var t=a.currentTrack;var o={app:n==='Music'?'Apple Music':n,playing:st==='playing',title:t.name(),artist:t.artist(),album:t.album(),position:a.playerPosition(),duration:n==='Spotify'?t.duration()/1000:t.duration()};
if(n==='Spotify'){o.id=t.id();try{o.artUrl=t.artworkUrl()}catch(e){}}else{try{o.id=String(t.persistentID())}catch(e){}}c.push(o)}catch(e){var m=String(e);if(m.indexOf('-1743')>=0||/not authori[sz]ed/i.test(m))console.log('DENIED '+n)}});
var p=c.filter(function(o){return o.playing})[0]||c.filter(function(o){return o.app===last})[0]||c[0];if(p){last=p.app;out=p}}catch(e){}console.log('NOW '+JSON.stringify(out));delay(1)}}`;
function lines(child, stream, fn) { let b = ''; child[stream].setEncoding('utf8').on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { fn(b.slice(0, i).trim()); b = b.slice(i + 1); } }); }
let reader; function keep(cmd, args, stream, fn, env) { const go = () => { reader = spawn(cmd, args, { env: { ...process.env, ...env } }); lines(reader, stream, fn); reader.on('error', e => warn(`Could not start ${cmd}: ${e.message}`)); reader.on('close', () => setTimeout(go, 3000)); }; go(); setInterval(() => reader?.kill(), 36e5).unref(); }
const parse = l => { if (l.startsWith('NOW ')) try { update(JSON.parse(l.slice(4))); } catch {} else if (l.startsWith('DENIED')) warn(`macOS blocked access to ${l.slice(7)}. Allow it in System Settings > Privacy & Security > Automation, then restart.`); };
const run = (c, a, env) => new Promise(r => execFile(c, a, { timeout: 8000, maxBuffer: 3e7, env: { ...process.env, ...env } }, (e, o) => r(e ? null : o)));
async function musicArt() { const f = path.join(DATA, 'art.bin'); fs.rmSync(f, { force: true });
  await run('osascript', ['-e', 'on run argv', '-e', 'tell application "Music" to set d to raw data of artwork 1 of current track', '-e', 'set f to open for access (POSIX file (item 1 of argv)) with write permission', '-e', 'write d to f', '-e', 'close access f', '-e', 'end run', f]);
  try { const buf = fs.readFileSync(f); if (buf[0] === 0xff && buf[1] === 0xd8) return { buf, type: 'image/jpeg' }; if (buf[0] === 0x89) return { buf, type: 'image/png' }; } catch {} return null; }

/* Windows 10/11: the system media session, so any player that shows up in the volume flyout works. */
const PS_PRE = `$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Runtime.WindowsRuntime;
$g=([WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'})[0];
function Aw($o,$t){$k=$g.MakeGenericMethod($t).Invoke($null,@($o));[void]$k.Wait(5000);$k.Result}
$MT=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime];[void][Windows.Storage.Streams.DataReader,Windows.Storage.Streams,ContentType=WindowsRuntime];
$m=Aw ($MT::RequestAsync()) $MT;`;
const PS_LOOP = PS_PRE + `$last='';while($true){$o=@{};try{$s=@($m.GetSessions()|?{$_.GetPlaybackInfo().PlaybackStatus -eq 'Playing'})[0];if(!$s){$s=$m.GetCurrentSession()}
if($s){$p=Aw ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]);$l=$s.GetTimelineProperties();$play=$s.GetPlaybackInfo().PlaybackStatus -eq 'Playing';$pos=$l.Position.TotalSeconds;
if($play -and $l.LastUpdatedTime.Year -gt 2000){$pos+=([DateTimeOffset]::Now-$l.LastUpdatedTime).TotalSeconds}
$app=$s.SourceAppUserModelId -replace '\\.exe$','' -replace '^.*!','';if($app -match 'Spotify'){$app='Spotify'}elseif($app -match 'AppleMusic|^App$'){$app='Apple Music'}
$o=@{app=$app;title=$p.Title;artist=$p.Artist;album=$p.AlbumTitle;playing=$play;position=$pos;duration=$l.EndTime.TotalSeconds};$k=$p.Title+$p.Artist+$p.AlbumTitle
if($k -ne $last -and $p.Thumbnail){try{$r=Aw ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]);$d=New-Object Windows.Storage.Streams.DataReader($r.GetInputStreamAt(0));[void](Aw ($d.LoadAsync([uint32]$r.Size)) ([uint32]));$b=New-Object byte[] $r.Size;$d.ReadBytes($b);$o.artB64=[Convert]::ToBase64String($b);$last=$k}catch{}}}}catch{}
[Console]::WriteLine('NOW '+($o|ConvertTo-Json -Compress));Start-Sleep -Milliseconds 1000}`;
const ps = s => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(s, 'utf16le').toString('base64')];

/* Linux: playerctl */
async function pollLinux() { const o = await run('playerctl', ['metadata', '--format', '{{playerName}}\t{{status}}\t{{title}}\t{{artist}}\t{{album}}\t{{mpris:length}}\t{{position}}\t{{mpris:artUrl}}']); if (o) { const [a, s, title, artist, album, l, p, artUrl] = o.trim().split('\t'); update({ app: a, playing: s === 'Playing', title, artist, album, duration: l/1e6, position: p/1e6, artUrl }); } else update(null); setTimeout(pollLinux, 1000); }

const F = { app: 'Test player', title: 'Helper test', artist: 'Deadwax', album: 'Wiring', duration: 180, position: 20, playing: true, id: '1' };
if (FAKE) { setInterval(() => { if (F.playing) F.position++; update({ ...F }); }, 1000); }
else if (process.platform === 'darwin') keep('osascript', ['-l', 'JavaScript', '-e', JXA], 'stderr', parse);
else if (process.platform === 'win32') keep('powershell.exe', ps(PS_LOOP), 'stdout', parse);
else pollLinux();

async function command(what, to) {
  if (!['toggle', 'next', 'prev', 'seek'].includes(what)) return; to = Math.max(0, Math.min(86400, Number(to) || 0));
  if (FAKE) { if (what === 'toggle') F.playing = !F.playing; else if (what === 'seek') F.position = to; else F.id = String(+F.id + 1), F.title = 'Helper test ' + F.id, F.position = 0; return update({ ...F }); }
  if (process.platform === 'darwin') { const app = now.app === 'Apple Music' ? 'Music' : 'Spotify', c = { toggle: 'a.playpause()', next: 'a.nextTrack()', prev: 'a.previousTrack()', seek: `a.playerPosition=${to}` }[what]; await run('osascript', ['-l', 'JavaScript', '-e', `var a=Application('${app}');if(a.running()){${c}}`]); }
  else if (process.platform === 'win32') { const c = { toggle: 'TryTogglePlayPauseAsync()', next: 'TrySkipNextAsync()', prev: 'TrySkipPreviousAsync()', seek: `TryChangePlaybackPositionAsync(${Math.round(to*1e7)})` }[what]; await run('powershell.exe', ps(PS_PRE + `$s=@($m.GetSessions()|?{$_.GetPlaybackInfo().PlaybackStatus -eq 'Playing'})[0];if(!$s){$s=$m.GetCurrentSession()};if($s){[void](Aw ($s.${c}) ([bool]))}`)); }
  else await run('playerctl', what === 'seek' ? ['position', String(to)] : [{ toggle: 'play-pause', next: 'next', prev: 'previous' }[what]]);
}

/* ---- web server ----------------------------------------------------------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg' }, FILES = new Set(['index.html', 'style.css', 'app.js', 'renderer.js', 'shaders.js', 'gear.js', 'sources.js', 'preview.jpg']);
// Only accept names that point at this machine, so a random website cannot reach the helper through DNS tricks.
const okHost = h => { const n = (h || '').replace(/:\d+$/, '').toLowerCase(); return ['localhost', '127.0.0.1', '[::1]'].includes(n) || /\.ts\.net$/.test(n) || (SHARE && (/^[\d.]+$/.test(n) || /^\[[\da-f:]+\]$/.test(n) || /^[\w-]+(\.local)?$/.test(n))); };
const LIMITS = { room: 1, view: 1, deck: 1, speakers: 1, vinyl: 1, label: 1, title: 1, lyrics: 1, quality: 1, artLight: 1, smooth: 1, crackle: 1 }, lyr = new Map();
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x'), p = u.pathname.slice(1) || 'index.html', json = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json', 'cache-control': 'no-store' }); r.end(JSON.stringify(o)); };
  try {
    if (!okHost(q.headers.host)) return json({ error: 'unknown host' }, 403);
    if (q.method === 'POST') {
      const o = q.headers.origin; if ((o && new URL(o).host !== q.headers.host) || !/^application\/json/.test(q.headers['content-type'] || '')) return json({ error: 'refused' }, 403);
      let b = ''; for await (const c of q) { b += c; if (b.length > 4000) return json({ error: 'too long' }, 413); } const d = JSON.parse(b);
      if (p === 'command') { await command(d.do, d.to); return json({ ok: true }); }
      if (p === 'settings') { for (const k in LIMITS) if (['string', 'number', 'boolean'].includes(typeof d[k]) && String(d[k]).length < 24) settings[k] = d[k]; fs.writeFile(CONF, JSON.stringify(settings, null, 2), () => {}); all('settings', settings); return json({ ok: true }); }
      return json({}, 404); }
    if (p === 'hello') return json({ app: 'runout' }); if (p === 'settings') return json(settings);
    if (p === 'events') { r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); clients.add(r); q.on('close', () => clients.delete(r)); send(r, 'settings', settings); send(r, 'track', live()); return; }
    if (p.startsWith('art/')) { if (!art.buf || p.slice(4) !== art.key) return json({}, 404); r.writeHead(200, { 'content-type': art.type, 'cache-control': 'max-age=3600' }); return r.end(art.buf); }
    if (p === 'lyrics') { const g = k => (u.searchParams.get(k) || '').slice(0, 200), a = new URLSearchParams({ track_name: g('title'), artist_name: g('artist'), album_name: g('album'), duration: g('duration') }), k = String(a);
      if (!lyr.has(k)) { let s = ''; try { s = (await get('https://lrclib.net/api/get?' + k, true)).syncedLyrics || ''; } catch (e) { if (e.message !== '404') return json({ error: 'unreachable' }, 502); } if (lyr.size > 60) lyr.clear(); lyr.set(k, s); } return json({ synced: lyr.get(k) }); }
    if (!FILES.has(p)) return json({}, 404); const f = path.join(WEB, p); r.writeHead(200, { 'content-type': TYPES[path.extname(f)], 'cache-control': 'no-cache' }); r.end(fs.readFileSync(f));
  } catch (e) { if (!r.headersSent) json({ error: 'failed' }, 400); else r.end(); }
}).on('error', e => { log(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Deadwax may already be running at http://localhost:${PORT}` : e.message); process.exit(1); })
  .listen(PORT, SHARE ? '0.0.0.0' : '127.0.0.1', () => { log(`Open http://localhost:${PORT}`); if (SHARE) { for (const l of Object.values(os.networkInterfaces())) for (const a of l) if (a.family === 'IPv4' && !a.internal) log(`Other devices: http://${a.address}:${PORT}`); log('Anyone on those networks can see and control what you play.'); } });
setInterval(() => clients.forEach(c => c.write(': \n\n')), 20000).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { reader?.removeAllListeners('close'); reader?.kill(); process.exit(0); });
