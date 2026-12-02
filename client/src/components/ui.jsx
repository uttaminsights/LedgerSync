import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, CircleDashed, Sparkles, Hand, X, Info, XCircle } from 'lucide-react';
import { money } from '../format.js';
import { api } from '../api.js';
import { CATEGORIES } from '../constants.js';

// ------------------------------------------------------------------ app context
export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

/** Load data and reload whenever deps (or the global refresh version) change. */
export function useLoad(fn, deps) {
  const { version } = useApp();
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    return fn().then(
      (data) => setState({ data, error: null, loading: false }),
      (error) => setState((s) => ({ ...s, error, loading: false })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

// ------------------------------------------------------------------ toasts
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, kind = 'good') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  const icons = { good: CheckCircle2, bad: XCircle, info: Info };
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => {
          const I = icons[t.kind] ?? Info;
          return (
            <div key={t.id} className={`toast ${t.kind}`}>
              <I size={18} className="ti" />
              <div style={{ flex: 1 }}>{t.message}</div>
              <button className="btn btn-ghost btn-sm btn-icon" style={{ height: 22, width: 22 }} aria-label="Dismiss"
                onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}><X size={14} /></button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

// ------------------------------------------------------------------ modal
export function Modal({ title, sub, children, onClose, actions, width }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={width ? { maxWidth: width } : undefined}>
        <h3>{title}</h3>
        {sub && <div className="muted" style={{ fontSize: 13, marginBottom: 16 }}>{sub}</div>}
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ small pieces
const STATUS = {
  auto: { cls: 'pill-good', icon: Sparkles, label: 'Auto-matched' },
  confirmed: { cls: 'pill-good', icon: CheckCircle2, label: 'Confirmed' },
  manual: { cls: 'pill-good', icon: Hand, label: 'Matched by hand' },
  suggested: { cls: 'pill-warn', icon: AlertTriangle, label: 'Needs review' },
  unmatched: { cls: 'pill-bad', icon: CircleDashed, label: 'Unmatched' },
};
export function StatusPill({ status }) {
  const s = STATUS[status ?? 'unmatched'] ?? STATUS.unmatched;
  const I = s.icon;
  return <span className={`pill ${s.cls}`}><I size={12} strokeWidth={2.5} />{s.label}</span>;
}

export const SourceTag = ({ source }) => (
  <span className={`src-tag src-${source}`}>{source === 'bank' ? 'Bank' : 'Books'}</span>
);

export const Amount = ({ value, className = '' }) => (
  <span className={`num ${value > 0 ? 'pos' : 'neg'} ${className}`}>{money(value, { sign: true })}</span>
);

export const AccountChip = ({ name, color }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
    <span className="dot" style={{ background: color }} />{name}
  </span>
);

export function Empty({ icon: I = CheckCircle2, title, children, tone = 'good' }) {
  return (
    <div className="empty">
      <div className="ei" style={tone === 'neutral' ? { background: 'var(--surface-3)', color: 'var(--text-2)' } : undefined}><I size={24} /></div>
      <h4>{title}</h4>
      <div style={{ fontSize: 13 }}>{children}</div>
    </div>
  );
}

export const Skeleton = ({ h = 16, w = '100%', style }) => <div className="skeleton" style={{ height: h, width: w, ...style }} />;

/** Eases a number from its previous value to the new one. */
export function useCountUp(target, duration = 900) {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setValue(target); from.current = target; return; }
    const start = performance.now(), a = from.current, b = target;
    let raf;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(a + (b - a) * eased);
      if (t < 1) raf = requestAnimationFrame(tick); else from.current = b;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

export function CountUp({ value, format = (v) => Math.round(v).toLocaleString() }) {
  const v = useCountUp(value);
  return <>{format(v)}</>;
}

/** Circular progress ring. */
export function Ring({ value, size = 64, stroke = 7, color = 'var(--good)' }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = useCountUp(value);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)', flex: 'none' }} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(1, v)))} />
    </svg>
  );
}

export function ConfidenceBar({ score }) {
  const color = score >= 0.8 ? 'var(--good)' : score >= 0.6 ? 'var(--warn)' : 'var(--bad)';
  return (
    <>
      <div className="conf-label" style={{ color: 'var(--text)' }}>{Math.round(score * 100)}% match</div>
      <div className="conf"><div style={{ width: `${score * 100}%`, background: color }} /></div>
    </>
  );
}

// ------------------------------------------------------------------ categories
/** Categories for pickers: the ones already in use (most-used first), then the built-in list. */
export function useCategories() {
  const { data } = useLoad(() => api.categories(), []);
  const used = (data ?? []).map((c) => c.category);
  const seen = new Set(used.map((c) => c.toLowerCase()));
  return [...used, ...CATEGORIES.filter((c) => !seen.has(c.toLowerCase()))];
}

/** <datalist> of categories, for inputs with list={id}. */
export function CategoryList({ id }) {
  const categories = useCategories();
  return <datalist id={id}>{categories.map((c) => <option key={c} value={c} />)}</datalist>;
}
