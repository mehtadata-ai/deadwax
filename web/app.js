import { Renderer, ROOMS, DECKS, SPEAKERS, VINYLS, VIEWS } from './renderer.js';
import { CrateSource, FileSource, HelperSource, palette, square, blankCover, label, wrap } from './sources.js';
const $ = i => document.getElementById(i), Q = new URLSearchParams(location.search), wallpaper = Q.has('wallpaper');
const DEFAULTS = { room: 'skylight', view: 'mid', deck: 'sl1200', speakers: 'ls50', vinyl: 'black', label: 'paper', artLight: true, title: 'corner', lyrics: 'off', crackle: .5, quality: 'balanced', smooth: false, v: 2 };
let S = { ...DEFAULTS }, track = null, at = 0, src = null, lines = null, shown = '', artKey = '', nextKey = '', helper = null;
try { const o = JSON.parse(localStorage.runout || '{}'); if (!o.deck) delete o.label; delete o.finish; if (!o.v) { if (!o.crackle) delete o.crackle; delete o.v; } Object.assign(S, o); } catch {} // settings saved before the real decks came: move to the printed label once. Those from before v 2 have the old default, no surface noise: give them the new one once

let R; try { R = new Renderer($('stage')); } catch (e) { $('fail').hidden = false; $('load').className = ''; $('failWhy').textContent = String(e.message).slice(0, 300); throw e; }
const still = matchMedia('(prefers-reduced-motion:reduce)'); const calm = () => { R.still = still.matches; R.wake(); }; still.onchange = calm;

/* render loop: sleeps completely when nothing on screen is moving */
const touch = new Map(); let raf = 0, prev = 0, ready = false;
const loop = now => { raf = 0; const moving = R.camAnim || R.armAnim || touch.size; if (now - prev < (S.smooth || moving ? 15 : 31)) { raf = requestAnimationFrame(loop); return; } prev = now; const more = R.frame(now); if (!ready && R.ready) { ready = true; $('stage').classList.add('ready'); } if (more) raf = requestAnimationFrame(loop); };
R.wake = () => { if (!raf) raf = requestAnimationFrame(loop); };
new ResizeObserver(() => R.wake()).observe($('stage'));

