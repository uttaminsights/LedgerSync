import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.LEDGERSYNC_DB = ':memory:';
const { parseCSV, findHeaderRow, detectMapping, parseAmount, buildTransactions } = await import('../csv.js');
const { parseDate, detectDateOrder, addDays } = await import('../dates.js');
const { scorePair, proposeMatches, similarity, docNumbers, gatewayFee } = await import('../matcher.js');
const { seedDemo } = await import('../seed.js');
const { getSummary } = await import('../summary.js');

test('parseAmount handles bank formats', () => {
  assert.equal(parseAmount('1,23,456.78'), 12345678);
  assert.equal(parseAmount('₹ 500'), 50000);
  assert.equal(parseAmount('(250.50)'), -25050);
  assert.equal(parseAmount('250 Dr'), -25000);
  assert.equal(parseAmount('250.00 Cr'), 25000);
  assert.equal(parseAmount('-1.234,50'), -123450);
  assert.equal(parseAmount('1,234'), 123400);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('abc'), null);
});

test('parseDate understands common formats', () => {
  assert.equal(parseDate('2026-11-03'), '2026-11-03');
  assert.equal(parseDate('03/11/26', 'DMY'), '2026-11-03');
  assert.equal(parseDate('11/03/2026', 'MDY'), '2026-11-03');
  assert.equal(parseDate('03-Nov-2026'), '2026-11-03');
  assert.equal(parseDate('Nov 3, 2026'), '2026-11-03');
  assert.equal(parseDate('31/02/2026'), null);
  assert.equal(detectDateOrder(['01/02/2026', '25/02/2026']), 'DMY');
  assert.equal(detectDateOrder(['02/25/2026']), 'MDY');
});

test('CSV parser: quotes, preamble and debit/credit columns', () => {
  const csv = 'My Bank\nStatement\nDate,Narration,Withdrawal Amt.,Deposit Amt.\n05/11/26,"Coffee, beans",1.50,\n06/11/26,"Salary ""Nov""",,"2,000.00"\n';
  const rows = parseCSV(csv);
  const h = findHeaderRow(rows);
  assert.equal(h, 2);
  const mapping = detectMapping(rows[h]);
  assert.deepEqual([mapping.date, mapping.description, mapping.debit, mapping.credit, mapping.amount], [0, 1, 2, 3, null]);
  const { transactions, skipped } = buildTransactions(rows.slice(h + 1), mapping);
  assert.equal(skipped.length, 0);
  assert.deepEqual(transactions.map((t) => [t.date, t.description, t.amount]), [
    ['2026-11-05', 'Coffee, beans', -150],
    ['2026-11-06', 'Salary "Nov"', 200000],
  ]);
});

test('similarity sees through bank narration noise', () => {
  assert.ok(similarity('NEFT CR-HDFC0001-NIMBUS LABS-INV1042', 'Invoice #1042 — Nimbus Labs') > 0.5);
  assert.ok(similarity('ACH DR-PAYROLL-SALARY NOV', 'Salaries — November 2026') > 0.3);
  assert.ok(similarity('UPI/123/SWIGGY/PAYMENT', 'AWS cloud hosting') < 0.1);
});

test('scorePair rejects impossible pairs and ranks good ones', () => {
  const b = { id: 1, date: '2026-11-10', amount: -500000, description: 'NEFT DR-KITE LOGISTICS-99' };
  assert.equal(scorePair(b, { id: 2, date: '2026-11-10', amount: 500000, description: 'Kite' }), null, 'opposite sign');
  assert.equal(scorePair(b, { id: 3, date: '2026-11-30', amount: -500000, description: 'Kite' }), null, 'too far apart');
  assert.equal(scorePair(b, { id: 4, date: '2026-11-10', amount: -600000, description: 'Kite' }), null, 'amount too different');
  const good = scorePair(b, { id: 5, date: '2026-11-09', amount: -500000, description: 'Kite Logistics — vendor payment' });
  assert.ok(good.score >= 0.8);
  const fee = scorePair(b, { id: 6, date: '2026-11-09', amount: -510000, description: 'Kite Logistics — vendor payment' });
  assert.ok(fee.score < 0.8 && fee.score <= 0.75, 'amount differences never auto-match');
});

