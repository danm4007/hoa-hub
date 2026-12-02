import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, FileLink, RowLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

const left = (d) => (d < 0 ? `ended ${-d} day${d === -1 ? '' : 's'} ago` : d === 0 ? 'ends today' : `${d} day${d === 1 ? '' : 's'} left`);

export function InsuranceHome() {
  const base = useBase();
  const [sp, setSp] = useSearchParams();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/insurance`), [base]);
  if (error) return <Page title="Insurance"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Insurance"><Loading /></Page>;
  const tabs = [];
  if (data.can.uploadOwn) tabs.push({ value: 'mine', label: 'My home' });
  tabs.push({ value: 'hoa', label: 'HOA policies' });
  if (data.can.owners) tabs.push({ value: 'owners', label: 'Homeowners' });
  if (data.can.vendors) tabs.push({ value: 'vendors', label: 'Vendors' });
  const tab = tabs.some((t) => t.value === sp.get('tab')) ? sp.get('tab') : tabs[0].value;
  return (
    <Page title="Insurance">
      {tabs.length > 1 && <Pills value={tab} onChange={(v) => setSp({ tab: v }, { replace: true })} options={tabs} />}
      <div className="mt">
        {tab === 'mine' && <MyHome data={data} reload={reload} />}
        {tab === 'hoa' && <HoaPolicies data={data} />}
        {tab === 'owners' && <Homeowners requirement={data.requirement} />}
        {tab === 'vendors' && <Vendors />}
      </div>
    </Page>
  );
}

function HoaPolicies({ data }) {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  return (
    <>
      {data.can.manage && <Link to={`${base}/insurance/policy`} className="btn block">Add an HOA policy</Link>}
      {data.policies.length === 0 ? (
        <Empty>No HOA policies entered yet.{data.can.manage ? ' Add each one (property, liability, D&O, flood, wind) with its renewal date, and the board gets reminders 90, 60 and 30 days before.' : ''}</Empty>
      ) : (
        <div className="stack mt">
          {data.policies.map((p) => (
            <div key={p.id} className="card">
              <div className="between"><b>{p.coverageLabel}</b><Badge level={p.level}>{p.status === 'current' ? 'Current' : `${p.statusLabel} · ${left(p.daysLeft)}`}</Badge></div>
              <div className="mt" style={{ marginTop: 6 }}>{p.carrier}{p.policyNumber ? ` · #${p.policyNumber}` : ''}</div>
              <div className="sub small">{p.startsOn ? `${fmtDate(p.startsOn, tz)} to ` : 'Through '}{fmtDate(p.endsOn, tz)}</div>
              {(p.limits || p.deductible || p.premium) && (
                <div className="sub small">{[p.limits && `Coverage: ${p.limits}`, p.deductible && `Deductible: ${p.deductible}`, p.premium && `Premium: ${p.premium}/yr`].filter(Boolean).join(' · ')}</div>
              )}
              {(p.agent || p.agentContact) && <div className="sub small">Agent: {[p.agent, p.agentContact].filter(Boolean).join(', ')}</div>}
              {p.notes && <div className="sub small">{p.notes}</div>}
              <div className="wrap" style={{ marginTop: 8 }}>
                {p.fileId && <FileLink id={p.fileId} name="Open the policy" />}
                {data.can.manage && <Link className="small" to={`${base}/insurance/policy?renew=${p.id}`}>Add the renewal</Link>}
                {data.can.manage && <Link className="small" to={`${base}/insurance/policy?edit=${p.id}`}>Edit</Link>}
              </div>
            </div>
          ))}
        </div>
      )}
      {data.pastPolicies.length > 0 && (
        <>
          <Label>Earlier policies</Label>
          <div className="stack">
            {data.pastPolicies.map((p) => (
              <div key={p.id} className="row"><span className="grow">{p.coverageLabel} · {p.carrier}<span className="sub small" style={{ display: 'block' }}>Through {fmtDate(p.endsOn, tz)}</span></span>{p.fileId && <FileLink id={p.fileId} name="Open" />}</div>
            ))}
          </div>
        </>
      )}
      {!data.can.manage && <p className="sub small mt">These are the HOA's own policies. Your home policy covers the rest; check your governing documents for what owners must carry.</p>}
    </>
  );
}

