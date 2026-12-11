import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, fmtDateTime, fmtDateTimeYear } from '../api';

const LEVEL = { open: 'warn', waiting: 'mute', closed: 'ok' };
const ACTIONS = {
  unlock: 'Opened Legal', unlock_failed: 'Wrong code', code_sent: 'Asked for a code', list: 'Looked at the list', view: 'Read a matter',
  post: 'Posted a message', create: 'Started a matter', status: 'Changed status or next date', open_file: 'Opened a file',
  app_added: 'Added an authenticator app', app_removed: 'Removed an authenticator app', export: 'Exported Legal records',
};

function PrivilegedNote() {
  return <div className="note">Privileged and confidential. Attorney-client communication for the board and the association's attorney only. Please don't forward, copy or share it outside this section.</div>;
}

// The second step: a code from an authenticator app, or one sent by email. Opens Legal for 12 hours.
function Unlock({ status, onDone }) {
  const base = useBase();
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(null);
  const a = useAction();
  const send = () => a.run(async () => { const r = await api.post(`/api${base}/legal/code`); setSent(r); });
  return (
    <div className="card">
      <div className="strong">Enter your code to open Legal</div>
      <p className="sub">{status.hasApp ? 'Use the 6-digit code from your authenticator app, or get one by email.' : `We'll email a 6-digit code to ${status.email}.`}</p>
      <form onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/legal/unlock`, { code }); onDone(); }); }}>
        <Field label="Code"><input className="in" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <ErrorBox error={a.error} />
        {sent && <div className="note mt">Code sent. It works for 10 minutes.{sent.devCode ? ` (Test install, email is off: ${sent.devCode})` : ''}</div>}
        <button className="btn block mt" disabled={a.busy || code.replace(/\s/g, '').length < 6}>Open Legal</button>
      </form>
      <button type="button" className="btn secondary block mt" disabled={a.busy} onClick={send}>{sent ? 'Send another code' : 'Email me a code'}</button>
    </div>
  );
}

function useLegalGate() {
  const base = useBase();
  const st = useLoad(() => api.get(`/api${base}/legal/status`), [base]);
  return st;
}

export function LegalHome() {
  const base = useBase(); const h = useHoa(); const tz = h.association.timezone; const toast = useToast();
  const st = useLegalGate();
  const unlocked = st.data && st.data.unlocked;
  const list = useLoad(() => (unlocked ? api.get(`/api${base}/legal`) : Promise.resolve(null)), [base, unlocked]);
  const [title, setTitle] = useState('');
  const [nextDate, setNextDate] = useState('');
  const a = useAction();
  if (st.error) return <Page title="Legal"><ErrorBox error={st.error} /></Page>;
  if (!st.data) return <Page title="Legal"><Loading /></Page>;
  if (!unlocked) return <Page title="Legal"><PrivilegedNote /><div className="mt"><Unlock status={st.data} onDone={st.reload} /></div></Page>;
  const lock = () => a.run(async () => { await api.post(`/api${base}/legal/lock`); st.reload(); });
  return (
    <Page title="Legal" right={<button className="linkbtn small" onClick={lock}>Lock</button>}>
      <PrivilegedNote />
      <ErrorBox error={list.error} />
      {!list.data ? <Loading /> : (
        <>
          <div className="sub small mt">Only {list.data.people.join(', ')} can see this section. Open until {fmtDateTime(list.data.until, tz)}.</div>
          <Label>Matters</Label>
          <div className="stack">
            {list.data.matters.length === 0 ? <Empty>No matters yet.</Empty> : list.data.matters.map((m) => (
              <Link key={m.id} to={`${base}/legal/${m.id}`} className="row">
                <div className="grow"><div className="strong">{m.title}</div>
                  <div className="sub ellipsis">{m.messages} message{m.messages === 1 ? '' : 's'}{m.lastAt ? ` · last ${fmtDateTime(m.lastAt, tz)}` : ''}{m.nextDate ? ` · next: ${fmtDate(m.nextDate)}` : ''}</div></div>
                <Badge level={LEVEL[m.status]}>{m.statusLabel}</Badge>
              </Link>
            ))}
          </div>
          <Label>Start a matter</Label>
          <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/legal`, { title, nextDate }); setTitle(''); setNextDate(''); toast('Matter started.'); list.reload(); }); }}>
            <Field label="Name" hint="For example: Collections, Unit 112, or Preserve contract review"><input className="in" required value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field label="Next date (optional)"><input className="in" type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} /></Field>
            <ErrorBox error={a.error} />
            <button className="btn block mt" disabled={a.busy}>Start</button>
          </form>
          <div className="wrap mt">
            <Link to={`${base}/legal/log`} className="btn secondary">Who opened what</Link>
            <Link to={`${base}/legal/security`} className="btn secondary">{st.data.hasApp ? 'Authenticator app' : 'Use an authenticator app'}</Link>
          </div>
        </>
      )}
    </Page>
  );
}

