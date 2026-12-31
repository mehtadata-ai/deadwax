// Real turntables and speakers. Sizes are in units of 10 cm, taken from the makers' figures or measured from product photos.
// The shapes themselves are in shaders.js, in the DECKM and SPKM sections; `id` picks the section.
// draw(x) paints the flat markings in millimetres: on a deck seen from above (0,0 is the rear left corner), on a speaker seen from the front.

const text = (x, s, px, py, size, font, col, align = 'center', gap = 0) => { x.font = font.replace('$', size); x.letterSpacing = gap + 'px'; x.textAlign = align; x.textBaseline = 'alphabetic'; x.fillStyle = col; x.fillText(s, px, py); };
const SANS = '500 $px "Helvetica Neue",Arial,sans-serif', BOLD = '700 $px "Helvetica Neue",Arial,sans-serif', SLAB = '700 $px Rockwell,"Roboto Slab","Clarendon Text",Georgia,serif', SERIF = '400 $px "Times New Roman",Georgia,serif', THIN = '300 $px "Helvetica Neue",Arial,sans-serif';
const line = (x, col, w, ...p) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); for (let i = 0; i < p.length; i += 2) x[i ? 'lineTo' : 'moveTo'](p[i], p[i + 1]); x.stroke(); };
const ring = (x, col, w, cx, cy, r) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.stroke(); };