/* now playing */
// slip: how far the shown time was off when a small correction came in. It fades over a few seconds, so the arm glides and time never runs backwards.
let slip = 0; const pos = () => { if (!track) return 0; const s = (performance.now() - at)/1000; return Math.max(0, Math.min(track.position + (track.playing ? s : 0) + slip*Math.exp(-s/3), track.duration || 1e9)); };
const mmss = s => `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
function emit(t) {
  const fresh = !track || t.key !== track.key, k = t.key + (t.art ? 1 : 0), off = fresh ? 0 : pos() - t.position; slip = Math.abs(off) < 2.5 ? off : 0; track = t; at = performance.now();
  if (k !== artKey) { artKey = k; dress(); }
  if (t.next !== undefined && (t.next ? t.next.key + (t.next.art ? 1 : 0) : '') !== nextKey) { nextKey = t.next ? t.next.key + (t.next.art ? 1 : 0) : ''; R.setNext(t.next ? t.next.art ? square(t.next.art) : blankCover(t.next) : null); }
  if (fresh) { lines = null; shown = ''; loadLyrics(); }
  for (const b of ['play','prev','next','seek']) $(b).disabled = t.control === false; $('song').textContent = t.title; $('by').textContent = [t.artist, t.album].filter(Boolean).join(' · '); $('from').textContent = t.app || '';
  $('play').setAttribute('aria-label', t.playing ? 'Pause' : 'Play'); $('play').classList.toggle('on', t.playing); $('len').textContent = t.duration ? mmss(t.duration) : ''; $('seek').max = Math.max(1, Math.round(t.duration || 1));
  document.title = t.playing ? `${t.title} – Deadwax` : 'Deadwax'; R.setPlaying(t.playing); tick(); paint(); crackle();
}
let cover = null, pal = null;
function dress() { cover = track.art ? square(track.art) : blankCover(track); pal = palette(cover); R.setArt(cover, label(cover, track, pal, S.label), pal); }
function tick() { if (!track) return; const p = pos(); R.setProgress(track.duration ? p/track.duration : .3); if (document.activeElement !== $('seek') || !dragging) $('seek').value = p; $('cur').textContent = mmss(p); $('seek').style.setProperty('--p', (track.duration ? p/track.duration*100 : 0) + '%');
  if (lines) { let l = ''; for (const x of lines) { if (x.t <= p + .15) l = x.s; else break; } if (l !== shown) { shown = l; paint(); } } }
setInterval(tick, 200); let dragging = false;

/* lyrics come from the helper, which asks lrclib.net; only when switched on */
async function loadLyrics() { const t = track; lines = null; $('lyrNote').textContent = ''; if (!t || S.lyrics === 'off') return paint(); if (!helper) { $('lyrNote').textContent = 'Lyrics need the helper running.'; return; }
  try { const r = await (await fetch('lyrics?' + new URLSearchParams({ title: t.title, artist: t.artist, album: t.album || '', duration: Math.round(t.duration || 0) }))).json(); if (t.key !== track.key) return;
    lines = (r.synced || '').split('\n').flatMap(l => { const m = l.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/); return m ? [{ t: +m[1]*60 + +m[2], s: m[3] }] : []; }); if (!lines.length) { lines = null; $('lyrNote').textContent = 'No synced lyrics found for this song.'; } } catch { $('lyrNote').textContent = 'Could not reach the lyrics service.'; } paint(); }

/* words in the room: painted on the wall, or as subtitles */
let wallKey; const wc = Object.assign(document.createElement('canvas'), { width: 1800, height: 600 });
function paint() {
  const sub = S.lyrics === 'subtitles' && lines ? shown : ''; $('sub').textContent = sub; $('sub').hidden = !sub; document.body.dataset.title = S.title;
  const big = S.lyrics === 'wall' && lines ? shown : null, k = big !== null ? 'L' + big : S.title === 'wall' && track ? 'T' + track.title + track.artist : ''; if (k === wallKey) return; wallKey = k; if (!k || k === 'L') return R.setText(null);
  const x = wc.getContext('2d'); x.clearRect(0,0,1800,600); x.fillStyle = '#fff'; x.textAlign = 'center'; const text = big ?? track.title; let s = 230, n;
  const F = z => x.font = `800 ${z}px "Hanken Grotesk",system-ui,sans-serif`; const count = () => { let c = 1, l = ''; for (const w of text.split(/\s+/)) { if (l && x.measureText(l + ' ' + w).width > 1720) { c++; l = w; } else l = l ? l + ' ' + w : w; if (x.measureText(l).width > 1720) return 9; } return c; };
  for (F(s); s > 60 && ((n = count()) * s * 1.02 > (big !== null ? 540 : 440)); s -= 10, F(s)); n = count(); wrap(x, text, 900, s*.86 + (big !== null ? (560 - n*s)/2 : 20), 1720, s, 4);
  if (big === null) { x.font = '500 74px "Hanken Grotesk",system-ui,sans-serif'; x.fillText((track.artist || '').slice(0,44), 900, Math.min(570, n*s + 110)); } R.setText(wc);
}

/* surface noise, synthesised: soft hiss plus random pops */
let ac, gain; function crackle() { const v = S.crackle > 0 && track?.playing && !wallpaper ? S.crackle : 0; if (!v) { gain?.gain.setTargetAtTime(0, ac.currentTime, .15); return; }
  if (!ac) { ac = new AudioContext(); const n = ac.sampleRate*7, b = ac.createBuffer(2, n, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let l = 0; for (let i = 0; i < n; i++) { l += (Math.random()*2 - 1 - l)*.12; d[i] = l*.035; } for (let k = 0; k < 95; k++) { const o = Math.random()*(n - 300) | 0, a = Math.random()**3*.55, w = 8 + Math.random()*50; for (let i = 0; i < 260; i++) d[o+i] += a*Math.exp(-i/w)*(Math.random()*2 - 1); } }
    const s = ac.createBufferSource(); s.buffer = b; s.loop = true; gain = ac.createGain(); gain.gain.value = 0; s.connect(gain).connect(ac.destination); s.start(); } ac.resume(); gain.gain.setTargetAtTime(v, ac.currentTime, .3); }

for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { if (ac?.state === 'suspended') ac.resume(); }, true); // browsers hold sound back until the first click or key

/* settings */
const CHOICES = { room: ROOMS, view: VIEWS, deck: DECKS, speakers: SPEAKERS, vinyl: Object.fromEntries(Object.entries(VINYLS).map(([k, v]) => [k, { name: k === 'art' ? 'Match art' : v[0], c: v[1] }])), label: { art: { name: 'Cover art' }, paper: { name: 'Printed' } }, title: { corner: { name: 'Corner' }, wall: { name: 'On the wall' }, off: { name: 'Off' } }, lyrics: { off: { name: 'Off' }, subtitles: { name: 'Subtitles' }, wall: { name: 'On the wall' } }, quality: { light: { name: 'Light' }, balanced: { name: 'Balanced' }, high: { name: 'High' } } };
for (const [k, o] of Object.entries(CHOICES)) { const el = $('c-' + k), add = (to, tag, text) => to.appendChild(Object.assign(document.createElement(tag), { textContent: text })); el.setAttribute('role', 'radiogroup');
  for (const [v, d] of Object.entries(o)) { const l = add(el, 'label', ''), i = Object.assign(add(l, 'input', ''), { type: 'radio', name: k, value: v, id: `${k}-${v}` }), s = add(l, 'span', '');
    if (k === 'vinyl') add(s, 'i', '').style.background = `repeating-radial-gradient(circle,transparent 0 2px,rgba(0,0,0,.22) 2px 3px),radial-gradient(circle,#e9dfd0 0 6px,transparent 6.5px),${d.c || 'conic-gradient(#e4532f,#f2b632,#0c5b52,#1f3fbf,#c2357a,#e4532f)'}`;
    if (k === 'room') add(s, 'i', ''); if (d.brand) add(s, 'small', d.brand); if (d.brand || k === 'room') add(s, 'b', d.name); else s.append(d.name);
    i.onchange = () => change(v === 'wall' ? { [k]: v, view: 'wide' } : { [k]: v }); } }
