import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, FileLink, useLoad, useAction, useHoa, useBase, useToast } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

const LEVEL = { pending: 'warn', approved: 'ok', rejected: 'bad', paid: 'mute' };

export function InvoicesList() {
  const base = useBase();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') || '';
  const { data, error } = useLoad(() => api.get(`/api${base}/invoices${status ? '?status=' + status : ''}`), [base, status]);
  return (
    <Page title="Invoice approvals">
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          <div className="card sub">Approval rule: under {data.rule.threshold} needs {data.rule.under} director{data.rule.under > 1 ? 's' : ''}. {data.rule.threshold} and up needs {data.rule.over}. Every step is time-stamped.</div>
          {data.canUpload && <Link to={`${base}/invoices/new`} className="btn block mt">Upload an invoice</Link>}
          <div className="mt"><Pills value={status} onChange={(v) => setSp(v ? { status: v } : {})} options={[{ value: '', label: 'All' }, { value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'To pay' }, { value: 'paid', label: 'Paid' }, { value: 'rejected', label: 'Rejected' }]} /></div>
          <div className="stack mt">
            {data.invoices.length === 0 ? <Empty>No invoices here.</Empty> : data.invoices.map((i) => (
              <Link key={i.id} to={`${base}/invoices/${i.id}`} className="row">
                <div className="grow"><div className="strong">{i.vendor}</div><div className="sub ellipsis">{i.description || i.budgetLine || ''}</div></div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <b>{i.amount}</b>
                  <Badge level={i.needsMe ? 'bad' : LEVEL[i.status]}>{i.status === 'pending' ? (i.needsMe ? 'Needs you · ' : '') + `${i.approvals} of ${i.approvalsNeeded}` : i.statusLabel}</Badge>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}

export function InvoiceNew() {
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const [f, setF] = useState({ vendor: '', amount: '', description: '', budgetLine: '', invoiceNumber: '', dueOn: '' });
  const [file, setFile] = useState(null);
  const a = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, v));
    if (file) fd.append('file', file);
    a.run(async () => { const r = await api.form(`/api${base}/invoices`, fd); toast('Invoice uploaded. The board was notified.'); nav(`${base}/invoices/${r.id}`, { replace: true }); });
  };
  return (
    <Page title="Upload an invoice" back>
      <form className="card" onSubmit={submit}>
        <Field label="Vendor"><input className="in" required value={f.vendor} onChange={set('vendor')} /></Field>
        <Field label="Amount ($)"><input className="in" required inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="2,450.00" /></Field>
        <Field label="What it's for"><input className="in" value={f.description} onChange={set('description')} placeholder="November landscaping service" /></Field>
        <Field label="Budget line"><input className="in" value={f.budgetLine} onChange={set('budgetLine')} placeholder="Landscaping" /></Field>
        <Field label="Invoice number"><input className="in" value={f.invoiceNumber} onChange={set('invoiceNumber')} /></Field>
        <Field label="Due date"><input className="in" type="date" value={f.dueOn} onChange={set('dueOn')} /></Field>
        <Field label="Invoice file (PDF or photo)"><input className="in" type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Upload and send to the board</button>
      </form>
    </Page>
  );
}

const ACTION_TEXT = { upload: 'Uploaded', approve: 'Approved', reject: 'Rejected', paid: 'Paid', comment: 'Comment', approved: 'Fully approved' };

export function InvoiceDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/invoices/${id}`), [base, id]);
  const [note, setNote] = useState('');
  const [ref, setRef] = useState('');
  const a = useAction();
  if (error) return <Page title="Invoice" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Invoice" back><Loading /></Page>;
  const i = data.invoice;
  const act = (path, body, msg) => a.run(async () => { await api.post(`/api${base}/invoices/${i.id}/${path}`, body); toast(msg); setNote(''); setRef(''); reload(); });
  return (
    <Page title="Invoice" back={`${base}/invoices`}>
      <div className="card">
        <div className="sub">{i.vendor}</div>
        <div className="big">{i.amount}</div>
        <div>{i.description}</div>
        <div className="wrap mt"><Badge level={LEVEL[i.status]}>{i.status === 'pending' ? `${i.approvals} of ${i.approvalsNeeded} approvals` : i.statusLabel}</Badge>{i.budgetLine && <Badge level="mute">Budget: {i.budgetLine}</Badge>}{i.dueOn && <Badge level="mute">Due {fmtDate(i.dueOn)}</Badge>}</div>
        {i.invoiceNumber && <div className="sub mt">Invoice #{i.invoiceNumber}</div>}
        {i.fileId && <div className="mt"><FileLink id={i.fileId} name="Open the invoice file" /></div>}
        {i.paidRef && <div className="sub mt">Paid {fmtDateTimeYear(i.paidAt, tz)} · {i.paidRef}</div>}
      </div>
      <Label>Approval trail</Label>
      <div className="card stack" style={{ gap: 12 }}>
        {data.events.map((e, k) => (
          <div key={k} style={{ display: 'flex', gap: 10 }}><span className="dot" /><div><div>{ACTION_TEXT[e.action] || e.action}{e.action !== 'approved' ? ` by ${e.by}` : ''}{e.note ? `: ${e.note}` : ''}</div><div className="sub small">{fmtDateTimeYear(e.at, tz)}</div></div></div>
        ))}
      </div>
      <ErrorBox error={a.error} />
      {data.canApprove && (
        <div className="card mt">
          <Field label="Note (required to reject)"><input className="in" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="wrap mt">
            <button className="btn" disabled={a.busy} onClick={() => act('approve', { note }, 'Your approval is recorded.')}>Approve</button>
            <button className="btn danger" disabled={a.busy} onClick={() => act('reject', { note }, 'Rejected. Management was notified.')}>Reject</button>
          </div>
        </div>
      )}
      {data.canPay && (
        <div className="card mt">
          <Field label="Check or ACH number"><input className="in" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
          <button className="btn block mt" disabled={a.busy} onClick={() => act('paid', { reference: ref }, 'Payment recorded.')}>Mark paid</button>
        </div>
      )}
      {!data.canApprove && i.status !== 'paid' && (
        <div className="card mt">
          <Field label="Add a comment"><input className="in" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <button className="btn secondary block mt" disabled={a.busy || !note} onClick={() => act('comment', { note }, 'Comment added.')}>Add comment</button>
        </div>
      )}
    </Page>
  );
}
