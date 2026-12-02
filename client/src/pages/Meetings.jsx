import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, FileLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDateTime, fmtDateTimeYear } from '../api';

function noticeBadge(m, tz) {
  if (m.status === 'cancelled') return <Badge level="mute">Cancelled</Badge>;
  if (m.notice) return <Badge level={m.notice.onTime ? 'ok' : 'bad'}>{m.notice.onTime ? 'Notice sent on time' : 'Notice sent late'}</Badge>;
  const hoursLeft = (new Date(m.deadlineAt).getTime() - Date.now()) / 3600000;
  if (hoursLeft < 0) return <Badge level="bad">Notice deadline passed</Badge>;
  return <Badge level={hoursLeft <= 72 ? 'bad' : 'warn'}>Notice due {fmtDateTime(m.deadlineAt, tz)}</Badge>;
}

export function MeetingsList() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  const { data, error } = useLoad(() => api.get(`/api${base}/meetings`), [base]);
  return (
    <Page title="Meetings & notices">
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          {data.canManage && (
            <div className="wrap mb">
              <Link to={`${base}/meetings/new`} className="btn">Schedule a meeting</Link>
              <Link to={`${base}/meetings/announce`} className="btn secondary">Send an announcement</Link>
            </div>
          )}
          <Label>Upcoming</Label>
          <div className="stack">
            {data.upcoming.length === 0 ? <Empty>No meetings scheduled.</Empty> : data.upcoming.map((m) => (
              <Link key={m.id} to={`${base}/meetings/${m.id}`} className="row row-top">
                <div className="grow">
                  <div className="strong">{m.title}</div>
                  <div className="sub">{fmtDateTime(m.startsAt, tz)}{m.location ? ` · ${m.location}` : ''}</div>
                  {data.canManage ? <div className="mt" style={{ marginTop: 6 }}>{noticeBadge(m, tz)}</div> : null}
                </div>
              </Link>
            ))}
          </div>
          {data.announcements.length > 0 && (
            <>
              <Label>Announcements</Label>
              <div className="stack">
                {data.announcements.map((n) => (
                  <Link key={n.id} to={`${base}/meetings/notices/${n.id}`} className="row"><span className="grow">{n.subject}</span><span className="sub small">{fmtDateTime(n.sentAt, tz)}</span></Link>
                ))}
              </div>
            </>
          )}
          {data.past.length > 0 && (
            <>
              <Label>Past meetings</Label>
              <div className="stack">
                {data.past.map((m) => (
                  <Link key={m.id} to={`${base}/meetings/${m.id}`} className="row"><span className="grow">{m.title} · {fmtDateTimeYear(m.startsAt, tz)}</span>{m.minutesFileId ? <Badge level="ok">Minutes</Badge> : null}</Link>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </Page>
  );
}

export function MeetingNew() {
  const h = useHoa(); const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const { data } = useLoad(() => api.get(`/api${base}/meetings`), [base]);
  const [f, setF] = useState({ kind: 'board', title: '', startsLocal: '', location: '', agenda: '' });
  const a = useAction();
  const kind = data && data.kinds.find((k) => k.key === f.kind);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    a.run(async () => { const r = await api.post(`/api${base}/meetings`, f); toast('Meeting scheduled. Send the notice when the agenda is ready.'); nav(`${base}/meetings/${r.id}`, { replace: true }); });
  };
  return (
    <Page title="Schedule a meeting" back>
      <form onSubmit={submit} className="card">
        <Field label="Type of meeting" hint={kind ? `Notice must go out ${kind.noticeHours >= 72 ? kind.noticeHours / 24 + ' days' : kind.noticeHours + ' hours'} before. The app tracks the deadline and reminds the board.` : ''}>
          <select className="in" value={f.kind} onChange={set('kind')}>{(data ? data.kinds : []).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select>
        </Field>
        <Field label="Title" hint="Leave blank to use the type of meeting."><input className="in" value={f.title} onChange={set('title')} placeholder={kind ? kind.label : ''} /></Field>
        <Field label={`Date and time (${h.association.timezone.replace('_', ' ')})`}><input className="in" type="datetime-local" required value={f.startsLocal} onChange={set('startsLocal')} /></Field>
        <Field label="Location"><input className="in" value={f.location} onChange={set('location')} placeholder="Clubhouse and video call" /></Field>
        <Field label="Agenda" hint="One item per line."><textarea className="in" rows={6} value={f.agenda} onChange={set('agenda')} placeholder={'Call to order\nApprove minutes\nTreasurer report'} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Schedule meeting</button>
      </form>
    </Page>
  );
}

export function MeetingDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/meetings/${id}`), [base, id]);
  const [editing, setEditing] = useState(false);
  const a = useAction();
  if (error) return <Page title="Meeting" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Meeting" back><Loading /></Page>;
  const m = data.meeting;
  const send = () => {
    if (!confirmAsk(`Send the notice and agenda to all ${m.ownerCount} homes now? Owners who agreed to e-notice get an email; the rest are listed for a mailed letter.`)) return;
    a.run(async () => { await api.post(`/api${base}/meetings/${m.id}/send-notice`, {}); toast('Notice sent. Proof of notice saved.'); reload(); });
  };
  const setStatus = (status) => a.run(async () => { await api.post(`/api${base}/meetings/${m.id}`, { status }); reload(); });
  const uploadMinutes = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    a.run(async () => { await api.form(`/api${base}/meetings/${m.id}/minutes`, fd); toast('Minutes saved to Records.'); reload(); });
  };
  return (
    <Page title={m.title} back={`${base}/meetings`}>
      <div className="card">
        <Badge level="info">{m.kindLabel}</Badge>
        <div style={{ fontSize: 19, fontWeight: 700, marginTop: 8 }}>{fmtDateTime(m.startsAt, tz)}</div>
        <div className="sub">{m.location || 'Location to be announced'}</div>
        {data.canManage ? <div style={{ marginTop: 10 }}>{noticeBadge(m, tz)}</div> : null}
      </div>
      <ErrorBox error={a.error} />

      {data.canManage && m.reminders && (
        <>
          <Label>Notice deadline and reminders</Label>
          <div className="stack">
            {m.reminders.map((r) => (
              <div key={r.key} className="row row-top">
                <div style={{ width: 92, flex: 'none' }} className="small strong">{fmtDateTime(r.at, tz)}</div>
                <div className="grow sub" style={{ color: 'var(--ink)' }}>{r.label}</div>
                <Badge level={{ Scheduled: 'mute', Sent: 'warn', 'Not needed': 'ok', Met: 'ok', Missed: 'bad' }[r.state] || 'mute'}>{r.state}</Badge>
              </div>
            ))}
          </div>
        </>
      )}

      {data.canManage && m.status === 'scheduled' && !m.notice && (
        <button className="btn block mt" onClick={send} disabled={a.busy}>Send notice and agenda to all owners</button>
      )}

      {data.canManage && m.notice && m.notice.counts && (
        <>
          <Label>Proof of notice</Label>
          <div className="card stack" style={{ gap: 8, fontSize: 14 }}>
            <div className="between"><span className="sub">Sent</span><b>{fmtDateTimeYear(m.notice.sentAt, tz)}</b></div>
            <div className="between"><span className="sub">Deadline</span><span><b>{fmtDateTimeYear(m.deadlineAt, tz)}</b> <Badge level={m.notice.onTime ? 'ok' : 'bad'}>{m.notice.onTime ? 'On time' : 'Late'}</Badge></span></div>
            <div className="between"><span className="sub">Homes covered</span><b>{m.notice.counts.homes}</b></div>
            <div className="between"><span className="sub">Emailed</span><b>{m.notice.counts.emailed}</b></div>
            {m.notice.counts.logged > 0 && <div className="between"><span className="sub">Recorded only (email not set up yet)</span><b>{m.notice.counts.logged}</b></div>}
            {m.notice.counts.failed > 0 && <div className="between"><span className="sub">Email failed</span><b style={{ color: 'var(--bad)' }}>{m.notice.counts.failed}</b></div>}
            <div className="between"><span className="sub">Letters still to mail</span><b>{m.notice.counts.lettersNeeded}</b></div>
            <div className="between"><span className="sub">Letters mailed</span><b>{m.notice.counts.lettersMailed}</b></div>
            <Link to={`${base}/meetings/notices/${m.notice.id}`} className="btn secondary block">View delivery record</Link>
          </div>
        </>
      )}

      <Label>Agenda</Label>
      <div className="card">
        {m.agenda.length ? <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>{m.agenda.map((x, i) => <li key={i}>{x}</li>)}</ol> : <span className="sub">No agenda yet.</span>}
      </div>

      <Label>Minutes</Label>
      <div className="card">
        {m.minutesFileId ? <FileLink id={m.minutesFileId} name="Open minutes" /> : <span className="sub">Not posted yet.</span>}
        {data.canManage && (
          <label className="btn secondary block mt" style={{ cursor: 'pointer' }}>
            {m.minutesFileId ? 'Replace minutes' : 'Upload approved minutes'}
            <input type="file" hidden onChange={uploadMinutes} />
          </label>
        )}
      </div>

      {data.canManage && m.status === 'scheduled' && (
        <>
          <Label>Manage</Label>
          {editing ? <MeetingEdit m={m} onDone={() => { setEditing(false); reload(); }} /> : (
            <div className="wrap">
              <button className="btn secondary" onClick={() => setEditing(true)}>Edit details</button>
              {new Date(m.startsAt) < new Date() && <button className="btn secondary" onClick={() => setStatus('held')}>Mark as held</button>}
              <button className="btn danger" onClick={() => confirmAsk('Cancel this meeting?') && setStatus('cancelled')}>Cancel meeting</button>
            </div>
          )}
          {m.notice && <p className="sub small mt">The notice has already gone out. If you change the date, time or agenda, send owners an announcement about the change.</p>}
        </>
      )}
    </Page>
  );
}

function toLocalInput(iso, tz) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function MeetingEdit({ m, onDone }) {
  const h = useHoa(); const base = useBase();
  const [f, setF] = useState({ title: m.title, startsLocal: toLocalInput(m.startsAt, h.association.timezone), location: m.location || '', agenda: m.agenda.join('\n') });
  const a = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/meetings/${m.id}`, f); onDone(); }); }}>
      <Field label="Title"><input className="in" value={f.title} onChange={set('title')} /></Field>
      <Field label="Date and time"><input className="in" type="datetime-local" value={f.startsLocal} onChange={set('startsLocal')} /></Field>
      <Field label="Location"><input className="in" value={f.location} onChange={set('location')} /></Field>
      <Field label="Agenda" hint="One item per line."><textarea className="in" rows={6} value={f.agenda} onChange={set('agenda')} /></Field>
      <ErrorBox error={a.error} />
      <div className="wrap mt"><button className="btn" disabled={a.busy}>Save</button><button type="button" className="btn secondary" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

