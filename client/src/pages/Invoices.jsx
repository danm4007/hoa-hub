import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, FileLink, useLoad, useAction, useHoa, useBase, useToast } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

const LEVEL = { pending: 'warn', approved: 'ok', rejected: 'bad', paid: 'mute' };
const CATEGORIES = ['Owner refund', 'Reimbursement', 'Transfer to reserves', 'Tax or government fee', 'Insurance premium', 'Utility', 'Other'];

export function InvoicesList() {
  const base = useBase(); const h = useHoa();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') || '';
  const { data, error } = useLoad(() => api.get(`/api${base}/invoices${status ? '?status=' + status : ''}`), [base, status]);
  return (
    <Page title="Invoices & payments">
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          <div className="card sub">Approval rule: under {data.rule.threshold} needs {data.rule.under} director{data.rule.under > 1 ? 's' : ''}. {data.rule.threshold} and up needs {data.rule.over}. Every step is time-stamped.</div>
          {data.canUpload && <Link to={`${base}/invoices/new`} className="btn block mt">Send an invoice or payment for approval</Link>}
          {data.canExport && (
            <div className="card mt">
              <div className="strong">For the books</div>
              <div className="sub small">Approved and paid items as a spreadsheet, with who approved each one. Opens in Excel or imports into QuickBooks and most HOA accounting software.</div>
              <div className="wrap mt">
                <a className="btn secondary" href={`/api${base}/invoices/export.csv`}>Download approved & paid</a>
                {data.canPost && <a className="btn secondary" href={`/api${base}/invoices/export.csv?status=unposted`}>Download not yet in the books</a>}
              </div>
            </div>
          )}
          {h.modules.some((m) => m.key === 'quickbooks') && <Link to={`${base}/quickbooks`} className="row mt"><div className="grow"><div className="strong">QuickBooks Online</div><div className="sub small">New bills from QuickBooks come in here for approval</div></div></Link>}
          <div className="mt"><Pills value={status} onChange={(v) => setSp(v ? { status: v } : {})} options={[{ value: '', label: 'All' }, { value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'To pay' }, { value: 'paid', label: 'Paid' }, ...(data.canPost ? [{ value: 'unposted', label: 'Not in books' }] : []), { value: 'rejected', label: 'Rejected' }]} /></div>
          <div className="stack mt">
            {data.invoices.length === 0 ? <Empty>No invoices here.</Empty> : data.invoices.map((i) => (
              <Link key={i.id} to={`${base}/invoices/${i.id}`} className="row">
                <div className="grow"><div className="strong">{i.vendor}{i.source === 'qbo' ? <span className="sub small"> · QuickBooks</span> : null}</div><div className="sub ellipsis">{i.kind === 'payment' ? `${i.category} · ` : ''}{i.description || i.budgetLine || ''}</div></div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <b>{i.amount}</b>
                  <Badge level={i.needsMe ? 'bad' : LEVEL[i.status]}>{i.status === 'pending' ? (i.needsMe ? 'Needs you · ' : '') + `${i.approvals} of ${i.approvalsNeeded}` : i.statusLabel}</Badge>
                  {['approved', 'paid'].includes(i.status) && data.canPost && !i.postedAt && <Badge level="warn">Not in books</Badge>}
                  {i.qboFlag && <Badge level="bad">{i.qboFlag === 'amount_differs' ? 'Amount changed' : i.qboFlag === 'paid_after_rejection' ? 'Paid after rejection' : 'Paid before approval'}</Badge>}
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
  const [f, setF] = useState({ kind: 'invoice', category: 'Owner refund', vendor: '', amount: '', description: '', budgetLine: '', invoiceNumber: '', dueOn: '' });
  const [file, setFile] = useState(null);
  const a = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, v));
    if (file) fd.append('file', file);
    a.run(async () => { const r = await api.form(`/api${base}/invoices`, fd); toast('Sent. The board was notified.'); nav(`${base}/invoices/${r.id}`, { replace: true }); });
  };
  const pay = f.kind === 'payment';
  return (
    <Page title="Send for approval" back>
      <form className="card" onSubmit={submit}>
        <Pills value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ value: 'invoice', label: 'Vendor invoice' }, { value: 'payment', label: 'Other payment' }]} />
        {pay && <Field label="Type of payment"><select className="in" value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>}
        <Field label={pay ? 'Pay to' : 'Vendor'}><input className="in" required value={f.vendor} onChange={set('vendor')} placeholder={pay ? 'Owner, company or account' : ''} /></Field>
        <Field label="Amount ($)"><input className="in" required inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="2,450.00" /></Field>
        <Field label={pay ? 'What the payment is for' : "What it's for"}><input className="in" required={pay} value={f.description} onChange={set('description')} placeholder={pay ? 'Refund of overpaid Q4 dues, Unit 112' : 'November landscaping service'} /></Field>
        <Field label="Budget line"><input className="in" value={f.budgetLine} onChange={set('budgetLine')} placeholder={pay ? 'Reserves' : 'Landscaping'} /></Field>
        {!pay && <Field label="Invoice number"><input className="in" value={f.invoiceNumber} onChange={set('invoiceNumber')} /></Field>}
        <Field label={pay ? 'Pay by' : 'Due date'}><input className="in" type="date" value={f.dueOn} onChange={set('dueOn')} /></Field>
        <Field label={pay ? 'Backup document (statement, receipt or letter)' : 'Invoice file (PDF or photo)'}><input className="in" type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Send to the board for approval</button>
      </form>
    </Page>
  );
}