export function LegalMatter() {
  const { id } = useParams();
  const base = useBase(); const h = useHoa(); const tz = h.association.timezone; const toast = useToast();
  const st = useLegalGate();
  const unlocked = st.data && st.data.unlocked;
  const { data, error, reload } = useLoad(() => (unlocked ? api.get(`/api${base}/legal/${id}`) : Promise.resolve(null)), [base, id, unlocked]);
  const [body, setBody] = useState('');
  const [file, setFile] = useState(null);
  const [edit, setEdit] = useState(null);
  const fileRef = useRef(); const endRef = useRef();
  const a = useAction();
  useEffect(() => { if (data && endRef.current) endRef.current.scrollIntoView({ block: 'end' }); }, [data]);
  if (st.error) return <Page title="Legal" back={`${base}/legal`}><ErrorBox error={st.error} /></Page>;
  if (!st.data) return <Page title="Legal" back={`${base}/legal`}><Loading /></Page>;
  if (!unlocked) return <Page title="Legal" back={`${base}/legal`}><PrivilegedNote /><div className="mt"><Unlock status={st.data} onDone={st.reload} /></div></Page>;
  if (error) return <Page title="Legal" back={`${base}/legal`}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Legal" back={`${base}/legal`}><Loading /></Page>;
  const m = data.matter;
  const send = (e) => {
    e.preventDefault();
    const fd = new FormData(); fd.append('body', body); if (file) fd.append('file', file);
    a.run(async () => { await api.form(`/api${base}/legal/${m.id}/messages`, fd); setBody(''); setFile(null); if (fileRef.current) fileRef.current.value = ''; reload(); });
  };
  return (
    <Page title={m.title} back={`${base}/legal`}>
      <PrivilegedNote />
      <div className="card mt">
        <div className="wrap"><Badge level={LEVEL[m.status]}>{m.statusLabel}</Badge>{m.nextDate && <Badge level="mute">Next: {fmtDate(m.nextDate)}</Badge>}</div>
        {m.nextNote && <div className="sub mt">{m.nextNote}</div>}
        {edit ? (
          <form className="mt" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/legal/${m.id}/status`, edit); setEdit(null); toast('Saved.'); reload(); }); }}>
            <Field label="Status"><select className="in" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>{data.statuses.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
            <Field label="Next date"><input className="in" type="date" value={edit.nextDate} onChange={(e) => setEdit({ ...edit, nextDate: e.target.value })} /></Field>
            <Field label="What happens next"><input className="in" value={edit.nextNote} onChange={(e) => setEdit({ ...edit, nextNote: e.target.value })} /></Field>
            <div className="wrap mt"><button className="btn" disabled={a.busy}>Save</button><button type="button" className="btn secondary" onClick={() => setEdit(null)}>Cancel</button></div>
          </form>
        ) : <button className="linkbtn small mt" onClick={() => setEdit({ status: m.status, nextDate: m.nextDate || '', nextNote: m.nextNote || '' })}>Change status or next date</button>}
      </div>
      <div className="stack mt" style={{ gap: 10 }}>
        {data.messages.length === 0 && <Empty>No messages yet.</Empty>}
        {data.messages.map((x) => (
          <div key={x.id} className={`card msg ${x.mine ? 'mine' : ''}`}>
            <div className="between"><span className="small strong" style={{ color: 'var(--accent)' }}>{x.by}{x.title ? ` · ${x.title}` : ''}</span><span className="sub small">{fmtDateTimeYear(x.at, tz)}</span></div>
            {x.body && <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45, marginTop: 4 }}>{x.body}</div>}
            {x.fileId && <div style={{ marginTop: 6 }}><a href={`/api${base}/legal/${m.id}/files/${x.fileId}`} target="_blank" rel="noreferrer">Open: {x.fileName || 'file'}</a></div>}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="card mt" onSubmit={send}>
        <textarea className="in" aria-label="Message" placeholder="Write a message" value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 80 }} />
        <div className="wrap mt">
          <input ref={fileRef} type="file" aria-label="Attach a file" onChange={(e) => setFile(e.target.files[0])} style={{ flex: 1, minWidth: 0, fontSize: 13 }} />
          <button className="btn" disabled={a.busy || (!body.trim() && !file)}>Send</button>
        </div>
        <div className="sub small mt">Everyone else in Legal gets a notice that says only "New message in Legal".</div>
      </form>
      <ErrorBox error={a.error} />
    </Page>
  );
}

export function LegalLog() {
  const base = useBase(); const h = useHoa(); const tz = h.association.timezone;
  const st = useLegalGate();
  const unlocked = st.data && st.data.unlocked;
  const { data, error } = useLoad(() => (unlocked ? api.get(`/api${base}/legal/log`) : Promise.resolve(null)), [base, unlocked]);
  if (st.data && !unlocked) return <Page title="Who opened what" back={`${base}/legal`}><Unlock status={st.data} onDone={st.reload} /></Page>;
  return (
    <Page title="Who opened what" back={`${base}/legal`}>
      <ErrorBox error={st.error || error} />
      {!data ? <Loading /> : (
        <div className="card stack" style={{ gap: 8 }}>
          {data.entries.length === 0 ? <div className="sub">Nothing yet.</div> : data.entries.map((e) => (
            <div key={e.id} className="between small"><span><b>{e.who}</b> · {ACTIONS[e.action] || e.action}{e.matterId ? ` (matter ${e.matterId})` : ''}</span><span className="sub">{fmtDateTimeYear(e.at, tz)}</span></div>
          ))}
        </div>
      )}
    </Page>
  );
}

export function LegalSecurity() {
  const base = useBase(); const toast = useToast();
  const st = useLegalGate();
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const a = useAction();
  if (st.error) return <Page title="Authenticator app" back={`${base}/legal`}><ErrorBox error={st.error} /></Page>;
  if (!st.data) return <Page title="Authenticator app" back={`${base}/legal`}><Loading /></Page>;
  if (!st.data.unlocked) return <Page title="Authenticator app" back={`${base}/legal`}><Unlock status={st.data} onDone={st.reload} /></Page>;
  return (
    <Page title="Authenticator app" back={`${base}/legal`}>
      <div className="card">
        <p className="sub" style={{ marginTop: 0 }}>An authenticator app (such as Google Authenticator, Microsoft Authenticator or 1Password) makes a new 6-digit code every 30 seconds. It's safer than a code by email, because someone who gets into your email still can't open Legal.</p>
        {st.data.hasApp && !setup ? (
          <>
            <div className="strong">Your authenticator app is set up.</div>
            <ErrorBox error={a.error} />
            <button className="btn secondary block mt" disabled={a.busy} onClick={() => confirmAsk('Stop using your authenticator app? You can still open Legal with a code by email.') && a.run(async () => { await api.post(`/api${base}/legal/app/remove`); toast('Removed.'); st.reload(); })}>Stop using it</button>
          </>
        ) : setup ? (
          <form onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/legal/app/confirm`, { code }); toast('Authenticator app added.'); setSetup(null); setCode(''); st.reload(); }); }}>
            <ol className="sub">
              <li>In your authenticator app, add an account and choose to enter a setup key.</li>
              <li>Type this key: <b style={{ fontFamily: 'monospace', userSelect: 'all' }}>{setup.key}</b> (time-based). On a phone, you can also <a href={setup.uri}>open it in your app</a>.</li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            <Field label="Code from the app"><input className="in" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <ErrorBox error={a.error} />
            <button className="btn block mt" disabled={a.busy}>Confirm</button>
          </form>
        ) : (
          <>
            <ErrorBox error={a.error} />
            <button className="btn block" disabled={a.busy} onClick={() => a.run(async () => setSetup(await api.post(`/api${base}/legal/app/start`)))}>Set up an authenticator app</button>
          </>
        )}
      </div>
    </Page>
  );
}
