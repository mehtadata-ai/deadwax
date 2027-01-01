// Where "now playing" comes from. Every source calls emit({title, artist, album, duration, position, playing, art, key, app}).
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

/* The sample crate: made-up records with covers drawn in code. */
const COVERS = [
  x => { x.fillStyle = '#e4532f'; x.fillRect(0,0,800,800); x.fillStyle = '#f5d7a1'; x.beginPath(); x.arc(400,430,235,0,7); x.fill(); x.fillStyle = '#143d4c'; x.fillRect(0,520,800,280); x.fillStyle = '#f5d7a1'; for (let i = 0; i < 7; i++) { const w = 400 - i*52; x.fillRect(400 - w/2, 548 + i*32, w, 11); } },
  x => { x.fillStyle = '#f1ead9'; x.fillRect(0,0,800,800); const c = ['#1f3fbf','#e8452c','#f2b632','#0f1a2b']; for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) { x.fillStyle = c[(r*3 + k*5 + (r*k)%3) % 4]; x.save(); x.translate(100 + k*200, 100 + r*200); x.rotate(((r + k*2) % 4)*Math.PI/2); x.beginPath(); x.moveTo(-100,-100); x.arc(-100,-100,200,0,Math.PI/2); x.fill(); x.restore(); } },
  x => { const g = x.createLinearGradient(0,0,0,800); g.addColorStop(0,'#2b1055'); g.addColorStop(.6,'#c2357a'); g.addColorStop(1,'#ff9a5a'); x.fillStyle = g; x.fillRect(0,0,800,800); x.lineWidth = 9; for (let i = 0; i < 17; i++) { x.strokeStyle = `rgba(255,236,214,${.16 + i*.05})`; x.beginPath(); for (let u = 0; u <= 800; u += 8) { const y = 250 + i*30 - Math.exp(-(((u - 400)/150)**2))*(150 - i*5)*Math.abs(Math.sin(u*.021 + i*.9)); u ? x.lineTo(u,y) : x.moveTo(u,y); } x.stroke(); } },
  x => { x.fillStyle = '#0c5b52'; x.fillRect(0,0,800,800); x.fillStyle = '#f3c9d4'; for (let i = 0; i < 12; i++) { x.save(); x.translate(400,400); x.rotate(i*Math.PI/6); x.beginPath(); x.ellipse(0,-205,62,150,0,0,7); x.fill(); x.restore(); } x.fillStyle = '#f0a81e'; x.beginPath(); x.arc(400,400,92,0,7); x.fill(); },
];
export const CRATE = [
  ['Ferry at Six', 'The Harbour Clerks', 'Low Water', 214], ['Quarter Turns', 'Tile Social', 'Patterns for Floors', 187],
  ['Aerial, Dusk', 'Maren Voss Trio', 'Night Antenna', 263], ['Pistil', 'Greenhouse Radio', 'Under Glass', 231],
].map(([title, artist, album, duration], i) => ({ title, artist, album, duration, key: 'crate' + i, draw: COVERS[i] }));

export class CrateSource {
  constructor(emit) { this.emit = emit; this.i = 0; this.pos = 41; this.playing = true; this.at = performance.now(); this.t = setInterval(() => { if (this.now() >= CRATE[this.i].duration) this.next(); }, 1000); this.send(); }
  now() { return this.pos + (this.playing ? (performance.now() - this.at)/1000 : 0); }
  send() { const [r, next] = [this.i, (this.i + 1) % CRATE.length].map(i => { const r = CRATE[i]; if (!r.art) { r.art = canvas(800,800); r.draw(r.art.getContext('2d')); } return r; }); this.pos = this.now(); this.at = performance.now(); this.emit({ ...r, next, position: this.pos, playing: this.playing, app: 'Sample crate' }); }
  toggle() { this.pos = this.now(); this.at = performance.now(); this.playing = !this.playing; this.send(); }
  jump(d) { this.i = (this.i + d + CRATE.length) % CRATE.length; this.pos = 0; this.at = performance.now(); this.send(); }
  next() { this.jump(1); } prev() { this.now() > 4 ? this.seek(0) : this.jump(-1); }
  seek(s) { this.pos = s; this.at = performance.now(); this.send(); }
  stop() { clearInterval(this.t); }
}

