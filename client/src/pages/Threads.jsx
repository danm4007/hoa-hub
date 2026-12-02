import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Loading, ErrorBox, Field, Empty, FileLink, useLoad, useAction, useHoa, useBase, useToast } from '../ui';
import { fmtDateTime } from '../api';

const LEVEL = { board: 'info', board_manager: 'mute', board_attorney: 'warn', all: 'mute' };

export function ThreadsList() {
  const h = useHoa(); const base = useBase();
  const { data, error } = useLoad(() => api.get(`/api${base}/threads`), [base]);
  const note = h.me.role === 'board' ? 'Each topic has its own audience. Owners never see these threads.' : h.me.role === 'manager' ? 'You see only topics the board shares with management.' : 'You see only topics the board shares with you.';
  return (
    <Page title={h.me.role === 'attorney' ? 'Shared threads' : 'Topic threads'}>
      <p className="sub" style={{ marginTop: 0 }}>{note}</p>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          {data.canCreate && <Link to={`${base}/threads/new`} className="btn block mb">New topic thread</Link>}
          <div className="stack">
            {data.threads.length === 0 ? <Empty>No topics yet.</Empty> : data.threads.map((t) => (
              <Link key={t.id} to={`${base}/threads/${t.id}`} className="row row-top">
                <div className="grow">
                  <div className="strong">{t.topic}</div>
                  <div className="sub ellipsis">{t.last || 'No messages yet'}</div>
                  <div className="wrap" style={{ marginTop: 6 }}><Badge level={LEVEL[t.access]}>{t.accessLabel}</Badge>{t.decided && <Badge level="ok">Decided</Badge>}</div>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}

export function ThreadNew() {
  const base = useBase(); const nav = useNavigate();
  const { data } = useLoad(() => api.get(`/api${base}/threads`), [base]);
  const [f, setF] = useState({ topic: '', access: 'board', body: '' });
  const a = useAction();
  return (
    <Page title="New topic thread" back>
      <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await api.post(`/api${base}/threads`, f); nav(`${base}/threads/${r.id}`, { replace: true }); }); }}>
        <Field label="Topic"><input className="in" required value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} placeholder="Gate replacement bids" /></Field>
        <Field label="Who can see it" hint="Attorney threads are kept privileged: owners and management never see them.">
          <select className="in" value={f.access} onChange={(e) => setF({ ...f, access: e.target.value })}>{(data ? data.accessOptions : []).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
        </Field>
        <Field label="First message"><textarea className="in" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Start thread</button>
      </form>
    </Page>
  );
}

export function ThreadDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/threads/${id}`), [base, id]);
  const [body, setBody] = useState('');
  const [file, setFile] = useState(null);
  const [decision, setDecision] = useState('');
  const [deciding, setDeciding] = useState(false);
  const fileRef = useRef();
  const endRef = useRef();
  const a = useAction();
  useEffect(() => { if (data && endRef.current) endRef.current.scrollIntoView({ block: 'end' }); }, [data]);
  if (error) return <Page title="Thread" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Thread" back><Loading /></Page>;
  const t = data.thread;
  const send = (e) => {
    e.preventDefault();
    const fd = new FormData(); fd.append('body', body); if (file) fd.append('file', file);
    a.run(async () => { await api.form(`/api${base}/threads/${t.id}/messages`, fd); setBody(''); setFile(null); if (fileRef.current) fileRef.current.value = ''; reload(); });
  };
  return (
    <Page title={t.topic} back={`${base}/threads`}>
      <div className="wrap"><Badge level={LEVEL[t.access]}>{t.accessLabel}</Badge>
        {data.canChangeAccess && (
          <select className="in" style={{ width: 'auto', minHeight: 36, padding: '4px 8px', fontSize: 13 }} aria-label="Who can see this thread" value={t.access}
            onChange={(e) => a.run(async () => { await api.post(`/api${base}/threads/${t.id}/access`, { access: e.target.value }); toast('Access changed.'); reload(); })}>
            {data.accessOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        )}
      </div>
      {t.decision && <div className="card mt" style={{ borderColor: '#86EFAC', background: '#F0FDF4' }}><b>Decision:</b> {t.decision}<div className="sub small">{t.decidedBy} · {fmtDateTime(t.decidedAt, tz)}</div></div>}
      <div className="stack mt" style={{ gap: 10 }}>
        {data.messages.length === 0 && <Empty>No messages yet.</Empty>}
        {data.messages.map((m) => (
          <div key={m.id} className={`card msg ${m.mine ? 'mine' : ''}`}>
            <div className="between"><span className="small strong" style={{ color: 'var(--accent)' }}>{m.by}{m.title ? ` · ${m.title}` : m.role ? ` · ${m.role}` : ''}</span><span className="sub small">{fmtDateTime(m.at, tz)}</span></div>
            <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45, marginTop: 4 }}>{m.body}</div>
            {m.fileId && <div className="mt" style={{ marginTop: 6 }}><FileLink id={m.fileId} name={`Attachment: ${m.fileName || 'file'}`} /></div>}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="card mt" onSubmit={send}>
        <textarea className="in" aria-label="Message" placeholder="Write a message" value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 70 }} />
        <div className="wrap mt">
          <input ref={fileRef} type="file" aria-label="Attach a file" onChange={(e) => setFile(e.target.files[0])} style={{ flex: 1, minWidth: 0, fontSize: 13 }} />
          <button className="btn" disabled={a.busy || (!body.trim() && !file)}>Send</button>
        </div>
      </form>
      <ErrorBox error={a.error} />
      {data.canDecide && (deciding ? (
        <div className="card mt">
          <Field label="Record the decision" hint="Saved with your name and the time. It can be updated later; the change is logged.">
            <textarea className="in" value={decision} onChange={(e) => setDecision(e.target.value)} />
          </Field>
          <div className="wrap mt">
            <button className="btn" disabled={a.busy || !decision.trim()} onClick={() => a.run(async () => { await api.post(`/api${base}/threads/${t.id}/decision`, { decision }); setDeciding(false); toast('Decision recorded.'); reload(); })}>Save decision</button>
            <button className="btn secondary" onClick={() => setDeciding(false)}>Cancel</button>
          </div>
        </div>
      ) : <button className="btn secondary block mt" onClick={() => { setDecision(t.decision || ''); setDeciding(true); }}>{t.decision ? 'Update decision' : 'Record a decision'}</button>)}
    </Page>
  );
}
