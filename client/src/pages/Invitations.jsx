import React, { useState } from 'react';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDateTimeYear } from '../api';

const ROLE_LEVEL = { board: 'info', manager: 'mute', bookkeeper: 'mute', attorney: 'warn', owner: 'ok', tenant: 'ok', webmaster: 'info' };
const ROLE_NAME = { board: 'Board', manager: 'Management', bookkeeper: 'Bookkeeper', attorney: 'Attorney', owner: 'Owner', tenant: 'Tenant', webmaster: 'Webmaster' };

// Send waiting invitations again, and email everyone with an account the sign-in link.
export default function Invitations() {
  const h = useHoa(); const base = useBase(); const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/people/invites`), [base]);
  const [sent, setSent] = useState(null);
  const [note, setNote] = useState('');
  const a = useAction();
  if (error) return <Page title="Invitations & sign-in link" back={base}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Invitations & sign-in link" back={base}><Loading /></Page>;
  const tz = h.association.timezone;
  const n = data.invites.length;

  const resendOne = (i) => confirmAsk(`Send ${i.email} a new invitation? Their old link stops working.`) && a.run(async () => {
    const r = await api.post(`/api${base}/people/invites/${i.id}/resend`);
    setSent({ total: 1, emailed: r.emailStatus === 'sent' ? 1 : 0, notEmailed: r.emailStatus === 'sent' ? [] : [{ email: i.email, link: r.link }] });
    toast(r.emailStatus === 'sent' ? `New invitation emailed to ${i.email}.` : 'New invitation ready. Send the link below.'); reload();
  });
  const resendAll = () => confirmAsk(`Send all ${n} people a new invitation to ${data.appUrl}? Their old links stop working.`) && a.run(async () => {
    const r = await api.post(`/api${base}/people/invites/resend-all`);
    setSent(r); toast(`${r.emailed} of ${r.total} invitation${r.total === 1 ? '' : 's'} emailed.`); reload();
  });
  const remind = () => confirmAsk(`Email ${data.otherPeople} people the sign-in link ${data.appUrl}/login?`) && a.run(async () => {
    const r = await api.post(`/api${base}/people/signin-reminder`, { note });
    toast(r.failed ? `Emailed ${r.emailed} of ${r.total}. ${r.failed} could not be emailed.` : `Emailed ${r.emailed} people.`); setNote('');
  });

  return (
    <Page title="Invitations & sign-in link" back={base}>
      <div className="card sub">Links in these emails open <b>{data.appUrl}</b>. If that isn't the address you use now, fix the BASE_URL setting on the hosting first.</div>
      <ErrorBox error={a.error} />

      <Label>Waiting to accept ({n})</Label>
      {data.canManage && n > 0 && (
        <div className="card mb">
          <div className="sub">Send everyone below a fresh invitation that works for 14 days. Their old links stop working.</div>
          <button className="btn block mt" disabled={a.busy} onClick={resendAll}>Resend all {n} invitation{n > 1 ? 's' : ''}</button>
        </div>
      )}
      {sent && sent.notEmailed && sent.notEmailed.length > 0 && (
        <div className="note mb">These weren't emailed, so send the links yourself:
          {sent.notEmailed.map((x) => <div key={x.email} style={{ wordBreak: 'break-all', marginTop: 6 }}><b>{x.email}</b><br /><a href={x.link}>{x.link}</a></div>)}
        </div>
      )}
      <div className="stack">
        {n === 0 ? <Empty>No one is waiting to accept an invitation.</Empty> : data.invites.map((i) => (
          <div key={i.id} className="row">
            <div className="grow">
              <div className="strong">{i.name || i.email}</div>
              <div className="sub small">{i.email}{i.unit ? ` · ${i.unit}` : ''} · {i.expired ? 'expired' : 'expires'} {fmtDateTimeYear(i.expires_at, tz)}</div>
              {data.canManage && <button className="linkbtn small" style={{ marginTop: 4 }} disabled={a.busy} onClick={() => resendOne(i)}>Resend invitation</button>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
              <Badge level={ROLE_LEVEL[i.role]}>{ROLE_NAME[i.role]}</Badge>
              {i.expired && <Badge level="bad">Expired</Badge>}
            </div>
          </div>
        ))}
      </div>

      {data.canManage && (
        <>
          <Label>Everyone with an account ({data.otherPeople})</Label>
          <div className="card">
            <div className="sub">Email everyone who already signed up a short note to sign in at <b>{data.appUrl}/login</b> with the same email and password as before.</div>
            <Field label="Add a note (optional)"><textarea className="in" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Our HOA app has a new address." style={{ minHeight: 60 }} /></Field>
            <button className="btn secondary block mt" disabled={a.busy || !data.otherPeople} onClick={remind}>Email the sign-in link to everyone</button>
          </div>
        </>
      )}
    </Page>
  );
}
