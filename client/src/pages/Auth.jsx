import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Field, ErrorBox, Loading, useAction, useAuth } from '../ui';

function Brand({ sub }) {
  return (
    <div className="mb">
      <div className="logo"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg></div>
      <h1 style={{ fontSize: 28, marginTop: 14 }}>HOA Hub</h1>
      {sub ? <p className="sub" style={{ fontSize: 15 }}>{sub}</p> : null}
    </div>
  );
}

export function Login() {
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState(false);
  const a = useAction();
  const submit = (e) => {
    e.preventDefault();
    a.run(async () => {
      if (forgot) { await api.post('/api/auth/forgot', { email }); setSent(true); }
      else { await api.post('/api/auth/login', { email, password }); await refresh(); }
    });
  };
  return (
    <div className="center-page">
      <Brand sub="Records, approvals and notices that belong to your HOA." />
      <form onSubmit={submit} className="card">
        <h2 style={{ fontSize: 18 }}>{forgot ? 'Reset your password' : 'Sign in'}</h2>
        <Field label="Email"><input className="in" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {!forgot && <Field label="Password"><input className="in" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
        <ErrorBox error={a.error} />
        {sent ? <div className="note mt">If that email has an account, a reset link is on its way.</div> : null}
        <button className="btn block mt" disabled={a.busy}>{forgot ? 'Send reset link' : 'Sign in'}</button>
        <p className="sub mt" style={{ textAlign: 'center' }}>
          <button type="button" className="linkbtn" onClick={() => { setForgot(!forgot); setSent(false); a.setError(null); }}>{forgot ? 'Back to sign in' : 'Forgot password?'}</button>
        </p>
      </form>
      <AskForInvite />
    </div>
  );
}

// For residents who never got (or lost) their invitation: sends a request to the board, who decide.
function AskForInvite() {
  const [canAsk, setCanAsk] = useState(false);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [f, setF] = useState({ name: '', email: '', home: '', note: '', website: '' });
  const a = useAction();
  useEffect(() => { api.get('/api/auth/setup').then((r) => setCanAsk(!!r.accessRequests)).catch(() => {}); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => { e.preventDefault(); a.run(async () => { await api.post('/api/auth/access-request', f); setDone(true); }); };
  if (done) return <div className="note mt">Sent to the board. Once they confirm you live in the community, they'll email you an invitation link.</div>;
  if (!canAsk) return <p className="sub mt" style={{ textAlign: 'center' }}>New here? Use the invitation link your board sent you. If you don't have one, contact your board.</p>;
  if (!open) {
    return (
      <p className="sub mt" style={{ textAlign: 'center' }}>
        New here? Use the invitation link your board sent you.<br />
        <button type="button" className="linkbtn" onClick={() => setOpen(true)}>Need an invitation?</button>
      </p>
    );
  }
  return (
    <form onSubmit={submit} className="card mt">
      <h2 style={{ fontSize: 18 }}>Ask the board for an invitation</h2>
      <p className="sub" style={{ marginTop: 0 }}>The board checks that you live in the community, then emails you an invitation link.</p>
      <Field label="Your name"><input className="in" autoComplete="name" required value={f.name} onChange={set('name')} /></Field>
      <Field label="Email"><input className="in" type="email" autoComplete="email" required value={f.email} onChange={set('email')} /></Field>
      <Field label="Your home or unit"><input className="in" required value={f.home} onChange={set('home')} placeholder="e.g. Unit 112 or 45 Palm Way" /></Field>
      <Field label="Anything the board should know (optional)"><input className="in" value={f.note} onChange={set('note')} placeholder="e.g. Owner since March; I'm renting from the owner" /></Field>
      <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
        <label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} /></label>
      </div>
      <ErrorBox error={a.error} />
      <button className="btn block mt" disabled={a.busy}>Send request</button>
      <p className="sub mt" style={{ textAlign: 'center' }}><button type="button" className="linkbtn" onClick={() => setOpen(false)}>Cancel</button></p>
    </form>
  );
}

export function Setup() {
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [needed, setNeeded] = useState(null);
  const [f, setF] = useState({ hoaName: '', units: '', name: '', title: 'President', email: '', password: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York' });
  const a = useAction();
  useEffect(() => { api.get('/api/auth/setup').then((r) => setNeeded(r.needed)); }, []);
  if (needed === null) return <Loading />;
  if (!needed) return <div className="center-page"><Brand /><p>This HOA Hub is already set up. <Link to="/login">Sign in</Link>.</p></div>;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    a.run(async () => { const r = await api.post('/api/auth/setup', f); await refresh(); nav(`/a/${r.associationId}`); });
  };
  return (
    <div className="center-page">
      <Brand sub="Set up your HOA. You'll be the first board admin; invite everyone else after." />
      <form className="card" onSubmit={submit}>
        <Field label="HOA name"><input className="in" required value={f.hoaName} onChange={set('hoaName')} /></Field>
        <Field label="Homes" hint="Type the number of homes (they'll be named Unit 1, Unit 2, …) or paste one address or unit name per line.">
          <textarea className="in" required value={f.units} onChange={set('units')} placeholder="186" />
        </Field>
        <Field label="Your name"><input className="in" required autoComplete="name" value={f.name} onChange={set('name')} /></Field>
        <Field label="Your board title"><input className="in" value={f.title} onChange={set('title')} /></Field>
        <Field label="Email"><input className="in" type="email" required autoComplete="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Password" hint="At least 10 characters."><input className="in" type="password" required minLength={10} autoComplete="new-password" value={f.password} onChange={set('password')} /></Field>
        <Field label="Time zone"><input className="in" value={f.timezone} onChange={set('timezone')} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Create HOA</button>
      </form>
    </div>
  );
}

export function AcceptInvite() {
  const { token } = useParams();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [inv, setInv] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [f, setF] = useState({ name: '', phone: '', password: '', emailConsent: true });
  const a = useAction();
  useEffect(() => {
    api.get(`/api/auth/invite/${token}`).then((r) => { setInv(r); setF((x) => ({ ...x, name: r.name || '' })); }).catch(setLoadErr);
  }, [token]);
  if (loadErr) return <div className="center-page"><Brand /><ErrorBox error={loadErr} /></div>;
  if (!inv) return <Loading />;
  const submit = (e) => {
    e.preventDefault();
    a.run(async () => { const r = await api.post(`/api/auth/invite/${token}`, f); await refresh(); nav(`/a/${r.associationId}`); });
  };
  return (
    <div className="center-page">
      <Brand sub={`You're invited to ${inv.association} as ${inv.role}.`} />
      <form className="card" onSubmit={submit}>
        <div className="sub">Email: <b>{inv.email}</b></div>
        {inv.existingUser ? (
          <Field label="Your HOA Hub password" hint="You already have an account. Sign in with it to add this HOA.">
            <input className="in" type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </Field>
        ) : (
          <>
            <Field label="Your name"><input className="in" required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Mobile phone (optional)"><input className="in" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <Field label="Create a password" hint="At least 10 characters.">
              <input className="in" type="password" required minLength={10} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={f.emailConsent} onChange={(e) => setF({ ...f, emailConsent: e.target.checked })} />
              <span>I agree to receive official HOA notices by email at this address instead of by mail. I can change this anytime in Account.</span>
            </label>
          </>
        )}
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Accept invitation</button>
      </form>
    </div>
  );
}

export function ResetPassword() {
  const { token } = useParams();
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const a = useAction();
  return (
    <div className="center-page">
      <Brand />
      <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api/auth/reset/${token}`, { password }); setDone(true); }); }}>
        <h2 style={{ fontSize: 18 }}>Set a new password</h2>
        {done ? <p>Done. <Link to="/login">Sign in</Link> with your new password.</p> : (
          <>
            <Field label="New password" hint="At least 10 characters."><input className="in" type="password" required minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <ErrorBox error={a.error} />
            <button className="btn block mt" disabled={a.busy}>Save password</button>
          </>
        )}
      </form>
    </div>
  );
}

// Plate lookup page for security or towing (no sign-in; reached by the HOA's private link).
export function PublicLookup() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [plate, setPlate] = useState('');
  const [res, setRes] = useState(null);
  const a = useAction();
  useEffect(() => { api.get(`/api/public/parking/lookup/${token}`).then(setInfo).catch(a.setError); }, [token]);
  return (
    <div className="center-page">
      <Brand sub={info ? `${info.association} · parking pass lookup` : 'Parking pass lookup'} />
      <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => setRes((await api.get(`/api/public/parking/lookup/${token}?plate=${encodeURIComponent(plate)}`)).results)); }}>
        <Field label="License plate"><input className="in" autoCapitalize="characters" required value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="ABC1234" /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Check plate</button>
      </form>
      {res ? (
        <div className="stack mt">
          {res.length === 0 ? <div className="err">NO PASS ON FILE for {plate.toUpperCase()}</div> : res.map((p, i) => (
            <div key={i} className={`card`} style={{ borderColor: p.status === 'valid' ? '#86EFAC' : '#F3B4B4' }}>
              <div className="between"><b style={{ fontSize: 18 }}>{p.plate}</b><span className={`b ${p.status === 'valid' ? 'ok' : 'bad'}`}>{p.status === 'valid' ? 'VALID' : p.statusLabel.toUpperCase()}</span></div>
              <div className="sub mt">{p.kind} pass {p.passNo || ''} · {p.unit || ''} · {p.startsOn} to {p.endsOn}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
