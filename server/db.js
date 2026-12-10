import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');

export const DB_PATH = process.env.LEDGERSYNC_DB || path.join(DATA_DIR, 'ledgersync.db');
if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  institution     TEXT,
  type            TEXT    NOT NULL DEFAULT 'bank',
  color           TEXT    NOT NULL DEFAULT '#7c5cff',
  opening_balance INTEGER NOT NULL DEFAULT 0,          -- minor units (paise / cents)
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS imports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source      TEXT    NOT NULL CHECK (source IN ('bank','ledger')),
  filename    TEXT,
  row_count   INTEGER NOT NULL DEFAULT 0,
  skipped     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source      TEXT    NOT NULL CHECK (source IN ('bank','ledger')),
  date        TEXT    NOT NULL,                          -- YYYY-MM-DD
  description TEXT    NOT NULL,
  amount      INTEGER NOT NULL,                          -- signed minor units: + money in, - money out
  category    TEXT,
  reference   TEXT,
  import_id   INTEGER REFERENCES imports(id) ON DELETE SET NULL,
  fingerprint TEXT,                                      -- de-duplicates re-imported rows
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tx_account_source ON transactions(account_id, source, date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_fingerprint ON transactions(account_id, source, fingerprint);

CREATE TABLE IF NOT EXISTS matches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  bank_id     INTEGER NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  ledger_id   INTEGER NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  score       REAL    NOT NULL DEFAULT 1,
  status      TEXT    NOT NULL CHECK (status IN ('suggested','auto','confirmed','manual')),
  reasons     TEXT,                                      -- JSON array of human-readable reasons
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rejected_pairs (
  bank_id   INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  ledger_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  PRIMARY KEY (bank_id, ledger_id)
);

CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  message     TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Per-account matching rules (added later, so older databases get the columns on start-up).
// NULL means "use the global setting".
const accountCols = new Set(db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name));
for (const [col, type] of [['date_window', 'INTEGER'], ['amount_tolerance', 'REAL'], ['auto_threshold', 'REAL']]) {
  if (!accountCols.has(col)) db.exec(`ALTER TABLE accounts ADD COLUMN ${col} ${type}`);
}

/** Run fn inside a transaction; rolls back on throw. Nested calls join the outer transaction. */
let txDepth = 0;
export function tx(fn) {
  if (txDepth > 0) return fn();
  db.exec('BEGIN');
  txDepth++;
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    txDepth--;
  }
}

export function logActivity(type, message, accountId = null) {
  db.prepare('INSERT INTO activity (account_id, type, message) VALUES (?, ?, ?)').run(accountId, type, message);
}

export const DEFAULT_SETTINGS = {
  currency: 'INR',
  locale: 'en-IN',
  dateFormat: 'auto',      // auto | DMY | MDY | YMD — how ambiguous CSV dates are read
  dateWindow: '4',         // days either side a bank line may differ from the book entry
  autoThreshold: '0.8',    // confidence at/above which matches are accepted without review
  amountTolerance: '3',    // % a bank line's amount may differ from the book entry and still be suggested
};

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export function setSettings(patch) {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(patch)) {
    if (k in DEFAULT_SETTINGS) stmt.run(k, String(v));
  }
  return getSettings();
}