/* sections of the settings sheet: arrow keys move between tabs, as in any tab list */
const tabs = [...$('tabs').children], tab = t => { for (const b of tabs) { const on = b === t; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; $(b.getAttribute('aria-controls')).hidden = !on; } $('pages').scrollTop = 0; };
for (const b of tabs) b.onclick = () => tab(b);
$('tabs').onkeydown = e => { const n = tabs.length, i = tabs.indexOf(e.target), to = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); e.stopPropagation(); tab(tabs[to]); tabs[to].focus(); };
for (const k of ['artLight','smooth']) $(k).onchange = e => change({ [k]: e.target.checked }); $('crackle').oninput = e => change({ crackle: +e.target.value });
const noise = () => { const v = +S.crackle || 0, t = v ? Math.round(v*100) + '%' : 'Off'; $('crackle').value = v; $('crackle').style.setProperty('--p', v*100 + '%'); $('crackle').setAttribute('aria-valuetext', t); $('crackleVal').textContent = t; };
// Says what is being drawn, from the click until the first sharp picture of it. New gear can hold the page up while the graphics
// card prepares, so the change itself waits until this has been painted.
const DRAWN = { room: v => `Loading ${ROOMS[v].name}`, deck: v => `Loading ${DECKS[v].name}`, speakers: v => `Loading ${SPEAKERS[v].name}`, view: v => `Moving to ${VIEWS[v].name.toLowerCase()} view`, vinyl: () => 'Changing the vinyl', label: () => 'Changing the label', quality: () => 'Redrawing', artLight: () => 'Changing the lights' };
let before = null; const loading = (text, el) => { document.querySelectorAll('.ch [data-busy]').forEach(e => delete e.dataset.busy); if (el) el.dataset.busy = ''; $('load').classList.toggle('on', !!text); if (text) $('loadT').textContent = text; };
R.onpicture = () => { if (!before) loading(''); };
function change(o) {
  const k = Object.keys(o).find(k => DRAWN[k] && o[k] !== S[k]), was = S; S = { ...S, ...o }; try { localStorage.runout = JSON.stringify(S); } catch {} helper?.save(S);
  if (!k) { if (!before) apply(was); return; } loading(DRAWN[k](S[k]), $(`${k}-${S[k]}`)?.parentElement); if (before) return; before = was;
  let ran = false; const go = () => { if (ran) return; ran = true; const w = before; before = null; apply(w); }; requestAnimationFrame(() => setTimeout(go, 20)); setTimeout(go, 250); // the second is for a hidden tab, where frames stop
}
function apply(was = {}) {
  for (const k in CHOICES) { if (!CHOICES[k][S[k]]) S[k] = DEFAULTS[k]; $(`${k}-${S[k]}`).checked = true; } for (const k of ['artLight','smooth']) $(k).checked = S[k]; noise();
  R.maxPx = { light: 7e5, balanced: 3e6, high: 5e6 }[S.quality]; R.maxOut = { light: 2e6, balanced: 8.3e6, high: 8.3e6 }[S.quality]; R.set({ room: S.room, deck: S.deck, speakers: S.speakers, vinyl: S.vinyl, artLight: S.artLight }); R.grain = 0; R.redraw(); if (was.view !== S.view) R.view(S.view, !was.view);
  if (was.label && was.label !== S.label && cover) R.setArt(cover, label(cover, track, pal, S.label), pal); if (was.lyrics !== S.lyrics) loadLyrics(); wallKey = null; paint(); crackle(); R.wake();
}