const ACTION_TEXT = { upload: 'Sent for approval', approve: 'Approved', reject: 'Rejected', paid: 'Paid', comment: 'Comment', approved: 'Fully approved', posted: 'Entered in the books', approve_void: 'Approved before the amount changed' };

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
  // Reloads either way, so a refusal (for example because the amount changed) shows the invoice as it is now.
  const act = (path, body, msg) => a.run(async () => { try { await api.post(`/api${base}/invoices/${i.id}/${path}`, body); toast(msg); setNote(''); setRef(''); } finally { reload(); } });
  return (
    <Page title="Invoice" back={`${base}/invoices`}>
      <div className="card">
        <div className="sub">{i.kind === 'payment' ? `${i.category} · pay to ` : ''}{i.vendor}</div>
        <div className="big">{i.amount}</div>
        {i.approvedAmount && <div className="sub">The board approved {i.approvedAmount}. {i.source === 'qbo' ? 'The amount above is what QuickBooks shows now.' : ''}</div>}
        <div>{i.description}</div>
        <div className="wrap mt"><Badge level={LEVEL[i.status]}>{i.status === 'pending' ? `${i.approvals} of ${i.approvalsNeeded} approvals` : i.statusLabel}</Badge>{i.budgetLine && <Badge level="mute">Budget: {i.budgetLine}</Badge>}{i.dueOn && <Badge level="mute">Due {fmtDate(i.dueOn)}</Badge>}</div>
        {i.invoiceNumber && <div className="sub mt">Invoice #{i.invoiceNumber}</div>}
        {i.qboFlagText && <div className="err mt" role="status">{i.qboFlagText}{i.qboPaidAt ? ` (seen ${fmtDateTimeYear(i.qboPaidAt, tz)})` : ''}.</div>}
        {i.fileId && <div className="mt"><FileLink id={i.fileId} name="Open the invoice file" /></div>}
        {(i.otherFiles || []).map((f) => <div key={f.id} className="mt"><FileLink id={f.id} name={`Also attached in QuickBooks: ${f.name}`} /></div>)}
        {i.source === 'qbo' && i.qboBalance && i.qboBalance !== i.amount && i.qboBalance !== '$0' && <div className="sub mt">QuickBooks shows {i.qboBalance} still owed.</div>}
        {i.paidRef && <div className="sub mt">Paid {fmtDateTimeYear(i.paidAt, tz)} · {i.paidRef}</div>}
        {i.postedAt && <div className="sub">Entered in the books {fmtDateTimeYear(i.postedAt, tz)}</div>}
        {i.source === 'qbo' && <div className="sub mt">From QuickBooks. {i.qboNote === 'done' ? 'The decision is written on the bill in QuickBooks.' : i.qboNote === 'due' ? 'Writing the decision to QuickBooks.' : i.qboNote === 'failed' ? `The decision could not be written to QuickBooks yet (${i.qboNoteError || 'unknown reason'}). The app tries again every 15 minutes.` : i.qboNote === 'full' ? (i.qboNoteError || 'The private note on the bill in QuickBooks is full, so the decision is recorded here only.') : 'The decision will be written on the bill in QuickBooks.'} <Link to={`${base}/quickbooks`}>QuickBooks</Link></div>}
      </div>
      {data.vendorInsurance && data.vendorInsurance.status !== 'current' && (
        <div className={data.vendorInsurance.status === 'expired' ? 'err mt' : 'note mt'} role="status">
          {i.vendor}'s insurance certificate {data.vendorInsurance.status === 'expired' ? 'expired' : 'expires'} {fmtDate(data.vendorInsurance.endsOn)}. <Link to={`${base}/insurance?tab=vendors`}>Vendor certificates</Link>
        </div>
      )}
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
            <button className="btn" disabled={a.busy} onClick={() => act('approve', { note, amountCents: i.amountCents }, 'Your approval is recorded.')}>Approve</button>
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
      {data.canPost && (
        <div className="card mt">
          <div className="sub">Once this is recorded in the HOA's accounting software, mark it here so the board can see it's in the books.</div>
          <button className="btn secondary block mt" disabled={a.busy} onClick={() => act('posted', {}, 'Marked entered in the books.')}>Mark entered in the books</button>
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
