import express from 'express';
import { db, tx, logActivity, getSettings, setSettings } from './db.js';
import { parseCSV, findHeaderRow, detectMapping, buildTransactions } from './csv.js';
import { runMatching } from './matcher.js';
import { getSummary } from './summary.js';
import { seedDemo } from './seed.js';
import { parseDate } from './dates.js';

export const api = express.Router();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (msg) => new HttpError(404, msg);
const optId = (v) => (v === undefined || v === null || v === '' || v === 'all' ? null : Number(v));
// 'entry' → 'entries', 'match' → 'matches', 'line' → 'lines'
const pluralWord = (w) => (/[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/.test(w) ? `${w}es` : `${w}s`);
const fmtCount = (n, word) => `${n} ${n === 1 ? word : pluralWord(word)}`;

const getAccount = (id) => {
  const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(Number(id));
  if (!a) throw notFound('Account not found');
  return a;
};
const getTxn = (id) => {
  const t = db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(id));
  if (!t) throw notFound('Transaction not found');
  return t;
};

// ---------------------------------------------------------------- summary & settings
api.get('/summary', (req, res) => res.json(getSummary(optId(req.query.accountId), req.query.days)));

api.get('/settings', (_req, res) => res.json(getSettings()));
api.put('/settings', (req, res) => {
  const s = req.body ?? {};
  if (s.dateWindow !== undefined && !(Number(s.dateWindow) >= 0 && Number(s.dateWindow) <= 30)) throw bad('Date window must be 0–30 days');
  if (s.autoThreshold !== undefined && !(Number(s.autoThreshold) >= 0.5 && Number(s.autoThreshold) <= 1)) throw bad('Auto-match threshold must be between 0.5 and 1');
  if (s.amountTolerance !== undefined && !(Number(s.amountTolerance) >= 0 && Number(s.amountTolerance) <= 10)) throw bad('Amount tolerance must be 0–10%');
  if (s.currency !== undefined && !/^[A-Z]{3}$/.test(s.currency)) throw bad('Currency must be a 3-letter ISO code');
  res.json(setSettings(s));
});

// ---------------------------------------------------------------- accounts
const ACCOUNT_STATS = `
  SELECT a.*,
    (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id AND t.source = 'bank') bank_count,
    (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id AND t.source = 'ledger') ledger_count,
    a.opening_balance + (SELECT COALESCE(SUM(amount),0) FROM transactions t WHERE t.account_id = a.id AND t.source = 'bank') bank_balance,
    a.opening_balance + (SELECT COALESCE(SUM(amount),0) FROM transactions t WHERE t.account_id = a.id AND t.source = 'ledger') book_balance,
    (SELECT COUNT(*) FROM matches m WHERE m.account_id = a.id AND m.status IN ('auto','confirmed','manual')) matched,
    (SELECT COUNT(*) FROM matches m WHERE m.account_id = a.id AND m.status = 'suggested') suggested,
    (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id
       AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.bank_id = t.id OR m.ledger_id = t.id)) unmatched,
    (SELECT MAX(created_at) FROM imports i WHERE i.account_id = a.id) last_import
  FROM accounts a`;

api.get('/accounts', (_req, res) => res.json(db.prepare(`${ACCOUNT_STATS} ORDER BY a.id`).all()));

api.post('/accounts', (req, res) => {
  const { name, institution = '', type = 'bank', color = '#7c5cff', openingBalance = 0 } = req.body ?? {};
  if (!name?.trim()) throw bad('Account name is required');
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw bad('Color must be a hex value');
  const r = db.prepare('INSERT INTO accounts (name, institution, type, color, opening_balance) VALUES (?, ?, ?, ?, ?)')
    .run(name.trim(), institution.trim(), type, color, Math.round(Number(openingBalance || 0) * 100));
  logActivity('account', `Added account “${name.trim()}”`, Number(r.lastInsertRowid));
  res.status(201).json(db.prepare(`${ACCOUNT_STATS} WHERE a.id = ?`).get(Number(r.lastInsertRowid)));
});

