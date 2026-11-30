// End-to-end API check: import the two sample files into a fresh account and verify they reconcile.
import { sampleBankCSV, sampleLedgerCSV } from '../client/src/samples.js';
const BASE = process.env.BASE || 'http://localhost:4000/api';
const call = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const acc = await call('POST', '/accounts', { name: 'E2E Test Bank', openingBalance: 1000 });
const pb = await call('POST', '/import/preview', { csv: sampleBankCSV() });
console.log('bank preview', { headerRow: pb.headerRow, mapping: pb.mapping, dateOrder: pb.dateOrder, parsed: pb.parsedCount, skipped: pb.skipped });
console.log(pb.parsed.slice(0, 3));
const ib = await call('POST', '/import', { csv: sampleBankCSV(), accountId: acc.id, source: 'bank', mapping: pb.mapping, filename: 'bank.csv' });
console.log('bank import', ib);
const pl = await call('POST', '/import/preview', { csv: sampleLedgerCSV() });
console.log('ledger preview', { mapping: pl.mapping, parsed: pl.parsedCount });
const il = await call('POST', '/import', { csv: sampleLedgerCSV(), accountId: acc.id, source: 'ledger', mapping: pl.mapping, filename: 'ledger.csv' });
console.log('ledger import', il);
const again = await call('POST', '/import', { csv: sampleLedgerCSV(), accountId: acc.id, source: 'ledger', mapping: pl.mapping, filename: 'ledger.csv' }).catch((e) => e.message);
console.log('re-import', again);
const rec = await call('GET', `/reconcile?accountId=${acc.id}`);
console.log('matched', rec.matched.map((p) => `${p.status} ${p.score} | ${p.bank.description} ⇄ ${p.ledger.description}`));
console.log('suggested', rec.suggestions.map((p) => `${p.score} ${p.reasons} | ${p.bank.description} ⇄ ${p.ledger.description}`));
console.log('unmatched bank', rec.unmatchedBank.map((t) => t.description));
console.log('unmatched ledger', rec.unmatchedLedger.map((t) => t.description));
// manual match the FreshMart typo pair, book the SMS charge
const fm = rec.unmatchedBank.find((t) => /FRESHMART/.test(t.description));
const fl = rec.unmatchedLedger.find((t) => /FreshMart/.test(t.description));
console.log('manual', await call('POST', '/matches', { bankId: fm.id, ledgerId: fl.id }));
const sms = rec.unmatchedBank.find((t) => /SMS/.test(t.description));
console.log('book', await call('POST', `/transactions/${sms.id}/book`, { category: 'Bank Fees' }));
const s = await call('GET', `/summary?accountId=${acc.id}`);
console.log('summary', s.balances, s.counts, s.matchRate);
const tx = await call('GET', `/transactions?accountId=${acc.id}&status=unmatched`);
console.log('unmatched now', tx.rows.map((r) => r.description));
const exp = await fetch(`${BASE}/export?accountId=${acc.id}`).then((r) => r.text());
console.log(exp.split('\n').slice(0, 3).join('\n'));
// hand-added entries with the same reference pair up even when the descriptions say little
const today = new Date().toISOString().slice(0, 10);
await call('POST', '/transactions', { accountId: acc.id, source: 'bank', date: today, description: 'CHQ DEP 004512', amount: 1234.5, reference: ' 004512 ' });
const added = await call('POST', '/transactions', { accountId: acc.id, source: 'ledger', date: today, description: 'Deposit', amount: 1234.5, reference: '004512' });
const refPair = (await call('GET', `/reconcile?accountId=${acc.id}`)).matched.find((p) => p.ledger.id === added.id);
console.log('reference pair', refPair?.status, refPair?.reasons);
if (!refPair?.reasons.includes('Reference matches')) throw new Error('hand-added reference was not used for matching');
// reject a weak suggestion, then undo the rejection — it should come back to the review queue
await call('POST', '/transactions', { accountId: acc.id, source: 'bank', date: today, description: 'UPI/77/CHAIPOINT', amount: -150 });
const tea = await call('POST', '/transactions', { accountId: acc.id, source: 'ledger', date: today, description: 'Office tea', amount: -150 });
const findTea = async () => (await call('GET', `/reconcile?accountId=${acc.id}`)).suggestions.find((p) => p.ledger.id === tea.id);
const teaPair = await findTea();
if (!teaPair) throw new Error('expected the tea pair to be suggested');
await call('DELETE', `/matches/${teaPair.id}`);
const rejected = await call('GET', `/rejected?accountId=${acc.id}`);
console.log('rejected', rejected.map((r) => `${r.bank.description} ⇄ ${r.ledger.description}`));
if (await findTea()) throw new Error('rejected pair came back on its own');
console.log('restore', await call('DELETE', `/rejected/${teaPair.bank.id}/${tea.id}`));
if (!(await findTea())) throw new Error('restored pair was not suggested again');
await call('DELETE', `/accounts/${acc.id}`);
console.log('404 check', await call('GET', '/accounts/99999/nope').catch((e) => e.message));
