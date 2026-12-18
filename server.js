const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SECRET = process.env.SESSION_SECRET || (IS_PROD ? null : 'dev-secret-change-me');
const ALLOW_REGISTER = (process.env.ALLOW_REGISTER || 'true') !== 'false';
const SESSION_DAYS = 7;

if (!SECRET) {
  console.error('SESSION_SECRET is required in production');
  process.exit(1);
}

app.set('trust proxy', 1); // Render sits behind a proxy
const jsonSmall = express.json({ limit: '100kb' });
const jsonLarge = express.json({ limit: '10mb' });
app.use((req, res, next) => (req.path === '/api/import' ? jsonLarge : jsonSmall)(req, res, next));
app.use(cookieParser());

// ---------- helpers ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = ['income', 'expense'];
const METHODS = ['cash', 'transfer', 'card', 'other'];

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

function setSession(res, userId) {
  const token = sign({ uid: userId, exp: Date.now() + SESSION_DAYS * 864e5 });
  res.cookie('session', token, {
    httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: SESSION_DAYS * 864e5,
  });
}

function auth(req, res, next) {
  const payload = verify(req.cookies.session);
  if (!payload) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
  req.userId = payload.uid;
  next();
}

function parseAmount(v) {
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n) || n <= 0 || n > 1e12) throw new HttpError(400, 'จำนวนเงินไม่ถูกต้อง');
  return n;
}

function parseDate(v, field = 'วันที่') {
  if (!DATE_RE.test(v || '') || Number.isNaN(Date.parse(v))) throw new HttpError(400, `${field}ไม่ถูกต้อง`);
  return v;
}

function rangeFromQuery(q) {
  const today = new Date().toISOString().slice(0, 10);
  const from = q.from && DATE_RE.test(q.from) ? q.from : today.slice(0, 8) + '01';
  const to = q.to && DATE_RE.test(q.to) ? q.to : today;
  return { from, to };
}

const DEFAULT_CATEGORIES = [
  ['เงินเดือน', 'income', '#16a34a'],
  ['รายได้เสริม', 'income', '#22c55e'],
  ['ขายสินค้า/บริการ', 'income', '#0ea5e9'],
  ['ดอกเบี้ย/เงินปันผล', 'income', '#14b8a6'],
  ['รายรับอื่น ๆ', 'income', '#84cc16'],
  ['อาหาร/เครื่องดื่ม', 'expense', '#ef4444'],
  ['เดินทาง', 'expense', '#f97316'],
  ['ที่พัก/ค่าเช่า', 'expense', '#a855f7'],
  ['สาธารณูปโภค', 'expense', '#eab308'],
  ['ช้อปปิ้ง', 'expense', '#ec4899'],
  ['สุขภาพ', 'expense', '#06b6d4'],
  ['การศึกษา', 'expense', '#6366f1'],
  ['รายจ่ายอื่น ๆ', 'expense', '#64748b'],
];

// ---------- health ----------
app.get('/api/health', wrap(async (req, res) => {
  await db.query('SELECT 1 AS ok');
  res.json({ ok: true, db: db.usePg ? 'postgres' : 'sqlite' });
}));

// ---------- auth ----------
app.get('/api/auth/config', (req, res) => res.json({ allowRegister: ALLOW_REGISTER }));

app.post('/api/auth/register', wrap(async (req, res) => {
  if (!ALLOW_REGISTER) throw new HttpError(403, 'ปิดการสมัครสมาชิก');
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const displayName = String(req.body.display_name || username).trim().slice(0, 100);
  if (!/^[a-z0-9_.@+-]{3,100}$/.test(username)) throw new HttpError(400, 'ชื่อผู้ใช้ใช้ได้เฉพาะภาษาอังกฤษตัวเล็ก ตัวเลข หรืออีเมล (ห้ามมีช่องว่าง/ภาษาไทย) ยาว 3 ตัวขึ้นไป');
  if (password.length < 6) throw new HttpError(400, 'รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร');
  if (await db.one('SELECT id FROM users WHERE username = $1', [username])) {
    throw new HttpError(409, 'ชื่อผู้ใช้นี้ถูกใช้แล้ว');
  }
  const hash = await bcrypt.hash(password, 10);
  const user = await db.one(
    'INSERT INTO users (username, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id, username, display_name',
    [username, hash, displayName]
  );
  for (const [name, type, color] of DEFAULT_CATEGORIES) {
    await db.query('INSERT INTO categories (user_id, name, type, color) VALUES ($1, $2, $3, $4)', [user.id, name, type, color]);
  }
  setSession(res, user.id);
  res.status(201).json(user);
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const user = await db.one('SELECT * FROM users WHERE username = $1', [username]);
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) {
    throw new HttpError(401, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  }
  setSession(res, user.id);
  res.json({ id: user.id, username: user.username, display_name: user.display_name });
}));

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('session');
  res.json({ ok: true });
});