/* controls */
const act = f => () => src?.[f](); $('play').onclick = act('toggle'); $('next').onclick = act('next'); $('prev').onclick = act('prev');
$('seek').onpointerdown = () => dragging = true; $('seek').oninput = e => { dragging = true; $('cur').textContent = mmss(+e.target.value); }; $('seek').onchange = e => { dragging = false; track.position = +e.target.value; slip = 0; at = performance.now(); src?.seek(+e.target.value); tick(); };
const panel = v => { const p = $('panel'), open = v ?? p.hidden, inside = p.contains(document.activeElement); p.hidden = !open; document.body.classList.toggle('sheet', open); $('gear').setAttribute('aria-expanded', open); if (open) $('close').focus(); else if (v === false || inside) $('gear').focus(); }; $('gear').onclick = () => panel(); $('close').onclick = () => panel(false);
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()?.catch(() => {});
const use = s => { src?.stop?.(); src = s; }, sample = () => { helper = null; use(new CrateSource(emit)); $('status').textContent = hosted ? 'Showing sample records, with no music. Connect a service to follow your music.' : 'Showing sample records, with no music. To hear music, drop audio files on the page.'; };
const files = l => { const a = [...l].filter(f => f.type.startsWith('audio/') || /\.(mp3|m4a|flac|wav|ogg|aac|opus)$/i.test(f.name)); if (!a.length) { $('status').textContent = 'No audio files in that selection.'; return; } helper = null; artKey = ''; use(new FileSource(emit, a)); $('status').textContent = `Playing ${a.length} of your files. They stay on this computer.`; };
$('files').onchange = e => { files(e.target.files); e.target.value = ''; }; addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); }); addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); }); addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drop'); files(e.dataTransfer.files); });
$('useCrate').onclick = sample; $('useHelper').onclick = () => connect(true);

const st = $('stage'); let moved = 0, gap = 0;
st.onpointerdown = e => { st.setPointerCapture(e.pointerId); touch.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; gap = 0; };
st.onpointermove = e => { const p = touch.get(e.pointerId); if (!p) { st.style.cursor = R.hitsRecord(e.offsetX, e.offsetY) ? 'pointer' : 'grab'; return; } const dx = e.clientX - p[0], dy = e.clientY - p[1]; moved += Math.abs(dx) + Math.abs(dy); touch.set(e.pointerId, [e.clientX, e.clientY]); if (touch.size === 1 && moved > 4) R.orbit(dx*.004, dy*.004); else if (touch.size === 2) { const [a, b] = [...touch.values()], g = Math.hypot(a[0]-b[0], a[1]-b[1]); if (gap) R.zoom(gap/g); gap = g; } };
st.onpointerup = e => { if (moved < 5 && touch.size === 1 && R.hitsRecord(e.offsetX, e.offsetY)) src?.toggle(); touch.delete(e.pointerId); }; st.onpointercancel = e => touch.delete(e.pointerId); st.addEventListener('wheel', e => { e.preventDefault(); R.zoom(Math.exp(e.deltaY*.0012)); }, { passive: false }); st.ondblclick = e => { if (!R.hitsRecord(e.offsetX, e.offsetY)) R.view(S.view); };
addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey) return; const inField = /INPUT/.test(e.target.tagName), k = e.key.toLowerCase(); if (k === 'escape' && !$('panel').hidden) return panel(false); if (inField) return; if (k === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); src?.toggle(); } else if (k === 'arrowright') src?.next(); else if (k === 'arrowleft') src?.prev(); else if (k === 's') panel(); else if (k === 'f') $('full').click(); else if (k === 'v') { const v = Object.keys(VIEWS); change({ view: v[(v.indexOf(S.view) + 1) % v.length] }); } else if (+k >= 1 && +k <= 4) change({ room: Object.keys(ROOMS)[k - 1] }); });
let idle; const awake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => { if ($('panel').hidden && !document.activeElement?.closest?.('#bar :focus-visible')) document.body.classList.add('idle'); }, 3500); }; for (const e of ['pointermove','pointerdown','keydown']) addEventListener(e, awake); awake();

