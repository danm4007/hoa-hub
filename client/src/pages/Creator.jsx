import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, useLoad, useAction, useToast } from '../ui';
import { fmtDate } from '../api';

// For the app's creator only: every HOA on this installation, and setting up a new one for a buyer.
export default function Creator() {
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get('/api/creator/associations'), []);
  const [f, setF] = useState({ hoaName: '', units: '', adminName: '', adminEmail: '' });
  const [done, setDone] = useState(null);
  const a = useAction();
  if (error) return <Page title="Creator console" back="/"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Creator console" back="/"><Loading /></Page>;
  const create = (e) => {
    e.preventDefault();
    a.run(async () => { const r = await api.post('/api/creator/associations', f); setDone(r); setF({ hoaName: '', units: '', adminName: '', adminEmail: '' }); toast('HOA created.'); reload(); });
  };
  return (
    <Page title="Creator console" back="/">
      <p className="sub" style={{ marginTop: 0 }}>Every HOA on this app. You can open any HOA that has creator support access on. Everything you do there is marked as a creator action in its activity log.</p>
      <div className="stack">
        {data.associations.map((x) => (
          <div key={x.id} className="row row-top">
            <div className="grow">
              <div className="strong">{x.name}</div>
              <div className="sub small">{x.homes} homes · {x.people} people · started {fmtDate(x.createdAt)}</div>
              <div className="wrap" style={{ marginTop: 6 }}>{x.creatorAccess ? <Badge level="ok">Support access on</Badge> : <Badge level="bad">Locked out by their board</Badge>}</div>
            </div>
            {x.creatorAccess && <a className="btn secondary" href={`/a/${x.id}/records/import`}>Import files</a>}
            {x.creatorAccess && <a className="btn secondary" href={`/a/${x.id}`}>Open</a>}
          </div>
        ))}
      </div>
      <Label>Set up an HOA for a new customer</Label>
      <form className="card" onSubmit={create}>
        <Field label="HOA name"><input className="in" required value={f.hoaName} onChange={(e) => setF({ ...f, hoaName: e.target.value })} /></Field>
        <Field label="Number of homes (or a list of unit labels)" hint="Type 186, or paste labels separated by commas or new lines."><textarea className="in" value={f.units} onChange={(e) => setF({ ...f, units: e.target.value })} /></Field>
        <Field label="Their first board admin: name"><input className="in" value={f.adminName} onChange={(e) => setF({ ...f, adminName: e.target.value })} /></Field>
        <Field label="Their first board admin: email" hint="They get an invitation to create their own password. You never need to know it."><input className="in" type="email" required value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Create HOA and send invitation</button>
      </form>
      {done && (
        <div className="card mt" style={{ borderColor: '#86EFAC', background: '#F0FDF4' }}>
          <b>HOA created.</b> {done.emailStatus === 'sent' ? 'The invitation was emailed.' : 'Email is not set up here, so send them this link yourself:'}
          {done.link && <div className="small" style={{ wordBreak: 'break-all', marginTop: 6 }}><a href={done.link}>{done.link}</a></div>}
        </div>
      )}
    </Page>
  );
}
