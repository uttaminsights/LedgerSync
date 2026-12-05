import { db } from './db.js';
import { addDays, daysBetween, fromISO, todayISO } from './dates.js';

const MATCHED = "('auto','confirmed','manual')";

/** Look-back periods the dashboard offers, in days. */
export const PERIODS = [30, 90, 180, 365];
export const DEFAULT_PERIOD = 90;

/** Age bands for open exceptions, in days since the transaction date. */
export const AGE_BUCKETS = [
  { key: '0-30', label: 'Under 30 days', min: 0, max: 30 },
  { key: '31-60', label: '31–60 days', min: 31, max: 60 },
  { key: '61-90', label: '61–90 days', min: 61, max: 90 },
  { key: '90+', label: 'Over 90 days', min: 91, max: null },
];

/**
 * Everything the dashboard needs in one round trip. accountId = null → all accounts.
 * days sets how far back the balance trend and category spend look; anything not in PERIODS falls back to 90.
 */
export function getSummary(accountId = null, days = DEFAULT_PERIOD) {
  const acc = accountId ? Number(accountId) : null;
  const where = acc ? 'AND t.account_id = ?' : '';
  const p = acc ? [acc] : [];
  const today = todayISO();

  const opening = db.prepare(`SELECT COALESCE(SUM(opening_balance),0) v FROM accounts ${acc ? 'WHERE id = ?' : ''}`).get(...p).v;

  const totals = { bank: { count: 0, sum: 0 }, ledger: { count: 0, sum: 0 } };
  for (const r of db.prepare(`SELECT source, COUNT(*) c, COALESCE(SUM(amount),0) s FROM transactions t WHERE 1=1 ${where} GROUP BY source`).all(...p)) {
    totals[r.source] = { count: r.c, sum: r.s };
  }

  const statusRow = (source) => db.prepare(`
    SELECT
      SUM(CASE WHEN m.status IN ${MATCHED} THEN 1 ELSE 0 END) matched,
      SUM(CASE WHEN m.status = 'suggested' THEN 1 ELSE 0 END) suggested,
      SUM(CASE WHEN m.id IS NULL THEN 1 ELSE 0 END) unmatched,
      COALESCE(SUM(CASE WHEN m.id IS NULL THEN t.amount ELSE 0 END),0) unmatched_sum
    FROM transactions t
    LEFT JOIN matches m ON m.${source}_id = t.id
    WHERE t.source = '${source}' ${where}`).get(...p);
  const bankStatus = statusRow('bank');
  const ledgerStatus = statusRow('ledger');

  const matchedBank = bankStatus.matched ?? 0;
  const matchRate = totals.bank.count ? matchedBank / totals.bank.count : 0;

  // ---- Balance trend: bank vs books, daily, over the chosen period ---------------------
  const DAYS = PERIODS.includes(Number(days)) ? Number(days) : DEFAULT_PERIOD;
  const start = addDays(today, -DAYS + 1);
  const series = (source) => {
    const before = db.prepare(`SELECT COALESCE(SUM(amount),0) v FROM transactions t WHERE source = ? AND date < ? ${where}`).get(source, start, ...p).v;
    const byDay = new Map(db.prepare(`SELECT date, SUM(amount) v FROM transactions t WHERE source = ? AND date >= ? AND date <= ? ${where} GROUP BY date`)
      .all(source, start, today, ...p).map((r) => [r.date, r.v]));
    let run = opening + before;
    const out = [];
    for (let i = 0; i < DAYS; i++) {
      const d = addDays(start, i);
      run += byDay.get(d) ?? 0;
      out.push(run);
    }
    return out;
  };
  const bankSeries = series('bank');
  const bookSeries = series('ledger');
  const balanceTrend = bankSeries.map((v, i) => ({ date: addDays(start, i), bank: v, book: bookSeries[i] }));

  // ---- Weekly cash flow from bank lines, last 12 weeks ---------------------------------
  const dow = (fromISO(today).getUTCDay() + 6) % 7; // Monday = 0
  const thisMonday = addDays(today, -dow);
  const firstWeek = addDays(thisMonday, -7 * 11);
  const weeks = Array.from({ length: 12 }, (_, i) => ({ week: addDays(firstWeek, i * 7), inflow: 0, outflow: 0 }));
  for (const r of db.prepare(`SELECT date, amount FROM transactions t WHERE source = 'bank' AND date >= ? AND date <= ? ${where}`).all(firstWeek, today, ...p)) {
    const w = weeks[Math.floor(daysBetween(firstWeek, r.date) / 7)];
    if (!w) continue;
    if (r.amount > 0) w.inflow += r.amount; else w.outflow += -r.amount;
  }

  // ---- Spend by category (books), over the chosen period -----------------------------------------
  const cats = db.prepare(`
    SELECT COALESCE(NULLIF(category,''),'Uncategorized') category, -SUM(amount) total, COUNT(*) n
    FROM transactions t WHERE source = 'ledger' AND amount < 0 AND date >= ? ${where}
    GROUP BY 1 ORDER BY total DESC`).all(start, ...p);
  const topCats = cats.slice(0, 6);
  if (cats.length > 6) {
    topCats.push(cats.slice(6).reduce((a, c) => ({ category: 'Other', total: a.total + c.total, n: a.n + c.n }), { category: 'Other', total: 0, n: 0 }));
  }

  // ---- Oldest open exceptions -----------------------------------------------------------
  const exceptions = db.prepare(`
    SELECT t.id, t.source, t.date, t.description, t.amount, a.name account_name, a.color account_color
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE NOT EXISTS (SELECT 1 FROM matches m WHERE m.bank_id = t.id OR m.ledger_id = t.id) ${where}
    ORDER BY t.date ASC LIMIT 6`).all(...p).map((e) => ({ ...e, ageDays: daysBetween(e.date, today) }));

  // ---- Ageing of open exceptions: how long unmatched items have been waiting ----------
  const ageing = AGE_BUCKETS.map((b) => ({ ...b, count: 0, amount: 0 }));
  for (const r of db.prepare(`
    SELECT t.date, t.amount FROM transactions t
    WHERE NOT EXISTS (SELECT 1 FROM matches m WHERE m.bank_id = t.id OR m.ledger_id = t.id) ${where}`).all(...p)) {
    const age = Math.max(0, daysBetween(r.date, today));
    const b = ageing.find((x) => age >= x.min && (x.max === null || age <= x.max));
    b.count += 1;
    b.amount += Math.abs(r.amount);
  }
  // Date range each bucket covers, so the UI can link straight to its rows.
  for (const b of ageing) {
    b.to = addDays(today, -b.min);
    b.from = b.max === null ? null : addDays(today, -b.max);
  }

  const activity = db.prepare(`
    SELECT ac.*, a.name account_name, a.color account_color FROM activity ac
    LEFT JOIN accounts a ON a.id = ac.account_id
    ${acc ? 'WHERE ac.account_id = ? OR ac.account_id IS NULL' : ''}
    ORDER BY ac.id DESC LIMIT 8`).all(...p);

  // ---- Today vs yesterday: what moved on each of the last two days ------------------------
  const yesterday = addDays(today, -1);
  const dayStats = (day) => {
    const money = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN source = 'bank' AND amount > 0 THEN amount ELSE 0 END),0) moneyIn,
        COALESCE(SUM(CASE WHEN source = 'bank' AND amount < 0 THEN -amount ELSE 0 END),0) moneyOut,
        SUM(CASE WHEN source = 'bank' THEN 1 ELSE 0 END) bankLines,
        SUM(CASE WHEN source = 'ledger' THEN 1 ELSE 0 END) bookEntries
      FROM transactions t WHERE date = ? ${where}`).get(day, ...p);
    // created_at is stored in UTC; compare it as a local date so "today" means the user's today.
    const imported = db.prepare(`SELECT COUNT(*) v FROM transactions t WHERE date(created_at,'localtime') = ? ${where}`).get(day, ...p).v;
    const matched = db.prepare(`
      SELECT COUNT(*) v FROM matches m
      WHERE m.status IN ${MATCHED} AND date(m.created_at,'localtime') = ? ${acc ? 'AND m.account_id = ?' : ''}`).get(day, ...p).v;
    return {
      date: day,
      moneyIn: money.moneyIn,
      moneyOut: money.moneyOut,
      bankLines: money.bankLines ?? 0,
      bookEntries: money.bookEntries ?? 0,
      imported,
      matched,
    };
  };
  const daily = { today: dayStats(today), yesterday: dayStats(yesterday) };

  const lastImport = db.prepare(`SELECT MAX(created_at) v FROM imports ${acc ? 'WHERE account_id = ?' : ''}`).get(...p).v;

  return {
    generatedAt: new Date().toISOString(),
    period: { days: DAYS, from: start, to: today },
    balances: {
      bank: opening + totals.bank.sum,
      book: opening + totals.ledger.sum,
      difference: opening + totals.bank.sum - (opening + totals.ledger.sum),
    },
    counts: {
      bank: totals.bank.count,
      ledger: totals.ledger.count,
      matched: matchedBank,
      suggested: bankStatus.suggested ?? 0,
      unmatchedBank: bankStatus.unmatched ?? 0,
      unmatchedLedger: ledgerStatus.unmatched ?? 0,
      unmatchedBankSum: bankStatus.unmatched_sum ?? 0,
      unmatchedLedgerSum: ledgerStatus.unmatched_sum ?? 0,
    },
    matchRate,
    balanceTrend,
    cashflow: weeks,
    categories: topCats,
    exceptions,
    ageing,
    activity,
    daily,
    lastImport,
  };
}

