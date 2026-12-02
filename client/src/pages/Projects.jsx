import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, FileLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

const STAGES = [{ value: 'upcoming', label: 'Upcoming' }, { value: 'progress', label: 'In progress' }, { value: 'done', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }];

export function ProjectsList() {
  const h = useHoa(); const base = useBase();
  const [sp, setSp] = useSearchParams();
  const stage = sp.get('stage') || 'upcoming';
  const { data, error } = useLoad(() => api.get(`/api${base}/projects`), [base]);
  const title = ['owner', 'tenant'].includes(h.me.role) ? 'Community projects' : 'Projects & quotes';
  const list = data ? data.projects.filter((p) => p.stage === stage) : [];
  const count = (s) => (data ? data.projects.filter((p) => p.stage === s).length : 0);
  return (
    <Page title={title}>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          <Pills value={stage} onChange={(v) => setSp({ stage: v })} options={STAGES.filter((s) => s.value !== 'cancelled' || count('cancelled')).map((s) => ({ ...s, label: `${s.label} (${count(s.value)})` }))} />
          {data.canManage && <Link to={`${base}/projects/new`} className="btn secondary block mt">New project</Link>}
          <div className="stack mt">
            {list.length === 0 ? <Empty>Nothing here yet.</Empty> : list.map((p) => (
              <Link key={p.id} to={`${base}/projects/${p.id}`} className="row row-top">
                <div className="grow">
                  <div className="strong">{p.name}</div>
                  <div className="sub small">{[p.funding, p.budget ? `budget ${p.budget}` : null].filter(Boolean).join(' · ')}</div>
                  <div style={{ marginTop: 6 }}><Badge level={p.level}>{p.statusText}</Badge></div>
                </div>
                <b style={{ whiteSpace: 'nowrap' }}>{p.cost || (p.lowQuote ? `from ${p.lowQuote}` : '')}</b>
              </Link>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}

export function ProjectNew() {
  const base = useBase(); const nav = useNavigate();
  const [f, setF] = useState({ name: '', scope: '', funding: '', budget: '', quotesWanted: 3 });
  const a = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Page title="New project" back>
      <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await api.post(`/api${base}/projects`, f); nav(`${base}/projects/${r.id}`, { replace: true }); }); }}>
        <Field label="Project name"><input className="in" required value={f.name} onChange={set('name')} placeholder="Paint Buildings A–D" /></Field>
        <Field label="Scope of work"><textarea className="in" value={f.scope} onChange={set('scope')} /></Field>
        <Field label="Funding source"><input className="in" value={f.funding} onChange={set('funding')} placeholder="Reserves · painting" /></Field>
        <Field label="Budget ($)"><input className="in" inputMode="decimal" value={f.budget} onChange={set('budget')} /></Field>
        <Field label="How many quotes do you want?"><input className="in" type="number" min="1" max="10" value={f.quotesWanted} onChange={set('quotesWanted')} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Create project</button>
      </form>
    </Page>
  );
}

