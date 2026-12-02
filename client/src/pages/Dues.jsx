import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, FileLink, useLoad, useAction, useHoa, useBase, useToast } from '../ui';
import { fmtDate, fmtDateTimeYear, todayIn } from '../api';

const BUCKET_LEVEL = { '0-30': 'mute', '31-60': 'warn', '61-90': 'warn', '90+': 'bad', Unknown: 'mute' };
const bucketText = (b) => (b === 'Unknown' ? 'Age unknown' : `${b} days`);

export function DuesHome() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/dues`), [base]);
  const [bucket, setBucket] = useState('');
  const [open, setOpen] = useState(null);
  if (error) return <Page title="Dues & delinquencies"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Dues & delinquencies"><Loading /></Page>;
  const s = data.summary;
  const shown = data.accounts.filter((x) => !bucket || x.bucket === bucket);
  const max = s ? Math.max(1, ...s.buckets.map((b) => b.cents)) : 1;
  return (
    <Page title="Dues & delinquencies">
      {data.canReport && <Link to={`${base}/dues/new`} className="btn block">Upload the delinquency report</Link>}
      {!data.report ? (
        <Empty>No delinquency report yet. {data.canReport ? 'Upload the latest one from the bank or accounting software.' : 'The bookkeeper uploads it each month.'}</Empty>
      ) : (
        <>
          <div className="card mt">
            <div className="sub">As of {fmtDate(data.report.asOf, tz)}{data.report.source ? ` · from ${data.report.source}` : ''}</div>
            {s.accounts === 0 ? <div className="big">No one is behind</div> : (
              <>
                <div className="big">{s.total} past due</div>
                <div>{s.accounts} home{s.accounts > 1 ? 's' : ''} behind</div>
              </>
            )}
            {data.change && (
              <div className="sub mt">
                Since {fmtDate(data.change.asOf, tz)}: {data.change.cents === 0 ? 'no change' : `${data.change.cents > 0 ? 'up' : 'down'} ${data.change.amount}`}
                {data.change.accounts !== 0 ? `, ${Math.abs(data.change.accounts)} ${data.change.accounts > 0 ? 'more' : 'fewer'} home${Math.abs(data.change.accounts) > 1 ? 's' : ''}` : ''}
                {data.change.newlyBehind ? ` · ${data.change.newlyBehind} newly behind` : ''}
              </div>
            )}
            {data.report.note && <div className="sub mt">Bookkeeper's note: {data.report.note}</div>}
            <div className="sub small mt">Sent by {data.report.submittedBy || 'the bookkeeper'} {fmtDateTimeYear(data.report.createdAt, tz)}{data.report.fileId ? ' · ' : ''}{data.report.fileId && <FileLink id={data.report.fileId} name="Open the original report" />}</div>
          </div>
          {s.accounts > 0 && (
            <>
              <Label>How far behind</Label>
              <div className="card stack" style={{ gap: 10 }}>
                {s.buckets.map((b) => (
                  <button key={b.bucket} type="button" className="linkrow" onClick={() => setBucket(bucket === b.bucket ? '' : b.bucket)} aria-pressed={bucket === b.bucket}
                    style={{ display: 'grid', gridTemplateColumns: '92px minmax(0,1fr) auto', gap: 10, alignItems: 'center', background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
                    <span className="small strong">{bucketText(b.bucket)}</span>
                    <span style={{ height: 12, borderRadius: 6, background: '#EEF1F5', overflow: 'hidden' }}>
                      <span style={{ display: 'block', height: '100%', width: `${(b.cents / max) * 100}%`, background: b.bucket === '90+' ? '#B42318' : b.bucket === '0-30' ? '#98A2B3' : '#DC6803' }} />
                    </span>
                    <span className="small" style={{ whiteSpace: 'nowrap' }}>{b.count} · {b.amount}</span>
                  </button>
                ))}
              </div>
              <div className="between mt"><Label>{bucket ? `${bucketText(bucket)} (${shown.length})` : `Accounts (${shown.length})`}</Label><a className="small" href={`/api${base}/dues/export.csv`}>Download list</a></div>
              {bucket && <button className="linkbtn small" onClick={() => setBucket('')}>Show all</button>}
              <div className="stack">
                {shown.map((x) => (
                  <div key={x.id} className="row row-top" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div style={{ display: 'flex', gap: 10 }}>
                      <div className="grow">
                        <Link to={`${base}/dues/account/${encodeURIComponent(x.unit)}`} className="strong">{x.unit}</Link>
                        <div className="sub small">{x.owner || 'Owner not listed'}{x.lastPayment ? ` · last paid ${fmtDate(x.lastPayment, tz)}` : ''}</div>
                        {x.lastAction ? <div className="sub small">{x.lastAction.label}, {fmtDate(x.lastAction.at, tz)}{x.lastAction.by ? ` by ${x.lastAction.by}` : ''}</div> : <div className="sub small">No steps taken yet</div>}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                        <b>{x.balance}</b>
                        <Badge level={BUCKET_LEVEL[x.bucket]}>{x.days != null ? `${x.days} days` : bucketText(x.bucket)}</Badge>
                      </div>
                    </div>
                    {data.actions.length > 0 && (open === x.id
                      ? <ActionForm unit={x.unit} actions={data.actions} onDone={() => { setOpen(null); reload(); }} onCancel={() => setOpen(null)} />
                      : <button className="linkbtn small" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(x.id)}>Record a step</button>)}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {data.history.length > 1 && (
        <>
          <Label>Earlier reports</Label>
          <div className="stack">
            {data.history.slice(1).map((r) => (
              <div key={r.id} className="row"><span className="grow">{fmtDate(r.asOf, tz)}{r.fileId ? <> · <FileLink id={r.fileId} name="file" /></> : null}</span><span className="sub small">{r.accounts} home{r.accounts === 1 ? '' : 's'} · {r.total}</span></div>
            ))}
          </div>
        </>
      )}
      {data.paymentPortal && <p className="sub small mt">Owners pay at <a href={data.paymentPortal} target="_blank" rel="noopener noreferrer">the HOA's payment page</a>.</p>}
    </Page>
  );
}

function ActionForm({ unit, actions, onDone, onCancel }) {
  const base = useBase(); const toast = useToast();
  const [f, setF] = useState({ action: actions[0].key, note: '' });
  const a = useAction();
  const submit = (e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/dues/actions`, { unit, ...f }); toast('Recorded.'); onDone(); }); };
  return (
    <form onSubmit={submit} className="mt">
      <Field label="What was done"><select className="in" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}>{actions.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></Field>
      <Field label="Note"><input className="in" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Agreed to pay $200 a month starting Jan 1" /></Field>
      <ErrorBox error={a.error} />
      <div className="wrap mt"><button className="btn" disabled={a.busy}>Save</button><button type="button" className="btn secondary" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

export function DuesNew() {
  const h = useHoa(); const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const [mode, setMode] = useState('file');
  const [f, setF] = useState({ asOf: todayIn(h.association.timezone), source: 'AssociationPrime', note: '', noneBehind: false });
  const [file, setFile] = useState(null);
  const [rows, setRows] = useState([{ unit: '', owner: '', balance: '', days: '' }]);
  const a = useAction();
  const setRow = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('asOf', f.asOf); fd.append('source', f.source); fd.append('note', f.note);
    if (f.noneBehind) fd.append('noneBehind', '1');
    if (file) fd.append('file', file);
    if (mode === 'type') fd.append('rows', JSON.stringify(rows.filter((r) => r.unit || r.balance)));
    a.run(async () => {
      const r = await api.form(`/api${base}/dues/reports`, fd);
      toast(`Sent to the board: ${r.accounts} home${r.accounts === 1 ? '' : 's'} behind, ${r.total}.${r.skipped ? ` ${r.skipped} row${r.skipped > 1 ? 's' : ''} with no balance skipped.` : ''}`);
      nav(`${base}/dues`, { replace: true });
    });
  };
  return (
    <Page title="Delinquency report" back={`${base}/dues`}>
      <form className="card" onSubmit={submit}>
        <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="As of"><input className="in" type="date" required value={f.asOf} onChange={(e) => setF({ ...f, asOf: e.target.value })} /></Field>
          <Field label="From"><input className="in" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.noneBehind} onChange={(e) => setF({ ...f, noneBehind: e.target.checked })} /><span>No one is behind this month</span></label>
        {!f.noneBehind && (
          <>
            <div className="mt"><Pills value={mode} onChange={setMode} options={[{ value: 'file', label: 'Upload a CSV file' }, { value: 'type', label: 'Type it in' }]} /></div>
            {mode === 'file' ? (
              <Field label="Delinquency or aged receivables report (CSV)" hint="Export it from the bank or accounting software as CSV. The first row should be headings; unit (or lot or address), owner, balance and days past due are found automatically, as are 0-30, 31-60, 61-90 and 90+ columns.">
                <input className="in" type="file" required accept=".csv,text/csv" onChange={(e) => setFile(e.target.files[0])} />
              </Field>
            ) : (
              <>
                <div className="stack mt">
                  {rows.map((r, i) => (
                    <div key={i} className="grid2" style={{ gridTemplateColumns: '1.1fr 1.4fr 1fr .8fr' }}>
                      <input className="in" aria-label="Unit" placeholder="Unit" value={r.unit} onChange={(e) => setRow(i, 'unit', e.target.value)} />
                      <input className="in" aria-label="Owner" placeholder="Owner" value={r.owner} onChange={(e) => setRow(i, 'owner', e.target.value)} />
                      <input className="in" aria-label="Balance" placeholder="Balance" inputMode="decimal" value={r.balance} onChange={(e) => setRow(i, 'balance', e.target.value)} />
                      <input className="in" aria-label="Days past due" placeholder="Days" inputMode="numeric" value={r.days} onChange={(e) => setRow(i, 'days', e.target.value)} />
                    </div>
                  ))}
                </div>
                <button type="button" className="btn secondary block mt" onClick={() => setRows([...rows, { unit: '', owner: '', balance: '', days: '' }])}>Add another home</button>
                <Field label="Attach the statement (optional, PDF)"><input className="in" type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} /></Field>
              </>
            )}
          </>
        )}
        <Field label="Note for the board (optional)"><input className="in" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Unit 44 mailed a check on the 28th" /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Send to the board</button>
        <p className="sub small">The board is notified right away. Only the board, management, the bookkeeper and the HOA's attorney can see this.</p>
      </form>
    </Page>
  );
}

