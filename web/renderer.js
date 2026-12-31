import { VERT, TRACE, CARRY, DENOISE, BAKE, EDGE, PRESENT } from './shaders.js';
import { DECKS, SPEAKERS, deckArt, speakerArt, tubePoints, outline } from './gear.js';
export { DECKS, SPEAKERS };

const lin = h => [1, 3, 5].map(i => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
const mul = (a, k) => a.map(v => v * k);
const norm = v => mul(v, 1 / Math.hypot(...v));
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const ease = x => x < .5 ? 4*x*x*x : 1 - Math.pow(-2*x + 2, 3) / 2;

/* ---- things to customise -------------------------------------------------- */
// lights: rectangles given as centre, half-width vector, half-height vector, colour, power
export const ROOMS = {
  skylight:  { name: 'Skylight', exp: 1.05, sun: [-.62,.52,.42], sunCol: ['#ffe2b8', 8.5], gobo: 1, sky: ['#b9cbe6', 1.35], ground: ['#d9a98a', .6], wall: '#cf8266', table: ['#6d3f22', '#b97c48', 0], ink: '#fff1df', lights: [] },
  safelight: { name: 'Safelight', exp: 1.5, sky: ['#ff3a1c', .12], ground: ['#7a1408', .08], wall: '#b3a6a0', table: ['#4a4441', '#8a817b', 1], ink: '#ffb09a',
    lights: [{ c: [2.7,4.3,-2.75], u: [.6,0,0], v: [0,.2,.16], col: '#ff2408', p: 9 }, { c: [-4.6,5.2,2.8], u: [.8,0,.9], v: [.25,.9,-.2], col: '#ff3512', p: 9, hide: true }] },
  backstage: { name: 'Backstage', exp: 1.25, sky: ['#4a55b0', .22], ground: ['#33205a', .14], wall: '#77767f', table: ['#101014', '#101014', 2], ink: '#ffffff', inkGain: 6, artLights: [0, 1],
    lights: [{ c: [-2.35,3.2,-2.95], u: [.05,0,0], v: [0,2.6,0], col: '#ff2f7d', p: 20 }, { c: [2.85,3.4,-2.95], u: [.05,0,0], v: [.55,2.5,0], col: '#1fb6ff', p: 20 }, { c: [1.2,6.2,3.6], u: [1.4,0,0], v: [0,.8,-.8], col: '#ffe9d6', p: 5.5, hide: true }] },
  // A low lamp on the right, the last blue light through the window on the left. The glow behind the deck takes the cover's colour.
  evening:   { name: 'Evening', exp: 1.55, sun: [-.62,.52,.42], sunCol: ['#6f93d6', 2.1], gobo: 1, sky: ['#4a6aa8', .2], ground: ['#3a2416', .06], wall: '#6b5a52', table: ['#3a2114', '#7a4a2a', 0], ink: '#ffd9a8', inkGain: 14, artLights: [0],
    lights: [{ c: [.4,.9,-2.8], u: [1.6,0,0], v: [0,0,.08], col: '#ff9a4a', p: 9, hide: true }, { c: [4.9,5.3,-1.8], u: [.85,0,0], v: [0,-.6,.6], col: '#ffb070', p: 18, hide: true }, { c: [1.6,6.2,1.2], u: [.7,0,0], v: [0,0,.7], col: '#ffbf8a', p: 6, hide: true }] },
};
export const VINYLS = { black: ['Black', '#0a0a0b'], cherry: ['Cherry', '#8c0f1a'], bone: ['Bone', '#d9cfb8'], cobalt: ['Cobalt', '#1238a8'], art: ['From the art', null] };
export const VIEWS = {
  wide:  { name: 'Wide',  t: [.2,2.15,-1.2], az: -.10,  el: .23, d: 10.2, f: 2.5, ap: .025 },
  mid:   { name: 'Mid',   t: [.75,1.1,-.6], az: -.26, el: .42, d: 7.9, f: 2.5, ap: .03 },
  close: { name: 'Close', t: [.25,.85,.05], az: .48, el: .36, d: 4.7, f: 2.5, ap: .028 },
  top:   { name: 'Overhead', t: [0,.7,-.1], az: 0, el: 1.45, d: 8.2, f: 2.6, ap: .02 },
};
/* --------------------------------------------------------------------------- */

/* GPU budget. Path tracing is cut into small strips, one at a time. After each strip the GPU is left idle for
   REST_RATIO times as long as the strip took, so tracing uses about half of it at most. The first full-size
   pictures after a change are worth waiting less for, so they use FIRST_RATIO instead. MARKS are the samples per
   pixel at which a better picture is shown; the last one is where tracing stops. */
const STRIP_MS = 12, REST_RATIO = 1, FIRST_RATIO = .4, MARKS = [4, 16, 64, 192, 512], LAST = MARKS.length - 1, ARM_STEP_MS = 30000, LIVE_PX = 7e5;
const FULL = [0, 0, 1, 1];

export class Renderer {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
    if (!gl) throw new Error('This browser has no WebGL 2.');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('This graphics card cannot render to float textures.');
    if (Math.min(gl.getParameter(gl.MAX_DRAW_BUFFERS), gl.getParameter(gl.MAX_COLOR_ATTACHMENTS)) < 7) throw new Error('This graphics card cannot draw enough layers at once.');
    this.canvas = canvas; this.traces = {}; this.car = this.prog(CARRY); this.den = this.prog(DENOISE); this.bakeP = this.prog(BAKE); this.edge = this.prog(EDGE); this.pres = this.prog(PRESENT);
    gl.bindVertexArray(gl.createVertexArray());
    this.seed = 1; this.maxPx = 2e6; this.maxOut = 3.7e6; this.area = 12000; this.stats = { busy: 0, strips: 0, frames: 0, px: 0 };
    this.full = { n: 0, goal: 0, rect: FULL, y: 0, mark: 0 }; this.lv = { n: 0, goal: 0, rect: FULL, y: 0 }; // the two render jobs
    this.cur = null; this.next = null; this.fade = 0; this.liveOn = 0; this.liveDirty = false; this.dirty = true; this.rebake = false;
    this.cam = { ...VIEWS.wide, t: [...VIEWS.wide.t] }; this.camAnim = null; this.tilt = .05; this.armAnim = null; this.spin = 0; this.speed = 0; this.playing = false; this.progress = 0;
    this.room = 'skylight'; this.deck = 'sl1200'; this.speakers = 'ls50'; this.vinyl = 'black'; this.artLight = true; this.grain = .12; this.textOn = 0; this.nextOn = 0; this.still = false; this.rpm = 100/3;
    this.pal = { avg: [.4,.4,.4], main: '#c97b4a', second: '#3a6ea5' };
    for (const k of ['artTex','nextTex','labelTex','oldLabel','textTex','topTex','frontTex']) this[k] = this.tex(); this.gear(); this.arm = this.restArm(); this.labFade = 1; this.lastArm = 0; this.last = 0; this.timer = 0;
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { this.dirty = true; this.wake?.(); this.kick(); } });
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); clearTimeout(this.timer); this.dead = true; });
  }
  prog(fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'Shader link failed');
    const u = {}, c = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < c; i++) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  }
  tex() { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([120,110,100,0])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); return t; }
  upload(t, src, srgb = true) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.generateMipmap(gl.TEXTURE_2D); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  }
  // Loads the chosen deck and speakers: their markings, sizes and arm, and the shader built for them.
  gear() {
    const d = this.dk = DECKS[this.deck] || DECKS.sl1200, s = this.sp = SPEAKERS[this.speakers] || SPEAKERS.ls50, [w, h, z] = s.size, X = -.5 - d.pivot[0], Z = -d.pivot[1];
    this.phi = Math.atan2(X, Z); this.reach = Math.hypot(X, Z); d.tubeP ??= tubePoints(d); this.upload(this.topTex, deckArt(d)); this.upload(this.frontTex, speakerArt(s));
    const wide = w > 3, r = this.restArm(); this.sx = [-(wide ? 2.45 : 2.8) - w/2, (wide ? 2.5 : 3.1) + w/2]; this.sh = [w/2, h/2, z/2]; this.clip = [d.pivot[0] + .78*Math.sin(r), d.pivot[1] + .78*Math.cos(r)];
    const k = d.id + '/' + s.id; this.trace = this.traces[k] ??= this.prog(TRACE.replace('//DEFS', `#define DECKM ${d.id}\n#define SPKM ${s.id}`));
  }
  armAngle(r) { const D = this.reach, L = this.dk.arm; return this.phi + Math.acos(Math.max(-1, Math.min(1, (D*D + L*L - r*r) / (2*D*L)))); }
  restArm() { return this.armAngle(this.dk.rest); }
  setArt(art, label, pal) { [this.labelTex, this.oldLabel] = [this.oldLabel, this.labelTex]; this.upload(this.artTex, art); this.upload(this.labelTex, label); this.pal = pal; this.labFade = 0; this.rebake = true; this.refresh(); }
  setNext(art) { if (art) this.upload(this.nextTex, art); this.nextOn = art ? 1 : 0; this.refresh(this.bounds([-1.45, 1.45].flatMap(x => [0, .4].flatMap(y => [-1.45, 1.45].map(z => [3.78 + x, y, .42 + z]))), .03)); }
  setText(c) { if (c) this.upload(this.textTex, c, false); this.textOn = c ? 1 : 0; this.rebake = true; this.wake?.(); }
  // Clearing ready keeps the last frame up until the new gear has been drawn once.
  set(o) { let ch = false; for (const k in o) if (this[k] !== o[k]) { this[k] = o[k]; ch = true; } if (!ch) return; if ((o.deck && o.deck !== this.dkKey) || (o.speakers && o.speakers !== this.spKey)) { this.dkKey = this.deck; this.spKey = this.speakers; this.gear(); this.armAnim = null; this.arm = this.playing ? this.grooveArm() : this.restArm(); this.settle(); this.live(FULL, 0); this.ready = this.liveDirty = false; } else this.refresh(); }
  redraw() { this.dirty = true; this.wake?.(); }

  // refresh: re-light quietly while the current picture stays up. live: something is moving, show a small quick render of it.
  refresh(rect = FULL) { const f = this.full, whole = rect === FULL || (f.n < f.goal && f.rect === FULL); if (whole) this.landed = false; Object.assign(f, { n: 0, y: 0, quick: false, mark: whole ? 0 : 1, rect: whole ? FULL : rect, goal: whole ? MARKS[LAST] : 256 }); this.wake?.(); this.kick(); }
  // The whole view is previewed small. A part of it, such as the moving arm, is few enough pixels to trace at full size (armB).
  live(rect = FULL, keep = 4) {
    if (rect !== FULL && !this.liveOn && this.fullB) this.seedArm();
    const l = this.lv, wide = rect === FULL; this.landed = false; if (wide) this.rebake = this.landed = false; /* a picture of the old view may be waiting to be shown */ if (!this.liveOn || (wide && this.liveOn < 2)) { l.n = 0; l.y = 0; this.liveShown = false; }
    this.liveOn = wide ? 2 : Math.max(1, this.liveOn); if (this.liveOn < 2) l.rect = rect; else l.rect = FULL;
    l.n = Math.min(l.n, keep); l.goal = 8; if (this.next) this.settle(); this.full.n = this.full.y = 0; this.full.hold = performance.now() + 150; this.refresh(this.liveOn > 1 ? FULL : rect); this.full.quick = true; this.full.mark = 0;
  }
  // Gives the arm's picture its surroundings, so the glow from bright things next to it is right.
  seedArm() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fullB.f); gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.armB.t[0]); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, this.armB.w, this.armB.h); }
  liveSet() { return this.liveOn === 1 ? [this.armB, this.setM] : [this.liveB, this.setL]; }
  settle() { if (this.next) { this.cur = this.next; this.next = null; } this.fade = 0; this.dirty = true; }

  view(id, instant) { const v = VIEWS[id]; if (!v) return; const to = { ...v, t: [...v.t] }; if (instant) { this.cam = to; this.camAnim = null; this.live(FULL, 0); } else this.camAnim = { from: { ...this.cam, t: [...this.cam.t] }, to, s: performance.now() }; this.wake?.(); }
  orbit(dx, dy) { this.camAnim = null; const c = this.cam; c.az = Math.max(-1.25, Math.min(1.25, c.az - dx)); c.el = Math.max(.06, Math.min(1.5, c.el + dy)); this.live(); }
  zoom(k) { this.camAnim = null; this.cam.d = Math.max(2.6, Math.min(14, this.cam.d * k)); this.live(); }
  basis() {
    const c = this.cam, asp = this.canvas.width / this.canvas.height, d = c.d * Math.max(1, 1.45 / asp) ** .85, ce = Math.cos(c.el);
    const off = [Math.sin(c.az)*ce*d, Math.sin(c.el)*d, Math.cos(c.az)*ce*d], pos = c.t.map((v, i) => v + off[i]), z = norm(off.map(v => -v)), x = norm(cross(z, [0,1,0])), y = cross(x, z);
    return { pos, x, y, z, d, f: c.f, ap: c.ap, focus: c.d > 6 ? d - .6 : d };
  }
  hitsRecord(px, py) {
    const b = this.basis(), H = this.canvas.clientHeight, W = this.canvas.clientWidth, qx = (px*2 - W)/H, qy = (H - py*2)/H;
    const r = b.x.map((v, i) => v*qx + b.y[i]*qy + b.z[i]*this.cam.f), t = (this.dk.rec - b.pos[1]) / r[1]; return t > 0 && Math.hypot(b.pos[0] + t*r[0] + .5, b.pos[2] + t*r[2]) < 1.5;
  }
  // Screen rectangle (0..1) around some points, with a margin.
  bounds(pts, m) { const b = this.basis(), asp = this.canvas.width / this.canvas.height, r = [1, 1, 0, 0]; for (const p of pts) { const q = p.map((v, i) => v - b.pos[i]), dot = a => q[0]*a[0] + q[1]*a[1] + q[2]*a[2], z = dot(b.z); if (z < .2) return FULL; const x = dot(b.x)/z*this.cam.f/asp*.5 + .5, y = dot(b.y)/z*this.cam.f*.5 + .5; r[0] = Math.min(r[0], x - m); r[1] = Math.min(r[1], y - m); r[2] = Math.max(r[2], x + m); r[3] = Math.max(r[3], y + m); } return r.map(v => Math.max(0, Math.min(1, v))); }
  discRect() { return this.bounds(Array.from({ length: 24 }, (_, i) => [Math.cos(i*Math.PI/12)*1.52 - .5, this.dk.rec, Math.sin(i*Math.PI/12)*1.52]), .004); }
  armRect() { const P = []; for (const x of [-1.6, 2.2]) for (const y of [.5, 1.55]) for (const z of [-1.95, 1.7]) P.push([x, y, z]); return this.bounds(P, .035); }

  setPlaying(p) { if (p === this.playing) return; this.playing = p; this.moveArm(p ? this.grooveArm() : this.arm, p); }
  grooveArm() { return this.armAngle(1.44 - .80 * Math.max(0, Math.min(1, this.progress))); }
  setProgress(p) { this.progress = p; if (!this.playing || this.armAnim || !this.cur) return; const a = this.grooveArm(), gap = Math.abs(a - this.arm), f = this.full, jump = Math.abs(a - (this.lastA ?? a)); this.lastA = a;
    if (jump > .03 || gap > .2) this.moveArm(a, true); else if (gap > .004 && f.n >= f.goal && performance.now() - this.lastArm > ARM_STEP_MS) { this.lastArm = performance.now(); this.arm = a; this.refresh(this.armRect()); } }
  moveArm(a, down) { this.lastArm = performance.now(); if (this.still || !this.cur) { this.arm = a; this.tilt = down ? 0 : .05; this.refresh(); return; } this.armAnim = { a0: this.arm, a1: a, t0: this.tilt, down, s: performance.now() }; this.wake?.(); }

  target(w, h, count, mips) { const gl = this.gl, f = gl.createFramebuffer(), t = []; gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    for (let i = 0; i < count; i++) { const x = gl.createTexture(), m = mips && !i; t.push(x); gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, m ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, gl.RGBA16F, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, m ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); for (const q of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, q, gl.CLAMP_TO_EDGE); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, x, 0); }
    gl.drawBuffers(t.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return { f, t, w, h }; }
  resize() {
    const c = this.canvas, cw = Math.max(2, c.clientWidth), ch = Math.max(2, c.clientHeight), d = Math.min(devicePixelRatio || 1, 2, Math.sqrt(this.maxOut / (cw*ch))), W = Math.round(cw*d), H = Math.round(ch*d);
    const fit = px => { const k = Math.min(1, Math.sqrt(px / (W*H))); return [Math.max(2, Math.round(W*k)), Math.max(2, Math.round(H*k))]; }, key = [W, H, this.maxPx].join(); if (key === this.key) return; this.key = key;
    c.width = W; c.height = H; const gl = this.gl; for (const b of [this.fullB, this.liveB, this.liveN, this.armB, this.setM, this.tmpA, this.tmpB, this.setA, this.setB, this.setL]) if (b) { b.t.forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(b.f); }
    const [w, h] = fit(this.maxPx), [lw, lh] = fit(Math.min(this.maxPx * .3, LIVE_PX)); this.fullB = this.target(w, h, 7, true); this.liveB = this.target(lw, lh, 7, true); this.liveN = this.target(lw, lh, 7); this.armB = this.target(w, h, 7, true); this.setM = this.target(w, h, 2); this.tmpA = this.target(w, h, 4); this.tmpB = this.target(w, h, 4); this.setA = this.target(w, h, 2); this.setB = this.target(w, h, 2); this.setL = this.target(lw, lh, 2);
    this.cur = this.next = null; this.fade = 0; this.liveOn = 0; this.live(FULL, 0);
  }
  camera(u, w, h, b = this.basis()) { const gl = this.gl; gl.uniform2f(u.uRes, w, h); gl.uniform3fv(u.uCamPos, b.pos); gl.uniform3fv(u.uCamX, b.x); gl.uniform3fv(u.uCamY, b.y); gl.uniform3fv(u.uCamZ, b.z); gl.uniform1f(u.uFocal, b.f); gl.uniform1f(u.uRecY, this.dk.rec); return b; }
  bind(u, i, t) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u, i); }

  /* Background work: one strip, wait for the GPU to finish it, rest, repeat. Stops when the picture is done or the tab is hidden. */
  kick() { if (!this.timer && !this.dead) this.timer = setTimeout(() => this.work(), 0); }
  work() {
    this.timer = 0; if (document.hidden || this.dead || !this.fullB) return; const f = this.full, l = this.lv, t0 = performance.now(), isLive = this.liveOn && l.n < l.goal;
    if (!isLive && f.n >= f.goal) return; if (!isLive && f.hold > t0) { this.timer = setTimeout(() => this.work(), f.hold - t0); return; }
    const gl = this.gl; const job = isLive ? l : f; if (!job.y) job.spp = isLive ? 1 : f.n < MARKS[1] ? 2 : 8; /* bigger steps later on, so rounding in the 16-bit targets doesn't add up */
    this.strip(job, isLive && this.liveOn > 1 ? this.liveN : this.fullB, job.spp, isLive); const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    const poll = () => { const dt = performance.now() - t0; if (gl.getSyncParameter(s, gl.SYNC_STATUS) !== gl.SIGNALED && dt < 2000 && !gl.isContextLost()) { this.timer = setTimeout(poll, 1); return; } gl.deleteSync(s);
      this.stats.busy += dt; this.stats.strips++; this.area = Math.max(2000, Math.min(6e5, this.area * Math.max(.4, Math.min(1.35, STRIP_MS / dt)))); this.timer = setTimeout(() => this.work(), Math.max(6, dt * (this.full.n < MARKS[2] ? FIRST_RATIO : REST_RATIO))); };
    this.timer = setTimeout(poll, 1);
  }
  strip(job, dst, spp, isLive) {
    const gl = this.gl, { p, u } = this.trace, R = ROOMS[this.room], K = this.dk, P = this.pal;
    const x0 = Math.floor(job.rect[0]*dst.w), x1 = Math.ceil(job.rect[2]*dst.w), y0 = Math.floor(job.rect[1]*dst.h), y1 = Math.ceil(job.rect[3]*dst.h), rows = Math.min(y1 - y0 - job.y, Math.max(2, Math.floor(this.area / spp / (x1 - x0))));
    if (!job.y) { job.seed = this.seed++; job.pass = isLive ? ((job.pass || 0) + spp) % 32768 : job.n; /* in order from 0: skipping bunches the lens points up, and out-of-focus parts show double */ job.alpha = isLive ? 1 : spp / (job.n + spp); job.b = this.basis(); job.arm = this.arm; job.tilt = this.tilt; } // one pass, one moment: strips of different views don't line up
    gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h); gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, y0 + job.y, x1 - x0, rows);
    const b = this.camera(u, dst.w, dst.h, job.b);
    gl.uniform1i(u.uSeed, job.seed); gl.uniform1i(u.uSpp, spp); gl.uniform1i(u.uPass, job.pass); gl.uniform1f(u.uAperture, b.ap * (isLive || job.n < MARKS[0] ? .25 : 1)); /* a handful of lens points would show as copies */ gl.uniform1f(u.uFocus, b.focus); gl.uniform1f(u.uArm, job.arm); gl.uniform1f(u.uTilt, job.tilt);
    const v3 = (k, v) => gl.uniform3fv(u[k], v), on = this.artLight;
    v3('uArtAvg', P.avg); v3('uVinyl', lin(this.vinyl === 'art' ? P.main : (VINYLS[this.vinyl] || VINYLS.black)[1])); v3('uCart', lin(K.cart)); v3('uPiv', [K.pivot[0], K.rec + .185, K.pivot[1]]); v3('uTube', K.tubeP); if (K.shape) { const o = K.outline ??= outline(K); gl.uniform4fv(u.uOut, o.pts); gl.uniform2iv(u.uOutN, o.count); } v3('uSH', this.sh); gl.uniform1f(u.uLen, K.arm); gl.uniform2fv(u.uClip, this.clip); gl.uniform2fv(u.uSX, this.sx);
    gl.uniform4f(u.uBase, -.5 - (K.spin[0] - .5)*K.w, -(.5 - K.spin[1])*K.d, K.w, K.d);
    v3('uSunDir', norm(R.sun || [0,1,0])); v3('uSunCol', R.sunCol ? mul(lin(R.sunCol[0]), R.sunCol[1]) : [0,0,0]); gl.uniform1i(u.uGobo, R.gobo || 0); v3('uSky', mul(lin(R.sky[0]), R.sky[1])); v3('uGround', mul(lin(R.ground[0]), R.ground[1]));
    v3('uWallCol', lin(R.wall)); v3('uTabA', lin(R.table[0])); v3('uTabB', lin(R.table[1])); gl.uniform1i(u.uTabKind, R.table[2]);
    const C = [], U = [], V = [], E = [], S = [];
    for (let i = 0; i < 3; i++) { const l = R.lights[i]; S.push(l && !l.hide ? 1 : 0); if (!l) { C.push(0,0,0); U.push(0,0,0); V.push(0,0,0); E.push(0,0,0); continue; } C.push(...l.c); U.push(...l.u); V.push(...l.v); let c = lin(l.col); if (on && R.artLights?.includes(i)) { c = lin(i ? P.second : P.main); const m = Math.max(...c, .05); c = c.map(x => .03 + (x/m) ** 1.3); } E.push(...mul(c, l.p)); }
    gl.uniform1fv(u.uLVis, S); gl.uniform3fv(u.uLC, C); gl.uniform3fv(u.uLU, U); gl.uniform3fv(u.uLV, V); gl.uniform3fv(u.uLE, E); this.bind(u.uArt, 0, this.artTex); this.bind(u.uTop, 1, this.topTex); this.bind(u.uFront, 3, this.frontTex); this.bind(u.uNext, 2, this.nextTex); gl.uniform1i(u.uNextOn, this.nextOn);
    if (job.alpha < 1) gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, job.alpha); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
    job.y += rows; this.stats.px += rows*(x1 - x0)*spp; if (job.y < y1 - y0) return; job.y = 0; if (isLive) this.carry(dst, this.liveSet()[0], job, spp); job.n += spp;
    if (isLive) { this.liveDirty = true; this.wake?.(); } else if (job.n >= job.goal || (job.mark < LAST && (job.quick || job.rect === FULL) && job.n >= MARKS[job.mark])) { job.mark++; this.rebake = this.landed = true; this.wake?.(); }
  }
  // Mixes a new preview pass (src) into the running one (dst), following each surface to where it is now. The arm's passes are
  // traced into fullB, whose picture of that area is out of date anyway.
  carry(src, dst, job, spp) {
    const gl = this.gl, { p, u } = this.car, o = job.old || job.b, q = job.rect, x = Math.floor(q[0]*src.w), y = Math.floor(q[1]*src.h), w = Math.ceil(q[2]*src.w) - x, h = Math.ceil(q[3]*src.h) - y;
    gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, this.tmpA.f); gl.viewport(0, 0, src.w, src.h); gl.enable(gl.SCISSOR_TEST); gl.scissor(x, y, w, h); this.camera(u, src.w, src.h, job.b);
    ['uN0','uN1','uN2','uN3','uNN','uNA','uNC'].forEach((k, i) => { this.bind(u[k], i, src.t[i]); this.bind(u[k.replace('uN', 'uH')], 7 + i, dst.t[i]); });
    ['pos','x','y','z'].forEach((k, i) => gl.uniform3fv(u[['uOPos','uOX','uOY','uOZ'][i]], o[k])); gl.uniform1f(u.uOF, o.f); gl.uniform1f(u.uAlpha, spp / (job.n + spp)); gl.uniform1i(u.uTight, this.liveOn === 1 ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST); gl.activeTexture(gl.TEXTURE0);
    for (let i = 0; i < 7; i++) { if (i === 4) gl.bindFramebuffer(gl.FRAMEBUFFER, src.f); gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.bindTexture(gl.TEXTURE_2D, dst.t[i]); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, x, y, x, y, w, h); }
    job.old = job.b;
  }
  // Four passes over the traced light, each reaching twice as far. Uses the corner of tmpA/tmpB that matches src. Returns the finished one.
  denoise(src, job, spp) {
    const gl = this.gl, { p, u } = this.den; gl.useProgram(p); gl.viewport(0, 0, src.w, src.h); this.camera(u, src.w, src.h, job.b); gl.uniform1f(u.uPasses, job.n / spp); gl.uniform1f(u.uDone, MARKS[LAST] / 8); gl.uniform4fv(u.uRect, job.rect);
    ['uNorm','uAlb','uCov'].forEach((k, i) => this.bind(u[k], 4 + i, src.t[4 + i])); let from = src, to = this.tmpA;
    for (const step of [0, 1, 2, 4, 8]) { gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); for (let i = 0; i < 4; i++) this.bind(u['uA' + i], i, from.t[i]); gl.uniform1i(u.uStep, step); gl.drawArrays(gl.TRIANGLES, 0, 3); from = to; to = to === this.tmpA ? this.tmpB : this.tmpA; }
    return from;
  }
  // cut limits the work to the job's own rectangle.
  bake(src, dst, job, spp, cut) {
    if (cut) { const g = this.gl, q = job.rect, x = Math.floor(q[0]*src.w), y = Math.floor(q[1]*src.h); g.enable(g.SCISSOR_TEST); g.scissor(x, y, Math.ceil(q[2]*src.w) - x, Math.ceil(q[3]*src.h) - y); }
    const light = this.denoise(src, job, spp), raw = light === this.tmpA ? this.tmpB : this.tmpA;
    const gl = this.gl, { p, u } = this.bakeP, R = ROOMS[this.room]; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.t[0]); gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, raw.f); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.NONE, gl.NONE]); gl.viewport(0, 0, dst.w, dst.h); const b = this.camera(u, src.w, src.h, job.b); this.bind(u.uA0, 0, src.t[0]); for (let i = 0; i < 4; i++) this.bind(u['uD' + i], 1 + i, light.t[i]); this.bind(u.uAlb, 5, src.t[5]); this.bind(u.uCov, 6, src.t[6]); this.bind(u.uArt, 7, this.artTex); this.bind(u.uText, 8, this.textTex);
    const sd = [.45,1.82,-2.62].reduce((s, v, i) => s + (v - b.pos[i])*b.z[i], 0); gl.uniform1f(u.uExp, R.exp); gl.uniform1f(u.uTextOn, this.textOn); gl.uniform1f(u.uCoc, b.ap * Math.abs(sd - b.focus) / b.focus / 3.1); gl.uniform2f(u.uOut, dst.w, dst.h);
    gl.uniform3fv(u.uInk, mul(lin(R.ink), R.inkGain || 2.2)); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.drawBuffers([0, 1, 2, 3].map(i => gl.COLOR_ATTACHMENT0 + i));
    const E = this.edge; gl.useProgram(E.p); gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); this.camera(E.u, src.w, src.h, job.b); gl.uniform1f(E.u.uAmt, Math.max(0, Math.min(1, 1.3 - job.n / 200))); this.bind(E.u.uC, 0, raw.t[0]); this.bind(E.u.uD, 1, raw.t[1]); this.bind(E.u.uNorm, 2, src.t[4]); this.bind(E.u.uCov, 3, src.t[6]); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST);
  }
  present() {
    const gl = this.gl, { p, u } = this.pres, c = this.canvas, A = this.cur || this.setL, B = this.next || A, L = this.liveSet()[1]; gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, c.width, c.height);
    if (!this.dirty) { const r = this.discRect(), x = Math.floor(r[0]*c.width), y = Math.floor(r[1]*c.height); gl.enable(gl.SCISSOR_TEST); gl.scissor(x, y, Math.ceil(r[2]*c.width) - x, Math.ceil(r[3]*c.height) - y); }
    this.camera(u, c.width, c.height, this.liveOn > 1 && this.liveShown ? this.liveCam : undefined); [A.t[0], A.t[1], L.t[0], L.t[1], B.t[0], B.t[1], this.labelTex, this.oldLabel].forEach((t, i) => this.bind(u[['uAS','uAD','uLS','uLD','uBS','uBD','uLabel','uLabelOld'][i]], i, t));
    gl.uniform1f(u.uFade, this.next ? ease(this.fade) : 0); gl.uniform1f(u.uLive, this.liveShown || !this.cur ? this.liveOn : 0); gl.uniform4fv(u.uRect, this.lv.rect); gl.uniform1f(u.uLabFade, this.labFade); gl.uniform1f(u.uSpin, this.spin); gl.uniform1f(u.uGrain, this.grain); gl.uniform1f(u.uSheen, .16); gl.uniform2f(u.uOut, c.width, c.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST); this.dirty = false; this.stats.frames++;
  }
  // Draws one frame. Returns true while something on screen is still moving.
  frame(now) {
    if (this.dead) return false; const dt = Math.min(.1, Math.max(.001, (now - this.last) / 1000)); this.last = now; this.resize();
    if (this.camAnim) { const a = this.camAnim, k = this.still ? 1 : Math.min(1, (now - a.s) / 1600), e = ease(Math.max(0, k)), L = (x, y) => x + (y - x)*e; this.cam = { ...a.to, t: a.to.t.map((v, i) => L(a.from.t[i], v)), az: L(a.from.az, a.to.az), el: L(a.from.el, a.to.el), d: L(a.from.d, a.to.d), f: L(a.from.f, a.to.f), ap: L(a.from.ap, a.to.ap) }; this.live(); if (k >= 1) this.camAnim = null; }
    if (this.armAnim) { const a = this.armAnim, T = (now - a.s) / 1000, up = Math.min(1, T/.5), mv = Math.max(0, Math.min(1, (T - .4)/1.5)), dn = Math.max(0, Math.min(1, (T - 1.9)/.8)), stay = Math.abs(a.a1 - a.a0) < 1e-4, end = stay ? .6 : 2.7;
      if (stay) this.tilt = a.t0 + ((a.down ? 0 : .05) - a.t0)*ease(up); else this.tilt = a.down && dn > 0 ? .05*(1 - ease(dn)) : a.t0 + (.05 - a.t0)*ease(up); this.arm = a.a0 + (a.a1 - a.a0)*ease(mv); this.live(this.armRect(), 5); if (T > end) this.armAnim = null; }
    const goal = this.playing && !this.still ? 1 : 0; this.speed += Math.sign(goal - this.speed) * Math.min(Math.abs(goal - this.speed), dt/1.1); this.spin = (this.spin + this.speed*dt*this.rpm/60*2*Math.PI) % (2*Math.PI);
    if (this.labFade < 1) this.labFade = Math.min(1, this.labFade + dt/.8);
    if (this.next && (this.fade += dt/(this.first ? .3 : .9)) >= 1) { this.settle(); if (this.full.n >= MARKS[0]) this.liveOn = 0; } if (this.next) this.dirty = true;
    if (this.liveDirty) { this.liveDirty = false; this.bake(...this.liveSet(), this.lv, 1, this.liveOn === 1); this.liveCam = this.lv.b; this.ready = this.dirty = this.liveShown = true; }
    // While a new lighting pass is still too rough to show, the picture on screen keeps its old light.
    if (this.rebake && !this.next && (this.landed || this.full.n >= MARKS[0])) { this.rebake = this.landed = false; const d = this.cur === this.setA ? this.setB : this.setA; this.bake(this.fullB, d, this.full, this.full.spp || 2); this.next = d; this.fade = 1e-3; this.dirty = true; this.first = this.full.n < MARKS[1]; /* a new scene comes in fast: a slow fade shows both at once */ this.onpicture?.(); }
    if (this.liveOn > 1) this.dirty = true;
    if (this.ready) this.present();
    return this.speed > 0 || !!this.next || this.labFade < 1 || !!this.armAnim || !!this.camAnim;
  }
}
