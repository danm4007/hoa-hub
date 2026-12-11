import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from './api';

export const ICONS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  threads: 'M4 5h16v11H8l-4 4z',
  records: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  invoices: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  meetings: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  parking: 'M5 3h14v18H5zM10 17V7h3a3 3 0 0 1 0 6h-3',
  projects: 'M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M9 11h6M9 15h4',
  members: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3.5 6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4.4V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z',
  activity: 'M3 12h4l3 8 4-16 3 8h4',
  back: 'M15 6l-6 6 6 6',
  chev: 'M9 6l6 6-6 6',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  insurance: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  file: 'M14 3H6v18h12V7zM14 3v4h4',
  dues: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.6 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5v11',
  arc: 'M3 11l9-7 9 7M5 10v10h14V10M9 20v-6h6v6M17 3v4',
  leasing: 'M3 11l9-7 9 7M5 10v10h14V10M15 14a2 2 0 1 0-4 0 2 2 0 0 0 4 0zM13 16v4',
  requests: 'M5 21V4M5 4h12l-2.5 4.5L17 13H5',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
  website: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
  creator: 'M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z',
  legal: 'M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z',
  quickbooks: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 8v8M10 8h1.5a3 3 0 0 1 0 6H9M14 16V8',
  generic: 'M4 4h16v16H4z',
};

export function Icon({ name, size = 22, color = 'currentColor', width = 1.8 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] || ICONS.generic} />
    </svg>
  );
}

export const Badge = ({ level = 'mute', children }) => <span className={`b ${level}`}>{children}</span>;
export const Empty = ({ children }) => <div className="card sub">{children}</div>;
export const ErrorBox = ({ error }) => (error ? <div className="err" role="alert">{error.message || String(error)}</div> : null);
export const Loading = () => <div className="sub" style={{ padding: 20 }}>Loading…</div>;
export const Label = ({ children }) => <div className="lbl">{children}</div>;

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Pills({ options, value, onChange }) {
  return (
    <div className="wrap" role="group">
      {options.map((o) => (
        <button type="button" key={o.value} className={`pill ${value === o.value ? 'on' : ''}`} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Loads data and gives back { data, error, loading, reload }.
export function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const alive = useRef(true);
  const run = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try { const data = await fn(); if (alive.current) setState({ data, error: null, loading: false }); }
    catch (error) { if (alive.current) setState({ data: null, error, loading: false }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { alive.current = true; run(); return () => { alive.current = false; }; }, [run]);
  return { ...state, reload: run };
}

// Runs an action with busy + error state.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = useCallback(async (fn) => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) { setError(e); return undefined; } finally { setBusy(false); }
  }, []);
  return { busy, error, run, setError };
}

// Toast messages
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [msg, setMsg] = useState('');
  const t = useRef();
  const show = useCallback((m) => { clearTimeout(t.current); setMsg(m); t.current = setTimeout(() => setMsg(''), 3500); }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg ? <div className="toast" role="status">{msg}</div> : null}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// The signed-in person, app-wide.
export const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

// The current HOA and the signed-in person's role in it.
export const HoaCtx = createContext(null);
export const useHoa = () => useContext(HoaCtx);

// Prefix for in-HOA links.
export function useBase() {
  const h = useHoa();
  return `/a/${h.association.id}`;
}

export function Page({ title, back, children, right }) {
  const nav = useNavigate();
  const h = useHoa();
  useEffect(() => { document.title = `${title} · ${h ? h.association.name : 'Our HOA Office'}`; }, [title, h]);
  return (
    <>
      <header className="topbar">
        <div className="topbar-in">
          {back ? (
            <button className="iconbtn" aria-label="Back" onClick={() => (typeof back === 'string' ? nav(back) : nav(-1))}><Icon name="back" /></button>
          ) : null}
          <h1 className="title">{title}</h1>
          {right}
          {h ? <span className="chip">{h.me.roleLabel}</span> : null}
        </div>
      </header>
      <main className="content">{children}</main>
    </>
  );
}

export function RowLink({ to, children, className = '' }) {
  return <Link to={to} className={`row ${className}`}>{children}<Icon name="chev" size={18} color="#98A2B3" width={2} /></Link>;
}

export function FileLink({ id, name }) {
  const base = useBase();
  if (!id) return null;
  return <a href={`/api${base}/files/${id}`} target="_blank" rel="noreferrer">{name || 'Open file'}</a>;
}

export const confirmAsk = (msg) => window.confirm(msg);

export { api };
