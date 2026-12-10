import { db, tx, getSettings, logActivity } from './db.js';
import { addDays, daysBetween } from './dates.js';

// Words that appear in almost every bank narration and carry no identity.
const STOP = new Set([
  'the', 'and', 'for', 'to', 'of', 'in', 'on', 'at', 'by', 'from', 'via', 'with',
  'ltd', 'pvt', 'private', 'limited', 'inc', 'llp', 'co', 'corp', 'company',
  'payment', 'paid', 'pay', 'transfer', 'trf', 'txn', 'neft', 'imps', 'rtgs', 'upi', 'ach', 'ecs', 'nach',
  'cr', 'dr', 'ref', 'no', 'bill', 'pos', 'debit', 'credit', 'online', 'bank', 'mb', 'ib',
]);

/** Tokenise a narration: lower-case, split letter/digit runs, drop noise, light stemming. */
export function tokenize(text) {
  const out = new Set();
  const cleaned = String(text ?? '')
    .toLowerCase()
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ');
  for (const t of cleaned.split(' ')) {
    if (t.length < 2 || STOP.has(t)) continue;
    if (/^\d+$/.test(t)) { if (t.length >= 3) out.add(t.replace(/^0+/, '') || '0'); continue; }
    out.add(t.length > 5 ? t.slice(0, 5) : t);
  }
  return out;
}

function tokensMatch(a, b) {
  if (a === b) return true;
  if (/^\d/.test(a) || /^\d/.test(b)) return false; // numbers must match exactly
  return Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a));
}

/** 0..1 similarity between two token sets (blend of overlap coefficient and Jaccard). */
export function tokenSimilarity(A, B) {
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const a of A) for (const b of B) if (tokensMatch(a, b)) { inter++; break; }
  inter = Math.min(inter, A.size, B.size);
  const overlap = inter / Math.min(A.size, B.size);
  const jaccard = inter / (A.size + B.size - inter);
  return 0.6 * overlap + 0.4 * jaccard;
}

export const similarity = (a, b) => tokenSimilarity(tokenize(a), tokenize(b));