test('docNumbers pulls invoice, bill and PO numbers from free text', () => {
  const nums = (description, reference) => [...docNumbers({ description, reference })];
  assert.deepEqual(nums('NEFT CR-HDFC0123456-NIMBUS LABS-INV1042'), ['1042']);
  assert.deepEqual(nums('Invoice #1042 — Nimbus Labs'), ['1042']);
  assert.deepEqual(nums('Vendor payment', 'Bill No. 0077'), ['77']);
  assert.deepEqual(nums('Customer refund — order #88213'), ['88213']);
  assert.deepEqual(nums('BILLPAY-BESCOM-12345678'), [], 'BILLPAY is not a bill number');
  assert.deepEqual(nums('Salaries — November 2026'), []);
});

test('different invoice numbers are never auto-matched', () => {
  const bank = { id: 1, date: '2026-11-10', amount: 4500000, description: 'NEFT CR-HDFC0001-NIMBUS LABS-INV1102' };
  const same = scorePair(bank, { id: 2, date: '2026-11-10', amount: 4500000, description: 'Invoice #1102 — Nimbus Labs' });
  const other = scorePair(bank, { id: 3, date: '2026-11-10', amount: 4500000, description: 'Invoice #1103 — Nimbus Labs' });
  assert.ok(same.score >= 0.8);
  assert.ok(other.score < 0.8, `score ${other.score}`);
  assert.ok(other.reasons.includes('Invoice number differs (1102 vs 1103)'));

  const [m] = proposeMatches([bank], [{ id: 3, date: '2026-11-10', amount: 4500000, description: 'Invoice #1103 — Nimbus Labs' }],
    new Set(), { dateWindow: 4, autoThreshold: 0.8 });
  assert.equal(m.status, 'suggested', 'still offered for review in case the books have a typo');
});

test('gateway settlements net of fees are explained, ranked up, and still reviewed', () => {
  const gross = 5000000; // ₹50,000 of sales booked gross
  const net = gross - Math.round(gross * 0.0236); // Razorpay keeps 2% MDR + 18% GST
  const bank = { id: 1, date: '2026-11-10', amount: net, description: 'RAZORPAY SETTLEMENT SETL_8812' };
  const ledger = { id: 2, date: '2026-11-09', amount: gross, description: 'Online sales — gross (setl_8812)' };
  assert.equal(gatewayFee(bank, ledger), 118000);

  const withFee = scorePair(bank, ledger);
  assert.ok(withFee.reasons.includes('Looks like a 2.36% gateway fee (1180.00 kept back)'), withFee.reasons.join(' | '));
  assert.ok(withFee.score <= 0.75, 'fee differences still need a human');

  const unexplained = scorePair({ ...bank, description: 'NEFT CR-ONLINE SALES 8812' }, ledger);
  assert.equal(unexplained.fee, null);
  assert.ok(unexplained.reasons.includes('Amount differs by 2.4%'));

  assert.equal(gatewayFee({ ...bank, description: 'NEFT CR-ACME CORP' }, ledger), null, 'not a gateway');
  assert.equal(gatewayFee({ ...bank, amount: gross + 500 }, ledger), null, 'bank received more than booked');
  assert.equal(gatewayFee({ ...bank, amount: -net }, { ...ledger, amount: -gross }), null, 'money out');
  assert.equal(gatewayFee({ ...bank, amount: Math.round(gross * 0.95) }, ledger), null, 'too big to be a fee');
});

test('look-alike payments are sent for review, not auto-matched', () => {
  const bank = [{ id: 1, date: '2026-11-10', amount: -150000, description: 'UPI/1/CHAIPOINT/PAYMENT' }];
  const ledger = [
    { id: 10, date: '2026-11-10', amount: -150000, description: 'Chaipoint — office tea' },
    { id: 11, date: '2026-11-10', amount: -150000, description: 'Chaipoint — office tea' },
  ];
  const [m] = proposeMatches(bank, ledger, new Set(), { dateWindow: 4, autoThreshold: 0.8 });
  assert.equal(m.status, 'suggested');
});

test('rejected pairs are never proposed again', () => {
  const bank = [{ id: 1, date: '2026-11-10', amount: -150000, description: 'Rent' }];
  const ledger = [{ id: 10, date: '2026-11-10', amount: -150000, description: 'Rent' }];
  assert.equal(proposeMatches(bank, ledger, new Set(['1:10']), { dateWindow: 4, autoThreshold: 0.8 }).length, 0);
});