/* Your own audio files. Reads ID3v2 tags (title, artist, album, cover) from MP3s; anything else falls back to the file name. */
async function readTags(file) {
  const out = { title: file.name.replace(/\.[^.]+$/, ''), artist: '', album: '' };
  try {
    const head = new Uint8Array(await file.slice(0,10).arrayBuffer()); if (String.fromCharCode(...head.slice(0,3)) !== 'ID3') return out;
    const ver = head[3], ss = (b, o) => (b[o] << 21) | (b[o+1] << 14) | (b[o+2] << 7) | b[o+3], size = ss(head, 6);
    const b = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer()), dv = new DataView(b.buffer); let o = 0;
    if (head[5] & 0x40) o = ver === 4 ? ss(b,0) : dv.getUint32(0) + 4;
    const enc = e => new TextDecoder(['latin1','utf-16','utf-16be','utf-8'][e] || 'utf-8'), hl = ver === 2 ? 6 : 10;
    while (o + hl < b.length && b[o]) {
      const id = String.fromCharCode(...b.slice(o, o + (ver === 2 ? 3 : 4))), n = ver === 2 ? (b[o+3] << 16) | (b[o+4] << 8) | b[o+5] : ver === 4 ? ss(b, o+4) : dv.getUint32(o+4), d = b.subarray(o + hl, o + hl + n); if (n <= 0 || o + hl + n > b.length) break;
      const k = { TIT2:'title', TT2:'title', TPE1:'artist', TP1:'artist', TALB:'album', TAL:'album' }[id];
      if (k) out[k] = enc(d[0]).decode(d.subarray(1)).replace(/\0+$/,'').replace(/\0/g,', ') || out[k];
      if ((id === 'APIC' || id === 'PIC') && !out.cover) { let p = 1, mime = 'image/jpeg'; if (id === 'PIC') p = 4; else { while (d[p]) p++; mime = new TextDecoder('latin1').decode(d.subarray(1,p)) || mime; p++; } p++;
        if (d[0] === 1 || d[0] === 2) { while (p + 1 < d.length && (d[p] || d[p+1])) p += 2; p += 2; } else { while (d[p]) p++; p++; } out.cover = new Blob([d.slice(p)], { type: mime.includes('/') ? mime : 'image/jpeg' }); }
      o += hl + n;
    }
  } catch {}
  return out;
}
export class FileSource {
  constructor(emit, files) { this.emit = emit; this.files = files; this.i = 0; this.a = new Audio(); for (const e of ['play','pause','seeked','durationchange']) this.a.addEventListener(e, () => this.send()); this.a.addEventListener('ended', () => this.next()); this.load(); }
  async load() { const f = this.files[this.i], id = this.i; URL.revokeObjectURL(this.a.src); this.a.src = URL.createObjectURL(f); this.a.play().catch(() => {}); const tags = await readTags(f); if (id !== this.i) return; if (tags.cover) try { tags.art = await createImageBitmap(tags.cover); } catch {} this.tags = tags; this.key = f.name + f.size; this.send();
    if (this.files.length < 2) return; const g = this.files[(id + 1) % this.files.length], n = await readTags(g); if (n.cover) try { n.art = await createImageBitmap(n.cover); } catch {} if (id !== this.i || !this.tags) return; tags.next = { ...n, key: g.name + g.size }; this.send(); }
  send() { if (this.tags) this.emit({ ...this.tags, key: this.key, duration: this.a.duration || 0, position: this.a.currentTime, playing: !this.a.paused, app: 'Your files' }); }
  toggle() { this.a.paused ? this.a.play().catch(() => {}) : this.a.pause(); }
  next() { this.i = (this.i + 1) % this.files.length; this.tags = null; this.load(); } prev() { if (this.a.currentTime > 4) return this.seek(0); this.i = (this.i + this.files.length - 1) % this.files.length; this.tags = null; this.load(); }
  seek(s) { this.a.currentTime = s; } stop() { this.emit = () => {}; this.a.pause(); URL.revokeObjectURL(this.a.src); }
}