export function NoticeProof() {
  const { nid } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/meetings/notices/${nid}`), [base, nid]);
  const [filter, setFilter] = useState('all');
  const a = useAction();
  if (error) return <Page title="Notice" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Notice" back><Loading /></Page>;
  const n = data.notice;
  if (!n.deliveries) {
    return (
      <Page title="Notice" back>
        <div className="card"><div className="strong">{n.subject}</div><div className="sub">{fmtDateTimeYear(n.sentAt, tz)}</div><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', marginTop: 12, lineHeight: 1.5 }}>{n.body}</pre></div>
      </Page>
    );
  }
  const rows = n.deliveries.filter((d) => filter === 'all' || (filter === 'letters' && d.status === 'letter_needed') || (filter === 'email' && d.channel === 'email'));
  const markMailed = (d) => a.run(async () => { await api.post(`/api${base}/meetings/deliveries/${d.id}/mailed`, {}); reload(); });
  const allMailed = () => confirmAsk(`Mark all ${n.counts.lettersNeeded} letters as mailed?`) && a.run(async () => { await api.post(`/api${base}/meetings/notices/${n.id}/all-letters-mailed`, {}); toast('Letters marked mailed.'); reload(); });
  return (
    <Page title="Proof of notice" back>
      <div className="card">
        <Badge level={n.onTime === false ? 'bad' : 'ok'}>{n.onTime === null ? 'Announcement' : n.onTime ? 'Delivered on time' : 'Sent after the deadline'}</Badge>
        <div className="strong mt">{n.subject}</div>
        <div className="sub">Sent {fmtDateTimeYear(n.sentAt, tz)} by {n.sentBy}{n.deadlineAt ? ` · deadline ${fmtDateTimeYear(n.deadlineAt, tz)}` : ''}</div>
        <div className="sub mt">{n.counts.homes} homes · {n.counts.emailed} emailed · {n.counts.lettersMailed} letters mailed · {n.counts.lettersNeeded} letters to mail{n.counts.logged ? ` · ${n.counts.logged} recorded only (email not set up)` : ''}{n.counts.failed ? ` · ${n.counts.failed} email failures` : ''}</div>
      </div>
      <details className="card mt"><summary className="strong" style={{ cursor: 'pointer' }}>Notice text</summary><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', lineHeight: 1.5 }}>{n.body}</pre></details>
      <ErrorBox error={a.error} />
      <div className="wrap mt noprint">
        <button className={`pill ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>All</button>
        <button className={`pill ${filter === 'letters' ? 'on' : ''}`} onClick={() => setFilter('letters')}>Letters to mail ({n.counts.lettersNeeded})</button>
        <button className={`pill ${filter === 'email' ? 'on' : ''}`} onClick={() => setFilter('email')}>Email</button>
        {n.counts.lettersNeeded > 0 && <button className="btn secondary" onClick={allMailed}>Mark all letters mailed</button>}
        <button className="btn secondary" onClick={() => window.print()}>Print / save PDF</button>
      </div>
      <div className="tablebox mt">
        <table className="t">
          <thead><tr><th>Home</th><th>How</th><th>Status</th><th>When</th></tr></thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td>{d.unit || 'All residents'}</td>
                <td>{d.channel === 'email' ? d.address : d.channel === 'portal' ? 'App' : 'Mail'}{d.detail ? <div className="sub small">{d.detail}</div> : null}</td>
                <td>{d.statusLabel}{d.status === 'letter_needed' && <div className="noprint"><button className="linkbtn small" onClick={() => markMailed(d)}>Mark mailed</button></div>}</td>
                <td className="small">{fmtDateTimeYear(d.updated_at || d.created_at, tz)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="sub small mt">This record is time-stamped and cannot be edited or deleted. It is included in the HOA's full export.</p>
    </Page>
  );
}

export function Announcement() {
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const [f, setF] = useState({ subject: '', body: '' });
  const a = useAction();
  return (
    <Page title="Send an announcement" back>
      <form className="card" onSubmit={(e) => {
        e.preventDefault();
        if (!confirmAsk('Send this to every home now?')) return;
        a.run(async () => { const r = await api.post(`/api${base}/meetings/announcements`, f); toast('Announcement sent.'); nav(`${base}/meetings/notices/${r.noticeId}`, { replace: true }); });
      }}>
        <Field label="Subject"><input className="in" required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="Irrigation work Thursday" /></Field>
        <Field label="Message"><textarea className="in" rows={8} required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <p className="sub small">Goes to every owner: by email to those who agreed to e-notice, and listed for a mailed letter for the rest. Also posted in the app for residents.</p>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Send to all owners</button>
      </form>
    </Page>
  );
}
