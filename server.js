// Backend nhiều người dùng: đăng nhập bằng Google, dữ liệu + ảnh lưu trong Postgres (vd. Neon free).
//   DATABASE_URL=postgres://... GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node server.js   → http://localhost:3000
//   ALLOWED_EMAILS=a@gmail.com,b@gmail.com   → chỉ những email này đăng nhập được (để trống = mọi tài khoản Google)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth'; // ghi đè chỉ để test
const GOOGLE_TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const ALLOWED_EMAILS = (process.env.ALLOWED_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const SESSION_DAYS = 30;
const MAX_IMAGES_BYTES = 50e6; // mỗi người tối đa ~50MB ảnh, để DB free 1GB đủ cho nhiều người

const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
db.on('error', e => console.error('db idle client error:', e.message)); // Neon cắt kết nối rảnh, đừng để sập server

const SCHEMA = `
create table if not exists users (id serial primary key, google_sub text unique not null, email text not null, name text, created_at timestamptz not null default now());
create table if not exists sessions (token_hash text primary key, user_id int not null references users on delete cascade, expires_at timestamptz not null);
create table if not exists states (user_id int primary key references users on delete cascade, version int not null default 0, data jsonb);
create table if not exists images (id uuid primary key, user_id int not null references users on delete cascade, bytes bytea not null, created_at timestamptz not null default now());
create index if not exists images_user on images (user_id);`;

/* ---------- Phiên đăng nhập ---------- */
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const isHttps = req => req.headers['x-forwarded-proto'] === 'https';
function cookie(req, name, value, maxAge, p = '/') {
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=${p}; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
}
const readCookie = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];