/* start: use the helper when this page is served by it, otherwise the sample crate */
async function connect(loud) { try { const r = await fetch('hello', { cache: 'no-store' }), j = await r.json(); if (j.app !== 'runout') throw 0; if (j.hosted) return host(j); let first = true; $('useHelper').hidden = $('lyr').hidden = false; // these need server.js, so they stay hidden without it
    const onSettings = s => { if (Q.has('solo')) return; const was = S; S = { ...S, ...s }; apply(first ? { ...was, view: was.view } : was); first = false; };
    const onStatus = s => { $('status').textContent = { live: 'Following ' + (track?.app || 'the player') + ' through the helper.', idle: 'Helper connected. Play something in Spotify or Apple Music.', lost: 'Lost the helper. Trying again.' }[s]; if (s === 'idle') { if (!track) emit({ key: 'idle', title: 'Nothing playing', artist: 'Start a song in your music app', album: '', duration: 0, position: 0, playing: false, app: '', next: null }); else if (track.playing) emit({ ...track, position: pos(), playing: false }); } };
    const h = new HelperSource(emit, onSettings, onStatus); use(h); helper = h; return true; } catch { if (loud) $('status').textContent = 'No helper here. Run “node server.js” and open the address it prints.'; return false; } }
/* hosted (host.js): each visitor connects their own services */
let hosted = null; const post = async (p, b = {}) => { const r = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'The server did not answer properly.'); return j; };
function host(j) {
  const first = !hosted; hosted = j; $('svc').hidden = false; $('spBtn').textContent = j.spotify.on ? 'Disconnect' : 'Connect'; $('spState').textContent = j.spotify.on ? 'Connected' : 'Not connected'; $('forget').hidden = !j.hook;
  $('spNote').textContent = j.note || ''; hold(j.limited); $('hookUrl').value = j.hook; $('redir').value = j.spotify.redirect; if (document.activeElement !== $('clientId')) $('clientId').value = j.spotify.own;
  $('idBtn').hidden = j.spotify.on || !j.spotify.ready; $('idBtn').textContent = j.spotify.own ? 'Change your client ID' : 'Use your own client ID'; if (first && j.spotify.local) $('idNote').textContent = 'Saved on this computer for every browser, so you do this once.'; if (j.spotify.on) idBox(false); hereSync(); $('heard').textContent = j.heard.length ? 'Hearing from ' + j.heard.join(' and ') + '.' : 'Nothing heard yet.';
  if (first) { const said = { '#spotify-expired': 'That sign-in took too long. Try again.', '#spotify-declined': 'Spotify was not connected.', '#spotify-failed': 'Spotify sign-in failed. Try again.' }[location.hash]; if (location.hash.startsWith('#spotify-')) history.replaceState(null, '', location.pathname + location.search); if (said) { $('spNote').textContent = said; tab($('t-music')); panel(true); } }
  if (!j.hook || helper) return !!j.hook; $('lyr').hidden = false;
  const onStatus = s => { $('status').textContent = { live: `Following ${track?.app || 'your music'}.`, idle: hosted.spotify.on ? 'Connected. Play something in Spotify.' : 'Waiting for music.', lost: 'Lost the connection. Trying again.' }[s]; if (s === 'idle') emit({ key: 'idle', title: 'Nothing playing', artist: 'Start a song in your music app', album: '', duration: 0, position: 0, playing: false, app: '', next: null, control: false }); };
  const h = new HelperSource(emit, () => {}, onStatus, host); h.save = () => {}; const toggle = h.toggle.bind(h); h.toggle = () => { if (web?.ready && !web.active && track && !track.playing && track.app === 'Spotify') playHere(); else { web?.player?.activateElement?.(); toggle(); } }; use(h); helper = h; loadLyrics(); return true;
}
// Spotify's request limit: say so on the picture too, since the buttons stop working until it passes
let holding; const hold = n => { clearTimeout(holding); $('hold').hidden = !n; if (!n) return; const d = new Date(Date.now() + n*1000), when = n < 90 ? 'in about a minute' : (n > 43200 ? 'on ' + d.toLocaleDateString([], { weekday: 'long' }) + ' ' : '') + 'at ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('hold').textContent = `Spotify’s request limit is used up. Song changes and buttons work again ${when}.`; holding = setTimeout(() => hold(0), n*1000 + 3000); };
document.addEventListener('visibilitychange', () => { if (!document.hidden && hosted?.spotify.on) post('command', { do: 'sync' }).catch(() => {}); }); // back on this tab: catch up at once
const tell = e => { $('spNote').textContent = e.message; };
const spGo = async () => { location.href = (await post('connect/spotify', { here: wantHere() })).go; }; $('spBtn').onclick = async () => { try { if (hosted.spotify.on) host(await post('disconnect', { what: 'spotify' })); else if (!hosted.spotify.ready) idBox($('idBox').hidden); else await spGo(); } catch (e) { tell(e); } };
for (const b of document.querySelectorAll('.setup')) b.onclick = async () => { const open = $('hookBox').hidden; if (open && !hosted.hook) try { host(await post('connect/hook')); } catch (e) { return tell(e); } $('hookBox').hidden = !open; document.querySelectorAll('.setup').forEach(x => x.setAttribute('aria-expanded', open)); };
for (const b of document.querySelectorAll('[data-copy]')) b.onclick = async () => { const f = $(b.dataset.copy); try { await navigator.clipboard.writeText(f.value); b.textContent = 'Copied'; } catch { f.select(); } setTimeout(() => b.textContent = 'Copy', 2000); };
const idBox = v => { $('idBox').hidden = !v; $('idBtn').setAttribute('aria-expanded', v); }; $('idBtn').onclick = () => idBox($('idBox').hidden);
$('idForm').onsubmit = async e => { e.preventDefault(); try { const j = await post('client', { id: $('clientId').value }); $('clientId').blur(); host(j); if (j.spotify.own) { $('idNote').textContent = 'Saved. Opening Spotify…'; await spGo(); } else $('idNote').textContent = j.spotify.shared ? 'Removed. This server’s own ID is used instead.' : 'Removed.'; } catch (e) { $('idNote').textContent = e.message; } };

/* Spotify inside this page, off unless switched on. The page becomes a speaker in Spotify; sound only moves here when asked.
   The button on the picture does it all: sign-in permission if needed, start the player, move the sound here, and give it back. */
let web = null; const wantHere = v => { if (v !== undefined) try { v ? localStorage.runoutHere = 1 : delete localStorage.runoutHere; } catch {} try { return !!localStorage.runoutHere; } catch { return false; } };
const sayHere = (m, btn = false) => { $('hereNote').textContent = m; $('hereBtn').hidden = !btn; $('hereBox').hidden = !m && !btn; if (web?.active) $('say').hidden = true; else if (web?.loud && m) say(m); spkSync(); };
let saying; const say = m => { clearTimeout(saying); $('say').textContent = m; $('say').hidden = false; saying = setTimeout(() => $('say').hidden = true, 7000); };
const spkSync = () => { const b = $('spk'), on = !!web?.active, busy = !!web?.go && !on; b.hidden = !hosted?.spotify.on; b.setAttribute('aria-pressed', on); b.setAttribute('aria-busy', busy); $('spkT').textContent = on ? 'Playing here' : busy ? 'Starting…' : 'Play here'; b.title = on ? 'Stop using this screen as a Spotify speaker' : 'Use this screen as a Spotify speaker'; };
async function speaker(on) {
  if (!on) { const had = web?.active; wantHere(false); if (had) await post('command', { do: 'away' }).catch(() => {}); hereSync(); if (had) say('Sound returned to your other device, or paused if it’s off.'); return; }
  wantHere(true); if (!hosted.spotify.here) { try { sessionStorage.runoutGo = 1; location.href = (await post('connect/spotify', { here: true })).go; } catch (x) { delete sessionStorage.runoutGo; wantHere(false); hereSync(); say(x.message); } return; } // needs one more permission from Spotify
  if (web?.failed) hereStop(); hereSync(); web.loud = true; web.player?.activateElement(); if (web.ready) playHere(); else { web.go = true; sayHere('Starting Spotify’s player…'); } }
function hereStop() { const w = web; web = null; w?.player?.disconnect(); sayHere(''); }
function hereSync() { const on = hosted.spotify.on; $('hereRow').hidden = !on; $('here').checked = on && wantHere() && hosted.spotify.here; if (!$('here').checked) { if (web) hereStop(); } else if (!web) hereStart(); spkSync(); }
const sdk = () => sdk.p ||= new Promise((ok, no) => { window.onSpotifyWebPlaybackSDKReady = ok; const el = document.createElement('script'); el.src = 'https://sdk.scdn.co/spotify-player.js'; el.onerror = () => { sdk.p = null; el.remove(); no(new Error('Spotify’s player didn’t load. An ad blocker may be stopping it.')); }; document.head.append(el); });
async function hereStart() {
  const w = web = { ready: false, active: false, id: '' }, bad = m => { w.failed = true; w.go = false; sayHere(m); }, mine = f => x => { if (web === w) f(x); }, idle = () => sayHere('Ready. Choose Play here, or pick Deadwax from the devices in Spotify.', true); try { if (sessionStorage.runoutGo) { delete sessionStorage.runoutGo; w.go = w.loud = true; } } catch {} sayHere('Starting Spotify’s player…');
  try { await sdk(); } catch (e) { if (web === w) bad(e.message); return; } if (web !== w) return;
  const p = w.player = new window.Spotify.Player({ name: 'Deadwax', volume: 1, getOAuthToken: cb => post('player').then(j => cb(j.token), () => { if (web === w) sayHere('Couldn’t get permission from Spotify. Reload to try again.'); }) });
  p.addListener('ready', mine(({ device_id }) => { w.id = device_id; w.ready = true; if (w.go) playHere(); else if (!w.active) idle(); })); p.addListener('not_ready', mine(() => { w.ready = w.active = false; sayHere('Spotify’s player lost its connection. Trying again.'); }));
  p.addListener('player_state_changed', mine(x => { const was = w.active, k = x ? x.track_window.current_track?.uri + x.paused : ''; w.active = !!x; if (x) w.go = false; if (x) sayHere('Playing through this page.'); else if (was && w.ready) idle(); if (k !== w.k) { w.k = k; post('command', { do: 'sync', to: w.id }).catch(() => {}); } }));
  p.addListener('autoplay_failed', mine(() => { w.go = false; w.loud = true; w.active = false; sayHere('Your browser blocked the sound. Press the speaker button to allow it.', true); })); p.addListener('initialization_error', mine(() => bad('This browser can’t play Spotify. Try Chrome, Edge, Firefox or Safari.')));
  p.addListener('authentication_error', mine(() => bad('Spotify didn’t accept the sign-in. Disconnect, then connect again.'))); p.addListener('account_error', mine(() => bad('Playing here needs Spotify Premium.'))); p.addListener('playback_error', mine(() => sayHere('Spotify couldn’t play this song here.', true)));
  if (!await p.connect() && web === w) { if ($('hereNote').textContent.startsWith('Starting')) bad('Spotify’s player didn’t start. Reload to try again.'); }
}
const playHere = () => { const w = web; w.player.activateElement(); w.go = true; spkSync(); post('command', { do: 'here', to: w.id }).catch(e => { w.go = false; sayHere(e.message, true); });
  setTimeout(() => { if (web !== w || !w.go) return; w.go = false; sayHere(hosted.note || 'Spotify has nothing to play. Start a song in Spotify, then try again.', true); }, 10000); }; // no reply from the player: say so
$('spk').onclick = () => speaker(!web?.active); $('hereBtn').onclick = playHere;
$('here').onchange = e => speaker(e.target.checked);
$('forget').onclick = async () => { try { await post('disconnect', { what: 'all' }); location.reload(); } catch (e) { tell(e); } };
if (wallpaper) document.body.classList.add('wall'); calm(); apply(); connect().then(ok => { if (!ok) sample(); });
window.deadwax = { R, change, get S() { return S; } };
