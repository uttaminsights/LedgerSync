import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.LEDGERSYNC_DB = ':memory:';
const express = (await import('express')).default;
const { api } = await import('../api.js');

let server, base;
before(async () => {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api', api);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

const call = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};

const BANK = 'Date,Narration,Amount\n2026-11-02,NEFT CR-NIMBUS LABS-INV1042,45000\n2026-11-05,ACH DR-RENT NOV,-30000\n';
const BOOKS = 'Date,Description,Amount\n2026-11-02,Invoice #1042 — Nimbus Labs,45000\n2026-11-05,Office rent November,-30000\n';
const mapping = { date: 0, description: 1, amount: 2 };

test('undoing an import removes its rows and frees their partners', async () => {
  const { body: acc } = await call('POST', '/accounts', { name: 'Test Bank' });
  const books = await call('POST', '/import', { csv: BOOKS, accountId: acc.id, source: 'ledger', mapping, filename: 'books.csv' });
  const bank = await call('POST', '/import', { csv: BANK, accountId: acc.id, source: 'bank', mapping, filename: 'bank.csv' });
  assert.equal(books.status, 201);
  assert.equal(bank.body.inserted, 2);
  assert.equal(bank.body.matching.auto + bank.body.matching.suggested, 2);

  const { body: history } = await call('GET', `/imports?accountId=${acc.id}`);
  assert.deepEqual(history.map((h) => [h.filename, h.remaining]), [['bank.csv', 2], ['books.csv', 2]]);

  const undo = await call('DELETE', `/imports/${bank.body.importId}`);
  assert.equal(undo.status, 200);
  assert.equal(undo.body.removed, 2);

  const { body: rec } = await call('GET', `/reconcile?accountId=${acc.id}`);
  assert.equal(rec.matchedTotal + rec.suggestions.length, 0, 'no pairs left without the bank lines');
  assert.equal(rec.unmatchedBank.length, 0);
  assert.equal(rec.unmatchedLedger.length, 2, 'book entries are back in the unmatched list');

  const { body: after } = await call('GET', `/imports?accountId=${acc.id}`);
  assert.deepEqual(after.map((h) => h.filename), ['books.csv']);

  // Re-importing the same file works again, since its fingerprints went with the rows.
  const again = await call('POST', '/import', { csv: BANK, accountId: acc.id, source: 'bank', mapping, filename: 'bank.csv' });
  assert.equal(again.body.inserted, 2);
});

test('categories in use are listed most-used first', async () => {
  const { body: acc } = await call('POST', '/accounts', { name: 'Category Bank' });
  const add = (description, category) => call('POST', '/transactions', { accountId: acc.id, source: 'ledger', date: '2026-11-10', description, amount: -100, category });
  await add('Tea', 'Meals');
  await add('Lunch', ' Meals ');
  await add('Flight', 'Travel');
  await add('Misc', '');
  const { body } = await call('GET', `/categories?accountId=${acc.id}`);
  assert.deepEqual(body, [{ category: 'Meals', n: 2 }, { category: 'Travel', n: 1 }]);
});

test('undoing an unknown import is a 404', async () => {
  const r = await call('DELETE', '/imports/99999');
  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'Import not found');
});

test('amount tolerance is saved as a percentage and validated', async () => {
  const ok = await call('PUT', '/settings', { amountTolerance: 5 });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.amountTolerance, '5');
  assert.equal((await call('PUT', '/settings', { amountTolerance: 25 })).status, 400);
  assert.equal((await call('PUT', '/settings', { amountTolerance: 3 })).body.amountTolerance, '3');
});

test('accounts report how many lines are still unmatched', async () => {
  const { body: acc } = await call('POST', '/accounts', { name: 'Open Items Bank' });
  await call('POST', '/import', { csv: BOOKS, accountId: acc.id, source: 'ledger', mapping, filename: 'books.csv' });
  const stats = async () => (await call('GET', '/accounts')).body.find((a) => a.id === acc.id);
  assert.equal((await stats()).unmatched, 2, 'books without a statement are all open');

  await call('POST', '/import', { csv: BANK, accountId: acc.id, source: 'bank', mapping, filename: 'bank.csv' });
  assert.equal((await stats()).unmatched, 0, 'every line found its partner');

  await call('POST', '/transactions', { accountId: acc.id, source: 'bank', date: '2026-11-20', description: 'Bank charges', amount: -59 });
  assert.equal((await stats()).unmatched, 1);
});

test('an account can have its own matching rules', async () => {
  const { body: acc } = await call('POST', '/accounts', { name: 'Rules Bank' });
  // 5% apart: outside the default 3% amount tolerance, inside a 6% one.
  const bank = 'Date,Narration,Amount\n2026-11-10,PAYOUT SETTLEMENT,9500\n';
  const books = 'Date,Description,Amount\n2026-11-10,Payout settlement,10000\n';
  await call('POST', '/import', { csv: books, accountId: acc.id, source: 'ledger', mapping, filename: 'b.csv' });
  const first = await call('POST', '/import', { csv: bank, accountId: acc.id, source: 'bank', mapping, filename: 'k.csv' });
  assert.equal(first.body.matching.auto + first.body.matching.suggested, 0);

  const bad = await call('PATCH', `/accounts/${acc.id}`, { amountTolerance: 6, dateWindow: 99 });
  assert.equal(bad.status, 400);
  const unchanged = await call('GET', '/accounts');
  assert.equal(unchanged.body.find((a) => a.id === acc.id).amount_tolerance, null, 'a rejected update writes nothing');

  const ok = await call('PATCH', `/accounts/${acc.id}`, { amountTolerance: 6 });
  assert.equal(ok.body.amount_tolerance, 6);
  const run = await call('POST', '/reconcile/run', { accountId: acc.id });
  assert.equal(run.body.suggested, 1);

  const cleared = await call('PATCH', `/accounts/${acc.id}`, { amountTolerance: null });
  assert.equal(cleared.body.amount_tolerance, null);
});