async function createSession(req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(`delete from sessions where expires_at < now()`);
  await db.query(`insert into sessions values ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha256(token), userId]);
  return cookie(req, 'sid', token, SESSION_DAYS * 86400);
}
async function userOf(req) {
  const t = readCookie(req, 'sid');
  if (!t) return null;
  const { rows } = await db.query(`select u.id, u.email, u.name from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`, [sha256(t)]);
  return rows[0] || null;
}

/* ---------- Đăng nhập Google (OpenID Connect, authorization code) ---------- */
const callbackUrl = req => `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}/auth/google/callback`;
const redirect = (res, url, cookies = []) => res.writeHead(302, { Location: url, 'Set-Cookie': cookies }).end();
const loginError = (res, msg) => redirect(res, '/?login_error=' + encodeURIComponent(msg));

function googleStart(req, res) {
  const state = crypto.randomBytes(16).toString('base64url');
  const q = new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: callbackUrl(req), response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
  redirect(res, `${GOOGLE_AUTH_URL}?${q}`, [cookie(req, 'oauth_state', state, 600, '/auth')]);
}

async function googleCallback(req, res, q) {
  const state = readCookie(req, 'oauth_state');
  if (!state || q.get('state') !== state) return loginError(res, 'Phiên đăng nhập hết hạn, thử lại.');
  if (!q.get('code')) return loginError(res, 'Đã huỷ đăng nhập Google.');
  const r = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: q.get('code'), client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, redirect_uri: callbackUrl(req), grant_type: 'authorization_code' }),
  });
  if (!r.ok) return loginError(res, 'Google từ chối đăng nhập, thử lại.');
  // id_token nhận thẳng từ Google qua HTTPS nên không cần kiểm chữ ký (OIDC Core 3.1.3.7); vẫn kiểm các trường.
  const t = JSON.parse(Buffer.from((await r.json()).id_token.split('.')[1], 'base64url'));
  if (t.aud !== GOOGLE_CLIENT_ID || !['https://accounts.google.com', 'accounts.google.com'].includes(t.iss) || t.exp * 1000 < Date.now())
    return loginError(res, 'Thông tin đăng nhập không hợp lệ.');
  const email = String(t.email || '').toLowerCase();
  if (!t.email_verified) return loginError(res, 'Email Google chưa xác minh.');
  if (ALLOWED_EMAILS.length && !ALLOWED_EMAILS.includes(email)) return loginError(res, `${email} chưa được cấp quyền dùng trang này.`);
  const { rows } = await db.query(
    `insert into users (google_sub, email, name) values ($1, $2, $3)
     on conflict (google_sub) do update set email = excluded.email, name = excluded.name returning id`, [t.sub, email, t.name || '']);
  await db.query(`insert into states (user_id) values ($1) on conflict do nothing`, [rows[0].id]);
  redirect(res, '/', [await createSession(req, rows[0].id), cookie(req, 'oauth_state', '', 0, '/auth')]);
}

/* ---------- HTTP ---------- */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size <= limit) return chunks.push(c);
      req.removeAllListeners('data');
      req.resume();
      reject(Object.assign(new Error('Quá lớn'), { status: 413 }));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const readJson = async (req, limit) => {
  if (!req.headers['content-type']?.startsWith('application/json')) throw Object.assign(new Error('Cần JSON'), { status: 415 });
  return JSON.parse(await readBody(req, limit));
};
function send(res, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, ...headers }).end(body);
}
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json');

const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/lunar.js': 'lunar.js' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname;

  if (req.method === 'GET' && STATIC[p]) {
    const file = path.join(__dirname, STATIC[p]);
    return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)], { 'Cache-Control': 'no-cache' });
  }

  if (p === '/auth/google' && req.method === 'GET') return googleStart(req, res);
  if (p === '/auth/google/callback' && req.method === 'GET') return googleCallback(req, res, url.searchParams);

  if (p === '/api/logout' && req.method === 'POST') {
    const t = readCookie(req, 'sid');
    if (t) await db.query(`delete from sessions where token_hash = $1`, [sha256(t)]);
    res.setHeader('Set-Cookie', cookie(req, 'sid', '', 0));
    return json(res, 200, {});
  }

  // Từ đây trở xuống phải đăng nhập.
  const user = await userOf(req);
  if (!user) return json(res, 401, { error: 'Chưa đăng nhập.' });

  if (p === '/api/data' && req.method === 'GET') {
    const { rows } = await db.query(`select version, data from states where user_id = $1`, [user.id]);
    return json(res, 200, { email: user.email, name: user.name, ...rows[0] });
  }

  if (p === '/api/data' && req.method === 'PUT') {
    const body = await readJson(req, 10e6);
    if (!body?.data || typeof body.data !== 'object' || Array.isArray(body.data) || !Number.isInteger(body.version))
      return json(res, 400, { error: 'Dữ liệu không hợp lệ.' });
    // Chỉ ghi nếu client đang giữ đúng bản mới nhất; không thì trả bản mới nhất (409).
    const { rows } = await db.query(`update states set version = version + 1, data = $3 where user_id = $1 and version = $2 returning version`, [user.id, body.version, body.data]);
    if (!rows[0]) {
      const cur = await db.query(`select version, data from states where user_id = $1`, [user.id]);
      return json(res, 409, cur.rows[0]);
    }
    // Dọn ảnh không còn dùng (chừa ảnh mới tải trong 1 giờ, phòng lần lưu chứa nó chưa tới).
    const used = [...new Set(JSON.stringify(body.data).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) || [])];
    await db.query(`delete from images where user_id = $1 and created_at < now() - interval '1 hour' and not (id = any($2::uuid[]))`, [user.id, used]);
    return json(res, 200, { version: rows[0].version });
  }

  if (p === '/api/upload' && req.method === 'POST') {
    if (req.headers['content-type'] !== 'image/jpeg') return json(res, 415, { error: 'Chỉ nhận ảnh JPEG.' });
    const buf = await readBody(req, 5e6);
    const { rows } = await db.query(`select coalesce(sum(length(bytes)), 0)::bigint as total from images where user_id = $1`, [user.id]);
    if (+rows[0].total + buf.length > MAX_IMAGES_BYTES) return json(res, 413, { error: 'Đã hết dung lượng ảnh (50MB). Xoá bớt ảnh cũ.' });
    const id = crypto.randomUUID();
    await db.query(`insert into images (id, user_id, bytes) values ($1, $2, $3)`, [id, user.id, buf]);
    return json(res, 200, { url: '/img/' + id });
  }

  const img = /^\/img\/([0-9a-f-]{36})$/.exec(p);
  if (img && req.method === 'GET') {
    const { rows } = await db.query(`select bytes from images where id = $1 and user_id = $2`, [img[1], user.id]);
    if (!rows[0]) return send(res, 404, 'Không tìm thấy');
    return send(res, 200, rows[0].bytes, 'image/jpeg', { 'Cache-Control': 'private, max-age=31536000, immutable' });
  }

  send(res, 404, 'Không tìm thấy');
}

const server = http.createServer((req, res) => handle(req, res).catch(e => {
  const status = e.status || (e instanceof SyntaxError ? 400 : 500);
  if (status === 500) console.error(e);
  send(res, status, status === 500 ? 'Lỗi máy chủ' : e.message);
}));
server.ready = db.query(SCHEMA);

if (require.main === module) {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) { console.error('Thiếu GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.'); process.exit(1); }
  server.ready.then(
    () => server.listen(PORT, HOST, () => console.log(`Mở http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`)),
    e => { console.error('Không kết nối được database (DATABASE_URL):', e.message); process.exit(1); });
}
module.exports = { server, db };
