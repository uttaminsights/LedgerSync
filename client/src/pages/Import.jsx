import { useEffect, useRef, useState } from 'react';
import {
  UploadCloud, FileSpreadsheet, Landmark, BookOpen, ArrowRight, ArrowLeft, Check, Sparkles, AlertTriangle, Download, RotateCcw,
  GitCompareArrows, LayoutDashboard, Loader2, FlaskConical, Undo2,
} from 'lucide-react';
import { api } from '../api.js';
import { longDate, timeAgo, plural } from '../format.js';
import { useApp, useLoad, useToast, Amount, AccountChip, Empty, SourceTag, CountUp } from '../components/ui.jsx';
import { sampleBankCSV, sampleLedgerCSV, downloadText } from '../samples.js';

const FIELDS = [
  ['date', 'Date', true],
  ['description', 'Description', true],
  ['amount', 'Amount (signed)', false],
  ['debit', 'Debit / money out', false],
  ['credit', 'Credit / money in', false],
  ['reference', 'Reference', false],
  ['category', 'Category', false],
  ['type', 'Dr/Cr indicator', false],
];

function Stepper({ step }) {
  const steps = ['Upload', 'Map columns', 'Done'];
  return (
    <div className="stepper">
      {steps.map((s, i) => (
        <span key={s} style={{ display: 'contents' }}>
          {i > 0 && <span className="step-sep" />}
          <span className={`step ${step === i ? 'on' : ''} ${step > i ? 'done' : ''}`}>
            <span className="n">{step > i ? <Check size={13} strokeWidth={3} /> : i + 1}</span>{s}
          </span>
        </span>
      ))}
    </div>
  );
}