app.get('/api/auth/me', auth, wrap(async (req, res) => {
  const user = await db.one('SELECT id, username, display_name FROM users WHERE id = $1', [req.userId]);
  if (!user) throw new HttpError(401, 'กรุณาเข้าสู่ระบบ');
  res.json(user);
}));

app.post('/api/auth/password', auth, wrap(async (req, res) => {
  const user = await db.one('SELECT * FROM users WHERE id = $1', [req.userId]);
  if (!(await bcrypt.compare(String(req.body.current || ''), user.password_hash))) {
    throw new HttpError(400, 'รหัสผ่านเดิมไม่ถูกต้อง');
  }
  const next = String(req.body.password || '');
  if (next.length < 6) throw new HttpError(400, 'รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัวอักษร');
  await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(next, 10), req.userId]);
  res.json({ ok: true });
}));

// ---------- categories ----------
app.get('/api/categories', auth, wrap(async (req, res) => {
  const rows = await db.query(
    `SELECT c.id, c.name, c.type, c.color, c.icon,
            (SELECT COUNT(*) FROM transactions t WHERE t.category_id = c.id) AS count
       FROM categories c WHERE c.user_id = $1 ORDER BY c.type, c.name`,
    [req.userId]
  );
  res.json(rows);
}));

function categoryInput(body) {
  const name = String(body.name || '').trim().slice(0, 60);
  const type = String(body.type || '');
  const color = /^#[0-9a-fA-F]{6}$/.test(body.color || '') ? body.color : '#64748b';
  if (!name) throw new HttpError(400, 'กรุณาระบุชื่อหมวดหมู่');
  if (!TYPES.includes(type)) throw new HttpError(400, 'ประเภทไม่ถูกต้อง');
  // icon: one emoji chosen in the UI; empty = pick automatically from the name (client side)
  const icon = String(body.icon || '').replace(/[<>"'&s]/g, '').slice(0, 16);
  return { name, type, color, icon };
}

app.post('/api/categories', auth, wrap(async (req, res) => {
  const c = categoryInput(req.body);
  const row = await db.one(
    'INSERT INTO categories (user_id, name, type, color, icon) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, type, color, icon',
    [req.userId, c.name, c.type, c.color, c.icon]
  );
  res.status(201).json(row);
}));

app.put('/api/categories/:id', auth, wrap(async (req, res) => {
  const c = categoryInput(req.body);
  const row = await db.one(
    'UPDATE categories SET name = $1, type = $2, color = $3, icon = $4 WHERE id = $5 AND user_id = $6 RETURNING id, name, type, color, icon',
    [c.name, c.type, c.color, c.icon, Number(req.params.id), req.userId]
  );
  if (!row) throw new HttpError(404, 'ไม่พบหมวดหมู่');
  res.json(row);
}));

app.delete('/api/categories/:id', auth, wrap(async (req, res) => {
  const row = await db.one('SELECT id FROM categories WHERE id = $1 AND user_id = $2', [Number(req.params.id), req.userId]);
  if (!row) throw new HttpError(404, 'ไม่พบหมวดหมู่');
  await db.query('UPDATE transactions SET category_id = NULL WHERE category_id = $1 AND user_id = $2', [row.id, req.userId]);
  await db.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [row.id, req.userId]);
  res.json({ ok: true });
}));

// ---------- transactions ----------
function buildTxnFilter(req) {
  const { from, to } = rangeFromQuery(req.query);
  const where = ['t.user_id = $1', 't.txn_date >= $2', 't.txn_date <= $3'];
  const params = [req.userId, from, to];
  if (TYPES.includes(req.query.type)) {
    params.push(req.query.type);
    where.push(`t.type = $${params.length}`);
  }
  if (req.query.category_id) {
    if (req.query.category_id === 'none') where.push('t.category_id IS NULL');
    else {
      params.push(Number(req.query.category_id));
      where.push(`t.category_id = $${params.length}`);
    }
  }
  if (METHODS.includes(req.query.method)) {
    params.push(req.query.method);
    where.push(`t.method = $${params.length}`);
  }
  if (req.query.q) {
    params.push(`%${String(req.query.q).toLowerCase()}%`);
    where.push(`LOWER(t.description) LIKE $${params.length}`);
  }
  return { where: where.join(' AND '), params, from, to };
}

const TXN_SELECT = `SELECT t.id, t.type, t.amount, t.txn_date, t.description, t.method, t.category_id,
       c.name AS category_name, c.color AS category_color, c.icon AS category_icon
  FROM transactions t LEFT JOIN categories c ON c.id = t.category_id`;

app.get('/api/transactions', auth, wrap(async (req, res) => {
  const { where, params } = buildTxnFilter(req);
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const totals = await db.one(
    `SELECT COUNT(*) AS count,
            COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE 0 END), 0) AS income,
            COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount ELSE 0 END), 0) AS expense
       FROM transactions t WHERE ${where}`,
    params
  );
  const rows = await db.query(
    `${TXN_SELECT} WHERE ${where} ORDER BY t.txn_date DESC, t.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    params
  );
  res.json({ items: rows, total: totals.count, income: totals.income, expense: totals.expense, page, limit });
}));

async function txnInput(req) {
  const type = String(req.body.type || '');
  if (!TYPES.includes(type)) throw new HttpError(400, 'ประเภทไม่ถูกต้อง');
  const amount = parseAmount(req.body.amount);
  const txnDate = parseDate(req.body.txn_date);
  const description = String(req.body.description || '').trim().slice(0, 300);
  const method = METHODS.includes(req.body.method) ? req.body.method : 'cash';
  let categoryId = req.body.category_id ? Number(req.body.category_id) : null;
  if (categoryId) {
    const cat = await db.one('SELECT id, type FROM categories WHERE id = $1 AND user_id = $2', [categoryId, req.userId]);
    if (!cat) throw new HttpError(400, 'ไม่พบหมวดหมู่');
    if (cat.type !== type) throw new HttpError(400, 'หมวดหมู่ไม่ตรงกับประเภทรายการ');
  }
  return { type, amount, txnDate, description, method, categoryId };
}

app.post('/api/transactions', auth, wrap(async (req, res) => {
  const t = await txnInput(req);
  const row = await db.one(
    `INSERT INTO transactions (user_id, category_id, type, amount, txn_date, description, method)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [req.userId, t.categoryId, t.type, t.amount, t.txnDate, t.description, t.method]
  );
  res.status(201).json(await db.one(`${TXN_SELECT} WHERE t.id = $1`, [row.id]));
}));

app.put('/api/transactions/:id', auth, wrap(async (req, res) => {
  const t = await txnInput(req);
  const row = await db.one(
    `UPDATE transactions SET category_id = $1, type = $2, amount = $3, txn_date = $4, description = $5, method = $6
      WHERE id = $7 AND user_id = $8 RETURNING id`,
    [t.categoryId, t.type, t.amount, t.txnDate, t.description, t.method, Number(req.params.id), req.userId]
  );
  if (!row) throw new HttpError(404, 'ไม่พบรายการ');
  res.json(await db.one(`${TXN_SELECT} WHERE t.id = $1`, [row.id]));
}));

app.delete('/api/transactions/:id', auth, wrap(async (req, res) => {
  const row = await db.one('DELETE FROM transactions WHERE id = $1 AND user_id = $2 RETURNING id', [Number(req.params.id), req.userId]);
  if (!row) throw new HttpError(404, 'ไม่พบรายการ');
  res.json({ ok: true });
}));

// ---------- import ----------
// Body: { source, items: [{ type, amount, txn_date, description, method, category_name, import_key }] }
// Rows are parsed in the browser (MoneyPod .xlsx, Balanc .csv); the server validates, creates missing
// categories and skips rows whose import_key was already imported, so re-importing a file is safe.
const IMPORT_COLORS = ['#0284c7', '#f97316', '#a855f7', '#14b8a6', '#eab308', '#ec4899', '#6366f1', '#84cc16', '#06b6d4', '#f43f5e', '#64748b'];
const MAX_IMPORT_ROWS = 20000;

app.post('/api/import', auth, wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) throw new HttpError(400, 'ไม่พบรายการที่จะนำเข้า');
  if (items.length > MAX_IMPORT_ROWS) throw new HttpError(400, `นำเข้าได้ครั้งละไม่เกิน ${MAX_IMPORT_ROWS.toLocaleString()} รายการ`);

  // validate everything first, so a bad row stops the import before anything is written
  const rows = items.map((it, i) => {
    try {
      const type = String(it.type || '');
      if (!TYPES.includes(type)) throw new HttpError(400, 'ประเภทไม่ถูกต้อง');
      return {
        type,
        amount: parseAmount(it.amount),
        txnDate: parseDate(it.txn_date),
        description: String(it.description || '').trim().slice(0, 300),
        method: METHODS.includes(it.method) ? it.method : 'cash',
        categoryName: String(it.category_name || '').trim().slice(0, 60),
        importKey: it.import_key ? String(it.import_key).slice(0, 200) : null,
      };
    } catch (err) {
      throw new HttpError(400, `แถวที่ ${i + 1}: ${err.message}`);
    }
  });

  // resolve categories by name + type, creating the missing ones
  const existing = await db.query('SELECT id, name, type FROM categories WHERE user_id = $1', [req.userId]);
  const catMap = new Map(existing.map((c) => [`${c.type}|${c.name.toLowerCase()}`, c.id]));
  const createdCategories = [];
  for (const r of rows) {
    if (!r.categoryName) continue;
    const key = `${r.type}|${r.categoryName.toLowerCase()}`;
    if (!catMap.has(key)) {
      const color = IMPORT_COLORS[createdCategories.length % IMPORT_COLORS.length];
      const c = await db.one(
        'INSERT INTO categories (user_id, name, type, color) VALUES ($1, $2, $3, $4) RETURNING id',
        [req.userId, r.categoryName, r.type, color]
      );
      catMap.set(key, c.id);
      createdCategories.push(r.categoryName);
    }
    r.categoryId = catMap.get(key);
  }

  // insert in chunks; ON CONFLICT skips rows already imported (same user + import_key)
  let imported = 0;
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const params = [];
    const values = chunk.map((r) => {
      params.push(req.userId, r.categoryId || null, r.type, r.amount, r.txnDate, r.description, r.method, r.importKey);
      const b = params.length - 8;
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8})`;
    });
    const inserted = await db.query(
      `INSERT INTO transactions (user_id, category_id, type, amount, txn_date, description, method, import_key)
       VALUES ${values.join(', ')} ON CONFLICT DO NOTHING RETURNING id`,
      params
    );
    imported += inserted.length;
  }

  res.json({ received: rows.length, imported, skipped: rows.length - imported, created_categories: createdCategories });
}));

// ---------- reports ----------
app.get('/api/reports/summary', auth, wrap(async (req, res) => {
  const { where, params, from, to } = buildTxnFilter(req);
  const sumCols = `COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE 0 END), 0) AS income,
                   COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount ELSE 0 END), 0) AS expense,
                   COUNT(*) AS count`;

  const totals = await db.one(`SELECT ${sumCols} FROM transactions t WHERE ${where}`, params);

  // balance carried forward from before the range (all-time, ignoring other filters)
  const opening = await db.one(
    `SELECT COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) AS balance
       FROM transactions WHERE user_id = $1 AND txn_date < $2`,
    [req.userId, from]
  );

  const byCategory = await db.query(
    `SELECT t.type, t.category_id, COALESCE(c.name, 'ไม่ระบุหมวดหมู่') AS name, COALESCE(c.color, '#94a3b8') AS color, COALESCE(c.icon, '') AS icon,
            SUM(t.amount) AS total, COUNT(*) AS count
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE ${where}
      GROUP BY t.type, t.category_id, c.name, c.color, c.icon
      ORDER BY t.type, total DESC`,
    params
  );

  const byMonth = await db.query(
    `SELECT SUBSTR(t.txn_date, 1, 7) AS period, ${sumCols}
       FROM transactions t WHERE ${where} GROUP BY SUBSTR(t.txn_date, 1, 7) ORDER BY period`,
    params
  );

  const byDay = await db.query(
    `SELECT t.txn_date AS period, ${sumCols}
       FROM transactions t WHERE ${where} GROUP BY t.txn_date ORDER BY period`,
    params
  );

  const byMethod = await db.query(
    `SELECT t.method, ${sumCols} FROM transactions t WHERE ${where} GROUP BY t.method ORDER BY t.method`,
    params
  );

  const topExpenses = await db.query(
    `${TXN_SELECT} WHERE ${where} AND t.type = 'expense' ORDER BY t.amount DESC, t.id DESC LIMIT 10`,
    params
  );

  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1);
  res.json({
    range: { from, to, days },
    totals: { ...totals, net: totals.income - totals.expense },
    opening_balance: opening.balance,
    closing_balance: opening.balance + totals.income - totals.expense,
    avg_daily_expense: totals.expense / days,
    byCategory, byMonth, byDay, byMethod, topExpenses,
  });
}));

app.get('/api/reports/export.csv', auth, wrap(async (req, res) => {
  const { where, params, from, to } = buildTxnFilter(req);
  const rows = await db.query(`${TXN_SELECT} WHERE ${where} ORDER BY t.txn_date, t.id`, params);
  const methodTh = { cash: 'เงินสด', transfer: 'โอน', card: 'บัตร', other: 'อื่น ๆ' };
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
  };
  const lines = [['วันที่', 'ประเภท', 'หมวดหมู่', 'รายละเอียด', 'ช่องทาง', 'รายรับ', 'รายจ่าย'].join(',')];
  let inc = 0, exp = 0;
  for (const r of rows) {
    if (r.type === 'income') inc += r.amount; else exp += r.amount;
    lines.push([
      r.txn_date, r.type === 'income' ? 'รายรับ' : 'รายจ่าย', esc(r.category_name || 'ไม่ระบุ'),
      esc(r.description), methodTh[r.method] || r.method,
      r.type === 'income' ? r.amount.toFixed(2) : '', r.type === 'expense' ? r.amount.toFixed(2) : '',
    ].join(','));
  }
  lines.push(['', '', '', 'รวม', '', inc.toFixed(2), exp.toFixed(2)].join(','));
  lines.push(['', '', '', 'คงเหลือสุทธิ', '', (inc - exp).toFixed(2), ''].join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="balanc_${from}_${to}.csv"`);
  res.send('﻿' + lines.join('\r\n')); // BOM so Excel reads Thai correctly
}));

// ---------- static + errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'ไม่พบ API' }));
// no-cache = browsers always check for a newer file (cheap 304 via ETag), so a deploy shows up immediately
// index.html links app.js/style.css with ?v=<hash of their contents>, so every deploy gets new URLs
// and a browser can never pair a new page with an old cached script.
const PUBLIC_DIR = path.join(__dirname, 'public');
const ASSET_VERSION = crypto.createHash('sha1')
  .update(['app.js', 'style.css', 'logo.svg'].map((f) => fs.readFileSync(path.join(PUBLIC_DIR, f))).join(''))
  .digest('hex').slice(0, 10);
const INDEX_HTML = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').split('__V__').join(ASSET_VERSION);
const sendIndex = (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(INDEX_HTML);
app.get(['/', '/index.html'], sendIndex);
app.use(express.static(PUBLIC_DIR, { index: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.get('*', sendIndex);

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'เกิดข้อผิดพลาดในระบบ' : err.message });
});

db.init()
  .then(() => app.listen(PORT, () => console.log(`Balanc running on http://localhost:${PORT}`)))
  .catch((err) => {
    console.error('Failed to start:', err);
    process.exit(1);
  });