api.patch('/accounts/:id', (req, res) => {
  const a = getAccount(req.params.id);
  const b = req.body ?? {};
  // Matching rules: a number overrides the global setting for this account, null/'' goes back to it.
  const RULES = {
    dateWindow: ['date_window', 0, 30, 'Date window must be 0–30 days'],
    amountTolerance: ['amount_tolerance', 0, 10, 'Amount tolerance must be 0–10%'],
    autoThreshold: ['auto_threshold', 0.5, 1, 'Auto-match threshold must be between 0.5 and 1'],
  };
  const ruleUpdates = Object.entries(RULES).filter(([key]) => key in b).map(([key, [col, min, max, msg]]) => {
    const v = b[key] === null || b[key] === '' ? null : Number(b[key]);
    if (v !== null && !(v >= min && v <= max)) throw bad(msg); // validate everything before writing anything
    return [col, v];
  });
  for (const [col, v] of ruleUpdates) db.prepare(`UPDATE accounts SET ${col} = ? WHERE id = ?`).run(v, a.id);
  db.prepare('UPDATE accounts SET name = ?, institution = ?, type = ?, color = ?, opening_balance = ? WHERE id = ?').run(
    b.name?.trim() || a.name,
    b.institution ?? a.institution,
    b.type ?? a.type,
    /^#[0-9a-f]{6}$/i.test(b.color ?? '') ? b.color : a.color,
    b.openingBalance !== undefined ? Math.round(Number(b.openingBalance) * 100) : a.opening_balance,
    a.id,
  );
  res.json(db.prepare(`${ACCOUNT_STATS} WHERE a.id = ?`).get(a.id));
});

