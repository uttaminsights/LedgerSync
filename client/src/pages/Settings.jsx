import { useState } from 'react';
import { Save, RotateCcw, Trash2, SlidersHorizontal, Coins, Database, Info } from 'lucide-react';
import { api } from '../api.js';
import { useApp, useToast, Modal } from '../components/ui.jsx';

const CURRENCIES = [
  ['INR', 'en-IN', 'Indian Rupee (₹)'],
  ['USD', 'en-US', 'US Dollar ($)'],
  ['EUR', 'de-DE', 'Euro (€)'],
  ['GBP', 'en-GB', 'British Pound (£)'],
  ['AED', 'en-AE', 'UAE Dirham'],
  ['SGD', 'en-SG', 'Singapore Dollar'],
  ['AUD', 'en-AU', 'Australian Dollar'],
  ['JPY', 'ja-JP', 'Japanese Yen (¥)'],
];

export default function Settings() {
  const { settings, refresh } = useApp();
  const toast = useToast();
  const [f, setF] = useState({ ...settings });
  const [confirm, setConfirm] = useState(null); // 'reset' | 'clear'
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.saveSettings({
        currency: f.currency, locale: f.locale, dateFormat: f.dateFormat,
        dateWindow: Number(f.dateWindow), autoThreshold: Number(f.autoThreshold), amountTolerance: Number(f.amountTolerance),
      });
      toast('Settings saved'); refresh();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };

  const dataAction = async () => {
    setBusy(true);
    try {
      if (confirm === 'reset') {
        const r = await api.resetDemo();
        toast(`Demo data restored — ${r.transactions} transactions, ${r.auto} auto-matched`);
      } else {
        await api.clearAll();
        toast('All data cleared', 'info');
      }
      refresh();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); setConfirm(null); }
  };

  const dirty = ['currency', 'dateFormat', 'dateWindow', 'autoThreshold', 'amountTolerance'].some((k) => String(f[k]) !== String(settings[k]));

  return (
    <div className="grid g-1-1" style={{ alignItems: 'start' }}>
      <div className="card">
        <div className="card-head">
          <div className="kpi-icon"><SlidersHorizontal size={17} /></div>
          <div><h3 className="card-title">Matching rules</h3><div className="card-sub">How strict the auto-matcher is</div></div>
        </div>
        <div style={{ display: 'grid', gap: 22 }}>
          <div className="field">
            <label htmlFor="s-window">Date tolerance — <span className="num" style={{ color: 'var(--text)' }}>±{f.dateWindow} days</span></label>
            <input id="s-window" type="range" min="0" max="15" value={f.dateWindow} onChange={(e) => setF({ ...f, dateWindow: e.target.value })} style={{ accentColor: 'var(--accent)' }} />
            <span className="hint">How far apart a bank line and a book entry can be and still pair up. Cheques and card settlements often need 3–5 days.</span>
          </div>
          <div className="field">
            <label htmlFor="s-amt">Amount tolerance — <span className="num" style={{ color: 'var(--text)' }}>{Number(f.amountTolerance) === 0 ? 'exact only' : `±${f.amountTolerance}%`}</span></label>
            <input id="s-amt" type="range" min="0" max="10" step="0.5" value={f.amountTolerance} onChange={(e) => setF({ ...f, amountTolerance: e.target.value })} style={{ accentColor: 'var(--accent)' }} />
            <span className="hint">How different the two amounts can be and still be suggested — bank charges, rounding and gateway fees. Anything that isn't an exact match is always sent for review.</span>
          </div>
          <div className="field">
            <label htmlFor="s-thr">Auto-accept confidence — <span className="num" style={{ color: 'var(--text)' }}>{Math.round(f.autoThreshold * 100)}%</span></label>
            <input id="s-thr" type="range" min="0.5" max="1" step="0.01" value={f.autoThreshold} onChange={(e) => setF({ ...f, autoThreshold: e.target.value })} style={{ accentColor: 'var(--accent)' }} />
            <span className="hint">Pairs scoring at least this are reconciled without review. Lower-scoring pairs (down to 45%) go to the review queue. Amount differences always need review.</span>
          </div>
          <div className="pill pill-accent" style={{ alignSelf: 'flex-start', whiteSpace: 'normal' }}>
            <Info size={12} />New rules apply the next time auto-match runs.
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 22 }}>
        <div className="card">
          <div className="card-head">
            <div className="kpi-icon"><Coins size={17} /></div>
            <div><h3 className="card-title">Currency &amp; import format</h3><div className="card-sub">Display only — amounts are never converted</div></div>
          </div>
          <div style={{ display: 'grid', gap: 14, gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label htmlFor="s-cur">Currency</label>
              <select id="s-cur" className="select" value={f.currency} onChange={(e) => {
                const c = CURRENCIES.find(([code]) => code === e.target.value);
                setF({ ...f, currency: c[0], locale: c[1] });
              }}>
                {CURRENCIES.map(([code, , label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="s-df">Default date format</label>
              <select id="s-df" className="select" value={f.dateFormat} onChange={(e) => setF({ ...f, dateFormat: e.target.value })}>
                <option value="auto">Auto-detect</option>
                <option value="DMY">DD/MM/YYYY</option>
                <option value="MDY">MM/DD/YYYY</option>
                <option value="YMD">YYYY-MM-DD</option>
              </select>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button className="btn btn-ghost" disabled={!dirty} onClick={() => setF({ ...settings })}>Discard</button>
          <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}><Save size={16} />Save settings</button>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="kpi-icon"><Database size={17} /></div>
            <div><h3 className="card-title">Data</h3><div className="card-sub">Stored locally in data/ledgersync.db (SQLite)</div></div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setConfirm('reset')}><RotateCcw size={16} />Reload demo data</button>
            <button className="btn btn-bad" onClick={() => setConfirm('clear')}><Trash2 size={16} />Start from scratch</button>
          </div>
        </div>
      </div>

      {confirm && (
        <Modal title={confirm === 'reset' ? 'Reload demo data?' : 'Delete everything?'}
          sub={confirm === 'reset'
            ? 'Replaces all accounts and transactions with a fresh set of sample data.'
            : 'Removes every account, transaction and match so you can import your own files.'}
          onClose={() => setConfirm(null)}
          actions={<>
            <button className="btn btn-ghost" onClick={() => setConfirm(null)}>Cancel</button>
            <button className={confirm === 'reset' ? 'btn btn-primary' : 'btn btn-bad'} style={confirm === 'clear' ? { background: 'var(--bad-soft)' } : undefined} disabled={busy} onClick={dataAction}>
              {confirm === 'reset' ? 'Reload' : 'Delete everything'}
            </button>
          </>} />
      )}
    </div>
  );
}
