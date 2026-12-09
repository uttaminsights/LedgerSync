import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, X, Undo2, Ban, ArrowLeftRight, Search, CheckCheck, Link2, Link2Off, PlusCircle, Trash2, PartyPopper, Landmark, BookOpen, Calendar,
} from 'lucide-react';
import { api } from '../api.js';
import { money, shortDate, longDate, plural } from '../format.js';
import {
  useApp, useLoad, useToast, Amount, AccountChip, StatusPill, ConfidenceBar, Empty, Modal, Skeleton, SourceTag, CategoryList,
} from '../components/ui.jsx';

const matchText = (q, ...fields) => !q || fields.some((f) => String(f ?? '').toLowerCase().includes(q));

function PairRow({ p, onConfirm, onReject, onUnmatch, onRestore, showAccount, focused, keyAction, handled }) {
  const [leaving, setLeaving] = useState(false);
  const ref = useRef(null);
  const act = (fn) => { setLeaving(true); setTimeout(fn, 220); };
  const diff = p.bank.amount - p.ledger.amount;
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [focused]);
  // a keyboard shortcut fired on this row → play the same exit animation as a click
  useEffect(() => {
    if (!focused || !keyAction || handled.current === keyAction.n) return; // each key press acts once, on one row
    handled.current = keyAction.n;
    const fn = keyAction.type === 'confirm' ? onConfirm : onReject;
    if (fn) act(fn);
  }, [keyAction]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={`pair ${leaving ? 'leaving' : ''} ${focused ? 'focused' : ''}`}>
      <div className="pair-side">
        <div className="m" style={{ marginTop: 0, marginBottom: 4 }}><SourceTag source="bank" />{showAccount && <AccountChip name={p.account.name} color={p.account.color} />}</div>
        <div className="d" title={p.bank.description}>{p.bank.description}</div>
        <div className="m"><Calendar size={12} />{longDate(p.bank.date)}<span style={{ marginLeft: 'auto' }}><Amount value={p.bank.amount} /></span></div>
      </div>
      <div className="pair-mid">
        {p.status === 'suggested' ? <ConfidenceBar score={p.score} /> : p.status === 'rejected' ? <span className="pill"><Ban size={12} />Rejected</span> : <StatusPill status={p.status} />}
        <ArrowLeftRight size={16} className="faint" />
      </div>
      <div className="pair-side">
        <div className="m" style={{ marginTop: 0, marginBottom: 4 }}><SourceTag source="ledger" />{p.ledger.category && <span className="faint">{p.ledger.category}</span>}</div>
        <div className="d" title={p.ledger.description}>{p.ledger.description}</div>
        <div className="m"><Calendar size={12} />{longDate(p.ledger.date)}<span style={{ marginLeft: 'auto' }}><Amount value={p.ledger.amount} /></span></div>
      </div>
      <div className="pair-actions">
        {onConfirm && <button className="btn btn-good btn-sm" onClick={() => act(onConfirm)} title="Confirm match"><Check size={15} />Confirm</button>}
        {onReject && <button className="btn btn-bad btn-sm btn-icon" onClick={() => act(onReject)} title="Not a match" aria-label="Reject"><X size={16} /></button>}
        {onRestore && <button className="btn btn-ghost btn-sm" onClick={() => act(onRestore)} title="Let the matcher suggest this pair again"><Undo2 size={14} />Undo</button>}
        {onUnmatch && <button className="btn btn-ghost btn-sm" onClick={() => act(onUnmatch)} title="Unmatch"><Link2Off size={14} />Unmatch</button>}
      </div>
      {(p.status === 'suggested' || diff !== 0) && (
        <div className="reasons" style={{ gridColumn: '1 / -1', marginTop: 0 }}>
          {p.reasons.map((r) => <span key={r} className={`reason ${/differ|Similar/.test(r) ? 'warn' : ''}`}>{r}</span>)}
          {diff !== 0 && <span className="reason warn">Difference {money(diff, { sign: true })}</span>}
        </div>
      )}
    </div>
  );
}