// w, d: plinth. spin: where the spindle sits, as a share of the width from the left and of the depth from the front.
// pivot: arm pivot in the scene, with the spindle at (-.5, 0). arm: pivot to stylus. rest: how far from the spindle the stylus parks. rec: height of the record's top.
export const DECKS = {
  sl1200: { id: 0, brand: 'Technics', name: 'SL-1200MK7', w: 4.53, d: 3.53, spin: [.39, .50], pivot: [1.47, -.863], arm: 2.30, rest: 2.12, rec: 1.01, cart: '#101012',
    // the S-shaped tube, traced from the photo from above: distance outwards, distance along the arm
    tube: [[0, -.12], [.03, .2], [.095, .48], [.205, .79], [.285, 1.06], [.312, 1.32], [.272, 1.56], [.185, 1.83]],
    draw(x) { const k = '#17181b';
      text(x, 'Technics', 299, 334, 9, SLAB, k); text(x, 'DIRECT DRIVE TURNTABLE SYSTEM  SL-1200MK7', 281, 339, 2.4, SANS, k, 'left');
      text(x, 'START · STOP', 31.7, 326, 3.4, BOLD, k); text(x, '33', 62, 340.5, 3.6, BOLD, k); text(x, '45', 87, 340.5, 3.6, BOLD, k); x.fillStyle = '#c4231c'; x.fillRect(70, 338.3, 6, 1.4); x.fillStyle = k; x.fillRect(95, 338.3, 6, 1.4);
      x.strokeStyle = '#6b6d73'; x.lineWidth = .5; x.strokeRect(409.5, 186, 19, 122); for (let i = 0; i <= 16; i++) line(x, i === 8 ? '#c4231c' : k, .45, 404, 192 + i * 6.8, i % 4 ? 406.5 : 408.4, 192 + i * 6.8);
      ['8', '4', '0', '4', '8'].forEach((s, i) => text(x, s, 401, 193.2 + i * 27.2, 3.2, SANS, k)); text(x, 'PITCH ADJ.', 419, 313.5, 2.8, SANS, k); text(x, 'RESET', 387, 295, 2.6, SANS, k); text(x, '×2', 415, 171, 3, BOLD, k); x.fillStyle = '#c4231c'; x.fillRect(420.5, 169.2, 4.5, 1.2);
      x.fillStyle = '#0b0b0c'; x.beginPath(); x.arc(321.6, 31.8, 7, 0, 7); x.fill(); ring(x, '#8a8c92', .6, 321.6, 31.8, 7.6); ring(x, '#55575c', .7, 176.7, 176.5, 168.5); } },
  planar3: { id: 1, brand: 'Rega', name: 'Planar 3', w: 4.47, d: 3.53, spin: [.385, .505], pivot: [1.543, -.867], arm: 2.365, rest: 1.98, rec: .835, cart: '#2f7fc6',
    draw(x) { text(x, 'p3', 422, 335, 27, THIN, '#b9bcc0', 'center', -1.5); text(x, 'rega', 413, 340.5, 4, SANS, '#b9bcc0', 'left'); } },
  lp12: { id: 2, brand: 'Linn', name: 'Sondek LP12', w: 4.45, d: 3.56, spin: [.385, .54], pivot: [1.458, -.784], arm: 2.29, rest: 1.95, rec: 1.115, cart: '#1b1b1d',
    draw(x) { const c = '#d4d5d6', X = 344, Y = 306; ring(x, c, .8, X, Y, 9); line(x, c, .8, X - 6.6, Y - 6, X - 1, Y + 1, X + 8.4, Y - 3.4); line(x, c, .8, X - 8.6, Y + 2.6, X - 1, Y + 1, X + 2.4, Y + 8.7); text(x, 'LP12', X, Y + 5.6, 3.4, BOLD, c); text(x, 'LINN', 356, Y - .8, 9.4, SANS, c, 'left', .5); text(x, 'SONDEK', 356, Y + 8.2, 9.4, SANS, c, 'left', .5); } },
  evo: { id: 3, brand: 'Pro-Ject', name: 'Debut Carbon EVO', w: 4.15, d: 3.20, spin: [.375, .53], pivot: [1.291, -.889], arm: 2.185, rest: 1.98, rec: .86, cart: '#b51d22', draw() {} },
  concept: { id: 4, brand: 'Clearaudio', name: 'Concept', w: 4.20, d: 3.50, spin: [.365, .47], pivot: [1.475, -1.014], arm: 2.393, rest: 1.97, rec: .945, cart: '#17181a',
    shape: { steps: 8, loops: [[[-2.033, -1.855, .26], [2.167, -1.855, .26], [2.167, 1.645, .26], [-2.033, 1.645, .26]]] },
    // the lettering on the front edge is drawn here under the platter, and the shader moves it to the edge
    draw(x) { text(x, 'concept', 196, 170, 9, SANS, '#26272a', 'center', .6); ['33', '45', '78'].forEach((s, i) => text(x, s, 22 + i * 13, 333.5, 3.2, SANS, '#a9abaf')); } },
  planar8: { id: 5, brand: 'Rega', name: 'Planar 8', w: 3.90, d: 3.30, spin: [.385, .5], pivot: [1.37, -1.19], arm: 2.365, rest: 1.98, rec: .885, cart: '#1a1a1c',
    // the skeleton plinth, traced from photos: its outline, then the hole between the platter and the arm
    shape: { steps: 4, loops: [[[-1.96, -.20, .4], [-1.88, .74, .4], [.10, .98, 1.4], [1.42, 1.60, .3], [1.78, 1.12, .3], [1.60, -.20, 1.4], [1.84, -1.02, .3], [1.66, -1.58, .3], [.86, -1.52, .3], [.15, -.92, .9], [-1.05, -.72, .6]],
      [[1.13, .80, .12], [1.34, -.26, .14], [1.08, -.74, .14], [.15, -.55, .2], [.30, .38, .2]]] },
    draw(x) { const c = '#c3c6ca'; x.strokeStyle = c; x.lineWidth = .75; x.textAlign = 'center'; x.lineJoin = 'round'; x.font = '500 23px "Avenir Next","Helvetica Neue",Arial,sans-serif'; x.letterSpacing = '0px'; x.strokeText('P8', 336, 283); x.lineWidth = .4; x.font = '700 8.4px "Helvetica Neue",Arial,sans-serif'; x.strokeText('rega', 336, 293);
      x.fillStyle = '#020202'; for (const [a, b, r] of [[290, 33, 12], [312, 60, 6]]) { x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); } } },
};

