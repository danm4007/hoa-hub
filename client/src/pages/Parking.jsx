import React, { useState } from 'react';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, todayIn } from '../api';

export default function Parking() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/parking`), [base]);
  const [f, setF] = useState({ plate: '', plateState: 'FL', vehicle: '', kind: 'guest', startsOn: todayIn(tz), days: 1 });
  const [filter, setFilter] = useState('pending');
  const [plate, setPlate] = useState('');
  const [lookup, setLookup] = useState(null);
  const a = useAction();
  if (error) return <Page title="Parking passes"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Parking passes"><Loading /></Page>;

  const request = (e) => {
    e.preventDefault();
    a.run(async () => { await api.post(`/api${base}/parking`, f); toast('Request sent to the board and management.'); setF({ ...f, plate: '', vehicle: '' }); reload(); });
  };
  const decide = (p, approve) => {
    const note = approve ? '' : window.prompt('Reason for denying (sent to the resident):', '') ?? null;
    if (note === null) return;
    a.run(async () => { await api.post(`/api${base}/parking/${p.id}/decide`, { approve, note }); toast(approve ? 'Pass issued. The resident was notified.' : 'Denied. The resident was notified.'); reload(); });
  };
  const revoke = (p) => confirmAsk(`Revoke pass ${p.passNo}?`) && a.run(async () => { await api.post(`/api${base}/parking/${p.id}/revoke`, {}); reload(); });
  const doLookup = (e) => { e.preventDefault(); a.run(async () => setLookup((await api.get(`/api${base}/parking/lookup?plate=${encodeURIComponent(plate)}`)).results)); };
  const shown = data.manage ? data.passes.filter((p) => filter === 'all' || (filter === 'pending' ? p.status === 'pending' : filter === 'active' ? ['valid', 'upcoming'].includes(p.status) : !['pending', 'valid', 'upcoming'].includes(p.status))) : data.passes;

  return (
    <Page title="Parking passes">
      <ErrorBox error={a.error} />
      {data.canRequest && (data.noUnit ? <div className="note">Your account isn't linked to a home yet, so you can't request passes. Ask the board.</div> : (
        <form className="card" onSubmit={request}>
          <div className="strong">Request a pass</div>
          <Field label="Pass type">
            <Pills value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ value: 'guest', label: `Guest · up to ${data.rules.guestMaxDays} days` }, { value: 'resident', label: `Resident · ${data.rules.residentMonths} months` }]} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 10 }}>
            <Field label="License plate"><input className="in" required autoCapitalize="characters" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} placeholder="ABC1234" /></Field>
            <Field label="State"><input className="in" maxLength={2} autoCapitalize="characters" value={f.plateState} onChange={(e) => setF({ ...f, plateState: e.target.value })} /></Field>
          </div>
          <Field label="Vehicle (optional)"><input className="in" value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} placeholder="Gray Honda Civic" /></Field>
          <Field label="Start date"><input className="in" type="date" min={todayIn(tz)} value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
          {f.kind === 'guest' && <Field label="Number of days"><input className="in" type="number" min="1" max={data.rules.guestMaxDays} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>}
          <button className="btn block mt" disabled={a.busy}>Request pass</button>
        </form>
      ))}

      {data.manage && (
        <>
          <Label>Plate lookup</Label>
          <form className="wrap" onSubmit={doLookup} style={{ flexWrap: 'nowrap' }}>
            <input className="in" aria-label="Plate to check" placeholder="Enter a plate" value={plate} onChange={(e) => setPlate(e.target.value)} />
            <button className="btn" disabled={a.busy}>Check</button>
          </form>
          {lookup && (
            <div className="stack mt">
              {lookup.length === 0 ? <div className="err">NO PASS ON FILE for {plate.toUpperCase()}</div> : lookup.map((p, i) => (
                <div key={i} className="row"><b className="grow">{p.plate}</b><span className="sub small">{p.passNo} · {p.unit} · to {fmtDate(p.endsOn)}</span><Badge level={p.status === 'valid' ? 'ok' : 'bad'}>{p.statusLabel}</Badge></div>
              ))}
            </div>
          )}
          <p className="sub small">Security or the towing company can check plates without an account using the private lookup link in HOA settings.</p>
          <div className="mt"><Pills value={filter} onChange={setFilter} options={[{ value: 'pending', label: `To approve (${data.passes.filter((p) => p.status === 'pending').length})` }, { value: 'active', label: 'Active' }, { value: 'old', label: 'Past' }, { value: 'all', label: 'All' }]} /></div>
        </>
      )}

      <Label>{data.manage ? 'Passes' : 'My passes'}</Label>
      <div className="stack">
        {shown.length === 0 ? <Empty>No passes here.</Empty> : shown.map((p) => (
          <div key={p.id} className="card" style={{ padding: 12 }}>
            <div className="between"><b style={{ fontSize: 16, letterSpacing: '.03em' }}>{p.plateState ? p.plateState + ' ' : ''}{p.plate}</b><Badge level={p.level}>{p.statusLabel}</Badge></div>
            <div className="sub">{[p.unit, p.kindLabel, p.vehicle].filter(Boolean).join(' · ')}</div>
            <div className="sub small">{fmtDate(p.startsOn)} to {fmtDate(p.endsOn)}{p.requestedBy && data.manage ? ` · requested by ${p.requestedBy}` : ''}</div>
            {p.passNo && <div className="small strong" style={{ color: 'var(--accent)', marginTop: 4 }}>Pass {p.passNo}</div>}
            {p.note && <div className="sub small">Note: {p.note}</div>}
            {data.manage && p.status === 'pending' && (
              <div className="wrap mt"><button className="btn" disabled={a.busy} onClick={() => decide(p, true)}>Approve and issue</button><button className="btn danger" disabled={a.busy} onClick={() => decide(p, false)}>Deny</button></div>
            )}
            {data.manage && ['valid', 'upcoming'].includes(p.status) && <button className="linkbtn small mt" onClick={() => revoke(p)}>Revoke</button>}
          </div>
        ))}
      </div>
    </Page>
  );
}
