// Database layer: PostgreSQL when DATABASE_URL is set (Render), otherwise local SQLite (node:sqlite).
// All SQL is written with $1, $2 ... placeholders and works on both engines.
const path = require('path');
const fs = require('fs');

const usePg = !!process.env.DATABASE_URL;

const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income','expense')),
  color TEXT NOT NULL DEFAULT '#64748b'
);
CREATE TABLE IF NOT EXISTS transactions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('income','expense')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  txn_date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'cash',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_txn_user_date ON transactions(user_id, txn_date);
CREATE INDEX IF NOT EXISTS idx_cat_user ON categories(user_id);
`;

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income','expense')),
  color TEXT NOT NULL DEFAULT '#64748b'
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('income','expense')),
  amount REAL NOT NULL CHECK (amount > 0),
  txn_date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'cash',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_txn_user_date ON transactions(user_id, txn_date);
CREATE INDEX IF NOT EXISTS idx_cat_user ON categories(user_id);
`;

let pool = null;
let sqlite = null;

async function init() {
  if (usePg) {
    const { Pool } = require('pg');
    const url = process.env.DATABASE_URL;
    // Render internal URLs don't need SSL; external ones do.
    const needSsl = process.env.PGSSL === 'true' || /render\.com|neon\.tech|supabase\.(co|com)|sslmode=require/.test(url);
    // DB_SCHEMA lets Balanc share a database with other apps without table-name clashes.
    const schema = process.env.DB_SCHEMA || 'public';
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('DB_SCHEMA must be a lowercase identifier');
    const ssl = needSsl ? { rejectUnauthorized: false } : false;
    const setup = new Pool({ connectionString: url, ssl, max: 1 });
    await setup.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await setup.end();
    pool = new Pool({ connectionString: url, ssl, options: `-c search_path=${schema}` });
    await pool.query(PG_SCHEMA);
    await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS import_key TEXT;
      ALTER TABLE categories ADD COLUMN IF NOT EXISTS icon TEXT NOT NULL DEFAULT '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_import ON transactions(user_id, import_key);`);
    console.log(`[db] PostgreSQL connected (schema: ${schema})`);
  } else {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SQLITE !== 'true') {
      throw new Error(
        'DATABASE_URL is not set. On Render, add it under the service\'s Environment tab ' +
        '(SQLite data would be lost on every deploy).'
      );
    }
    const { DatabaseSync } = require('node:sqlite');
    const dir = path.join(__dirname, 'data');
    fs.mkdirSync(dir, { recursive: true });
    const file = process.env.SQLITE_FILE || path.join(dir, 'balanc.db');
    sqlite = new DatabaseSync(file);
    sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    sqlite.exec(SQLITE_SCHEMA);
    const cols = sqlite.prepare('PRAGMA table_info(transactions)').all().map((c) => c.name);
    if (!cols.includes('import_key')) sqlite.exec('ALTER TABLE transactions ADD COLUMN import_key TEXT');
    const catCols = sqlite.prepare('PRAGMA table_info(categories)').all().map((c) => c.name);
    if (!catCols.includes('icon')) sqlite.exec("ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT ''");
    sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_import ON transactions(user_id, import_key)');
    console.log('[db] SQLite (local) at', file);
  }
}

function normalizeRow(row) {
  if (!row) return row;
  const out = { ...row };
  for (const k of Object.keys(out)) {
    // numeric columns from pg come back as strings
    if (['amount', 'total', 'income', 'expense', 'balance'].includes(k) && out[k] !== null) {
      out[k] = Number(out[k]);
    }
    if (['count', 'id', 'user_id', 'category_id'].includes(k) && out[k] !== null && typeof out[k] !== 'number') {
      out[k] = Number(out[k]);
    }
  }
  return out;
}

async function query(sql, params = []) {
  if (usePg) {
    const res = await pool.query(sql, params);
    return res.rows.map(normalizeRow);
  }
  const stmt = sqlite.prepare(sql.replace(/\$(\d+)/g, '?$1'));
  const isRead = /^\s*(select|with)\b/i.test(sql) || /\breturning\b/i.test(sql);
  if (isRead) return stmt.all(...params).map(normalizeRow);
  stmt.run(...params);
  return [];
}

async function one(sql, params) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

module.exports = { init, query, one, usePg };
