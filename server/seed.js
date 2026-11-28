/**
 * Generates ~4 months of realistic demo data for three accounts: bank statement lines plus the
 * matching book entries, with the usual real-world mess mixed in — timing differences, renamed
 * narrations, gateway fees, bank charges nobody booked, and cheques that haven't cleared yet.
 */
import { pathToFileURL } from 'node:url';
import { db, tx, logActivity } from './db.js';
import { addDays, todayISO, fromISO } from './dates.js';
import { runMatching } from './matcher.js';

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function seedDemo({ days = 120, seed = 20261128 } = {}) {
  const rand = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const between = (a, b) => a + rand() * (b - a);
  const rupees = (a, b, round = 1) => Math.round(between(a, b) / round) * round * 100; // → paise
  const digits = (n) => Array.from({ length: n }, () => Math.floor(rand() * 10)).join('');

  const today = todayISO();
  const start = addDays(today, -days);
  const dateList = Array.from({ length: days + 1 }, (_, i) => addDays(start, i));
  const isWeekend = (iso) => [0, 6].includes(fromISO(iso).getUTCDay());
  const nextWorkday = (iso) => { while (isWeekend(iso)) iso = addDays(iso, 1); return iso; };
  const monthStarts = dateList.filter((d) => d.endsWith('-01'));

  /** Each event becomes a bank line, a book entry, or both — depending on its `fate`. */
  const events = { 1: [], 2: [], 3: [] };
  const ev = (acc, e) => events[acc].push({ fate: 'both', lag: 0, ...e });

  // ---------------------------------------------------------- Account 1: main current account
  const customers = ['Nimbus Labs', 'Orbit Retail', 'Bluepeak Foods', 'Kite Logistics', 'Verdant Clinics', 'Pixelforge Studio', 'Saffron Hotels', 'Tidewater Exports'];
  let invoice = 1040;
  for (let i = 0; i < dateList.length; i += Math.ceil(between(2, 4))) {
    const d = nextWorkday(dateList[i]);
    if (d > today) continue;
    const c = pick(customers);
    const n = ++invoice;
    const amount = rupees(25000, 450000, 50);
    const style = rand();
    const bank = style < 0.55 ? `NEFT CR-HDFC0${digits(6)}-${c.toUpperCase()}-INV${n}`
      : style < 0.85 ? `RTGS CR-${c.toUpperCase()} PVT LTD-UTR${digits(10)}`
      : `IMPS-${digits(12)}-${c.toUpperCase().replace(/ /g, '')}`;
    ev(1, { date: d, amount, bank, ledger: `Invoice #${n} — ${c}`, category: 'Sales', lag: -Math.floor(between(0, 3)) });
  }
  for (const m of monthStarts) {
    const mi = fromISO(m).getUTCMonth();
    const prevMi = (mi + 11) % 12;
    const yr = fromISO(addDays(m, -1)).getUTCFullYear();
    ev(1, { date: nextWorkday(m), amount: -rupees(640000, 690000, 100), bank: `ACH DR-PAYROLL-SALARY ${MONTH_SHORT[prevMi]}${String(yr).slice(2)}`, ledger: `Salaries — ${MONTH_LONG[prevMi]} ${yr}`, category: 'Payroll' });
    ev(1, { date: nextWorkday(addDays(m, 4)), amount: -12000000, bank: 'IMPS-DR-SKYLINE PROPERTIES-RENT', ledger: 'Office rent — Skyline Properties', category: 'Rent', lag: -1 });
    ev(1, { date: addDays(m, 2), amount: -rupees(31000, 62000), bank: `POS 4521XXXXXX8812 AWS SERVICES ${digits(4)}`, ledger: 'AWS cloud hosting', category: 'Software' });
    ev(1, { date: addDays(m, 6), amount: -1840000, bank: 'POS 4521XXXXXX8812 GOOGLE WORKSPACE', ledger: 'Google Workspace subscription', category: 'Software' });
    ev(1, { date: addDays(m, 9), amount: -rupees(9000, 14500), bank: `BILLPAY-BESCOM-${digits(8)}`, ledger: 'Electricity — BESCOM', category: 'Utilities', lag: -2 });
    ev(1, { date: addDays(m, 11), amount: -472000, bank: 'ACH DR-ACT FIBERNET', ledger: 'Internet — ACT Fibernet', category: 'Utilities' });
    ev(1, { date: nextWorkday(addDays(m, 19)), amount: -rupees(85000, 160000, 10), bank: `GST PMT-CBIC-CPIN${digits(10)}`, ledger: `GST payment — ${MONTH_LONG[prevMi]}`, category: 'Taxes' });
    ev(1, { date: addDays(m, 27), amount: -59000, bank: 'CHRG: NEFT/RTGS CHGS INCL GST', category: 'Bank Fees', fate: 'bank' });
  }
  const vendors = [
    ['Brightline Media', 'Marketing', 15000, 90000],
    ['Paperleaf Supplies', 'Office', 3000, 18000],
    ['Northwind Travels', 'Travel', 8000, 65000],
    ['Quill & Co Legal', 'Professional Fees', 25000, 75000],
    ['Kite Logistics', 'Logistics', 6000, 40000],
  ];
  for (let i = 3; i < dateList.length; i += Math.ceil(between(4, 8))) {
    const [v, cat, lo, hi] = pick(vendors);
    const chq = rand() < 0.25;
    const ref = chq ? digits(6) : null;
    ev(1, {
      date: dateList[i], amount: -rupees(lo, hi, 10), category: cat, reference: ref,
      bank: chq ? `CHQ PAID-${ref}-${v.toUpperCase()}` : `NEFT DR-${v.toUpperCase()}-${digits(8)}`,
      ledger: chq ? `${v} (cheque ${ref})` : `${v} — vendor payment`,
      lag: chq ? -Math.floor(between(1, 4)) : 0,
    });
  }
  // Cheques written recently that the bank hasn't cleared yet
  for (const [v, amt] of [['Paperleaf Supplies', 1260000], ['Quill & Co Legal', 4500000], ['Northwind Travels', 2230000]]) {
    const ref = digits(6);
    ev(1, { date: addDays(today, -Math.floor(between(1, 6))), amount: -amt, ledger: `${v} (cheque ${ref})`, reference: ref, category: 'Office', fate: 'ledger' });
  }
  // A customer receipt booked by the accountant but never received
  ev(1, { date: addDays(today, -9), amount: 8750000, ledger: 'Invoice #1031 — Saffron Hotels (expected)', category: 'Sales', fate: 'ledger' });
  // Bank lines nobody booked
  ev(1, { date: addDays(today, -14), amount: -1180000, bank: 'POS 4521XXXXXX8812 LINKEDIN ADS', category: 'Marketing', fate: 'bank' });
  ev(1, { date: addDays(today, -4), amount: 2400000, bank: `NEFT CR-ICIC0${digits(6)}-UNKNOWN REMITTER`, fate: 'bank' });

  // ---------------------------------------------------------- Account 2: operations / petty account
  for (const m of monthStarts) {
    ev(2, { date: nextWorkday(addDays(m, 1)), amount: 15000000, bank: 'NEFT CR-HDFC BUSINESS A/C-FUND TRANSFER', ledger: 'Funding from HDFC current a/c', category: 'Transfers' });
    ev(2, { date: addDays(m, 14), amount: -rupees(18000, 26000), bank: `ACH DR-BAJAJ FINSERV-EMI${digits(6)}`, ledger: 'Equipment loan EMI — Bajaj Finserv', category: 'Loan Repayment' });
  }
  const petty = [
    ['CHAIPOINT', 'Chaipoint — office tea', 'Office', 1500, 1500],
    ['URBAN COMPANY', 'Office cleaning — Urban Company', 'Office', 2800, 4200],
    ['BLUEDART', 'BlueDart courier', 'Logistics', 450, 2600],
    ['UBER INDIA', 'Uber — client visit', 'Travel', 280, 1900],
    ['AMAZON PAY', 'Amazon — office supplies', 'Office', 900, 12000],
    ['SWIGGY', 'Team lunch — Swiggy', 'Meals', 1800, 6500],
  ];
  for (let i = 0; i < dateList.length; i += Math.ceil(between(1, 3))) {
    const [b, l, cat, lo, hi] = pick(petty);
    ev(2, { date: dateList[i], amount: -rupees(lo, hi, 10), bank: `UPI/${digits(12)}/${b}/PAYMENT`, ledger: l, category: cat, lag: rand() < 0.3 ? -1 : 0, fate: rand() < 0.06 ? 'bank' : 'both' });
  }
  ev(2, { date: addDays(today, -60), amount: 312400, bank: 'INT.PD:SB INTEREST CREDIT', category: 'Interest', fate: 'bank' });
  ev(2, { date: addDays(today, -2), amount: -1800000, ledger: 'Petty cash withdrawal (pending)', category: 'Office', fate: 'ledger' });

  // ---------------------------------------------------------- Account 3: payment gateway settlements
  for (let i = 0; i < dateList.length; i++) {
    const d = dateList[i];
    if (isWeekend(d)) continue;
    const gross = rupees(18000, 145000, 1);
    const fee = Math.round(gross * 0.0236); // 2% MDR + 18% GST
    const settlementId = `setl_${digits(14)}`;
    const roll = rand();
    if (roll < 0.12) {
      // Accountant booked the gross amount — bank shows net of fees → amount mismatch for review
      ev(3, { date: d, amount: gross - fee, ledgerAmount: gross, bank: `RAZORPAY SETTLEMENT ${settlementId.toUpperCase()}`, ledger: `Online sales — gross (${settlementId})`, category: 'Sales', lag: -1 });
    } else {
      ev(3, { date: d, amount: gross - fee, bank: `RAZORPAY SETTLEMENT ${settlementId.toUpperCase()}`, ledger: `Razorpay settlement ${settlementId}`, category: 'Sales', reference: settlementId, lag: -Math.floor(between(0, 2)) });
    }
  }
  ev(3, { date: addDays(today, -21), amount: -1475000, bank: 'RAZORPAY REFUND ADJ RFND_' + digits(10), ledger: 'Customer refund — order #88213', category: 'Refunds', lag: 1 });
  ev(3, { date: addDays(today, -33), amount: -250000, bank: 'RAZORPAY CHARGEBACK CB_' + digits(10), category: 'Chargebacks', fate: 'bank' });

  // ---------------------------------------------------------- write it all
  return tx(() => {
    for (const t of ['matches', 'rejected_pairs', 'transactions', 'imports', 'activity', 'accounts', 'sqlite_sequence']) {
      try { db.exec(`DELETE FROM ${t}`); } catch { /* sqlite_sequence may not exist yet */ }
    }
    const insAcc = db.prepare('INSERT INTO accounts (name, institution, type, color, opening_balance, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const created = `${start} 09:00:00`;
    insAcc.run('HDFC Business Current', 'HDFC Bank', 'bank', '#338ced', 185000000, created);
    insAcc.run('ICICI Operations', 'ICICI Bank', 'bank', '#00a888', 42000000, created);
    insAcc.run('Razorpay Settlements', 'Razorpay', 'gateway', '#e76624', 0, created);

    const insImp = db.prepare('INSERT INTO imports (account_id, source, filename, row_count, created_at) VALUES (?, ?, ?, ?, ?)');
    const insTx = db.prepare('INSERT INTO transactions (account_id, source, date, description, amount, category, reference, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const stamp = `${addDays(today, -1)} 18:42:00`;
    const files = { 1: ['hdfc_statement.csv', 'tally_hdfc_ledger.csv'], 2: ['icici_ops_statement.csv', 'tally_icici_ledger.csv'], 3: ['razorpay_settlements.csv', 'books_gateway.csv'] };
    let total = 0;

    for (const acc of [1, 2, 3]) {
      const list = events[acc].filter((e) => e.date <= today).sort((a, b) => a.date.localeCompare(b.date));
      const bankImp = Number(insImp.run(acc, 'bank', files[acc][0], 0, stamp).lastInsertRowid);
      const ledImp = Number(insImp.run(acc, 'ledger', files[acc][1], 0, stamp).lastInsertRowid);
      let nb = 0, nl = 0;
      for (const e of list) {
        if (e.fate !== 'ledger') {
          insTx.run(acc, 'bank', e.date, e.bank, e.amount, null, e.reference ?? null, bankImp); nb++;
        }
        if (e.fate !== 'bank') {
          const ld = e.fate === 'ledger' ? e.date : addDays(e.date, e.lag);
          insTx.run(acc, 'ledger', ld > today ? today : ld, e.ledger, e.ledgerAmount ?? e.amount, e.category ?? null, e.reference ?? null, ledImp); nl++;
        }
      }
      db.prepare('UPDATE imports SET row_count = ? WHERE id = ?').run(nb, bankImp);
      db.prepare('UPDATE imports SET row_count = ? WHERE id = ?').run(nl, ledImp);
      total += nb + nl;
    }

    const names = { 1: 'HDFC Business Current', 2: 'ICICI Operations', 3: 'Razorpay Settlements' };
    for (const acc of [1, 2, 3]) logActivity('account', `Connected ${names[acc]}`, acc);
    for (const acc of [1, 2, 3]) {
      const n = db.prepare("SELECT COUNT(*) c FROM transactions WHERE account_id = ? AND source = 'bank'").get(acc).c;
      logActivity('import', `Imported ${n} bank lines into ${names[acc]}`, acc);
    }
    db.exec(`UPDATE activity SET created_at = '${stamp}'`);

    const matching = runMatching(null);
    return { transactions: total, ...matching };
  });
}

// `npm run seed`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = seedDemo();
  console.log(`Seeded ${r.transactions} transactions — ${r.auto} auto-matched, ${r.suggested} suggested.`);
}