/* The helper (server.js): reports what Spotify, Apple Music or any other player on that computer is doing. */
export class HelperSource {
  constructor(emit, onSettings, onStatus, onHost) { this.emit = emit; const es = this.es = new EventSource('events'); let key, img, next;
    es.addEventListener('track', async e => { const t = JSON.parse(e.data), at = performance.now(); this.want = t.key; if (!t.title) { onStatus('idle'); return; }
      if (t.key !== key || (t.art && !img)) { let im = null; if (t.art) { im = new Image(); im.src = t.art; try { await im.decode(); } catch { im = null; } } if (this.want !== t.key) return; key = t.key; img = im; }
      const show = () => this.emit({ ...t, next: t.next && next?.key === t.next.key ? next : t.next === null ? null : undefined, art: img, position: t.position + (t.playing ? (performance.now() - at)/1000 : 0) }); show(); onStatus('live');
      if (t.next && (next?.key !== t.next.key || (t.next.art && !next.art))) { const n = { ...t.next, art: null }; if (t.next.art) { const im = new Image(); im.src = t.next.art; try { await im.decode(); n.art = im; } catch {} } if (this.want === t.key) { next = n; show(); } } });
    es.addEventListener('settings', e => onSettings(JSON.parse(e.data))); es.addEventListener('status', e => onHost?.(JSON.parse(e.data))); es.onerror = () => onStatus('lost'); }
  post(p, b) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).catch(() => {}); }
  toggle() { this.post('command', { do: 'toggle' }); } next() { this.post('command', { do: 'next' }); } prev() { this.post('command', { do: 'prev' }); } seek(s) { this.post('command', { do: 'seek', to: s }); }
  save(s) { this.post('settings', s); } stop() { this.es.close(); }
}

