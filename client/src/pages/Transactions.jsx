import { useEffect, useState } from 'react';
import { Search, ChevronLeft, ChevronRight, ArrowUpDown, ArrowUp, ArrowDown, Plus, Trash2, Inbox, Download, Calendar, X, Tag } from 'lucide-react';
import { api } from '../api.js';
import { money, longDate, plural } from '../format.js';
import { useApp, useLoad, useToast, StatusPill, SourceTag, Amount, AccountChip, Modal, Empty, Skeleton, CategoryList } from '../components/ui.jsx';

function useDebounced(value, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Quick date ranges. The Indian financial year runs April → March. */
export function datePreset(key, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth();
  switch (key) {
    case 'this-month': return [isoDay(new Date(y, m, 1)), isoDay(new Date(y, m + 1, 0))];
    case 'last-month': return [isoDay(new Date(y, m - 1, 1)), isoDay(new Date(y, m, 0))];
    case 'last-30': return [isoDay(new Date(y, m, now.getDate() - 29)), isoDay(now)];
    case 'this-fy': { const fy = m >= 3 ? y : y - 1; return [isoDay(new Date(fy, 3, 1)), isoDay(new Date(fy + 1, 2, 31))]; }
    default: return ['', ''];
  }
}
const PRESETS = [['', 'Any time'], ['this-month', 'This month'], ['last-month', 'Last month'], ['last-30', 'Last 30 days'], ['this-fy', 'This financial year']];

function AddModal({ onClose }) {
  const { accounts, accountId, refresh } = useApp();
  const toast = useToast();
  const iso = isoDay(new Date());
  const [f, setF] = useState({ accountId: accountId || accounts[0]?.id || '', source: 'ledger', date: iso, description: '', reference: '', amount: '', direction: 'out', category: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    setBusy(true);
    try {
      const amount = Math.abs(Number(f.amount)) * (f.direction === 'out' ? -1 : 1);
      const r = await api.createTransaction({ ...f, amount });
      toast(r.matching.auto ? 'Entry added — and it matched a bank line straight away' : 'Entry added');
      refresh(); onClose();
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };

  return (
    <Modal title="Add a transaction" sub="Record a book entry (or a bank line) by hand. The matcher runs right after." onClose={onClose} width={520}
      actions={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={busy || !f.description || !f.amount || !f.accountId}><Plus size={16} />Add</button></>}>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: '1fr 1fr' }}>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>Goes into</label>
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            <button className={f.source === 'ledger' ? 'on' : ''} onClick={() => setF({ ...f, source: 'ledger' })}>My books</button>
            <button className={f.source === 'bank' ? 'on' : ''} onClick={() => setF({ ...f, source: 'bank' })}>Bank statement</button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="a-acc">Account</label>
          <select id="a-acc" className="select" value={f.accountId} onChange={set('accountId')}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="a-date">Date</label>
          <input id="a-date" type="date" className="input" value={f.date} onChange={set('date')} />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="a-desc">Description</label>
          <input id="a-desc" className="input" placeholder="e.g. Invoice #1102 — Nimbus Labs" value={f.description} onChange={set('description')} autoFocus />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="a-ref">Reference</label>
          <input id="a-ref" className="input" placeholder="Optional — cheque no., UTR or invoice no. (e.g. INV1102)" value={f.reference} onChange={set('reference')} />
          <span className="hint">If the bank line carries the same reference, the pair scores +20% and matches more reliably.</span>
        </div>
        <div className="field">
          <label htmlFor="a-amt">Amount</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <select className="select" value={f.direction} onChange={set('direction')} aria-label="Direction" style={{ width: 128, flexShrink: 0 }}>
              <option value="out">Money out</option>
              <option value="in">Money in</option>
            </select>
            <input id="a-amt" className="input" type="number" min="0" step="0.01" placeholder="0.00" value={f.amount} onChange={set('amount')} style={{ flex: 1 }} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="a-cat">Category</label>
          <input id="a-cat" className="input" list="cat-list-2" value={f.category} onChange={set('category')} placeholder="Optional" />
          <CategoryList id="cat-list-2" />
        </div>
      </div>
    </Modal>
  );
}

/** A transaction's category, editable in place: click, type or pick, Enter to save, Esc to cancel. */
function CategoryEdit({ t, onSaved }) {
  const toast = useToast();
  const [value, setValue] = useState(null); // null = not editing
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const next = value?.trim() ?? '';
    if (next === (t.category ?? '')) return setValue(null);
    setBusy(true);
    try {
      await api.updateTransaction(t.id, { category: next });
      toast(next ? `Category set to ${next}` : 'Category cleared');
      setValue(null);
      onSaved();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };

  if (value === null) {
    return (
      <button className={`cat-edit ${t.category ? '' : 'empty'}`} onClick={() => setValue(t.category ?? '')}
        title="Change category" aria-label={`Change category of ${t.description}`}>
        {t.category || <><Tag size={11} />Add category</>}
      </button>
    );
  }
  return (
    <input className="input cat-input" list="cat-inline" value={value} autoFocus disabled={busy} placeholder="Category"
      aria-label="Category" onChange={(e) => setValue(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setValue(null); }} />
  );
}

export default function Transactions() {
  const { accountId, refresh, route } = useApp();
  const toast = useToast();
  // Other pages (e.g. the dashboard's category rows) can open this page pre-filtered via the URL.
  const init = route.params;
  const [source, setSource] = useState(init.source ?? '');
  const [status, setStatus] = useState(init.status ?? '');
  const [q, setQ] = useState(init.q ?? '');
  const [from, setFrom] = useState(init.from ?? '');
  const [to, setTo] = useState(init.to ?? '');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState({ col: 'date', dir: 'desc' });
  const [adding, setAdding] = useState(false);
  const dq = useDebounced(q);

  useEffect(() => setPage(1), [accountId, source, status, dq, from, to]);

  const { data, loading } = useLoad(
    () => api.transactions({ accountId: accountId || null, source, status, q: dq, from, to, page, sort: sort.col, dir: sort.dir, pageSize: 25 }),
    [accountId, source, status, dq, from, to, page, sort.col, sort.dir],
  );

  const toggleSort = (col) => setSort((s) => ({ col, dir: s.col === col && s.dir === 'desc' ? 'asc' : 'desc' }));
  const SortIcon = ({ col }) => sort.col !== col ? <ArrowUpDown size={12} style={{ opacity: 0.4 }} /> : sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const remove = async (t) => {
    if (!window.confirm(`Delete “${t.description}”? This can't be undone.`)) return;
    try { await api.deleteTransaction(t.id); toast('Transaction deleted'); refresh(); } catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <div className="card">
      <div className="toolbar">
        <div className="seg">
          {[['', 'All'], ['bank', 'Bank'], ['ledger', 'Books']].map(([k, l]) => (
            <button key={k} className={source === k ? 'on' : ''} onClick={() => setSource(k)}>{l}</button>
          ))}
        </div>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          <option value="matched">Matched</option>
          <option value="suggested">Needs review</option>
          <option value="unmatched">Unmatched</option>
        </select>
        <select className="select" aria-label="Date preset" style={{ width: 'auto' }}
          value={PRESETS.find(([k]) => k && datePreset(k).join() === `${from},${to}`)?.[0] ?? (from || to ? 'custom' : '')}
          onChange={(e) => { const [f, t] = datePreset(e.target.value); setFrom(f); setTo(t); }}>
          {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          {(from || to) && !PRESETS.some(([k]) => k && datePreset(k).join() === `${from},${to}`) && <option value="custom" disabled>Custom range</option>}
        </select>
        <div className="date-range" title="Date range">
          <Calendar size={15} />
          <input type="date" className="input" aria-label="From date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          <span className="faint">–</span>
          <input type="date" className="input" aria-label="To date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          {(from || to) && <button className="btn btn-ghost btn-sm btn-icon" onClick={() => { setFrom(''); setTo(''); }} title="Clear dates" aria-label="Clear dates"><X size={14} /></button>}
        </div>
        <div className="search">
          <Search size={15} />
          <input className="input" placeholder="Search description, amount, category…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' }}>
          {data && <span className="muted" style={{ fontSize: 13 }}>{plural(data.total, 'result')} · net <b className="num" style={{ color: 'var(--text)' }}>{money(data.sum, { sign: true })}</b></span>}
          {data?.total > 0 && (
            <a className="btn btn-icon" title="Download these results (CSV)" aria-label="Download CSV"
              href={api.transactionsExportUrl({ accountId: accountId || null, source, status, q: dq, from, to, sort: sort.col, dir: sort.dir })}>
              <Download size={16} />
            </a>
          )}
          <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={16} />Add</button>
        </div>
      </div>

      {!data ? <Skeleton h={400} /> : data.rows.length === 0 ? (
        <Empty icon={Inbox} title="No transactions found" tone="neutral">Try clearing filters or importing a CSV.</Empty>
      ) : (
        <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          <table className="t">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('date')}>Date <SortIcon col="date" /></th>
                <th>Source</th>
                <th className="sortable" onClick={() => toggleSort('description')}>Description <SortIcon col="description" /></th>
                {!accountId && <th>Account</th>}
                <th>Status</th>
                <th className="amt sortable" onClick={() => toggleSort('amount')}>Amount <SortIcon col="amount" /></th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((t) => (
                <tr key={t.id}>
                  <td className="num" style={{ whiteSpace: 'nowrap', color: 'var(--text-2)' }}>{longDate(t.date)}</td>
                  <td><SourceTag source={t.source} /></td>
                  <td className="desc-cell">
                    <div className="d" title={t.description}>{t.description}</div>
                    <div className="s">
                      <CategoryEdit t={t} onSaved={refresh} />
                      {t.reference && <span> · Ref {t.reference}</span>}
                    </div>
                  </td>
                  {!accountId && <td style={{ whiteSpace: 'nowrap' }}><AccountChip name={t.account_name} color={t.account_color} /></td>}
                  <td><StatusPill status={t.match_status} /></td>
                  <td className="amt"><Amount value={t.amount} /></td>
                  <td style={{ width: 44 }}>
                    <button className="btn btn-ghost btn-sm btn-icon" onClick={() => remove(t)} title="Delete" aria-label="Delete"><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.total > data.pageSize && (
        <div className="pager">
          <span className="num">Page {page} of {pages}</span>
          <button className="btn btn-sm btn-icon" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></button>
          <button className="btn btn-sm btn-icon" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={16} /></button>
        </div>
      )}
      <CategoryList id="cat-inline" />
      {adding && <AddModal onClose={() => setAdding(false)} />}
    </div>
  );
}
