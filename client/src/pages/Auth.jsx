import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Field, ErrorBox, Loading, useAction, useAuth } from '../ui';
import AddToHome from './AddToHome';

function Brand({ sub }) {
  return (
    <div className="mb">
      <div className="logo"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg></div>
      <h1 style={{ fontSize: 28, marginTop: 14 }}>Our HOA Office</h1>
      <p className="sub" style={{ fontSize: 14, marginTop: 2, fontWeight: 600, color: 'var(--accent)' }}>Keeps your board in control.</p>
      {sub ? <p className="sub" style={{ fontSize: 15 }}>{sub}</p> : null}
    </div>
  );
}

// Shown under every sign-in screen.
export function Legal() {
  return <p className="sub small" style={{ textAlign: 'center', marginTop: 28, fontSize: 12 }}>© 2026 Dan Marteen. Our HOA Office is licensed, not sold. All rights reserved. <a href="https://ourhoaoffice.com/privacy/">Privacy</a></p>;
}

export function Login() {
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState('password'); // password | forgot | link
  const [sent, setSent] = useState(false);
  const a = useAction();
  const go = (m) => { setMode(m); setSent(false); a.setError(null); };
  const submit = (e) => {
    e.preventDefault();
    a.run(async () => {
      if (mode === 'forgot') { await api.post('/api/auth/forgot', { email }); setSent(true); }
      else if (mode === 'link') { await api.post('/api/auth/link', { email }); setSent(true); }
      else { await api.post('/api/auth/login', { email, password }); await refresh(); }
    });
  };
  const heading = { password: 'Sign in', forgot: 'Reset your password', link: 'Sign in with an email link' }[mode];
  return (
    <div className="center-page">
      <Brand sub="Records, approvals and notices that belong to your HOA." />
      <form onSubmit={submit} className="card">
        <h2 style={{ fontSize: 18 }}>{heading}</h2>
        <Field label="Email"><input className="in" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {mode === 'password' && <Field label="Password"><input className="in" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
        <ErrorBox error={a.error} />
        {sent && mode === 'forgot' ? <div className="note mt">If that email has an account, a reset link is on its way.</div> : null}
        {sent && mode === 'link' ? <div className="note mt">If that email has an account, a sign-in link is on its way. It works once, for 15 minutes.</div> : null}
        <button className="btn block mt" disabled={a.busy}>{{ password: 'Sign in', forgot: 'Send reset link', link: 'Email me a sign-in link' }[mode]}</button>
        <p className="sub mt" style={{ textAlign: 'center' }}>
          {mode === 'password' ? (
            <><button type="button" className="linkbtn" onClick={() => go('link')}>Email me a sign-in link</button> · <button type="button" className="linkbtn" onClick={() => go('forgot')}>Forgot password?</button></>
          ) : <button type="button" className="linkbtn" onClick={() => go('password')}>Back to sign in</button>}
        </p>
      </form>
      <p className="sub mt" style={{ textAlign: 'center' }}>New here? Use the invitation link your board sent you.<br />Didn't receive it? Ask your board or manager to resend it, or email <a href="mailto:support@ourhoaoffice.com?subject=I%20didn%27t%20receive%20my%20invitation">support@ourhoaoffice.com</a>.</p>
      <AddToHome />
      <Legal />
    </div>
  );
}

// Opening the emailed link shows this page; the link is used only when the person presses Sign in, because
// mail filters open links to scan them.
export function SignInLink() {
  const { token } = useParams();
  const { refresh } = useAuth();
  const nav = useNavigate();
  const a = useAction();
  return (
    <div className="center-page">
      <Brand />
      <div className="card">
        <h2 style={{ fontSize: 18 }}>Sign in</h2>
        <p className="sub">This link signs you in once.</p>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy} onClick={() => a.run(async () => { await api.post('/api/auth/link/use', { token }); await refresh(); nav('/', { replace: true }); })}>Sign in</button>
        {a.error && <p className="sub mt" style={{ textAlign: 'center' }}><Link to="/login">Ask for a new link</Link></p>}
      </div>
      <Legal />
    </div>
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
  if (!needed) return <div className="center-page"><Brand /><p>This HOA's office is already set up. <Link to="/login">Sign in</Link>.</p></div>;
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
          <Field label="Your existing password" hint="You already have an account. Sign in with it to add this HOA.">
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