function Pick({ t, on, dim, onClick, onBook, onDelete, showAccount }) {
  return (
    <div className={`pick ${on ? 'on' : ''} ${dim ? 'dim' : ''}`} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick())}>
      <div className="check">{on && <Check size={12} strokeWidth={3} />}</div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 550, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={t.description}>{t.description}</div>
        <div className="li-sub">
          {shortDate(t.date)}{t.category && <>·<span>{t.category}</span></>}
          {showAccount && <>·<AccountChip name={t.account_name} color={t.account_color} /></>}
        </div>
      </div>
      <Amount value={t.amount} />
      {onBook && <button className="btn btn-ghost btn-sm btn-icon" title="Add to books" aria-label="Add to books" onClick={(e) => { e.stopPropagation(); onBook(); }}><PlusCircle size={16} /></button>}
      {onDelete && <button className="btn btn-ghost btn-sm btn-icon" title="Delete entry" aria-label="Delete entry" onClick={(e) => { e.stopPropagation(); onDelete(); }}><Trash2 size={15} /></button>}
    </div>
  );
}

function BookModal({ txn, onClose, onDone }) {
  const toast = useToast();
  const [category, setCategory] = useState(txn.amount > 0 ? 'Sales' : 'Bank Fees');
  const [description, setDescription] = useState(txn.description);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.bookTransaction(txn.id, { category, description });
      toast('Added to books and matched');
      onDone();
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };
  return (
    <Modal title="Add to books" sub="Creates a ledger entry for this bank line and reconciles them together." onClose={onClose}
      actions={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={busy}><PlusCircle size={16} />Book it</button></>}>
      <div className="card" style={{ padding: 14, background: 'var(--surface-2)', marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
        <SourceTag source="bank" />
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 550 }}>{txn.description}</div><div className="li-sub">{longDate(txn.date)}</div></div>
        <Amount value={txn.amount} />
      </div>
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="field">
          <label htmlFor="bk-desc">Ledger description</label>
          <input id="bk-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="bk-cat">Category</label>
          <input id="bk-cat" className="input" list="cat-list" value={category} onChange={(e) => setCategory(e.target.value)} />
          <CategoryList id="cat-list" />
        </div>
      </div>
    </Modal>
  );
}

