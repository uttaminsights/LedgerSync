import {
  ResponsiveContainer, AreaChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, BarChart, Bar, PieChart, Pie, Cell,
} from 'recharts';
import {
  Landmark, BookOpen, Scale, CheckCircle2, AlertTriangle, CircleDashed, ArrowRight, Upload, Sparkles, Hand,
  GitCompareArrows, Trash2, XCircle, Link2Off, PlusCircle, Download, Printer, CalendarDays, TrendingUp, TrendingDown, Minus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '../api.js';
import { money, moneyShort, shortDate, longDate, pct, timeAgo, plural } from '../format.js';
import { useApp, useLoad, CountUp, Ring, SourceTag, Amount, AccountChip, Empty, Skeleton } from '../components/ui.jsx';

// Charts measure their box on screen and don't re-measure in time for printing, so while the page
// prints the wide charts are drawn at a fixed width that fits an A4 page (186 mm of content, less card padding).
const PRINT_CHART_WIDTH = 640;
function usePrinting() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('print');
    const set = (v) => () => flushSync(() => setPrinting(v));
    const onMq = (e) => flushSync(() => setPrinting(e.matches));
    const on = set(true), off = set(false);
    window.addEventListener('beforeprint', on);
    window.addEventListener('afterprint', off);
    mq.addEventListener('change', onMq);
    return () => {
      window.removeEventListener('beforeprint', on);
      window.removeEventListener('afterprint', off);
      mq.removeEventListener('change', onMq);
    };
  }, []);
  return printing;
}

function Tip({ active, payload, label, rows }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="chart-tip">
      <div className="t">{label}</div>
      {rows(d).map((r) => (
        <div className="r" key={r.name}>
          {r.color && <span className={`swatch ${r.line ? 'line' : ''}`} style={{ background: r.color }} />}
          {r.name}<b>{r.value}</b>
        </div>
      ))}
    </div>
  );
}

function Kpi({ icon: I, label, value, foot, hero, children }) {
  return (
    <div className={`card kpi ${hero ? 'hero' : ''}`}>
      <div className="kpi-top"><div className="kpi-icon"><I size={17} /></div>{label}</div>
      {children ?? <div className="kpi-value num"><CountUp value={value} format={(v) => money(Math.round(v))} /></div>}
      <div className="kpi-foot">{foot}</div>
    </div>
  );
}

const ACTIVITY_ICON = {
  import: Upload, match: Sparkles, confirm: CheckCircle2, reject: XCircle, unmatch: Link2Off,
  book: PlusCircle, entry: PlusCircle, delete: Trash2, account: Landmark,
};

// Older buckets get warmer colours: the longer something waits, the harder it is to explain.
const AGE_TONE = ['var(--text-3)', 'var(--warn)', 'var(--series-4)', 'var(--bad)'];

function AgeingStrip({ buckets, onOpen }) {
  const most = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <div className="ageing" aria-label="Open exceptions by age">
      {buckets.map((b, i) => (
        <button type="button" className="age-cell age-link" key={b.key} disabled={!b.count}
          title={b.count ? `See these ${b.count} unmatched items in Transactions` : 'Nothing this old'}
          onClick={() => onOpen(b)}>
          <div className="age-label">{b.label}</div>
          <div className="age-count num" style={{ color: b.count ? AGE_TONE[i] : 'var(--text-3)' }}>{b.count}</div>
          <div className="age-sum faint num">{moneyShort(b.amount)}</div>
          <div className="age-track"><div style={{ width: `${(b.count / most) * 100}%`, background: AGE_TONE[i] }} /></div>
        </button>
      ))}
    </div>
  );
}

