// A stand-in for Spotify's sign-in and player, for tests and for trying the page without an account.
'use strict';
const http = require('http'), crypto = require('crypto');
module.exports = () => {
  const st = { client: '', here: '', device: 'kitchen-speaker', gone: false, codes: new Map(), refresh: '', access: '', n: 0, playing: true, pos: 30000, i: 0, premium: true, status: 200, polls: 0, log: [] };
  const songs = ['First Song', 'Second Song'].map((name, i) => ({ id: 's' + i, name, duration_ms: 200000, artists: [{ name: 'Fake Band' }], album: { name: 'Fake Album', images: [] } }));
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'), j = (c, o) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(o ? JSON.stringify(o) : ''); };
    let b = ''; for await (const c of q) b += c; const f = new URLSearchParams(b);
    if (u.pathname === '/authorize') { const code = 'c' + ++st.n; st.codes.set(code, { ch: u.searchParams.get('code_challenge'), uri: u.searchParams.get('redirect_uri'), client: u.searchParams.get('client_id'), scope: u.searchParams.get('scope') }); r.writeHead(302, { location: u.searchParams.get('redirect_uri') + '?' + new URLSearchParams({ code, state: u.searchParams.get('state') }) }); return r.end(); }
    if (u.pathname === '/api/token') {
      if (f.get('grant_type') === 'authorization_code') { const c = st.codes.get(f.get('code')); st.codes.delete(f.get('code')); if (!c || c.client !== f.get('client_id') || c.uri !== f.get('redirect_uri') || c.ch !== crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url')) return j(400, { error: 'invalid_grant' }); st.scope = c.scope; st.client = c.client; }
      else if (f.get('refresh_token') !== st.refresh || f.get('client_id') !== st.client) return j(400, { error: 'invalid_grant' });
      st.refresh = 'r' + ++st.n; st.access = 'a' + st.n; return j(200, { access_token: st.access, refresh_token: st.refresh, expires_in: 3600, token_type: 'Bearer', scope: st.scope }); }
    if (q.headers.authorization !== 'Bearer ' + st.access) return j(401, { error: { status: 401 } });
    if (u.pathname.endsWith('/queue')) return j(200, { currently_playing: songs[st.i], queue: st.i ? [] : [songs[1]] });
    if (q.method === 'PUT' && u.pathname.endsWith('/me/player')) { const d = JSON.parse(b); if (st.gone && d.device_ids[0] === 'kitchen-speaker') return j(404, {}); st.device = d.device_ids[0]; st.here = d.device_ids[0]; st.playing = !!d.play; return j(204); }
    if (q.method === 'GET') { st.polls++; if (st.status !== 200) { r.setHeader('retry-after', st.retry || 5); return j(st.status); } return j(200, { device: { id: st.device }, is_playing: st.playing, progress_ms: st.pos, item: songs[st.i] }); }
    st.log.push(q.method + ' ' + u.pathname + u.search); if (!st.premium) return j(403, { error: { status: 403, reason: 'PREMIUM_REQUIRED' } });
    if (u.pathname.endsWith('/pause')) st.playing = false; if (u.pathname.endsWith('/play')) st.playing = true; if (u.pathname.endsWith('/next')) st.i = 1, st.pos = 0; if (u.pathname.endsWith('/seek')) st.pos = +u.searchParams.get('position_ms'); j(204);
  });
  return { srv, st };
};
if (require.main === module) module.exports().srv.listen(4999, '127.0.0.1', () => console.log('Fake Spotify on http://127.0.0.1:4999'));