export default function Reconcile() {
  const { accountId, refresh, route, navigate } = useApp();
  const toast = useToast();
  const { data, loading, reload } = useLoad(() => api.reconcile(accountId || null), [accountId]);
  const rejected = useLoad(() => api.rejected(accountId || null), [accountId]).data ?? [];
  const tab = route.params.tab || 'suggestions';
  const setTab = (t) => navigate('reconcile', { tab: t });
  const [q, setQ] = useState('');
  const [selBank, setSelBank] = useState(null);
  const [selLedger, setSelLedger] = useState(null);
  const [booking, setBooking] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [cursor, setCursor] = useState(0);
  const [keyAction, setKeyAction] = useState(null); // { type: 'confirm' | 'reject', n } — n makes repeats distinct
  const handledKey = useRef(0);
  const showAccount = !accountId;

  const after = (msg, kind = 'good') => { if (msg) toast(msg, kind); refresh(); };
  const wrap = (fn, msg) => async () => { try { await fn(); after(msg); } catch (e) { toast(e.message, 'bad'); reload(); } };

  const needle = q.trim().toLowerCase();
  const lists = useMemo(() => {
    if (!data) return null;
    const pairOk = (p) => matchText(needle, p.bank.description, p.ledger.description, money(p.bank.amount), p.ledger.category);
    const txOk = (t) => matchText(needle, t.description, t.category, money(t.amount), t.reference);
    return {
      suggestions: data.suggestions.filter(pairOk),
      matched: data.matched.filter(pairOk),
      bank: data.unmatchedBank.filter(txOk),
      ledger: data.unmatchedLedger.filter(txOk),
    };
  }, [data, needle]);

  // Review queue shortcuts: J/K or ↓/↑ move, C/Enter confirm, X/Delete reject.
  const queueLen = lists?.suggestions.length ?? 0;
  useEffect(() => { setCursor((c) => Math.min(c, Math.max(0, queueLen - 1))); }, [queueLen]);
  useEffect(() => {
    if (tab !== 'suggestions' || booking || confirmDelete) return;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (document.querySelector('.modal-back')) return; // a dialog (e.g. the shortcuts list) is open
      const k = e.key.toLowerCase();
      if (k === 'j' || k === 'arrowdown') setCursor((c) => Math.min(c + 1, queueLen - 1));
      else if (k === 'k' || k === 'arrowup') setCursor((c) => Math.max(c - 1, 0));
      else if (queueLen && (k === 'c' || k === 'enter')) setKeyAction((a) => ({ type: 'confirm', n: (a?.n ?? 0) + 1 }));
      else if (queueLen && (k === 'x' || k === 'delete' || k === 'backspace')) setKeyAction((a) => ({ type: 'reject', n: (a?.n ?? 0) + 1 }));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, queueLen, booking, confirmDelete]);

  if (!data) return <div className="card"><Skeleton h={60} /><Skeleton h={60} style={{ marginTop: 10 }} /><Skeleton h={60} style={{ marginTop: 10 }} /></div>;

  const bankSel = data.unmatchedBank.find((t) => t.id === selBank);
  const ledgerSel = data.unmatchedLedger.find((t) => t.id === selLedger);
  const highConf = data.suggestions.filter((p) => p.score >= 0.7).length;

  const doManualMatch = async () => {
    try {
      await api.match(bankSel.id, ledgerSel.id);
      setSelBank(null); setSelLedger(null);
      after('Matched — nice catch');
    } catch (e) { toast(e.message, 'bad'); }
  };

  const tabs = [
    ['suggestions', 'Needs review', data.suggestions.length],
    ['unmatched', 'Unmatched', data.unmatchedBank.length + data.unmatchedLedger.length],
    ['matched', 'Matched', data.matchedTotal],
    ['rejected', 'Rejected', rejected.length],
  ];

  return (
    <>
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <div className="seg" role="tablist">
          {tabs.map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}<span className="count num">{n}</span>
            </button>
          ))}
        </div>
        <div className="search" style={{ marginLeft: 'auto' }}>
          <Search size={15} />
          <input className="input" placeholder="Search description or amount…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {/* ------------------------------------------------------------ suggestions */}
      {tab === 'suggestions' && (
        <div className="card" style={{ opacity: loading ? 0.75 : 1 }}>
          <div className="card-head">
            <div>
              <h3 className="card-title">Suggested matches</h3>
              <div className="card-sub">The matcher found these pairs but wants a human to confirm — usually a timing gap, a different amount, or look-alike payments.</div>
              {lists.suggestions.length > 0 && (
                <div className="kbd-hint" aria-label="Keyboard shortcuts">
                  <span><kbd>J</kbd><kbd>K</kbd> move</span><span><kbd>C</kbd> confirm</span><span><kbd>X</kbd> reject</span>
                </div>
              )}
            </div>
            {highConf > 0 && (
              <div className="right">
                <button className="btn btn-good" onClick={wrap(() => api.confirmAll(accountId || null, 0.7), `Confirmed ${plural(highConf, 'match')}`)}>
                  <CheckCheck size={16} />Confirm {highConf} at ≥70%
                </button>
              </div>
            )}
          </div>
          {lists.suggestions.length === 0 ? (
            <Empty icon={PartyPopper} title={needle ? 'No suggestions match your search' : 'Review queue is clear'}>
              {needle ? 'Try a different search.' : 'Everything the matcher found has been reviewed.'}
            </Empty>
          ) : (
            <div className="pairs">
              {lists.suggestions.map((p, i) => (
                <PairRow key={p.id} p={p} showAccount={showAccount} focused={i === cursor} keyAction={i === cursor ? keyAction : null} handled={handledKey}
                  onConfirm={wrap(() => api.confirm(p.id), 'Match confirmed')}
                  onReject={wrap(() => api.unmatch(p.id), 'Suggestion rejected — it won’t be proposed again')} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------ unmatched */}
      {tab === 'unmatched' && (
        <>
          <div className="columns">
            {[
              { key: 'bank', title: 'In bank, missing from books', sub: 'Fees, interest, or payments nobody recorded', icon: Landmark, items: lists.bank, sel: selBank, setSel: setSelBank, other: ledgerSel },
              { key: 'ledger', title: 'In books, not in bank', sub: 'Uncleared cheques, expected receipts, typos', icon: BookOpen, items: lists.ledger, sel: selLedger, setSel: setSelLedger, other: bankSel },
            ].map((col) => {
              const I = col.icon;
              const total = col.items.reduce((s, t) => s + t.amount, 0);
              return (
                <div className="card" key={col.key}>
                  <div className="col-head">
                    <div className="kpi-icon"><I size={17} /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h3 className="card-title">{col.title}</h3>
                      <div className="card-sub">{col.sub}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="num" style={{ fontWeight: 700 }}>{col.items.length}</div>
                      <div className="faint num" style={{ fontSize: 12 }}>{money(total, { sign: true })}</div>
                    </div>
                  </div>
                  {col.items.length === 0 ? <Empty title="All clear">Nothing unmatched here.</Empty> : (
                    <div className="pick-list">
                      {col.items.map((t) => (
                        <Pick key={t.id} t={t} on={col.sel === t.id} showAccount={showAccount}
                          dim={!!col.other && col.other.account_id !== t.account_id}
                          onClick={() => col.setSel(col.sel === t.id ? null : t.id)}
                          onBook={col.key === 'bank' ? () => setBooking(t) : undefined}
                          onDelete={col.key === 'ledger' ? () => setConfirmDelete(t) : undefined} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {(bankSel || ledgerSel) && (
            <div className="match-bar">
              <Link2 size={18} style={{ color: 'var(--accent-ink)' }} />
              {bankSel && ledgerSel ? (
                <>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>Match these two?</div>
                    <div className="li-sub">
                      {bankSel.account_id !== ledgerSel.account_id
                        ? <span style={{ color: 'var(--bad-ink)' }}>They belong to different accounts</span>
                        : <>Difference <b className="num" style={{ color: 'var(--text)' }}>{money(bankSel.amount - ledgerSel.amount, { sign: true })}</b> · dates {Math.abs((new Date(bankSel.date) - new Date(ledgerSel.date)) / 86400000)} days apart</>}
                    </div>
                  </div>
                  <button className="btn btn-ghost" onClick={() => { setSelBank(null); setSelLedger(null); }}>Clear</button>
                  <button className="btn btn-primary" onClick={doManualMatch} disabled={bankSel.account_id !== ledgerSel.account_id}><Link2 size={16} />Match</button>
                </>
              ) : (
                <>
                  <div style={{ flex: 1 }} className="muted">Now pick the {bankSel ? 'book entry' : 'bank line'} it pairs with.</div>
                  <button className="btn btn-ghost" onClick={() => { setSelBank(null); setSelLedger(null); }}>Clear</button>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* ------------------------------------------------------------ matched */}
      {tab === 'matched' && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Reconciled pairs</h3>
              <div className="card-sub">{data.matchedTotal > data.matched.length ? `Showing the latest ${data.matched.length} of ${data.matchedTotal}` : `${data.matchedTotal} pairs`}</div>
            </div>
          </div>
          {lists.matched.length === 0 ? <Empty icon={Link2} title="No matched pairs" tone="neutral">Run auto-match or pair items by hand.</Empty> : (
            <div className="pairs">
              {lists.matched.slice(0, 150).map((p) => (
                <PairRow key={p.id} p={p} showAccount={showAccount} onUnmatch={wrap(() => api.unmatch(p.id), 'Unmatched — both items are back in the queue')} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------ rejected */}
      {tab === 'rejected' && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Rejected suggestions</h3>
              <div className="card-sub">Pairs you marked “not a match”. The matcher never proposes these again — undo one if it was a mistake and it goes back to the review queue.</div>
            </div>
          </div>
          {rejected.length === 0 ? <Empty icon={Ban} title="Nothing rejected" tone="neutral">Suggestions you reject with ✕ (or X) show up here.</Empty> : (
            <div className="pairs">
              {rejected.filter((r) => matchText(needle, r.bank.description, r.ledger.description, money(r.bank.amount))).map((r) => (
                <PairRow key={`${r.bank.id}:${r.ledger.id}`} p={{ ...r, status: 'rejected', reasons: [] }} showAccount={showAccount}
                  onRestore={async () => {
                    try {
                      const { matching } = await api.restoreRejected(r.bank.id, r.ledger.id);
                      after(matching.auto || matching.suggested ? 'Restored — it’s back in the review queue' : 'Restored — both items are back in Unmatched', 'good');
                    } catch (e) { toast(e.message, 'bad'); reload(); }
                  }} />
              ))}
            </div>
          )}
        </div>
      )}

      {booking && <BookModal txn={booking} onClose={() => setBooking(null)} onDone={() => { setBooking(null); setSelBank(null); refresh(); }} />}
      {confirmDelete && (
        <Modal title="Delete this book entry?" sub="Use this for duplicates or entries that were recorded by mistake." onClose={() => setConfirmDelete(null)}
          actions={<>
            <button className="btn btn-ghost" onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="btn btn-bad" style={{ background: 'var(--bad-soft)' }} onClick={async () => {
              try { await api.deleteTransaction(confirmDelete.id); setSelLedger(null); after('Entry deleted'); } catch (e) { toast(e.message, 'bad'); }
              setConfirmDelete(null);
            }}><Trash2 size={15} />Delete</button>
          </>}>
          <div className="card" style={{ padding: 14, background: 'var(--surface-2)', display: 'flex', gap: 12, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 550 }}>{confirmDelete.description}</div><div className="li-sub">{longDate(confirmDelete.date)}</div></div>
            <Amount value={confirmDelete.amount} />
          </div>
        </Modal>
      )}
    </>
  );
}