// For money out and open work, going up is bad news; for the rest, up is good.
const DAY_METRICS = [
  { key: 'moneyIn', label: 'Money in', money: true, upIsGood: true },
  { key: 'moneyOut', label: 'Money out', money: true, upIsGood: false },
  { key: 'bankLines', label: 'Bank lines', upIsGood: null },
  { key: 'bookEntries', label: 'Book entries', upIsGood: null },
  { key: 'imported', label: 'Rows imported', upIsGood: null },
  { key: 'matched', label: 'Matches made', upIsGood: true },
];

function Delta({ now, before, upIsGood, isMoney }) {
  const diff = now - before;
  if (diff === 0) return <span className="delta flat"><Minus size={12} />same</span>;
  const tone = upIsGood === null ? 'flat' : (diff > 0) === upIsGood ? 'up' : 'down';
  const I = diff > 0 ? TrendingUp : TrendingDown;
  const amount = isMoney ? moneyShort(Math.abs(diff)) : Math.abs(diff).toLocaleString();
  return <span className={`delta ${tone}`}><I size={12} />{diff > 0 ? '+' : '−'}{amount}</span>;
}

function DayCompare({ daily, onOpenDay }) {
  const { today, yesterday } = daily;
  const fmt = (m, v) => (m.money ? moneyShort(v) : v.toLocaleString());
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3 className="card-title">Today vs. yesterday</h3>
          <div className="card-sub">Bank and book lines dated each day, plus what you imported and matched</div>
        </div>
        <div className="right day-links no-print">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenDay(yesterday.date)}
            title="See yesterday's transactions"><CalendarDays size={14} />Yesterday · {shortDate(yesterday.date)}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenDay(today.date)}
            title="See today's transactions"><CalendarDays size={14} />Today · {shortDate(today.date)}</button>
        </div>
      </div>
      <div className="daycmp">
        {DAY_METRICS.map((m) => (
          <div className="day-cell" key={m.key}>
            <div className="age-label">{m.label}</div>
            <div className="day-now num">{fmt(m, today[m.key])}</div>
            <div className="day-foot">
              <span className="faint num" title="Yesterday">vs {fmt(m, yesterday[m.key])}</span>
              <Delta now={today[m.key]} before={yesterday[m.key]} upIsGood={m.upIsGood} isMoney={m.money} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const PERIODS = [
  { days: 30, label: '30D' },
  { days: 90, label: '90D' },
  { days: 180, label: '6M' },
  { days: 365, label: '1Y' },
];

function usePeriod() {
  const [days, setDays] = useState(() => {
    try { return Number(localStorage.getItem('ls-period')) || 90; } catch { return 90; }
  });
  const choose = (d) => {
    setDays(d);
    try { localStorage.setItem('ls-period', String(d)); } catch { /* storage unavailable */ }
  };
  return [days, choose];
}

function PeriodPicker({ days, onChange }) {
  return (
    <div className="seg" role="group" aria-label="Dashboard period">
      {PERIODS.map((p) => (
        <button type="button" key={p.days} className={days === p.days ? 'on' : ''} aria-pressed={days === p.days}
          title={`Last ${p.days} days`} onClick={() => onChange(p.days)}>{p.label}</button>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const chartWidth = usePrinting() ? PRINT_CHART_WIDTH : '100%';
  const { accountId, accounts, navigate } = useApp();
  const [days, setDays] = usePeriod();
  const accountName = accounts.find((a) => String(a.id) === String(accountId))?.name ?? 'All accounts';
  const { data: s, loading } = useLoad(() => api.summary(accountId || null, days), [accountId, days]);

  if (!s) {
    return (
      <div className="grid kpis">
        {[0, 1, 2, 3].map((i) => <div className="card" key={i}><Skeleton h={14} w="50%" /><Skeleton h={30} w="80%" style={{ marginTop: 18 }} /><Skeleton h={12} w="60%" style={{ marginTop: 10 }} /></div>)}
      </div>
    );
  }

  const c = s.counts;
  const noData = c.bank + c.ledger === 0;
  const inSync = s.balances.difference === 0;
  const trend = s.balanceTrend.map((d) => ({ ...d, label: shortDate(d.date), gap: d.bank - d.book }));
  const flow = s.cashflow.map((w) => ({ ...w, label: shortDate(w.week) }));
  const maxCat = Math.max(1, ...s.categories.map((x) => x.total));
  const periodText = s.period.days === 365 ? 'last 12 months' : s.period.days === 180 ? 'last 6 months' : `last ${s.period.days} days`;
  const tickEvery = Math.max(1, Math.round(s.period.days / 6)) - 1;
  const donut = [
    { key: 'matched', name: 'Matched', value: c.matched, color: 'var(--good)', icon: CheckCircle2 },
    { key: 'suggested', name: 'Needs review', value: c.suggested, color: 'var(--warn)', icon: AlertTriangle },
    { key: 'unmatched', name: 'Unmatched', value: c.unmatchedBank, color: 'var(--bad)', icon: CircleDashed },
  ];

  if (noData) {
    return (
      <div className="card">
        <Empty icon={Upload} title="No transactions yet" tone="neutral">
          Import a bank statement and your ledger export to start reconciling.
          <div style={{ marginTop: 16 }}><button className="btn btn-primary" onClick={() => navigate('import')}><Upload size={16} />Import a CSV</button></div>
        </Empty>
      </div>
    );
  }

  return (
    <div className="fade-in" style={{ display: 'contents', opacity: loading ? 0.7 : 1 }}>
      <div className="print-only report-head">
        <div className="report-title">LedgerSync reconciliation report</div>
        <div className="faint">
          {accountName} · {longDate(s.period.from)} – {longDate(s.period.to)} · printed {longDate(s.generatedAt)}
        </div>
      </div>

      <div className="dash-toolbar no-print">
        <span className="faint hide-sm">Balance and spend cover the {periodText}</span>
        <PeriodPicker days={s.period.days} onChange={setDays} />
        <button type="button" className="btn btn-sm" onClick={() => window.print()} title="Print this dashboard or save it as a PDF">
          <Printer size={15} />Print
        </button>
      </div>

      {/* ---------------------------------------------------------------- KPIs */}
      <div className="grid kpis">
        <Kpi icon={Landmark} label="Bank balance" value={s.balances.bank}
          foot={<>{plural(c.bank, 'statement line')}</>} />
        <Kpi icon={BookOpen} label="Book balance" value={s.balances.book}
          foot={<>{plural(c.ledger, 'ledger entry')}</>} />
        <Kpi icon={Scale} label="Unreconciled difference" value={s.balances.difference}
          foot={inSync
            ? <span className="pill pill-good"><CheckCircle2 size={12} />Books and bank agree</span>
            : <span className="pill pill-warn"><AlertTriangle size={12} />Bank {s.balances.difference > 0 ? 'higher' : 'lower'} than books</span>} />
        <Kpi icon={GitCompareArrows} label="Reconciled" hero
          foot={<>{c.matched} of {c.bank} bank lines matched</>}>
          <div className="ring-wrap">
            <Ring value={s.matchRate} size={58} stroke={7} />
            <div className="ring-label num"><CountUp value={s.matchRate * 100} format={(v) => `${v.toFixed(1)}%`} /></div>
          </div>
        </Kpi>
      </div>

      {s.daily && <DayCompare daily={s.daily} onOpenDay={(d) => navigate('transactions', { from: d, to: d })} />}

      {/* ---------------------------------------------------------------- balance trend + status */}
      <div className="grid g-2-1">
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Bank vs. book balance</h3>
              <div className="card-sub">Daily closing balance, {periodText} — the gap is what's left to reconcile</div>
            </div>
            <div className="right legend">
              <span><i className="swatch line" style={{ background: 'var(--series-1)' }} />Bank</span>
              <span><i className="swatch line" style={{ background: 'var(--series-2)' }} />Books</span>
            </div>
          </div>
          <div style={{ height: 290 }}>
            <ResponsiveContainer width={chartWidth}>
              <AreaChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gBank" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--series-1)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--series-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--axis)' }} interval={tickEvery} tickMargin={8} />
                <YAxis tickFormatter={moneyShort} tickLine={false} axisLine={false} width={68} domain={['auto', 'auto']} />
                <Tooltip cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }}
                  content={<Tip rows={(d) => [
                    { name: 'Bank', value: money(d.bank), color: 'var(--series-1)', line: true },
                    { name: 'Books', value: money(d.book), color: 'var(--series-2)', line: true },
                    { name: 'Gap', value: money(d.gap, { sign: true }) },
                  ]} />} />
                <Area type="monotone" dataKey="bank" stroke="var(--series-1)" strokeWidth={2} fill="url(#gBank)" dot={false}
                  activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} animationDuration={900} />
                <Line type="monotone" dataKey="book" stroke="var(--series-2)" strokeWidth={2} dot={false} strokeDasharray="5 4"
                  activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} animationDuration={900} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Reconciliation status</h3>
              <div className="card-sub">Bank statement lines</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
            <div style={{ width: 160, height: 160, position: 'relative', flex: 'none', margin: '0 auto' }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={donut} dataKey="value" innerRadius={55} outerRadius={76} paddingAngle={c.suggested && c.unmatchedBank ? 2 : 0}
                    stroke="var(--surface)" strokeWidth={2} startAngle={90} endAngle={-270} animationDuration={900}>
                    {donut.map((d) => <Cell key={d.key} fill={d.color} />)}
                  </Pie>
                  <Tooltip content={({ active, payload }) => active && payload?.length ? (
                    <div className="chart-tip"><div className="r"><span className="swatch" style={{ background: payload[0].payload.color }} />{payload[0].name}<b>{payload[0].value}</b></div></div>
                  ) : null} />
                </PieChart>
              </ResponsiveContainer>
              <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.03em' }} className="num">{pct(s.matchRate)}</div>
                  <div className="faint" style={{ fontSize: 11.5 }}>matched</div>
                </div>
              </div>
            </div>
            <div className="status-legend">
              {donut.map((d) => {
                const I = d.icon;
                return (
                  <div className="row" key={d.key}>
                    <span className="swatch" style={{ background: d.color }} />
                    <I size={14} style={{ color: 'var(--text-3)' }} />{d.name}<b>{d.value}</b>
                  </div>
                );
              })}
              <div className="row faint" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <BookOpen size={14} />Book entries not in bank<b style={{ color: 'var(--text)' }}>{c.unmatchedLedger}</b>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => navigate('reconcile')} disabled={!c.suggested && !c.unmatchedBank && !c.unmatchedLedger}>
              Review {c.suggested + c.unmatchedBank + c.unmatchedLedger} items <ArrowRight size={16} />
            </button>
            <a className="btn btn-icon" href={api.exportUrl(accountId || null)} title="Download reconciliation report (CSV)" aria-label="Download report"><Download size={16} /></a>
          </div>
        </div>
      </div>

      {/* ---------------------------------------------------------------- cash flow + categories */}
      <div className="grid g-1-1">
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Weekly cash flow</h3>
              <div className="card-sub">Money in and out of the bank, last 12 weeks</div>
            </div>
            <div className="right legend">
              <span><i className="swatch" style={{ background: 'var(--series-3)' }} />Money in</span>
              <span><i className="swatch" style={{ background: 'var(--series-4)' }} />Money out</span>
            </div>
          </div>
          <div style={{ height: 250 }}>
            <ResponsiveContainer width={chartWidth}>
              <BarChart data={flow} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--axis)' }} interval={1} tickMargin={8} />
                <YAxis tickFormatter={moneyShort} tickLine={false} axisLine={false} width={64} />
                <Tooltip cursor={{ fill: 'var(--hover)' }}
                  content={<Tip rows={(d) => [
                    { name: 'Money in', value: money(d.inflow), color: 'var(--series-3)' },
                    { name: 'Money out', value: money(d.outflow), color: 'var(--series-4)' },
                    { name: 'Net', value: money(d.inflow - d.outflow, { sign: true }) },
                  ]} />}
                  labelFormatter={(l) => `Week of ${l}`} />
                <Bar dataKey="inflow" fill="var(--series-3)" radius={[4, 4, 0, 0]} maxBarSize={22} animationDuration={800} />
                <Bar dataKey="outflow" fill="var(--series-4)" radius={[4, 4, 0, 0]} maxBarSize={22} animationDuration={800} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Where the money went</h3>
              <div className="card-sub">Spend by category from your books, {periodText} — click one to see its entries</div>
            </div>
          </div>
          {s.categories.length === 0 ? <Empty icon={BookOpen} title="No categorised spend" tone="neutral">Book entries with a category will show up here.</Empty> : (
            <div>
              {s.categories.map((cat) => {
                const bar = <>
                  <div className="cat-name">{cat.category}</div>
                  <div className="cat-track"><div className="cat-bar" style={{ width: `${(cat.total / maxCat) * 100}%` }} /></div>
                  <div className="cat-val">{moneyShort(cat.total)}</div>
                </>;
                // "Other" and "Uncategorized" are buckets, not real categories, so they can't be searched for.
                if (cat.category === 'Other' || cat.category === 'Uncategorized') {
                  return <div className="cat-row" key={cat.category} title={`${cat.n} entries`}>{bar}</div>;
                }
                return (
                  <button type="button" className="cat-row cat-link" key={cat.category}
                    title={`${cat.n} entries — view them in Transactions`}
                    onClick={() => navigate('transactions', { source: 'ledger', q: cat.category, from: s.period.from, to: s.period.to })}>
                    {bar}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ---------------------------------------------------------------- exceptions + activity */}
      <div className="grid g-1-1">
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Oldest open exceptions</h3>
              <div className="card-sub">Items with no partner on the other side</div>
            </div>
            <div className="right"><button className="btn btn-ghost btn-sm" onClick={() => navigate('reconcile', { tab: 'unmatched' })}>View all <ArrowRight size={14} /></button></div>
          </div>
          {s.exceptions.length > 0 && <AgeingStrip buckets={s.ageing}
            onOpen={(b) => navigate('transactions', { status: 'unmatched', ...(b.from ? { from: b.from } : {}), to: b.to })} />}
          {s.exceptions.length === 0 ? <Empty title="Nothing outstanding">Every transaction has a partner. Nice work.</Empty> : (
            <div className="list">
              {s.exceptions.map((e) => (
                <div className="list-item" key={e.id}>
                  <SourceTag source={e.source} />
                  <div className="li-main">
                    <div className="li-title">{e.description}</div>
                    <div className="li-sub">
                      <span>{shortDate(e.date)}</span>·<AccountChip name={e.account_name} color={e.account_color} />
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <Amount value={e.amount} className="" />
                    <div className={`li-sub`} style={{ justifyContent: 'flex-end', color: e.ageDays > 30 ? 'var(--bad-ink)' : undefined }}>{e.ageDays}d old</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Recent activity</h3>
              <div className="card-sub">Last import {timeAgo(s.lastImport)}</div>
            </div>
          </div>
          <div className="list">
            {s.activity.map((a) => {
              const I = ACTIVITY_ICON[a.type] ?? Hand;
              return (
                <div className="list-item" key={a.id}>
                  <div className="act-icon"><I size={15} /></div>
                  <div className="li-main">
                    <div className="li-title" style={{ fontWeight: 500, whiteSpace: 'normal' }}>{a.message}</div>
                    <div className="li-sub">{timeAgo(a.created_at)}{a.account_name && <>·<AccountChip name={a.account_name} color={a.account_color} /></>}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
