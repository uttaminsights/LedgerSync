import { useState } from 'react';
import { Plus, Trash2, Pencil, Upload, GitCompareArrows, CheckCircle2, AlertTriangle, Landmark, ListChecks, SlidersHorizontal } from 'lucide-react';
import { api } from '../api.js';
import { money, pct, timeAgo } from '../format.js';
import { useApp, useToast, Modal, Empty } from '../components/ui.jsx';

// Account identity colors — the validated categorical slots, so they stay distinct in charts.
const COLORS = ['#338ced', '#00a888', '#e76624', '#9887ef', '#e24d8b', '#d28e05', '#0aac23', '#eb6263'];

const blank = (v) => (v === null || v === undefined ? '' : v);
export const hasOwnRules = (a) => [a.date_window, a.amount_tolerance, a.auto_threshold].some((v) => v !== null && v !== undefined);

function AccountForm({ initial, onClose }) {
  const { refresh, settings } = useApp();
  const toast = useToast();
  const [f, setF] = useState(initial
    ? { name: initial.name, institution: initial.institution || '', type: initial.type, color: initial.color, openingBalance: initial.opening_balance / 100 }
    : { name: '', institution: '', type: 'bank', color: COLORS[0], openingBalance: '' });
  // Matching rules: empty = follow Settings. The threshold is edited as a percentage.
  const [rules, setRules] = useState({
    dateWindow: blank(initial?.date_window),
    amountTolerance: blank(initial?.amount_tolerance),
    autoThreshold: initial?.auto_threshold == null ? '' : Math.round(initial.auto_threshold * 100),
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setRule = (k) => (e) => setRules({ ...rules, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      const ruleBody = {
        dateWindow: rules.dateWindow === '' ? null : Number(rules.dateWindow),
        amountTolerance: rules.amountTolerance === '' ? null : Number(rules.amountTolerance),
        autoThreshold: rules.autoThreshold === '' ? null : Number(rules.autoThreshold) / 100,
      };
      if (initial) await api.updateAccount(initial.id, { ...f, ...ruleBody });
      else {
        const created = await api.createAccount(f);
        if (Object.values(ruleBody).some((v) => v !== null)) await api.updateAccount(created.id, ruleBody);
      }
      toast(initial ? 'Account updated' : 'Account created');
      refresh(); onClose();
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };
  return (
    <Modal title={initial ? 'Edit account' : 'New account'} sub="Each account gets its own bank statement and ledger to reconcile." onClose={onClose}
      actions={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !f.name.trim()} onClick={save}>{initial ? 'Save' : <><Plus size={16} />Create</>}</button></>}>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: '1fr 1fr' }}>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="ac-name">Name</label>
          <input id="ac-name" className="input" value={f.name} onChange={set('name')} placeholder="e.g. Axis Bank Current" autoFocus />
        </div>
        <div className="field">
          <label htmlFor="ac-inst">Institution</label>
          <input id="ac-inst" className="input" value={f.institution} onChange={set('institution')} placeholder="Axis Bank" />
        </div>
        <div className="field">
          <label htmlFor="ac-type">Type</label>
          <select id="ac-type" className="select" value={f.type} onChange={set('type')}>
            <option value="bank">Bank account</option>
            <option value="card">Credit card</option>
            <option value="gateway">Payment gateway</option>
            <option value="wallet">Wallet</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="ac-open">Opening balance</label>
          <input id="ac-open" className="input" type="number" step="0.01" value={f.openingBalance} onChange={set('openingBalance')} placeholder="0.00" />
          <span className="hint">Balance before the first imported line</span>
        </div>
        <div className="field">
          <label>Color</label>
          <div className="color-pick">
            {COLORS.map((c) => <button key={c} className={f.color === c ? 'on' : ''} style={{ background: c }} onClick={() => setF({ ...f, color: c })} aria-label={`Color ${c}`} />)}
          </div>
        </div>
      </div>
      <div className="rules-box">
        <div className="rules-head"><SlidersHorizontal size={14} />Matching rules for this account</div>
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>Leave a box empty to use the value from Settings. Handy for a payment gateway whose payouts arrive days late or net of fees.</div>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(3, 1fr)' }}>
          <div className="field">
            <label htmlFor="ac-win">Date window (days)</label>
            <input id="ac-win" className="input" type="number" min="0" max="30" step="1" value={rules.dateWindow} onChange={setRule('dateWindow')} placeholder={`${settings?.dateWindow ?? 4} (Settings)`} />
          </div>
          <div className="field">
            <label htmlFor="ac-tol">Amount tolerance (%)</label>
            <input id="ac-tol" className="input" type="number" min="0" max="10" step="0.5" value={rules.amountTolerance} onChange={setRule('amountTolerance')} placeholder={`${settings?.amountTolerance ?? 3} (Settings)`} />
          </div>
          <div className="field">
            <label htmlFor="ac-thr">Auto-accept at (%)</label>
            <input id="ac-thr" className="input" type="number" min="50" max="100" step="1" value={rules.autoThreshold} onChange={setRule('autoThreshold')} placeholder={`${Math.round((settings?.autoThreshold ?? 0.8) * 100)} (Settings)`} />
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default function Accounts() {
  const { accounts, refresh, setAccountId, navigate } = useApp();
  const toast = useToast();
  const [editing, setEditing] = useState(null); // null | 'new' | account
  const [deleting, setDeleting] = useState(null);

  const open = (a, page, params) => { setAccountId(String(a.id)); navigate(page, params); };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div className="muted">{accounts.length} account{accounts.length === 1 ? '' : 's'} connected</div>
        <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} />New account</button>
      </div>

      {accounts.length === 0 ? (
        <div className="card"><Empty icon={Landmark} title="No accounts yet" tone="neutral">Create one, then import its bank statement and ledger.</Empty></div>
      ) : (
        <div className="grid g-3 fade-in">
          {accounts.map((a) => {
            const diff = a.bank_balance - a.book_balance;
            const rate = a.bank_count ? a.matched / a.bank_count : 0;
            const sugg = a.bank_count ? a.suggested / a.bank_count : 0;
            return (
              <div className="card acc-card" key={a.id} style={{ '--acc': a.color }}>
                <div className="acc-head">
                  <div className="acc-avatar">{a.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 650, fontSize: 15 }}>{a.name}</div>
                    <div className="li-sub">{a.institution || '—'} · {a.type}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setEditing(a)} aria-label="Edit"><Pencil size={14} /></button>
                  <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setDeleting(a)} aria-label="Delete"><Trash2 size={14} /></button>
                </div>
                <div className="acc-stats">
                  <div><div className="l">Bank balance</div><div className="v">{money(a.bank_balance)}</div></div>
                  <div><div className="l">Book balance</div><div className="v">{money(a.book_balance)}</div></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 8 }}>
                  <span className="muted">{a.matched}/{a.bank_count} reconciled</span>
                  <b className="num">{pct(rate)}</b>
                </div>
                <div className="progress" role="img" aria-label={`${pct(rate)} reconciled, ${a.suggested} awaiting review`}>
                  <div style={{ width: `${rate * 100}%`, background: 'var(--good)' }} />
                  {sugg > 0 && <div style={{ width: `${sugg * 100}%`, background: 'var(--warn)' }} />}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
                  {diff === 0
                    ? <span className="pill pill-good"><CheckCircle2 size={12} />In sync</span>
                    : <span className="pill pill-warn"><AlertTriangle size={12} />Off by {money(diff, { sign: true })}</span>}
                  {hasOwnRules(a) && (
                    <button className="pill pill-neutral pill-link" onClick={() => setEditing(a)}
                      title={`Own matching rules: ${[
                        a.date_window != null && `±${a.date_window} days`,
                        a.amount_tolerance != null && `±${a.amount_tolerance}% amount`,
                        a.auto_threshold != null && `auto-accept at ${Math.round(a.auto_threshold * 100)}%`,
                      ].filter(Boolean).join(', ')}`}>
                      <SlidersHorizontal size={12} />Own rules
                    </button>
                  )}
                  {a.unmatched > 0 && (
                    <button className="pill pill-accent pill-link" onClick={() => open(a, 'transactions', { status: 'unmatched' })}
                      title="Show the bank lines and book entries with no match yet">
                      <ListChecks size={12} />{a.unmatched} open item{a.unmatched === 1 ? '' : 's'}
                    </button>
                  )}
                  <span className="faint" style={{ fontSize: 12, marginLeft: 'auto' }}>Imported {timeAgo(a.last_import)}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                  <button className="btn btn-sm" style={{ flex: 1 }} onClick={() => open(a, 'import')}><Upload size={14} />Import</button>
                  <button className="btn btn-sm" style={{ flex: 1 }} onClick={() => open(a, 'reconcile')}><GitCompareArrows size={14} />Reconcile{a.suggested ? ` (${a.suggested})` : ''}</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && <AccountForm initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <Modal title={`Delete ${deleting.name}?`} sub={`This permanently removes the account and all ${deleting.bank_count + deleting.ledger_count} of its transactions and matches.`}
          onClose={() => setDeleting(null)}
          actions={<>
            <button className="btn btn-ghost" onClick={() => setDeleting(null)}>Cancel</button>
            <button className="btn btn-bad" style={{ background: 'var(--bad-soft)' }} onClick={async () => {
              try { await api.deleteAccount(deleting.id); toast('Account deleted'); refresh(); } catch (e) { toast(e.message, 'bad'); }
              setDeleting(null);
            }}><Trash2 size={15} />Delete account</button>
          </>} />
      )}
    </>
  );
}
