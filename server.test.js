// DATABASE_URL=postgres://... node --test   (dùng DB thử, test sẽ xoá sạch bảng)
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

test('đăng nhập Google, lưu, chống ghi đè, ảnh riêng tư', { skip: !process.env.DATABASE_URL && 'cần DATABASE_URL' }, async t => {
  // Google giả: trả id_token theo "người đang đăng nhập".
  let who = {};
  const google = http.createServer((req, res) => {
    const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    res.end(JSON.stringify({ id_token: `${enc({ alg: 'none' })}.${enc({ iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 600, email_verified: true, ...who })}.x` }));
  });
  await new Promise(r => google.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'an@gmail.com, binh@gmail.com',
    GOOGLE_AUTH_URL: 'https://google.test/auth', GOOGLE_TOKEN_URL: `http://127.0.0.1:${google.address().port}/token`,
  });
  const { server, db } = require('./server');
  await server.ready;
  await db.query('truncate users, sessions, states, images cascade');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); google.close(); db.end(); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, url, body, cookie = '', type = 'application/json') => {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': type, cookie }, body: type === 'application/json' && body ? JSON.stringify(body) : body });
    const ct = r.headers.get('content-type') || '';
    const cookies = Object.fromEntries(r.headers.getSetCookie().map(c => c.split(';')[0].split('=')));
    return { status: r.status, location: r.headers.get('location'), cookies, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  const login = async (user, tamper = {}) => {
    who = user;
    const start = await call('GET', '/auth/google');
    const state = new URL(start.location).searchParams.get('state');
    const cb = await call('GET', `/auth/google/callback?code=c&state=${tamper.state ?? state}`, null, `oauth_state=${start.cookies.oauth_state}`);
    return { ...cb, cookie: cb.cookies.sid ? 'sid=' + cb.cookies.sid : '' };
  };

  assert.strictEqual((await call('GET', '/api/data')).status, 401);
  const start = await call('GET', '/auth/google');
  assert.match(start.location, /^https:\/\/google\.test\/auth\?client_id=cid&redirect_uri=http%3A%2F%2F127\.0\.0\.1/);

  // Bị từ chối: sai state, email ngoài danh sách, chưa xác minh, token cho app khác.
  assert.match((await login({ sub: '1', email: 'an@gmail.com' }, { state: 'gia' })).location, /login_error=/);
  assert.match((await login({ sub: '9', email: 'la@gmail.com' })).location, /ch%C6%B0a%20%C4%91%C6%B0%E1%BB%A3c%20c%E1%BA%A5p%20quy%E1%BB%81n/);
  assert.strictEqual((await login({ sub: '1', email: 'an@gmail.com', email_verified: false })).cookie, '');
  assert.strictEqual((await login({ sub: '1', email: 'an@gmail.com', aud: 'app-khac' })).cookie, '');

  const a = await login({ sub: '1', email: 'An@Gmail.com', name: 'An' });
  assert.strictEqual(a.location, '/');
  const A = a.cookie;
  assert.deepStrictEqual((await call('GET', '/api/data', null, A)).body, { email: 'an@gmail.com', name: 'An', version: 0, data: null });
  assert.deepStrictEqual((await call('PUT', '/api/data', { version: 0, data: { year: 2027 } }, A)).body, { version: 1 });
  const stale = await call('PUT', '/api/data', { version: 0, data: { year: 1999 } }, A);
  assert.strictEqual(stale.status, 409);
  assert.deepStrictEqual(stale.body, { version: 1, data: { year: 2027 } });
  assert.strictEqual((await call('PUT', '/api/data', { version: 1, data: [] }, A)).status, 400);

  // Đăng nhập lại cùng tài khoản Google → cùng dữ liệu.
  assert.strictEqual((await call('GET', '/api/data', null, (await login({ sub: '1', email: 'an@gmail.com' })).cookie)).body.version, 1);

  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const { url } = (await call('POST', '/api/upload', jpg, A, 'image/jpeg')).body;
  assert.deepStrictEqual((await call('GET', url, null, A)).body, jpg);

  // Người khác không xem được ảnh / dữ liệu của A.
  const B = (await login({ sub: '2', email: 'binh@gmail.com' })).cookie;
  assert.strictEqual((await call('GET', url, null, B)).status, 404);
  assert.strictEqual((await call('GET', '/api/data', null, B)).body.data, null);

  // Ảnh không còn dùng và đã cũ thì bị dọn khi lưu; ảnh đang dùng thì giữ.
  const { url: url2 } = (await call('POST', '/api/upload', jpg, A, 'image/jpeg')).body;
  await db.query(`update images set created_at = now() - interval '2 hours'`);
  await call('PUT', '/api/data', { version: 1, data: { year: 2027, vision: [{ img: url2 }] } }, A);
  assert.strictEqual((await call('GET', url, null, A)).status, 404);
  assert.strictEqual((await call('GET', url2, null, A)).status, 200);

  assert.strictEqual((await call('POST', '/api/logout', null, A)).status, 200);
  assert.strictEqual((await call('GET', '/api/data', null, A)).status, 401);
});