// Rounds the corners of a plinth that isn't a plain box. Each point is x, z and the direction the edge faces there. count: points in the outline, points in all.
export function outline(d) {
  const pts = [], count = [];
  for (const [n, L] of d.shape.loops.entries()) {
    const area = L.reduce((s, [x, z], i) => { const q = L[(i + 1) % L.length]; return s + x * q[1] - q[0] * z; }, 0), f = (area > 0 ? 1 : -1) * (n ? -1 : 1);
    L.forEach(([x, z, r], i) => { const to = q => { const a = q[0] - x, b = q[1] - z, l = Math.hypot(a, b); return [a / l, b / l, l]; }, a = to(L[(i + L.length - 1) % L.length]), b = to(L[(i + 1) % L.length]), half = Math.acos(Math.max(-1, Math.min(1, a[0]*b[0] + a[1]*b[1]))) / 2, k = Math.min(r / Math.tan(half), a[2] * .48, b[2] * .48);
      for (let s = 0; s < d.shape.steps; s++) { const t = s / (d.shape.steps - 1), u = (1 - t) ** 2 * k, v = t * t * k, tx = -a[0] * (1 - t) + b[0] * t, tz = -a[1] * (1 - t) + b[1] * t, l = Math.hypot(tx, tz) || 1; pts.push(x + a[0]*u + b[0]*v, z + a[1]*u + b[1]*v, f * tz / l, -f * tx / l); } });
    count.push(pts.length / 4);
  }
  return { pts: new Float32Array(pts), count: [count[0], count.at(-1)] };
}

// size: width, height, depth. The backs of the two deepest cabinets run into the wall, which is only 21 cm behind the fronts.
// draw(x, side): side 0 is the left speaker, 1 the right. 0,0 is the top left corner.
export const SPEAKERS = {
  ls50: { id: 0, brand: 'KEF', name: 'LS50 Meta', size: [2.0, 3.02, 2.78], draw(x) { text(x, 'LS50 Meta', 100, 84.6, 5.6, THIN, '#a5714a'); } },
  l52: { id: 1, brand: 'JBL', name: 'L52 Classic', size: [1.966, 3.30, 2.16], draw(x) { x.fillStyle = '#c8602c'; x.fillRect(30.3, 278, 22, 22); x.fillStyle = '#0c0c0d'; x.fillRect(31.2, 278.9, 20.2, 20.2); text(x, 'JBL', 41.4, 293.6, 9.6, BOLD, '#e2622b', 'center', -.3); } },
  ns10m: { id: 2, brand: 'Yamaha', name: 'NS-10M Studio', size: [3.815, 2.15, 1.975], draw(x, side) { const l = side ? 249 : 40; text(x, 'YAMAHA', l, 171, 9.6, BOLD, '#d9d7d0', 'left', .2); text(x, 'NS-10M STUDIO', l, 185.5, 8.6, SANS, '#d9d7d0', 'left', 1.3); } },
  rp600m: { id: 3, brand: 'Klipsch', name: 'RP-600M', size: [2.02, 3.99, 3.01], draw(x) { text(x, 'Klipsch', 101, 383.5, 8, '800 $px "Avenir Next","Trebuchet MS",Arial,sans-serif', '#b5703f', 'center', .1); } },
};

export function deckArt(d) { const c = Object.assign(document.createElement('canvas'), { width: 2048, height: Math.round(2048 * d.d / d.w) }), x = c.getContext('2d'), k = 2048 / (d.w * 100); x.scale(k, k); d.draw(x); return c; }
export function speakerArt(s) { const w = 1024, h = Math.round(w * s.size[1] / s.size[0]), c = Object.assign(document.createElement('canvas'), { width: w * 2, height: h }), x = c.getContext('2d'), k = w / (s.size[0] * 100); for (const i of [0, 1]) { x.setTransform(k, 0, 0, k, i * w, 0); s.draw(x, i); } return c; }
// Smooth 13-point version of the arm tube for the shader.
export function tubePoints(d) { const p = d.tube || [[0, 0], [0, 1]], out = []; for (let i = 0; i < 13; i++) { const u = i / 12 * (p.length - 1), k = Math.min(p.length - 2, Math.floor(u)), t = u - k, q = j => p[Math.max(0, Math.min(p.length - 1, j))], f = n => { const [a, b, c, e] = [q(k-1)[n], q(k)[n], q(k+1)[n], q(k+2)[n]]; return .5 * (2*b + (c - a)*t + (2*a - 5*b + 4*c - e)*t*t + (3*b - a - 3*c + e)*t*t*t); }; out.push(f(0), 0, f(1)); } return out; }