export function DuesAccount() {
  const { unit } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/dues/accounts/${encodeURIComponent(unit)}`), [base, unit]);
  const list = useLoad(() => api.get(`/api${base}/dues`), [base]);
  if (error) return <Page title={unit} back={`${base}/dues`}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title={unit} back={`${base}/dues`}><Loading /></Page>;
  const actions = list.data ? list.data.actions : [];
  return (
    <Page title={unit} back={`${base}/dues`}>
      <Label>Balance by report</Label>
      <div className="stack">
        {data.history.length === 0 ? <Empty>Not on any report.</Empty> : data.history.map((x, i) => (
          <div key={i} className="row"><span className="grow">{fmtDate(x.asOf, tz)}</span><b>{x.balance}</b><Badge level={BUCKET_LEVEL[x.bucket]}>{x.days != null ? `${x.days} days` : bucketText(x.bucket)}</Badge></div>
        ))}
      </div>
      <Label>Steps taken</Label>
      <div className="card stack" style={{ gap: 12 }}>
        {data.actions.length === 0 ? <div className="sub">Nothing recorded yet.</div> : data.actions.map((x, i) => (
          <div key={i} style={{ display: 'flex', gap: 10 }}><span className="dot" /><div><div>{x.label}{x.by ? ` by ${x.by}` : ''}{x.note ? `: ${x.note}` : ''}</div><div className="sub small">{fmtDateTimeYear(x.at, tz)}</div></div></div>
        ))}
      </div>
      {actions.length > 0 && <div className="card mt"><ActionForm unit={unit} actions={actions} onDone={reload} onCancel={reload} /></div>}
    </Page>
  );
}
