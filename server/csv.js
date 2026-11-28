import { parseDate, detectDateOrder } from './dates.js';

/** RFC-4180-ish CSV parser: quoted fields, escaped quotes, CRLF, auto-detected delimiter. */
export function parseCSV(text) {
  text = String(text ?? '').replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t', '|']
    .map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0];

  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row.map((f) => f.trim()));
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row.map((f) => f.trim()));
  return rows;
}

/** Bank exports often start with a few lines of account info; find the real header row. */
export function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = rows[i];
    if (r.filter(Boolean).length >= 3 && r.some((c) => /date/i.test(c))) return i;
  }
  return 0;
}

const PATTERNS = {
  date: [/^(txn|transaction|value|posting|posted)?\s*date$/i, /date/i],
  description: [/^(description|narration|particulars|details|memo|payee|remarks)$/i, /desc|narration|particular|detail|memo|payee|remark/i],
  amount: [/^(amount|amt|transaction amount|value)$/i, /amount/i],
  debit: [/^(debit|withdrawal|withdrawals|dr|money out|paid out)( amount)?$/i, /debit|withdrawal|money out/i],
  credit: [/^(credit|deposit|deposits|cr|money in|paid in)( amount)?$/i, /credit|deposit|money in/i],
  type: [/^(type|dr\s*\/\s*cr|cr\s*\/\s*dr|txn type|debit\/credit)$/i],
  reference: [/^(ref|reference|ref no|reference no|chq|cheque no|chq\.?\s*no\.?|utr|transaction id|id)\.?$/i, /ref|cheque|chq|utr/i],
  category: [/^(category|account|gl account|head)$/i, /categor/i],
};

/** Guess which column holds which field. */
export function detectMapping(headers) {
  const mapping = { date: null, description: null, amount: null, debit: null, credit: null, type: null, reference: null, category: null };
  const used = new Set();
  const order = ['date', 'debit', 'credit', 'amount', 'description', 'reference', 'category', 'type'];
  for (const pass of [0, 1]) {
    for (const key of order) {
      if (mapping[key] !== null || !PATTERNS[key][pass]) continue;
      const idx = headers.findIndex((h, i) => !used.has(i) && PATTERNS[key][pass].test(h));
      if (idx >= 0) { mapping[key] = idx; used.add(idx); }
    }
  }
  // A single "amount" column is preferred unless it's missing and split columns exist.
  if (mapping.amount !== null && (mapping.debit === null || mapping.credit === null)) {
    mapping.debit = mapping.credit = null;
  }
  return mapping;
}

/** "₹1,23,456.78", "(500.00)", "250 Dr", "-1.234,50" → signed minor units (integer). */
export function parseAmount(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s || s === '-' || s === '—') return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/\s*dr\.?$/i.test(s)) { neg = !neg; s = s.replace(/\s*dr\.?$/i, ''); }
  else if (/\s*cr\.?$/i.test(s)) s = s.replace(/\s*cr\.?$/i, '');
  s = s.replace(/[^0-9.,-]/g, '');
  if (s.startsWith('-') || s.endsWith('-')) neg = !neg;
  s = s.replace(/-/g, '');
  if (/,\d{1,2}$/.test(s) && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,56
  else s = s.replace(/,/g, '');
  if (!s || Number.isNaN(Number(s))) return null;
  const minor = Math.round(Number(s) * 100);
  return neg ? -minor : minor;
}

/**
 * Turn parsed CSV rows into transactions using a column mapping.
 * Returns { transactions, skipped: [{ line, reason }], dateOrder }.
 */
export function buildTransactions(dataRows, mapping, { dateFormat = 'auto', invert = false, firstLine = 2 } = {}) {
  const transactions = [];
  const skipped = [];
  const cell = (row, key) => (mapping[key] === null || mapping[key] === undefined ? '' : row[mapping[key]] ?? '');

  const dateOrder = dateFormat === 'auto'
    ? detectDateOrder(dataRows.map((r) => cell(r, 'date')))
    : dateFormat;

  dataRows.forEach((row, i) => {
    const line = firstLine + i;
    const date = parseDate(cell(row, 'date'), dateOrder);
    if (!date) return skipped.push({ line, reason: `Unreadable date "${cell(row, 'date')}"` });

    let amount = null;
    if (mapping.amount !== null && mapping.amount !== undefined) {
      amount = parseAmount(cell(row, 'amount'));
      const type = cell(row, 'type');
      if (amount !== null && type) amount = /^d/i.test(type) ? -Math.abs(amount) : Math.abs(amount);
    } else {
      const debit = parseAmount(cell(row, 'debit'));
      const credit = parseAmount(cell(row, 'credit'));
      if (debit !== null || credit !== null) amount = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
    }
    if (amount === null) return skipped.push({ line, reason: 'No amount' });
    if (amount === 0) return skipped.push({ line, reason: 'Zero amount' });
    if (invert) amount = -amount;

    const description = cell(row, 'description') || '(no description)';
    transactions.push({
      date,
      description: description.replace(/\s+/g, ' ').slice(0, 300),
      amount,
      reference: cell(row, 'reference') || null,
      category: cell(row, 'category') || null,
    });
  });

  return { transactions, skipped, dateOrder };
}