/* Artwork helpers */
export function palette(src) {
  const c = canvas(32,32), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src,0,0,32,32); const d = x.getImageData(0,0,32,32).data, bins = {}; let avg = [0,0,0];
  for (let i = 0; i < d.length; i += 4) { const p = [d[i],d[i+1],d[i+2]]; avg = avg.map((v, k) => v + Math.pow(p[k]/255,2.2)/1024); const mx = Math.max(...p), mn = Math.min(...p), sat = mx ? (mx - mn)/mx : 0; let h = 0; if (mx > mn) h = mx === p[0] ? ((p[1]-p[2])/(mx-mn) + 6) % 6 : mx === p[1] ? (p[2]-p[0])/(mx-mn) + 2 : (p[0]-p[1])/(mx-mn) + 4;
    const b = bins[sat < .15 ? 'g' : Math.round(h*2) % 12] ||= { w: 0, s: [0,0,0], h }; const w = .05 + sat*sat*(mx/255); b.w += w; b.s = b.s.map((v, k) => v + p[k]*w); }
  const L = Object.values(bins).sort((a, b) => b.w - a.w), hex = b => '#' + b.s.map(v => Math.round(v/b.w).toString(16).padStart(2,'0')).join(''), far = L.find(b => { const q = Math.abs(b.h - L[0].h); return b !== L[0] && Math.min(q, 6 - q) > .9 && b.w > L[0].w*.06; });
  return { avg, main: hex(L[0]), second: far ? hex(far) : '#cfd6e6' };
}
export function square(src) { const c = canvas(1024,1024), x = c.getContext('2d'), w = src.width, h = src.height, s = Math.min(w,h); x.imageSmoothingQuality = 'high'; x.drawImage(src,(w-s)/2,(h-s)/2,s,s,0,0,1024,1024); return c; }
export function blankCover(t) { const c = canvas(1024,1024), x = c.getContext('2d'); let h = 0; for (const k of (t.artist || t.title || '')) h = (h*31 + k.charCodeAt(0)) % 360; x.fillStyle = `hsl(${h} 45% 42%)`; x.fillRect(0,0,1024,1024); x.fillStyle = `hsl(${(h+40)%360} 70% 88%)`; x.font = '700 92px "Hanken Grotesk",system-ui,sans-serif'; wrap(x, t.album || t.title || '', 80, 170, 860, 98, 5); x.font = '500 46px "Hanken Grotesk",system-ui,sans-serif'; x.fillText((t.artist || '').slice(0,36), 80, 940); return c; }
/* The logo in one ink, as a label is printed: the same shapes as the one in index.html. [x, path] */
const LOGO = { w: 707, fill: [[0,"M34 34H40A16 16 0 0 1 40 66H34Z"],[102,"M0 0H62V22H25V39H57V61H25V78H62V100H0Z"],[167,"M38 0H66L104 100H77L71 82H33L27 100H0ZM52 27L40 61H64Z"],[276,"M34 34H40A16 16 0 0 1 40 66H34Z"],[371,"M0 0H26L43 62L60 0H86L103 62L120 0H146L117 100H91L73 38L55 100H29Z"],[502,"M38 0H66L104 100H77L71 82H33L27 100H0ZM52 27L40 61H64Z"],[603,"M0 0H30L52 32L74 0H104L67 49L104 100H74L52 68L30 100H0L37 49Z"]], line: [[0,"M3.5 3.5H40A46.5 46.5 0 0 1 40 96.5H3.5ZM14.5 14.5H40A35.5 35.5 0 0 1 40 85.5H14.5ZM25.5 25.5H40A24.5 24.5 0 0 1 40 74.5H25.5Z"],[276,"M3.5 3.5H40A46.5 46.5 0 0 1 40 96.5H3.5ZM14.5 14.5H40A35.5 35.5 0 0 1 40 85.5H14.5ZM25.5 25.5H40A24.5 24.5 0 0 1 40 74.5H25.5Z"]] };
function logo(x, mid, top, w) { const k = w/LOGO.w, at = ([dx, d], f) => { x.save(); x.translate(mid - w/2 + dx*k, top); x.scale(k, k); f(new Path2D(d)); x.restore(); };
  x.lineWidth = 7; x.strokeStyle = x.fillStyle; for (const p of LOGO.fill) at(p, d => x.fill(d, 'evenodd')); for (const p of LOGO.line) at(p, d => x.stroke(d)); }
export function label(art, t, pal, style) {
  const c = canvas(1024,1024), x = c.getContext('2d'); x.save(); x.beginPath(); x.arc(512,512,512,0,7); x.clip();
  if (style === 'paper') { x.fillStyle = pal.main; x.fillRect(0,0,1024,1024); const n = parseInt(pal.main.slice(1),16), y = (n>>16)*.3 + (n>>8&255)*.59 + (n&255)*.11; x.fillStyle = y > 130 ? '#161412' : '#fbf3e4'; x.textAlign = 'center'; const f = (s, w) => `${w} ${s}px "Hanken Grotesk",system-ui,sans-serif`; logo(x, 512, 122, 470); x.fillRect(150,512-4,250,8); x.fillRect(624,508,250,8); x.font = f(50,700); wrap(x, t.title || '', 512, 700, 700, 56, 2); x.font = f(38,500); x.fillText((t.artist || '').slice(0,30), 512, 840); x.font = f(30,500); x.fillText('33⅓', 800, 460); x.fillText('Side A', 224, 460); }
  else x.drawImage(art,0,0,1024,1024);
  x.restore(); x.lineWidth = 7; x.strokeStyle = 'rgba(0,0,0,.28)'; x.beginPath(); x.arc(512,512,290,0,7); x.stroke(); return c;
}
export function wrap(x, text, px, py, w, lh, max) { const L = []; let l = ''; for (const k of text.split(/\s+/)) { if (l && x.measureText(l + ' ' + k).width > w) { L.push(l); l = k; } else l = l ? l + ' ' + k : k; } L.push(l); L.slice(0,max).forEach((s, i) => x.fillText(s, px, py + i*lh)); return Math.min(L.length, max); }