const toks = (t) => (t._tok ??= tokenize(`${t.description} ${t.reference ?? ''}`));
const normRef = (r) => String(r ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase();

// "INV1042", "Invoice #1042", "Bill No. 77", "PO-5531", "order #88213" → the number after the keyword.
const DOC_NO = /(?:^|[^a-z])(?:inv|invoice|bill|po|order|ord|receipt|rcpt)\s*(?:no\.?|number|num)?\s*[-#:./]?\s*0*(\d{2,})/gi;

/** Invoice / bill / PO numbers mentioned in a transaction's description or reference. */
export function docNumbers(t) {
  if (t._doc) return t._doc;
  const out = new Set();
  for (const m of `${t.description ?? ''} ${t.reference ?? ''}`.matchAll(DOC_NO)) out.add(m[1]);
  return (t._doc = out);
}

// Narrations of payment-gateway payouts, which arrive net of the gateway's fee (MDR + GST).
const GATEWAY = /(?<![a-z])(razorpay|payu|cashfree|ccavenue|paytm|phonepe|stripe|instamojo|billdesk|settle(ment)?|setl|payout)(?![a-z])/i;
const MAX_FEE = 0.03; // gateways in India typically keep ~2–2.5% incl. GST

/** A money-in bank line from a gateway that is slightly less than the book entry → the gap is probably the fee. */
export function gatewayFee(bank, ledger) {
  if (!(bank.amount > 0 && ledger.amount > bank.amount)) return null;
  if (!GATEWAY.test(`${bank.description} ${bank.reference ?? ''}`)) return null;
  const fee = ledger.amount - bank.amount;
  return fee / ledger.amount <= MAX_FEE ? fee : null;
}

/**
 * Score how likely a bank line and a book entry are the same real-world transaction.
 * Returns null when they cannot be the same (different direction, too far apart, amounts too different).
 */
export function scorePair(bank, ledger, { dateWindow = 4, amountTolerance = 0.03 } = {}) {
  if (Math.sign(bank.amount) !== Math.sign(ledger.amount)) return null;
  const dayDiff = Math.abs(daysBetween(bank.date, ledger.date));
  if (dayDiff > dateWindow) return null;

  const amtDiff = bank.amount - ledger.amount;
  const relDiff = Math.abs(amtDiff) / Math.max(Math.abs(bank.amount), Math.abs(ledger.amount));
  if (relDiff > amountTolerance) return null;

  const sim = tokenSimilarity(toks(bank), toks(ledger));
  const refMatch = !!bank.reference && !!ledger.reference && normRef(bank.reference) === normRef(ledger.reference);
  const dateScore = 1 - dayDiff / (dateWindow + 1);

  let score;
  if (amtDiff === 0) score = 0.55 + 0.2 * dateScore + 0.25 * sim;
  else score = 0.25 + 0.15 * dateScore + 0.35 * sim - relDiff * 3;
  if (refMatch) score += 0.2;
  const fee = gatewayFee(bank, ledger);
  if (fee) score += 0.1; // an expected kind of difference, so rank it above unexplained ones (still capped below)

  // Both sides name an invoice/bill number and they disagree → probably a different invoice for the same amount.
  const bankDocs = docNumbers(bank), ledgerDocs = docNumbers(ledger);
  const docMismatch = bankDocs.size > 0 && ledgerDocs.size > 0 && ![...bankDocs].some((n) => ledgerDocs.has(n));
  if (docMismatch) score -= 0.3;

  const cap = docMismatch ? 0.6 : amtDiff === 0 ? 1 : 0.75; // amount or invoice differences always need a human
  score = Math.max(0, Math.min(cap, score));

  const reasons = [];
  if (amtDiff === 0) reasons.push('Exact amount');
  else if (fee) reasons.push(`Looks like a ${(fee / ledger.amount * 100).toFixed(2)}% gateway fee (${(fee / 100).toFixed(2)} kept back)`);
  else reasons.push(`Amount differs by ${(relDiff * 100).toFixed(1)}%`);
  reasons.push(dayDiff === 0 ? 'Same day' : `${dayDiff} day${dayDiff > 1 ? 's' : ''} apart`);
  if (refMatch) reasons.push('Reference matches');
  if (docMismatch) reasons.push(`Invoice number differs (${[...bankDocs][0]} vs ${[...ledgerDocs][0]})`);
  if (sim >= 0.5) reasons.push('Description matches');
  else if (sim >= 0.2) reasons.push('Description partly matches');

  return { score: Math.round(score * 1000) / 1000, dayDiff, amtDiff, sim, fee, reasons };
}

const SUGGEST_THRESHOLD = 0.45;
const AMBIGUITY_GAP = 0.05;

/** Find candidate pairs for one account and pick the best one-to-one assignment. */
export function proposeMatches(bankTxns, ledgerTxns, rejected, opts) {
  const byDate = new Map();
  for (const l of ledgerTxns) {
    if (!byDate.has(l.date)) byDate.set(l.date, []);
    byDate.get(l.date).push(l);
  }

  const pairs = [];
  for (const b of bankTxns) {
    for (let d = -opts.dateWindow; d <= opts.dateWindow; d++) {
      for (const l of byDate.get(addDays(b.date, d)) ?? []) {
        if (rejected.has(`${b.id}:${l.id}`)) continue;
        const s = scorePair(b, l, opts);
        if (s && s.score >= SUGGEST_THRESHOLD) pairs.push({ bank: b, ledger: l, ...s });
      }
    }
  }

  // Pick the best one-to-one assignment, highest score first (closer dates break ties).
  pairs.sort((a, b) => b.score - a.score || a.dayDiff - b.dayDiff);
  const bankHome = new Map(), ledgerHome = new Map(); // id → the pair it ended up in
  const chosen = [];
  for (const p of pairs) {
    if (bankHome.has(p.bank.id) || ledgerHome.has(p.ledger.id)) continue;
    bankHome.set(p.bank.id, p); ledgerHome.set(p.ledger.id, p);
    chosen.push(p);
  }

  // A pair is ambiguous when either side has a near-equal alternative (e.g. two identical rent payments)…
  const bySide = { bank: new Map(), ledger: new Map() };
  for (const p of pairs) {
    for (const side of ['bank', 'ledger']) {
      const list = bySide[side].get(p[side].id) ?? [];
      list.push(p);
      bySide[side].set(p[side].id, list);
    }
  }
  // …unless that alternative's other half already has a home that suits it at least as well.
  // Two rent payments a day apart, each with its own book entry, are not really in doubt.
  const claimedElsewhere = (rival, otherSide, homes) => {
    const home = homes.get(rival[otherSide].id);
    return !!home && home !== rival && home.score >= rival.score;
  };
  const isAmbiguous = (p) =>
    bySide.bank.get(p.bank.id).some((r) => r !== p && Math.abs(p.score - r.score) < AMBIGUITY_GAP && !claimedElsewhere(r, 'ledger', ledgerHome)) ||
    bySide.ledger.get(p.ledger.id).some((r) => r !== p && Math.abs(p.score - r.score) < AMBIGUITY_GAP && !claimedElsewhere(r, 'bank', bankHome));

  return chosen.map((p) => {
    const ambiguous = isAmbiguous(p);
    if (ambiguous) p.reasons.push('Similar candidates exist');
    const status = p.amtDiff === 0 && !ambiguous && p.score >= opts.autoThreshold ? 'auto' : 'suggested';
    return { ...p, status };
  });
}

/**
 * The rules the matcher uses for one account: the account's own values where it has them,
 * the global settings otherwise. Amount tolerance is stored as a percentage.
 */
export function matchingRules(settings, account = {}) {
  const pick = (own, global, fallback) => {
    const v = own ?? global;
    return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback;
  };
  return {
    dateWindow: pick(account.date_window, settings.dateWindow, 4),
    autoThreshold: pick(account.auto_threshold, settings.autoThreshold, 0.8) || 0.8,
    amountTolerance: pick(account.amount_tolerance, settings.amountTolerance, 3) / 100,
  };
}

/** Run the matcher over every unmatched transaction (optionally for one account). */
export function runMatching(accountId = null, { quiet = false } = {}) {
  const settings = getSettings();
  const accounts = accountId
    ? db.prepare('SELECT * FROM accounts WHERE id = ?').all(Number(accountId))
    : db.prepare('SELECT * FROM accounts').all();

  const unmatched = db.prepare(`
    SELECT t.* FROM transactions t
    WHERE t.account_id = ? AND t.source = ?
      AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.bank_id = t.id OR m.ledger_id = t.id)`);
  const rejectedStmt = db.prepare(`
    SELECT r.bank_id, r.ledger_id FROM rejected_pairs r JOIN transactions t ON t.id = r.bank_id WHERE t.account_id = ?`);
  const insert = db.prepare('INSERT INTO matches (account_id, bank_id, ledger_id, score, status, reasons) VALUES (?, ?, ?, ?, ?, ?)');

  let auto = 0, suggested = 0;
  tx(() => {
    for (const account of accounts) {
      const id = account.id;
      const opts = matchingRules(settings, account);
      const bank = unmatched.all(id, 'bank');
      const ledger = unmatched.all(id, 'ledger');
      if (!bank.length || !ledger.length) continue;
      const rejected = new Set(rejectedStmt.all(id).map((r) => `${r.bank_id}:${r.ledger_id}`));
      for (const p of proposeMatches(bank, ledger, rejected, opts)) {
        insert.run(id, p.bank.id, p.ledger.id, p.score, p.status, JSON.stringify(p.reasons));
        p.status === 'auto' ? auto++ : suggested++;
      }
    }
    if (!quiet && (auto || suggested)) {
      logActivity('match', `Auto-matcher paired ${auto} transaction${auto === 1 ? '' : 's'} and suggested ${suggested} for review`, accountId ? Number(accountId) : null);
    }
  });
  return { auto, suggested };
}