export function ProjectDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/projects/${id}`), [base, id]);
  const [showQuote, setShowQuote] = useState(false);
  const [update, setUpdate] = useState('');
  const [finalCost, setFinalCost] = useState('');
  const a = useAction();
  if (error) return <Page title="Project" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Project" back><Loading /></Page>;
  const p = data.project, can = data.can;
  const post = (path, body, msg) => a.run(async () => { await api.post(`/api${base}/projects/${p.id}${path}`, body); if (msg) toast(msg); reload(); });
  return (
    <Page title={p.name} back={`${base}/projects?stage=${p.stage}`}>
      <div className="card">
        <Badge level={p.level}>{p.statusText}</Badge>
        {p.scope && <div className="mt" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{p.scope}</div>}
        <div className="divider" />
        <div className="stack" style={{ gap: 6, fontSize: 14 }}>
          {p.funding && <div className="between"><span className="sub">Funding</span><b>{p.funding}</b></div>}
          {p.budget && <div className="between"><span className="sub">Budget</span><b>{p.budget}</b></div>}
          {p.approvedCost && <div className="between"><span className="sub">Approved quote</span><b>{p.approvedCost}</b></div>}
          {p.finalCost && <div className="between"><span className="sub">Final cost</span><b>{p.finalCost}</b></div>}
          {p.statusNote && <div className="between"><span className="sub">Latest update</span><b>{p.statusNote}</b></div>}
        </div>
      </div>
      <ErrorBox error={a.error} />

      {data.quotes && (
        <>
          <Label>Quotes · {data.quotes.length} of {p.quotesWanted} wanted</Label>
          <div className="stack">
            {data.quotes.length === 0 && <Empty>No quotes yet.</Empty>}
            {data.quotes.map((q) => (
              <div key={q.id} className="card" style={{ padding: 12, borderColor: q.selected ? '#86EFAC' : undefined }}>
                <div className="between"><b>{q.vendor}</b><b>{q.amount}</b></div>
                <div className="wrap" style={{ marginTop: 6 }}>
                  {q.selected && <Badge level="ok">Selected</Badge>}
                  {q.lowest && <Badge level="info">Lowest</Badge>}
                  {q.overBudget && <Badge level="bad">Over budget</Badge>}
                  {q.expiresOn && <Badge level={q.expiresInDays !== null && q.expiresInDays <= 14 && !p.approvedCost ? 'warn' : 'mute'}>{q.expiresInDays < 0 ? 'Expired' : 'Expires'} {fmtDate(q.expiresOn)}</Badge>}
                </div>
                {q.scopeNote && <div className="sub mt" style={{ marginTop: 6 }}>{q.scopeNote}</div>}
                <div className="sub small" style={{ marginTop: 6 }}>Received {fmtDate(q.receivedOn)}{q.addedBy ? ` · added by ${q.addedBy}` : ''}{q.fileId ? ' · ' : ''}{q.fileId && <FileLink id={q.fileId} name="Open quote" />}</div>
                {can.select && <button className="btn block mt" disabled={a.busy} onClick={() => confirmAsk(`Select ${q.vendor} at ${q.amount}? This is recorded as the board's decision.`) && post('/select', { quoteId: q.id }, 'Quote selected. Management notified.')}>Select this quote</button>}
                {can.addQuote && <button className="linkbtn small mt" onClick={() => confirmAsk('Remove this quote?') && post(`/quotes/${q.id}/withdraw`, {})}>Remove</button>}
              </div>
            ))}
          </div>
          {can.addQuote && (showQuote ? <QuoteForm projectId={p.id} onDone={() => { setShowQuote(false); reload(); }} /> : <button className="btn secondary block mt" onClick={() => setShowQuote(true)}>Add a quote</button>)}
        </>
      )}

      {can.start && <button className="btn block mt" disabled={a.busy} onClick={() => post('/stage', { stage: 'progress' }, 'Moved to In progress.')}>Mark work started</button>}
      {can.complete && (
        <div className="card mt">
          <Field label="Final cost ($)" hint="Leave blank to use the approved quote."><input className="in" inputMode="decimal" value={finalCost} onChange={(e) => setFinalCost(e.target.value)} /></Field>
          <button className="btn block mt" disabled={a.busy} onClick={() => post('/stage', { stage: 'done', finalCost }, 'Project completed.')}>Mark complete</button>
        </div>
      )}
      {can.edit && p.stage !== 'done' && (
        <div className="card mt">
          <Field label="Post an update" hint="Shows on the timeline that owners see."><input className="in" value={update} onChange={(e) => setUpdate(e.target.value)} placeholder="Painting starts Monday on Building A" /></Field>
          <button className="btn secondary block mt" disabled={a.busy || !update} onClick={() => { post('', { statusNote: update }, 'Update posted.'); setUpdate(''); }}>Post update</button>
        </div>
      )}

      <Label>Timeline</Label>
      <div className="card stack" style={{ gap: 12 }}>
        {data.timeline.map((e, k) => <div key={k} style={{ display: 'flex', gap: 10 }}><span className="dot" /><div><div>{e.text}</div><div className="sub small">{fmtDateTimeYear(e.at, tz)}{e.by ? ` · ${e.by}` : ''}</div></div></div>)}
      </div>
      {can.cancel && <button className="btn danger mt" onClick={() => confirmAsk('Cancel this project?') && post('/stage', { stage: 'cancelled' }, 'Project cancelled.')}>Cancel project</button>}
    </Page>
  );
}

function QuoteForm({ projectId, onDone }) {
  const base = useBase(); const toast = useToast();
  const [f, setF] = useState({ vendor: '', amount: '', receivedOn: '', expiresOn: '', scopeNote: '' });
  const [file, setFile] = useState(null);
  const a = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData(); Object.entries(f).forEach(([k, v]) => fd.append(k, v)); if (file) fd.append('file', file);
    a.run(async () => { await api.form(`/api${base}/projects/${projectId}/quotes`, fd); toast('Quote added.'); onDone(); });
  };
  return (
    <form className="card mt" onSubmit={submit}>
      <Field label="Vendor"><input className="in" required value={f.vendor} onChange={set('vendor')} /></Field>
      <Field label="Amount ($)"><input className="in" required inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
      <Field label="What's included (scope, warranty)"><input className="in" value={f.scopeNote} onChange={set('scopeNote')} /></Field>
      <Field label="Date received"><input className="in" type="date" value={f.receivedOn} onChange={set('receivedOn')} /></Field>
      <Field label="Quote expires"><input className="in" type="date" value={f.expiresOn} onChange={set('expiresOn')} /></Field>
      <Field label="Quote file (PDF or photo)"><input className="in" type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} /></Field>
      <ErrorBox error={a.error} />
      <div className="wrap mt"><button className="btn" disabled={a.busy}>Save quote</button><button type="button" className="btn secondary" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