export default function Import() {
  const { accounts, accountId, refresh, navigate } = useApp();
  const toast = useToast();
  const fileRef = useRef(null);
  const [step, setStep] = useState(0);
  const [target, setTarget] = useState(accountId || '');
  const [source, setSource] = useState('bank');
  const [file, setFile] = useState(null); // { name, text }
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [dateFormat, setDateFormat] = useState('auto');
  const [invert, setInvert] = useState(false);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const { data: history } = useLoad(() => api.imports(accountId || null), [accountId]);

  useEffect(() => { if (!target && accounts[0]) setTarget(String(accounts[0].id)); }, [accounts, target]);

  const load = async (name, text) => {
    setBusy(true);
    try {
      const p = await api.previewImport(text);
      setFile({ name, text }); setPreview(p); setMapping(p.mapping); setDateFormat('auto'); setInvert(false); setStep(1);
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };

  const onFile = (f) => {
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) return toast('That file is over 15 MB', 'bad');
    const reader = new FileReader();
    reader.onload = () => load(f.name, String(reader.result));
    reader.readAsText(f);
  };

  // Re-parse whenever the user changes the mapping or options.
  useEffect(() => {
    if (step !== 1 || !file || !mapping) return;
    const t = setTimeout(() => {
      api.previewImport(file.text, mapping, dateFormat, invert)
        .then((p) => setPreview((old) => ({ ...p, headers: old.headers, sample: old.sample })))
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapping, dateFormat, invert]);

  const doImport = async () => {
    setBusy(true);
    try {
      const r = await api.runImport({ csv: file.text, accountId: Number(target), source, mapping, filename: file.name, invert, dateFormat });
      setResult(r); setStep(2); refresh();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };

  const reset = () => { setStep(0); setFile(null); setPreview(null); setResult(null); };

  const [undoing, setUndoing] = useState(null);
  const undo = async (h) => {
    const what = h.source === 'bank' ? 'bank line' : 'book entry';
    if (!window.confirm(`Undo the import of “${h.filename}”?\n\nThis removes the ${plural(h.remaining, what)} it added, along with any matches they were part of.`)) return;
    setUndoing(h.id);
    try {
      const r = await api.undoImport(h.id);
      toast(`Removed ${plural(r.removed, what)} from ${h.filename}`);
      refresh();
    } catch (e) { toast(e.message, 'bad'); } finally { setUndoing(null); }
  };
  const acc = accounts.find((a) => String(a.id) === String(target));
  const hasAmount = mapping && (mapping.amount != null || mapping.debit != null || mapping.credit != null);

  return (
    <>
      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '16px 20px' }}>
        <Stepper step={step} />
        {step > 0 && <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={reset}><RotateCcw size={14} />Start over</button>}
      </div>

      {/* ---------------------------------------------------------------- step 1: upload */}
      {step === 0 && (
        <div className="grid g-2-1">
          <div className="card">
            <div className="map-grid" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 18 }}>
              <div className="field">
                <label htmlFor="imp-acc">Account</label>
                <select id="imp-acc" className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>This file is…</label>
                <div className="seg" style={{ alignSelf: 'flex-start' }}>
                  <button className={source === 'bank' ? 'on' : ''} onClick={() => setSource('bank')}><Landmark size={14} />Bank statement</button>
                  <button className={source === 'ledger' ? 'on' : ''} onClick={() => setSource('ledger')}><BookOpen size={14} />My books</button>
                </div>
              </div>
            </div>
            <div className={`drop ${over ? 'over' : ''}`} role="button" tabIndex={0}
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files?.[0]); }}>
              <div className="drop-icon">{busy ? <Loader2 size={26} className="spin" /> : <UploadCloud size={26} />}</div>
              <div style={{ fontWeight: 650, fontSize: 16 }}>Drop a CSV here, or click to browse</div>
              <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
                Works with most bank exports — debit/credit or signed amounts, DD/MM or MM/DD dates, header junk on top.
              </div>
              <input ref={fileRef} type="file" accept=".csv,.txt,text/csv" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {!accounts.length && <div className="pill pill-warn" style={{ marginTop: 14 }}><AlertTriangle size={12} />Create an account first on the Accounts page</div>}
          </div>

          <div className="card">
            <div className="card-head">
              <div className="kpi-icon"><FlaskConical size={17} /></div>
              <div>
                <h3 className="card-title">Try it with sample files</h3>
                <div className="card-sub">A bank statement and the matching ledger. Import both into the same account and watch them pair up.</div>
              </div>
            </div>
            <div className="list">
              {[
                ['bank', 'sample_bank_statement.csv', 'HDFC-style · DD/MM/YY · debit & credit columns', sampleBankCSV],
                ['ledger', 'sample_ledger_export.csv', 'Tally-style · ISO dates · signed amounts', sampleLedgerCSV],
              ].map(([src, name, sub, gen]) => (
                <div className="list-item" key={name}>
                  <div className="act-icon"><FileSpreadsheet size={16} /></div>
                  <div className="li-main">
                    <div className="li-title">{name}</div>
                    <div className="li-sub">{sub}</div>
                  </div>
                  <button className="btn btn-sm btn-icon btn-ghost" title="Download" aria-label={`Download ${name}`} onClick={() => downloadText(name, gen())}><Download size={15} /></button>
                  <button className="btn btn-sm" disabled={busy || !target} onClick={() => { setSource(src); load(name, gen()); }}>Use</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------- step 2: mapping */}
      {step === 1 && preview && mapping && (
        <>
          <div className="card">
            <div className="card-head">
              <div className="kpi-icon"><FileSpreadsheet size={17} /></div>
              <div>
                <h3 className="card-title">{file.name}</h3>
                <div className="card-sub">
                  {plural(preview.rowCount, 'row')} found{preview.headerRow > 0 && ` · skipped ${preview.headerRow} preamble line${preview.headerRow > 1 ? 's' : ''}`} ·
                  importing into <b style={{ color: 'var(--text)' }}>{acc?.name}</b> as <SourceTag source={source} />
                </div>
              </div>
              <div className="right">
                <span className="pill pill-accent"><Sparkles size={12} />Columns auto-detected</span>
              </div>
            </div>
            <div className="map-grid">
              {FIELDS.map(([key, label, required]) => (
                <div className="field" key={key}>
                  <label htmlFor={`map-${key}`}>{label}{required && <span style={{ color: 'var(--bad-ink)' }}> *</span>}</label>
                  <select id={`map-${key}`} className="select" value={mapping[key] ?? ''}
                    onChange={(e) => setMapping({ ...mapping, [key]: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">— not in file —</option>
                    {preview.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </div>
              ))}
              <div className="field">
                <label htmlFor="map-df">Date format</label>
                <select id="map-df" className="select" value={dateFormat} onChange={(e) => setDateFormat(e.target.value)}>
                  <option value="auto">Auto-detect ({preview.dateOrder})</option>
                  <option value="DMY">Day / Month / Year</option>
                  <option value="MDY">Month / Day / Year</option>
                  <option value="YMD">Year / Month / Day</option>
                </select>
              </div>
              <div className="field">
                <label>Signs</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, height: 38, fontWeight: 500, color: 'var(--text)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />
                  Flip + / − (credit-card style)
                </label>
              </div>
            </div>
            {mapping.amount != null && (mapping.debit != null || mapping.credit != null) && (
              <div className="pill pill-warn" style={{ marginTop: 14 }}><AlertTriangle size={12} />Both a signed amount and debit/credit are mapped — the signed amount wins.</div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h3 className="card-title">Preview</h3>
                <div className="card-sub">How LedgerSync reads the first rows. Money in is positive, money out negative.</div>
              </div>
              <div className="right" style={{ gap: 8 }}>
                <span className="pill pill-good"><Check size={12} />{preview.parsedCount} ready</span>
                {preview.skippedCount > 0 && <span className="pill pill-warn" title={preview.skipped.map((s) => `Line ${s.line}: ${s.reason}`).join('\n')}><AlertTriangle size={12} />{preview.skippedCount} skipped</span>}
              </div>
            </div>
            {preview.parsed.length === 0 ? <Empty icon={AlertTriangle} title="Nothing readable yet" tone="neutral">Map the date, description and amount columns above.</Empty> : (
              <div className="table-wrap">
                <table className="t">
                  <thead><tr><th>Date</th><th>Description</th><th>Reference</th><th>Category</th><th className="amt">Amount</th></tr></thead>
                  <tbody>
                    {preview.parsed.map((t, i) => (
                      <tr key={i}>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>{longDate(t.date)}</td>
                        <td className="desc-cell"><div className="d">{t.description}</div></td>
                        <td className="faint">{t.reference || '—'}</td>
                        <td className="faint">{t.category || '—'}</td>
                        <td className="amt"><Amount value={t.amount} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.skipped.length > 0 && (
              <div className="faint" style={{ fontSize: 12, marginTop: 12 }}>
                Skipped: {preview.skipped.slice(0, 4).map((s) => `line ${s.line} (${s.reason})`).join(', ')}{preview.skippedCount > 4 ? '…' : ''}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
              <button className="btn btn-ghost" onClick={reset}><ArrowLeft size={16} />Back</button>
              <button className="btn btn-primary" onClick={doImport}
                disabled={busy || !preview.parsedCount || mapping.date == null || mapping.description == null || !hasAmount}>
                {busy ? <Loader2 size={16} className="spin" /> : <UploadCloud size={16} />}Import {preview.parsedCount} rows &amp; auto-match<ArrowRight size={16} />
              </button>
            </div>
          </div>
        </>
      )}

      {/* ---------------------------------------------------------------- step 3: done */}
      {step === 2 && result && (
        <div className="card result-hero fade-in">
          <div className="drop-icon" style={{ background: 'var(--good)', boxShadow: 'none' }}><Check size={28} strokeWidth={3} /></div>
          <div className="big num"><CountUp value={result.inserted} /></div>
          <div className="muted" style={{ fontSize: 15 }}>new {source === 'bank' ? 'bank lines' : 'book entries'} imported into <b style={{ color: 'var(--text)' }}>{acc?.name}</b></div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', margin: '20px 0 26px' }}>
            <span className="pill pill-good"><Sparkles size={12} />{result.matching.auto} auto-matched</span>
            <span className="pill pill-warn"><AlertTriangle size={12} />{result.matching.suggested} to review</span>
            {result.duplicates > 0 && <span className="pill pill-neutral">{result.duplicates} duplicates ignored</span>}
            {result.skipped > 0 && <span className="pill pill-neutral">{result.skipped} unreadable rows skipped</span>}
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn" onClick={reset}><UploadCloud size={16} />Import another</button>
            <button className="btn" onClick={() => navigate('dashboard')}><LayoutDashboard size={16} />Dashboard</button>
            <button className="btn btn-primary" onClick={() => navigate('reconcile')}><GitCompareArrows size={16} />Go reconcile</button>
          </div>
        </div>
      )}

      {step === 0 && (
        <div className="card">
          <div className="card-head"><div><h3 className="card-title">Import history</h3><div className="card-sub">Re-importing the same file is safe — duplicates are skipped. Imported the wrong file? Undo it.</div></div></div>
          {!history?.length ? <Empty icon={FileSpreadsheet} title="No imports yet" tone="neutral">Your uploads will appear here.</Empty> : (
            <div className="list">
              {history.map((h) => (
                <div className="list-item" key={h.id}>
                  <div className="act-icon"><FileSpreadsheet size={16} /></div>
                  <div className="li-main">
                    <div className="li-title">{h.filename}</div>
                    <div className="li-sub"><AccountChip name={h.account_name} color={h.account_color} />·{timeAgo(h.created_at)}</div>
                  </div>
                  <SourceTag source={h.source} />
                  <div className="num" style={{ minWidth: 80, textAlign: 'right', fontWeight: 600 }}
                    title={h.remaining < h.row_count ? `${h.row_count - h.remaining} since deleted by hand` : undefined}>
                    {h.remaining < h.row_count ? `${h.remaining} of ${h.row_count}` : h.row_count} rows
                  </div>
                  <button className="btn btn-ghost btn-sm btn-icon" title="Undo this import" aria-label={`Undo import of ${h.filename}`}
                    disabled={undoing === h.id} onClick={() => undo(h)}>
                    {undoing === h.id ? <Loader2 size={14} className="spin" /> : <Undo2 size={14} />}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