function MyHome({ data, reload }) {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const m = data.mine;
  const [adding, setAdding] = useState(m.status !== 'current' && m.status !== 'expiring');
  const [f, setF] = useState({ type: 'ho3', carrier: '', policyNumber: '', startsOn: '', endsOn: '', hoaListed: false });
  const [file, setFile] = useState(null);
  const a = useAction();
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, k === 'hoaListed' ? (v ? '1' : '0') : v));
    if (file) fd.append('file', file);
    a.run(async () => { await api.form(`/api${base}/insurance/mine`, fd); toast('Your policy is on file. Thank you.'); setAdding(false); setFile(null); reload(); });
  };
  const cur = m.policies.find((p) => p.id === m.currentId);
  const earlier = m.policies.filter((p) => p.id !== m.currentId);
  return (
    <>
      <div className="card">
        <div className="between"><b>{m.unit}</b><Badge level={m.level}>{m.statusLabel}</Badge></div>
        {m.status === 'missing' && <div className="sub mt">No policy on file for your home yet.</div>}
        {m.status === 'rejected' && <div className="sub mt">The board asked for a new copy{m.sentBackNote ? `: ${m.sentBackNote}` : '.'}</div>}
        {cur && (
          <div className="mt" style={{ marginTop: 8 }}>
            <div>{cur.carrier} · #{cur.policyNumber}</div>
            <div className="sub small">{cur.typeLabel} · {cur.startsOn ? `${fmtDate(cur.startsOn, tz)} to ` : 'through '}{fmtDate(cur.endsOn, tz)}</div>
            {cur.fileId && <div className="small"><FileLink id={cur.fileId} name="Open what you uploaded" /></div>}
          </div>
        )}
      </div>
      {data.requirement.text && <div className="note mt"><b>What the HOA requires:</b> {data.requirement.text}</div>}
      {adding ? (
        <form className="card mt" onSubmit={submit}>
          <div className="strong">Upload your policy</div>
          <Field label="Type of policy">
            <select className="in" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{data.ownerTypes.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
          </Field>
          <Field label="Insurance company"><input className="in" required value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} /></Field>
          <Field label="Policy number"><input className="in" required value={f.policyNumber} onChange={(e) => setF({ ...f, policyNumber: e.target.value })} /></Field>
          <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label="Starts"><input className="in" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
            <Field label="Ends"><input className="in" type="date" required value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
          </div>
          <Field label="Declarations page" hint="The page from your insurer that shows the company, policy number, dates and coverage. A PDF or a clear photo works.">
            <input className="in" type="file" required accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} />
          </Field>
          <label className="check"><input type="checkbox" checked={f.hoaListed} onChange={(e) => setF({ ...f, hoaListed: e.target.checked })} /><span>The HOA is listed on the policy (as additional interest or additional insured)</span></label>
          <ErrorBox error={a.error} />
          <div className="wrap mt"><button className="btn" disabled={a.busy}>Upload</button>{m.status !== 'missing' && <button type="button" className="btn secondary" onClick={() => setAdding(false)}>Cancel</button>}</div>
          <p className="sub small">Only the board and the HOA's management can see your policy. Other owners never can. You'll get a reminder before it ends.</p>
        </form>
      ) : <button className="btn secondary block mt" onClick={() => setAdding(true)}>{m.status === 'expiring' ? 'Upload the renewal' : 'Upload a new or renewed policy'}</button>}
      {earlier.length > 0 && (
        <>
          <Label>Uploaded before</Label>
          <div className="stack">
            {earlier.map((p) => (
              <div key={p.id} className="row"><span className="grow">{p.carrier}<span className="sub small" style={{ display: 'block' }}>Through {fmtDate(p.endsOn, tz)}{p.status === 'rejected' ? ' · sent back' : ''}</span></span>{p.fileId && <FileLink id={p.fileId} name="Open" />}</div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

const OWNER_FILTERS = [
  { value: '', label: 'All' }, { value: 'gap', label: 'Not covered' }, { value: 'expiring', label: 'Ending soon' }, { value: 'current', label: 'Current' },
];

function Homeowners({ requirement }) {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/insurance/owners`), [base]);
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const a = useAction();
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const c = data.counts;
  const gap = c.missing + c.expired + c.rejected;
  const isGap = (x) => ['missing', 'expired', 'rejected'].includes(x.status);
  const askedToday = !!data.lastAsked && Date.now() - new Date(data.lastAsked).getTime() < 864e5;
  const shown = data.homes.filter((x) => (!filter || (filter === 'gap' ? isGap(x) : x.status === filter)) && (!q || `${x.unit} ${x.owners || ''} ${x.policy ? x.policy.carrier : ''}`.toLowerCase().includes(q.toLowerCase())));
  const ask = () => confirmAsk(`Email and notify the owners of the ${gap} home${gap === 1 ? '' : 's'} with no current policy on file, asking them to upload one?`) &&
    a.run(async () => {
      const r = await api.post(`/api${base}/insurance/owners/request`, {});
      toast(`Asked ${r.people} owner${r.people === 1 ? '' : 's'}.${r.noAccount ? ` ${r.noAccount} home${r.noAccount === 1 ? ' has' : 's have'} no owner signed up yet.` : ''}`);
      reload();
    });
  return (
    <>
      <div className="card">
        <div className="big">{c.current + c.expiring} of {c.homes}</div>
        <div>homes have a current policy on file</div>
        <div className="wrap mt">
          {c.expiring > 0 && <Badge level="warn">{c.expiring} ending within 30 days</Badge>}
          {c.expired > 0 && <Badge level="bad">{c.expired} ended</Badge>}
          {c.rejected > 0 && <Badge level="bad">{c.rejected} sent back</Badge>}
          {c.missing > 0 && <Badge level="mute">{c.missing} never uploaded</Badge>}
        </div>
        {!requirement.ownersRequired && <div className="sub small mt">Owners aren't required to upload yet. Turn that on in HOA settings → Insurance if your governing documents require owners to carry a policy.</div>}
      </div>
      <ErrorBox error={a.error} />
      {gap > 0 && !askedToday && <button className="btn block mt" disabled={a.busy} onClick={ask}>Ask the {gap} home{gap === 1 ? '' : 's'} without a current policy to upload</button>}
      {data.lastAsked && <div className="sub small" style={{ marginTop: 6 }}>Owners were last asked {fmtDateTimeYear(data.lastAsked, tz)}{askedToday ? '. You can ask again tomorrow.' : ''}</div>}
      <div className="mt"><Pills value={filter} onChange={setFilter} options={OWNER_FILTERS} /></div>
      <div className="small" style={{ marginTop: 8 }}><a href={`/api${base}/insurance/owners.csv`}>Download the list (spreadsheet)</a></div>
      <input className="in mt mb" placeholder="Search by home, owner or insurance company" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search homes" />
      <div className="stack">
        {shown.length === 0 ? <Empty>No homes match.</Empty> : shown.slice(0, 300).map((x) => (
          <RowLink key={x.unitId} to={`${base}/insurance/home/${x.unitId}`}>
            <span className="grow">
              <span className="strong">{x.unit}</span>
              <span className="sub small" style={{ display: 'block' }}>{x.owners || 'No owner signed up'}</span>
              {x.policy && <span className="sub small" style={{ display: 'block' }}>{x.policy.carrier} · through {fmtDate(x.policy.endsOn, tz)}{x.policy.hoaListed ? ' · HOA listed' : ''}</span>}
            </span>
            <Badge level={x.level}>{x.statusLabel}</Badge>
          </RowLink>
        ))}
      </div>
    </>
  );
}

export function InsuranceHomeDetail() {
  const { unitId } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/insurance/owners/unit/${unitId}`), [base, unitId]);
  const [back, setBack] = useState(null);
  const [note, setNote] = useState('');
  const a = useAction();
  const title = data ? data.unit : 'Home';
  if (error) return <Page title={title} back={`${base}/insurance?tab=owners`}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title={title} back={`${base}/insurance?tab=owners`}><Loading /></Page>;
  const send = (e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/insurance/owners/${back}/send-back`, { note }); toast('Sent back. The owner was notified.'); setBack(null); setNote(''); reload(); }); };
  return (
    <Page title={title} back={`${base}/insurance?tab=owners`}>
      {data.policies.length === 0 ? <Empty>No policy has been uploaded for this home.</Empty> : (
        <div className="stack">
          {data.policies.map((p) => (
            <div key={p.id} className="card">
              <div className="between"><b>{p.carrier}</b><Badge level={p.level}>{p.statusLabel}</Badge></div>
              <div className="sub small">{p.typeLabel} · #{p.policyNumber}</div>
              <div className="sub small">{p.startsOn ? `${fmtDate(p.startsOn, tz)} to ` : 'Through '}{fmtDate(p.endsOn, tz)} · HOA {p.hoaListed ? 'listed on the policy' : 'not listed'}</div>
              <div className="sub small">Uploaded by {p.uploadedBy || 'an owner'} {fmtDateTimeYear(p.uploadedAt, tz)}</div>
              {p.reviewNote && <div className="sub small">Sent back: {p.reviewNote}</div>}
              <div className="wrap" style={{ marginTop: 8 }}>
                {p.fileId && <FileLink id={p.fileId} name="Open the declarations page" />}
                {p.status !== 'rejected' && back !== p.id && <button className="linkbtn small" onClick={() => setBack(p.id)}>Ask for a new copy</button>}
              </div>
              {back === p.id && (
                <form onSubmit={send} className="mt">
                  <Field label="What's wrong" hint="The owner sees this."><input className="in" required value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. This is the quote, not the declarations page" /></Field>
                  <ErrorBox error={a.error} />
                  <div className="wrap mt"><button className="btn" disabled={a.busy}>Send back</button><button type="button" className="btn secondary" onClick={() => setBack(null)}>Cancel</button></div>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}

function Vendors() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/insurance/vendors`), [base]);
  const a = useAction();
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const remove = (v) => confirmAsk(`Remove ${v.vendor}'s certificate? Do this only if they no longer work for the HOA.`) &&
    a.run(async () => { await api.post(`/api${base}/insurance/vendors/${v.id}/remove`, {}); toast('Removed.'); reload(); });
  return (
    <>
      {data.canManage && <Link to={`${base}/insurance/vendor`} className="btn block">Add a vendor certificate</Link>}
      <ErrorBox error={a.error} />
      {data.certificates.length === 0 ? (
        <Empty>No vendor certificates yet. Add one for each vendor who works on the property. The board is warned before one expires, and an invoice from a vendor whose certificate has expired shows a warning.</Empty>
      ) : (
        <div className="stack mt">
          {data.certificates.map((v) => (
            <div key={v.id} className="card">
              <div className="between"><b>{v.vendor}</b><Badge level={v.level}>{v.status === 'current' ? `Through ${fmtDate(v.endsOn, tz)}` : `${v.statusLabel} · ${left(v.daysLeft)}`}</Badge></div>
              <div className="sub small">{v.coverages.join(', ') || 'Coverage not listed'}{v.carrier ? ` · ${v.carrier}` : ''}</div>
              <div className="sub small">HOA {v.hoaInsured ? 'named as additional insured' : 'not named as additional insured'}</div>
              {v.notes && <div className="sub small">{v.notes}</div>}
              <div className="wrap" style={{ marginTop: 8 }}>
                {v.fileId && <FileLink id={v.fileId} name="Open the certificate" />}
                {data.canManage && <Link className="small" to={`${base}/insurance/vendor?vendor=${encodeURIComponent(v.vendor)}`}>Add the new certificate</Link>}
                {data.canManage && <button className="linkbtn small" onClick={() => remove(v)}>Remove</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function PolicyForm() {
  const h = useHoa(); const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const [sp] = useSearchParams();
  const renew = Number(sp.get('renew')) || null; const editId = Number(sp.get('edit')) || null;
  const { data, error } = useLoad(() => api.get(`/api${base}/insurance`), [base]);
  const [f, setF] = useState(null);
  const [file, setFile] = useState(null);
  const a = useAction();
  const back = `${base}/insurance?tab=hoa`;
  const title = renew ? 'Add the renewal' : editId ? 'Edit policy' : 'Add an HOA policy';
  if (error) return <Page title={title} back={back}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title={title} back={back}><Loading /></Page>;
  const src = data.policies.find((p) => p.id === (renew || editId));
  const s = f || (src ? {
    coverage: src.coverage, carrier: src.carrier, policyNumber: editId ? src.policyNumber || '' : '', agent: src.agent || '', agentContact: src.agentContact || '',
    limits: src.limits || '', deductible: src.deductible || '', premium: editId && src.premiumCents != null ? String(src.premiumCents / 100) : '',
    startsOn: editId ? src.startsOn || '' : src.endsOn, endsOn: editId ? src.endsOn : '', notes: editId ? src.notes || '' : '',
  } : { coverage: 'property', carrier: '', policyNumber: '', agent: '', agentContact: '', limits: '', deductible: '', premium: '', startsOn: '', endsOn: '', notes: '' });
  const set = (k, v) => setF({ ...s, [k]: v });
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(s).forEach(([k, v]) => fd.append(k, v));
    if (renew) fd.append('renewOf', String(renew));
    if (file) fd.append('file', file);
    a.run(async () => {
      await api.form(`/api${base}/insurance/policies${editId ? `/${editId}` : ''}`, fd);
      toast(renew ? 'Renewal saved. The old policy is kept in the history.' : 'Saved.');
      nav(back, { replace: true });
    });
  };
  const remove = () => confirmAsk('Remove this policy? Use this only if it was entered by mistake. To replace an expiring policy, add the renewal instead.') &&
    a.run(async () => { const fd = new FormData(); fd.append('remove', '1'); await api.form(`/api${base}/insurance/policies/${editId}`, fd); toast('Removed.'); nav(back, { replace: true }); });
  return (
    <Page title={title} back={back}>
      {renew && src && <div className="note">Renewing {src.coverageLabel} with {src.carrier}, which ends {fmtDate(src.endsOn, h.association.timezone)}. The current policy moves to the history.</div>}
      <form className="card mt" onSubmit={submit}>
        <Field label="Coverage"><select className="in" value={s.coverage} onChange={(e) => set('coverage', e.target.value)}>{data.coverages.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></Field>
        <Field label="Insurance company"><input className="in" required value={s.carrier} onChange={(e) => set('carrier', e.target.value)} /></Field>
        <Field label="Policy number"><input className="in" value={s.policyNumber} onChange={(e) => set('policyNumber', e.target.value)} /></Field>
        <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="Starts"><input className="in" type="date" value={s.startsOn} onChange={(e) => set('startsOn', e.target.value)} /></Field>
          <Field label="Ends (renewal date)"><input className="in" type="date" required value={s.endsOn} onChange={(e) => set('endsOn', e.target.value)} /></Field>
        </div>
        <Field label="Coverage amounts" hint="As the policy states them."><input className="in" value={s.limits} onChange={(e) => set('limits', e.target.value)} placeholder="e.g. $28,500,000 buildings, replacement cost" /></Field>
        <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="Deductible"><input className="in" value={s.deductible} onChange={(e) => set('deductible', e.target.value)} placeholder="e.g. $25,000; 2% hurricane" /></Field>
          <Field label="Yearly premium ($)"><input className="in" inputMode="decimal" value={s.premium} onChange={(e) => set('premium', e.target.value)} /></Field>
        </div>
        <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="Agent"><input className="in" value={s.agent} onChange={(e) => set('agent', e.target.value)} /></Field>
          <Field label="Agent phone or email"><input className="in" value={s.agentContact} onChange={(e) => set('agentContact', e.target.value)} /></Field>
        </div>
        <Field label="Policy document" hint={editId && src && src.fileId ? 'Leave empty to keep the one on file.' : 'PDF of the policy or declarations page. Owners can open it; it also goes in Records → Insurance.'}>
          <input className="in" type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} />
        </Field>
        <Field label="Notes"><input className="in" value={s.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Save</button>
        {editId && <button type="button" className="btn danger block mt" disabled={a.busy} onClick={remove}>Remove this policy</button>}
      </form>
    </Page>
  );
}

export function VendorForm() {
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const [sp] = useSearchParams();
  const { data, error } = useLoad(() => api.get(`/api${base}/insurance`), [base]);
  const [f, setF] = useState({ vendor: sp.get('vendor') || '', carrier: '', endsOn: '', coverages: ['gl'], hoaInsured: false, notes: '' });
  const [file, setFile] = useState(null);
  const a = useAction();
  const back = `${base}/insurance?tab=vendors`;
  if (error) return <Page title="Vendor certificate" back={back}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Vendor certificate" back={back}><Loading /></Page>;
  const toggle = (k) => setF({ ...f, coverages: f.coverages.includes(k) ? f.coverages.filter((x) => x !== k) : [...f.coverages, k] });
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('vendor', f.vendor); fd.append('carrier', f.carrier); fd.append('endsOn', f.endsOn); fd.append('coverages', f.coverages.join(','));
    fd.append('hoaInsured', f.hoaInsured ? '1' : '0'); fd.append('notes', f.notes);
    if (file) fd.append('file', file);
    a.run(async () => { await api.form(`/api${base}/insurance/vendors`, fd); toast('Certificate saved.'); nav(back, { replace: true }); });
  };
  return (
    <Page title="Vendor certificate" back={back}>
      <form className="card" onSubmit={submit}>
        <Field label="Vendor" hint="Use the same name as on their invoices, so an invoice can be checked against the certificate."><input className="in" required value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
        <div className="sub small" style={{ marginTop: 10 }}>Coverage on the certificate</div>
        {data.vendorCoverages.map((c) => <label key={c.key} className="check"><input type="checkbox" checked={f.coverages.includes(c.key)} onChange={() => toggle(c.key)} /><span>{c.label}</span></label>)}
        <Field label="Insurance company"><input className="in" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} /></Field>
        <Field label="Expires" hint="If coverages end on different dates, use the earliest."><input className="in" type="date" required value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.hoaInsured} onChange={(e) => setF({ ...f, hoaInsured: e.target.checked })} /><span>The HOA is named as additional insured</span></label>
        <Field label="Certificate (PDF)"><input className="in" type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files[0])} /></Field>
        <Field label="Notes"><input className="in" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Save</button>
        <p className="sub small">A new certificate for the same vendor replaces the old one.</p>
      </form>
    </Page>
  );
}