api.delete('/accounts/:id', (req, res) => {
  const a = getAccount(req.params.id);
  db.prepare('DELETE FROM accounts WHERE id = ?').run(a.id);
  logActivity('account', `Deleted account “${a.name}” and its transactions`);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- transactions
const TXN_SELECT = `
  SELECT * FROM (
    SELECT t.*, a.name account_name, a.color account_color,
      COALESCE(mb.status, ml.status) match_status,
      COALESCE(mb.id, ml.id) match_id,
      COALESCE(mb.score, ml.score) match_score
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN matches mb ON mb.bank_id = t.id
    LEFT JOIN matches ml ON ml.ledger_id = t.id
  ) x`;

// Shared by the list and the CSV export so both always see the same rows.
function txnQuery(query) {
  const { source, status, q, from, to } = query;
  const accountId = optId(query.accountId);
  const sortCols = { date: 'date', amount: 'amount', description: 'description' };
  const sort = sortCols[query.sort] ?? 'date';
  const dir = query.dir === 'asc' ? 'ASC' : 'DESC';

  const cond = [], params = [];
  if (accountId) { cond.push('account_id = ?'); params.push(accountId); }
  if (source === 'bank' || source === 'ledger') { cond.push('source = ?'); params.push(source); }
  if (status === 'matched') cond.push("match_status IN ('auto','confirmed','manual')");
  else if (status === 'suggested') cond.push("match_status = 'suggested'");
  else if (status === 'unmatched') cond.push('match_status IS NULL');
  if (q?.trim()) {
    cond.push('(description LIKE ? OR reference LIKE ? OR category LIKE ? OR CAST(abs(amount)/100.0 AS TEXT) LIKE ?)');
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (from) { cond.push('date >= ?'); params.push(from); }
  if (to) { cond.push('date <= ?'); params.push(to); }
  const whereSql = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return { whereSql, params, orderSql: `ORDER BY ${sort} ${dir}, id DESC` };
}

const csvCell = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const STATUS_LABEL = { auto: 'matched (auto)', confirmed: 'matched (confirmed)', manual: 'matched (manual)', suggested: 'needs review' };

api.get('/transactions', (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(5, Number(req.query.pageSize) || 25));
  const { whereSql, params, orderSql } = txnQuery(req.query);

  const total = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) s FROM (${TXN_SELECT} ${whereSql})`).get(...params);
  const rows = db.prepare(`${TXN_SELECT} ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  res.json({ rows, total: total.c, sum: total.s, page, pageSize });
});

// Same filters and sort as the list, but every matching row (no paging), as CSV.
api.get('/transactions/export', (req, res) => {
  const { whereSql, params, orderSql } = txnQuery(req.query);
  const lines = [['Date', 'Account', 'Source', 'Description', 'Reference', 'Category', 'Amount', 'Status', 'Confidence']];
  for (const t of db.prepare(`${TXN_SELECT} ${whereSql} ${orderSql}`).all(...params)) {
    lines.push([
      t.date, t.account_name, t.source === 'bank' ? 'bank' : 'books', t.description, t.reference, t.category,
      (t.amount / 100).toFixed(2), STATUS_LABEL[t.match_status] ?? 'unmatched',
      t.match_score == null ? '' : Math.round(t.match_score * 100) + '%',
    ]);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ledgersync-transactions-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(lines.map((l) => l.map(csvCell).join(',')).join('\n'));
});

/** Categories already in use, most-used first — feeds the category pickers alongside the built-in list. */
api.get('/categories', (req, res) => {
  const accountId = optId(req.query.accountId);
  res.json(db.prepare(`
    SELECT TRIM(category) category, COUNT(*) n FROM transactions
    WHERE TRIM(COALESCE(category, '')) != '' ${accountId ? 'AND account_id = ?' : ''}
    GROUP BY TRIM(category) ORDER BY n DESC, category`).all(...(accountId ? [accountId] : [])));
});

function insertTxn({ accountId, source, date, description, amount, category = null, reference = null }) {
  const r = db.prepare('INSERT INTO transactions (account_id, source, date, description, amount, category, reference) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(accountId, source, date, description, amount, category, reference);
  return Number(r.lastInsertRowid);
}

api.post('/transactions', (req, res) => {
  const b = req.body ?? {};
  const account = getAccount(b.accountId);
  if (!['bank', 'ledger'].includes(b.source)) throw bad('Source must be bank or ledger');
  const date = parseDate(b.date, 'DMY');
  if (!date) throw bad('A valid date is required');
  if (!b.description?.trim()) throw bad('Description is required');
  const amount = Math.round(Number(b.amount) * 100);
  if (!amount) throw bad('Amount must be a non-zero number');
  const id = insertTxn({ accountId: account.id, source: b.source, date, description: b.description.trim(), amount, category: b.category || null, reference: String(b.reference ?? '').trim() || null });
  logActivity('entry', `Added ${b.source === 'bank' ? 'bank line' : 'book entry'} “${b.description.trim()}”`, account.id);
  const matching = runMatching(account.id, { quiet: true });
  res.status(201).json({ id, matching });
});

/** "Add to books": create a ledger entry mirroring an unmatched bank line, and match them. */
api.post('/transactions/:id/book', (req, res) => {
  const bank = getTxn(req.params.id);
  if (bank.source !== 'bank') throw bad('Only bank lines can be booked');
  if (db.prepare('SELECT 1 FROM matches WHERE bank_id = ?').get(bank.id)) throw bad('This bank line is already matched');
  const { category = null, description } = req.body ?? {};
  const id = tx(() => {
    const ledgerId = insertTxn({
      accountId: bank.account_id, source: 'ledger', date: bank.date,
      description: description?.trim() || bank.description, amount: bank.amount, category, reference: bank.reference,
    });
    db.prepare("INSERT INTO matches (account_id, bank_id, ledger_id, score, status, reasons) VALUES (?, ?, ?, 1, 'confirmed', ?)")
      .run(bank.account_id, bank.id, ledgerId, JSON.stringify(['Booked from bank line']));
    logActivity('book', `Booked “${bank.description}” to ${category || 'books'}`, bank.account_id);
    return ledgerId;
  });
  res.status(201).json({ ledgerId: id });
});

api.patch('/transactions/:id', (req, res) => {
  const t = getTxn(req.params.id);
  const b = req.body ?? {};
  db.prepare('UPDATE transactions SET category = ?, description = ? WHERE id = ?')
    .run(b.category !== undefined ? b.category || null : t.category, b.description?.trim() || t.description, t.id);
  res.json(getTxn(t.id));
});

api.delete('/transactions/:id', (req, res) => {
  const t = getTxn(req.params.id);
  db.prepare('DELETE FROM transactions WHERE id = ?').run(t.id);
  logActivity('delete', `Deleted ${t.source === 'bank' ? 'bank line' : 'book entry'} “${t.description}”`, t.account_id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- import
api.post('/import/preview', (req, res) => {
  const { csv, mapping: userMapping, dateFormat, invert = false } = req.body ?? {};
  if (!csv?.trim()) throw bad('The file is empty');
  const rows = parseCSV(csv);
  const headerRow = findHeaderRow(rows);
  const headers = rows[headerRow] ?? [];
  const data = rows.slice(headerRow + 1);
  const mapping = userMapping ?? detectMapping(headers);
  const { transactions, skipped, dateOrder } = buildTransactions(data, mapping, {
    dateFormat: dateFormat || getSettings().dateFormat, invert, firstLine: headerRow + 2,
  });
  res.json({
    headerRow, headers, sample: data.slice(0, 8), rowCount: data.length, mapping, dateOrder,
    parsed: transactions.slice(0, 8), parsedCount: transactions.length, skipped: skipped.slice(0, 20), skippedCount: skipped.length,
  });
});

api.post('/import', (req, res) => {
  const { csv, accountId, source, mapping, filename = 'upload.csv', invert = false, dateFormat } = req.body ?? {};
  const account = getAccount(accountId);
  if (!['bank', 'ledger'].includes(source)) throw bad('Choose whether this file is a bank statement or your books');
  if (!mapping || mapping.date == null || mapping.description == null) throw bad('Map at least the date and description columns');
  if (mapping.amount == null && mapping.debit == null && mapping.credit == null) throw bad('Map an amount column (or debit/credit columns)');

  const rows = parseCSV(csv);
  const headerRow = findHeaderRow(rows);
  const data = rows.slice(headerRow + 1);
  const { transactions, skipped } = buildTransactions(data, mapping, {
    dateFormat: dateFormat || getSettings().dateFormat, invert, firstLine: headerRow + 2,
  });
  if (!transactions.length) throw bad('No valid rows found — check the column mapping');

  const result = tx(() => {
    const imp = db.prepare('INSERT INTO imports (account_id, source, filename) VALUES (?, ?, ?)').run(account.id, source, filename);
    const importId = Number(imp.lastInsertRowid);
    const ins = db.prepare(`INSERT OR IGNORE INTO transactions (account_id, source, date, description, amount, category, reference, import_id, fingerprint)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const seen = new Map();
    let inserted = 0, duplicates = 0;
    for (const t of transactions) {
      const key = `${t.date}|${t.amount}|${t.description.toLowerCase()}`;
      const n = (seen.get(key) ?? 0) + 1; // identical rows in one file are legitimate; number them
      seen.set(key, n);
      const r = ins.run(account.id, source, t.date, t.description, t.amount, t.category, t.reference, importId, `${key}|${n}`);
      r.changes ? inserted++ : duplicates++;
    }
    db.prepare('UPDATE imports SET row_count = ?, skipped = ? WHERE id = ?').run(inserted, skipped.length + duplicates, importId);
    logActivity('import', `Imported ${fmtCount(inserted, source === 'bank' ? 'bank line' : 'book entry')} from ${filename}${duplicates ? ` (${duplicates} duplicates skipped)` : ''}`, account.id);
    return { importId, inserted, duplicates, skipped: skipped.length };
  });
  const matching = runMatching(account.id);
  res.status(201).json({ ...result, matching });
});

api.get('/imports', (req, res) => {
  const accountId = optId(req.query.accountId);
  res.json(db.prepare(`SELECT i.*, a.name account_name, a.color account_color,
      (SELECT COUNT(*) FROM transactions t WHERE t.import_id = i.id) remaining
    FROM imports i JOIN accounts a ON a.id = i.account_id
    ${accountId ? 'WHERE i.account_id = ?' : ''} ORDER BY i.id DESC LIMIT 20`).all(...(accountId ? [accountId] : [])));
});

/**
 * Undo an import: remove every row it added (their matches go with them) and forget the upload.
 * Counterparts that lose their match are offered to the matcher again.
 */
api.delete('/imports/:id', (req, res) => {
  const imp = db.prepare('SELECT * FROM imports WHERE id = ?').get(Number(req.params.id));
  if (!imp) throw notFound('Import not found');
  const removed = tx(() => {
    const r = db.prepare('DELETE FROM transactions WHERE import_id = ?').run(imp.id);
    db.prepare('DELETE FROM imports WHERE id = ?').run(imp.id);
    logActivity('delete', `Undid import of ${imp.filename} (${fmtCount(r.changes, imp.source === 'bank' ? 'bank line' : 'book entry')} removed)`, imp.account_id);
    return r.changes;
  });
  res.json({ removed, matching: runMatching(imp.account_id, { quiet: true }) });
});

// ---------------------------------------------------------------- reconciliation
const PAIR_SELECT = `
  SELECT m.id, m.account_id, m.score, m.status, m.reasons, m.created_at,
    b.id b_id, b.date b_date, b.description b_description, b.amount b_amount, b.reference b_reference,
    l.id l_id, l.date l_date, l.description l_description, l.amount l_amount, l.category l_category,
    a.name account_name, a.color account_color
  FROM matches m
  JOIN transactions b ON b.id = m.bank_id
  JOIN transactions l ON l.id = m.ledger_id
  JOIN accounts a ON a.id = m.account_id`;

const shapePair = (r) => ({
  id: r.id, accountId: r.account_id, score: r.score, status: r.status, reasons: JSON.parse(r.reasons || '[]'), createdAt: r.created_at,
  account: { name: r.account_name, color: r.account_color },
  bank: { id: r.b_id, date: r.b_date, description: r.b_description, amount: r.b_amount, reference: r.b_reference },
  ledger: { id: r.l_id, date: r.l_date, description: r.l_description, amount: r.l_amount, category: r.l_category },
});

api.get('/reconcile', (req, res) => {
  const accountId = optId(req.query.accountId);
  const accWhere = accountId ? 'AND m.account_id = ?' : '';
  const p = accountId ? [accountId] : [];
  const suggestions = db.prepare(`${PAIR_SELECT} WHERE m.status = 'suggested' ${accWhere} ORDER BY m.score DESC`).all(...p).map(shapePair);
  const matched = db.prepare(`${PAIR_SELECT} WHERE m.status != 'suggested' ${accWhere} ORDER BY b.date DESC LIMIT 300`).all(...p).map(shapePair);
  const unmatched = (source) => db.prepare(`
    SELECT t.*, a.name account_name, a.color account_color FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.source = ? ${accountId ? 'AND t.account_id = ?' : ''}
      AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.bank_id = t.id OR m.ledger_id = t.id)
    ORDER BY t.date DESC`).all(source, ...p);
  const matchedTotal = db.prepare(`SELECT COUNT(*) c FROM matches m WHERE m.status != 'suggested' ${accWhere}`).get(...p).c;
  res.json({ suggestions, matched, matchedTotal, unmatchedBank: unmatched('bank'), unmatchedLedger: unmatched('ledger') });
});

api.post('/reconcile/run', (req, res) => {
  res.json(runMatching(optId(req.body?.accountId)));
});

api.post('/matches', (req, res) => {
  const { bankId, ledgerId } = req.body ?? {};
  const b = getTxn(bankId), l = getTxn(ledgerId);
  if (b.source !== 'bank' || l.source !== 'ledger') throw bad('Pick one bank line and one book entry');
  if (b.account_id !== l.account_id) throw bad('Both transactions must belong to the same account');
  const match = tx(() => {
    // Manual choice wins over any pending suggestion that involves either side.
    db.prepare("DELETE FROM matches WHERE status = 'suggested' AND (bank_id = ? OR ledger_id = ?)").run(b.id, l.id);
    if (db.prepare('SELECT 1 FROM matches WHERE bank_id = ? OR ledger_id = ?').get(b.id, l.id)) throw bad('One of these is already matched — unmatch it first');
    const reasons = ['Matched by hand'];
    if (b.amount !== l.amount) reasons.push('Amounts differ');
    const r = db.prepare("INSERT INTO matches (account_id, bank_id, ledger_id, score, status, reasons) VALUES (?, ?, ?, 1, 'manual', ?)")
      .run(b.account_id, b.id, l.id, JSON.stringify(reasons));
    logActivity('match', `Manually matched “${b.description}” with “${l.description}”`, b.account_id);
    return Number(r.lastInsertRowid);
  });
  res.status(201).json({ id: match });
});

api.post('/matches/confirm-all', (req, res) => {
  const accountId = optId(req.body?.accountId);
  const minScore = Number(req.body?.minScore ?? 0);
  const r = db.prepare(`UPDATE matches SET status = 'confirmed' WHERE status = 'suggested' AND score >= ? ${accountId ? 'AND account_id = ?' : ''}`)
    .run(minScore, ...(accountId ? [accountId] : []));
  if (r.changes) logActivity('confirm', `Confirmed ${fmtCount(r.changes, 'suggested match')}`, accountId);
  res.json({ confirmed: r.changes });
});

api.post('/matches/:id/confirm', (req, res) => {
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(Number(req.params.id));
  if (!m) throw notFound('Match not found');
  db.prepare("UPDATE matches SET status = 'confirmed' WHERE id = ?").run(m.id);
  logActivity('confirm', 'Confirmed a suggested match', m.account_id);
  res.json({ ok: true });
});

/** Reject a suggestion (remembered so it isn't proposed again) or undo a confirmed match. */
api.delete('/matches/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(Number(req.params.id));
  if (!m) throw notFound('Match not found');
  tx(() => {
    db.prepare('DELETE FROM matches WHERE id = ?').run(m.id);
    if (m.status === 'suggested') {
      db.prepare('INSERT OR IGNORE INTO rejected_pairs (bank_id, ledger_id) VALUES (?, ?)').run(m.bank_id, m.ledger_id);
      logActivity('reject', 'Rejected a suggested match', m.account_id);
    } else logActivity('unmatch', 'Unmatched a reconciled pair', m.account_id);
  });
  res.json({ ok: true });
});

/** Suggestions the user said "not a match" to — kept so they can be undone. */
api.get('/rejected', (req, res) => {
  const accountId = optId(req.query.accountId);
  const rows = db.prepare(`
    SELECT b.account_id, a.name account_name, a.color account_color,
      b.id b_id, b.date b_date, b.description b_description, b.amount b_amount,
      l.id l_id, l.date l_date, l.description l_description, l.amount l_amount, l.category l_category
    FROM rejected_pairs r
    JOIN transactions b ON b.id = r.bank_id
    JOIN transactions l ON l.id = r.ledger_id
    JOIN accounts a ON a.id = b.account_id
    ${accountId ? 'WHERE b.account_id = ?' : ''}
    ORDER BY b.date DESC`).all(...(accountId ? [accountId] : []));
  res.json(rows.map((r) => ({
    accountId: r.account_id, account: { name: r.account_name, color: r.account_color },
    bank: { id: r.b_id, date: r.b_date, description: r.b_description, amount: r.b_amount },
    ledger: { id: r.l_id, date: r.l_date, description: r.l_description, amount: r.l_amount, category: r.l_category },
  })));
});

/** Undo a rejection: forget it and let the matcher consider the pair again. */
api.delete('/rejected/:bankId/:ledgerId', (req, res) => {
  const b = getTxn(req.params.bankId);
  const r = db.prepare('DELETE FROM rejected_pairs WHERE bank_id = ? AND ledger_id = ?').run(b.id, Number(req.params.ledgerId));
  if (!r.changes) throw notFound('That pair was not rejected');
  logActivity('restore', 'Restored a rejected suggestion', b.account_id);
  res.json({ ok: true, matching: runMatching(b.account_id, { quiet: true }) });
});

// ---------------------------------------------------------------- export & activity & demo
api.get('/export', (req, res) => {
  const accountId = optId(req.query.accountId);
  const p = accountId ? [accountId] : [];
  const esc = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const money = (v) => (v === null || v === undefined ? '' : (v / 100).toFixed(2));
  const lines = [['Account', 'Status', 'Confidence', 'Bank date', 'Bank description', 'Bank amount', 'Book date', 'Book description', 'Book amount', 'Difference']];
  for (const r of db.prepare(`${PAIR_SELECT} ${accountId ? 'WHERE m.account_id = ?' : ''} ORDER BY b.date`).all(...p)) {
    lines.push([r.account_name, r.status, Math.round(r.score * 100) + '%', r.b_date, r.b_description, money(r.b_amount), r.l_date, r.l_description, money(r.l_amount), money(r.b_amount - r.l_amount)]);
  }
  for (const t of db.prepare(`SELECT t.*, a.name account_name FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE NOT EXISTS (SELECT 1 FROM matches m WHERE m.bank_id = t.id OR m.ledger_id = t.id) ${accountId ? 'AND t.account_id = ?' : ''} ORDER BY t.date`).all(...p)) {
    lines.push(t.source === 'bank'
      ? [t.account_name, 'missing in books', '', t.date, t.description, money(t.amount), '', '', '', money(t.amount)]
      : [t.account_name, 'not in bank', '', '', '', '', t.date, t.description, money(t.amount), money(-t.amount)]);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ledgersync-reconciliation-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(lines.map((l) => l.map(esc).join(',')).join('\n'));
});

api.get('/activity', (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  res.json(db.prepare(`SELECT ac.*, a.name account_name, a.color account_color FROM activity ac LEFT JOIN accounts a ON a.id = ac.account_id ORDER BY ac.id DESC LIMIT ?`).all(limit));
});

api.post('/demo/reset', (_req, res) => {
  res.json(seedDemo());
});

api.post('/demo/clear', (_req, res) => {
  tx(() => {
    for (const t of ['matches', 'rejected_pairs', 'transactions', 'imports', 'activity', 'accounts']) db.exec(`DELETE FROM ${t}`);
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- errors
api.use((req, res) => res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` }));
// eslint-disable-next-line no-unused-vars
api.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File is too large (max 15 MB)' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});
