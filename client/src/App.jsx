import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard, GitCompareArrows, ListOrdered, Upload, Landmark, Settings as SettingsIcon,
  ArrowRightLeft, Moon, Sun, Wand2, Menu, Loader2, Keyboard,
} from 'lucide-react';
import { api } from './api.js';
import { configureFormat, pct } from './format.js';
import { AppContext, ToastProvider, useToast, Ring, Skeleton, Modal } from './components/ui.jsx';

// Each page is its own chunk, so e.g. the charting library only loads with the dashboard.
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Reconcile = lazy(() => import('./pages/Reconcile.jsx'));
const Transactions = lazy(() => import('./pages/Transactions.jsx'));
const Import = lazy(() => import('./pages/Import.jsx'));
const Accounts = lazy(() => import('./pages/Accounts.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));

const ROUTES = {
  dashboard: { title: 'Dashboard', sub: 'Your books vs. your bank, at a glance', icon: LayoutDashboard, Page: Dashboard },
  reconcile: { title: 'Reconcile', sub: 'Review suggestions and clear exceptions', icon: GitCompareArrows, Page: Reconcile },
  transactions: { title: 'Transactions', sub: 'Every bank line and book entry', icon: ListOrdered, Page: Transactions },
  import: { title: 'Import', sub: 'Bring in a bank statement or a ledger export', icon: Upload, Page: Import },
  accounts: { title: 'Accounts', sub: 'Bank accounts and payment gateways', icon: Landmark, Page: Accounts },
  settings: { title: 'Settings', sub: 'Matching rules, currency and data', icon: SettingsIcon, Page: Settings },
};

function useHashRoute() {
  const parse = () => {
    const [name, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
    return { name: ROUTES[name] ? name : 'dashboard', params: Object.fromEntries(new URLSearchParams(query)) };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const navigate = (name, params) => {
  window.location.hash = `/${name}${params ? `?${new URLSearchParams(params)}` : ''}`;
};

// "G then a letter" jumps between pages, like Gmail or GitHub: G D dashboard, G R reconcile, …
export const GO_KEYS = { d: 'dashboard', r: 'reconcile', t: 'transactions', i: 'import', a: 'accounts', s: 'settings' };
const isTyping = (e) => e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]');

function useGoKeys(onHelp) {
  useEffect(() => {
    let armed = 0; // timestamp of the last bare "g"
    const onKey = (e) => {
      if (isTyping(e) || document.querySelector('.modal-back')) return;
      if (e.key === '?') { e.preventDefault(); onHelp(); return; }
      const k = e.key.toLowerCase();
      if (armed && Date.now() - armed < 1500 && GO_KEYS[k]) {
        armed = 0;
        e.preventDefault();
        navigate(GO_KEYS[k]);
      } else armed = k === 'g' ? Date.now() : 0;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onHelp]);
}

const SHORTCUTS = [
  ['Anywhere', [
    ...Object.entries(GO_KEYS).map(([k, page]) => [['G', k.toUpperCase()], `Go to ${ROUTES[page].title}`]),
    [['?'], 'Show this list'],
  ]],
  ['Reconcile · review queue', [
    [['J'], 'Next suggestion'], [['K'], 'Previous suggestion'],
    [['C'], 'Confirm the match'], [['X'], 'Reject the match'],
  ]],
];

function ShortcutsHelp({ onClose }) {
  return (
    <Modal title="Keyboard shortcuts" sub="Press G, then a letter, to jump between pages." onClose={onClose} width={460}
      actions={<button className="btn btn-primary" onClick={onClose}>Got it</button>}>
      {SHORTCUTS.map(([group, rows]) => (
        <div key={group} className="shortcut-group">
          <div className="nav-label" style={{ padding: 0 }}>{group}</div>
          {rows.map(([keys, label]) => (
            <div key={label} className="shortcut-row">
              <span>{label}</span>
              <span className="shortcut-keys">{keys.map((k, i) => <kbd key={i}>{k}</kbd>)}</span>
            </div>
          ))}
        </div>
      ))}
    </Modal>
  );
}

function Shell() {
  const route = useHashRoute();
  const toast = useToast();
  const [accounts, setAccounts] = useState([]);
  const [settings, setSettings] = useState(null);
  const [accountId, setAccountIdState] = useState(() => {
    try { return localStorage.getItem('ls-account') || ''; } catch { return ''; }
  });
  const [version, setVersion] = useState(0);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  const [menuOpen, setMenuOpen] = useState(false);
  const [matching, setMatching] = useState(false);

  const [helpOpen, setHelpOpen] = useState(false);
  useGoKeys(useCallback(() => setHelpOpen(true), []));
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const setAccountId = (id) => {
    setAccountIdState(id);
    try { localStorage.setItem('ls-account', id); } catch { /* storage unavailable */ }
  };

  useEffect(() => { api.accounts().then(setAccounts).catch(() => {}); }, [version]);
  useEffect(() => {
    api.settings().then((s) => { configureFormat(s); setSettings(s); }).catch(() => setSettings({}));
  }, [version]);
  useEffect(() => {
    if (accountId && accounts.length && !accounts.some((a) => String(a.id) === String(accountId))) setAccountId('');
  }, [accounts, accountId]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('ls-theme', theme); } catch { /* storage unavailable */ }
  }, [theme]);
  useEffect(() => setMenuOpen(false), [route.name]);
  // Print in the light theme whatever is on screen, so reports don't come out as dark pages.
  useEffect(() => {
    let before = null;
    const toLight = () => {
      before ??= document.documentElement.dataset.theme; // beforeprint can fire twice; keep the first theme
      document.documentElement.dataset.theme = 'light';
    };
    const restore = () => { if (before) document.documentElement.dataset.theme = before; before = null; };
    window.addEventListener('beforeprint', toLight);
    window.addEventListener('afterprint', restore);
    return () => { window.removeEventListener('beforeprint', toLight); window.removeEventListener('afterprint', restore); };
  }, []);

  const scoped = accountId ? accounts.filter((a) => String(a.id) === String(accountId)) : accounts;
  const totals = useMemo(() => scoped.reduce((t, a) => ({
    bank: t.bank + a.bank_count, matched: t.matched + a.matched, suggested: t.suggested + a.suggested,
  }), { bank: 0, matched: 0, suggested: 0 }), [scoped]);
  const allSuggested = accounts.reduce((n, a) => n + a.suggested, 0);
  const rate = totals.bank ? totals.matched / totals.bank : 0;

  const runMatcher = async () => {
    setMatching(true);
    try {
      const r = await api.runMatching(accountId || null);
      toast(r.auto || r.suggested
        ? `Matched ${r.auto} automatically · ${r.suggested} need a quick review`
        : 'Everything that can be matched already is', r.auto || r.suggested ? 'good' : 'info');
      refresh();
    } catch (e) { toast(e.message, 'bad'); } finally { setMatching(false); }
  };

  const { title, sub, Page } = ROUTES[route.name];
  const ctx = { accounts, accountId, setAccountId, settings, version, refresh, route, navigate };

  if (!settings) return null;

  return (
    <AppContext.Provider value={ctx}>
      <div className="shell">
        <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
          <div className="brand">
            <div className="brand-mark"><ArrowRightLeft size={19} strokeWidth={2.5} /></div>
            <div>
              <div className="brand-name">LedgerSync</div>
              <div className="brand-sub">Bank ⇄ books reconciliation</div>
            </div>
          </div>
          <div className="nav-label">Workspace</div>
          {['dashboard', 'reconcile', 'transactions', 'import'].map((k) => {
            const I = ROUTES[k].icon;
            return (
              <button key={k} className={`nav-item ${route.name === k ? 'active' : ''}`} onClick={() => navigate(k)}>
                <I size={18} />{ROUTES[k].title}
                {k === 'reconcile' && allSuggested > 0 && <span className="nav-badge" title="Suggestions to review">{allSuggested}</span>}
              </button>
            );
          })}
          <div className="nav-label">Manage</div>
          {['accounts', 'settings'].map((k) => {
            const I = ROUTES[k].icon;
            return <button key={k} className={`nav-item ${route.name === k ? 'active' : ''}`} onClick={() => navigate(k)}><I size={18} />{ROUTES[k].title}</button>;
          })}
          <div className="sidebar-foot">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Ring value={rate} size={46} stroke={6} />
              <div>
                <div className="big num">{pct(rate)}</div>
                <div className="faint" style={{ fontSize: 12 }}>bank lines reconciled</div>
              </div>
            </div>
          </div>
        </aside>
        {menuOpen && <div className="modal-back" style={{ zIndex: 55 }} onClick={() => setMenuOpen(false)} />}

        <div className="main">
          <header className="topbar">
            <button className="btn btn-ghost btn-icon menu-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu size={18} /></button>
            <div>
              <h1>{title}</h1>
              <div className="sub">{sub}</div>
            </div>
            <div className="topbar-actions">
              <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Account filter" style={{ minWidth: 200 }}>
                <option value="">All accounts</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button className="btn btn-primary" onClick={runMatcher} disabled={matching}>
                {matching ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />} Auto-match
              </button>
              <button className="btn btn-icon hide-sm" onClick={() => setHelpOpen(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
                <Keyboard size={17} />
              </button>
              <button className="btn btn-icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme" title="Toggle theme">
                {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>
          </header>
          <main className="content" key={route.name}>
            <Suspense fallback={<div className="card"><Skeleton h={18} w="40%" /><Skeleton h={220} style={{ marginTop: 16 }} /></div>}>
              <Page />
            </Suspense>
          </main>
        </div>
      </div>
      {helpOpen && <ShortcutsHelp onClose={() => setHelpOpen(false)} />}
    </AppContext.Provider>
  );
}

export default function App() {
  return <ToastProvider><Shell /></ToastProvider>;
}