test('demo seed reconciles most lines and leaves realistic exceptions', () => {
  const r = seedDemo();
  const s = getSummary(null);
  assert.ok(r.transactions > 300);
  assert.ok(s.matchRate > 0.75 && s.matchRate < 0.98, `match rate ${s.matchRate}`);
  assert.ok(s.counts.suggested > 0 && s.counts.unmatchedBank > 0 && s.counts.unmatchedLedger > 0);
  assert.equal(s.balanceTrend.length, 90);
  assert.equal(s.cashflow.length, 12);
});

test('summary period sets the trend length and falls back to 90 days', () => {
  const short = getSummary(null, 30);
  assert.equal(short.period.days, 30);
  assert.equal(short.balanceTrend.length, 30);
  assert.equal(short.balanceTrend[0].date, short.period.from);
  assert.equal(getSummary(null, '365').balanceTrend.length, 365);
  assert.equal(getSummary(null, 7).period.days, 90, 'unknown periods fall back to the default');
  const spend = (s) => s.categories.reduce((a, c) => a + c.total, 0);
  assert.ok(spend(getSummary(null, 30)) <= spend(getSummary(null, 180)), 'a shorter period never shows more spend');
});

test('open exceptions are split into age buckets that add up', () => {
  const s = getSummary(null);
  assert.deepEqual(s.ageing.map((b) => b.key), ['0-30', '31-60', '61-90', '90+']);
  const total = s.ageing.reduce((a, b) => a + b.count, 0);
  assert.equal(total, s.counts.unmatchedBank + s.counts.unmatchedLedger, 'every unmatched line lands in one bucket');
  for (const b of s.ageing) assert.ok(b.amount >= 0);
  assert.equal(s.ageing[0].to, s.period.to);
  assert.equal(s.ageing[3].from, null, 'the oldest bucket is open-ended');
});

test('today vs yesterday covers the last two calendar days', () => {
  const s = getSummary(null);
  assert.equal(s.daily.today.date, s.period.to);
  assert.equal(s.daily.yesterday.date, addDays(s.period.to, -1));
  for (const d of [s.daily.today, s.daily.yesterday]) {
    for (const k of ['moneyIn', 'moneyOut', 'bankLines', 'bookEntries', 'imported', 'matched']) {
      assert.ok(Number.isInteger(d[k]) && d[k] >= 0, `${d.date} ${k} = ${d[k]}`);
    }
  }
  // The demo was seeded moments ago, so every row counts as imported today.
  assert.equal(s.daily.today.imported, s.counts.bank + s.counts.ledger);
});

test('amount tolerance decides how far apart amounts may be', () => {
  const bank = { id: 1, date: '2026-11-10', amount: -1000000, description: 'NEFT DR-KITE LOGISTICS-99' };
  const ledger = { id: 2, date: '2026-11-10', amount: -1050000, description: 'Kite Logistics — vendor payment' }; // 4.8% apart
  assert.equal(scorePair(bank, ledger), null, 'outside the default 3%');
  assert.equal(scorePair(bank, ledger, { amountTolerance: 0.04 }), null);
  const loose = scorePair(bank, ledger, { amountTolerance: 0.05 });
  assert.ok(loose && loose.score <= 0.75, 'allowed, but still needs review');
  assert.equal(scorePair(bank, { ...ledger, amount: -1000500 }, { amountTolerance: 0 }), null, '0% means exact amounts only');
  assert.ok(scorePair(bank, { ...ledger, amount: -1000000 }, { amountTolerance: 0 }));
});

test('a look-alike that already has its own match does not hold a pair back', () => {
  const opts = { dateWindow: 4, autoThreshold: 0.8 };
  // Two equal rent payments a day apart, each booked on its own day.
  const bank = [
    { id: 1, date: '2026-11-10', amount: -3000000, description: 'ACH DR-OFFICE RENT' },
    { id: 2, date: '2026-11-11', amount: -3000000, description: 'ACH DR-OFFICE RENT' },
  ];
  const ledger = [
    { id: 10, date: '2026-11-10', amount: -3000000, description: 'Office rent' },
    { id: 11, date: '2026-11-11', amount: -3000000, description: 'Office rent' },
  ];
  const ms = proposeMatches(bank, ledger, new Set(), opts);
  assert.deepEqual(ms.map((m) => [m.bank.id, m.ledger.id, m.status]).sort(), [[1, 10, 'auto'], [2, 11, 'auto']]);

  // With only one bank line, the second book entry is a real alternative, so a human decides.
  const [only] = proposeMatches(bank.slice(0, 1), ledger, new Set(), opts);
  assert.equal(only.status, 'suggested');
  assert.ok(only.reasons.includes('Similar candidates exist'));
});
