import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, FileLink, useLoad, useAction, useBase, useHoa, useToast, confirmAsk } from '../ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dt = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const nice = (s) => { const d = dt(s); return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
const t12 = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const addDays = (s, n) => { const d = dt(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const AUD = { public: ['info', 'Public'], residents: ['ok', 'Residents'], staff: ['mute', 'Board & management'] };
const STATUS = { cancelled: ['bad', 'Cancelled'], moved: ['warn', 'Moved'] };

function Day({ date }) {
  const d = dt(date);
  return (
    <div style={{ width: 52, flex: 'none', textAlign: 'center', background: 'var(--accent-l)', color: 'var(--accent-d)', borderRadius: 10, padding: '5px 0', fontWeight: 800, lineHeight: 1.1 }}>
      <div style={{ fontSize: 11 }}>{MONTHS[d.getUTCMonth()].slice(0, 3).toUpperCase()}</div><div style={{ fontSize: 20 }}>{d.getUTCDate()}</div><div style={{ fontSize: 11 }}>{DAYS[d.getUTCDay()].toUpperCase()}</div>
    </div>
  );
}

export function CalendarHome() {
  const base = useBase(); const h = useHoa();
  const canMeetings = h.modules.some((m) => m.key === 'meetings');
  const [kind, setKind] = useState('');
  const [days, setDays] = useState(90);
  const { data, error } = useLoad(() => api.get(`/api${base}/calendar?${kind ? `kind=${kind}&` : ''}to=${addDays(new Date().toISOString().slice(0, 10), days)}`), [base, kind, days]);
  if (error) return <Page title="Calendar"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Calendar"><Loading /></Page>;
  let month = '';
  return (
    <Page title="Calendar">
      <p className="sub" style={{ marginTop: 0 }}>Landscaping, projects like sealcoating, pool and community events. Dates can change with the weather; changes show here right away.</p>
      {data.canManage && <Link className="btn block mb" to={`${base}/calendar/new`}>Add to the calendar</Link>}
      <div className="wrap mb">
        <button type="button" className={`pill ${!kind ? 'on' : ''}`} onClick={() => setKind('')}>All</button>
        {data.kinds.filter((k) => ['landscaping', 'sealcoating', 'pool', 'meeting', 'event', 'project'].includes(k.key)).map((k) => <button key={k.key} type="button" className={`pill ${kind === k.key ? 'on' : ''}`} onClick={() => setKind(k.key)}>{k.label}</button>)}
      </div>
      <div className="stack">
        {data.occurrences.length === 0 ? <Empty>Nothing scheduled.</Empty> : data.occurrences.map((o, i) => {
          const m = o.date.slice(0, 7);
          const head = m !== month ? (month = m, <div key={`m${m}`} className="lbl">{MONTHS[Number(m.slice(5)) - 1]} {m.slice(0, 4)}</div>) : null;
          return (
            <React.Fragment key={`${o.eventId || `m${o.meetingId}`}-${o.originalDate}-${i}`}>
              {head}
              <Link to={o.meetingId ? (canMeetings ? `${base}/meetings/${o.meetingId}` : `${base}/calendar`) : `${base}/calendar/${o.eventId}`} className="row row-top" style={o.status === 'cancelled' ? { opacity: 0.65 } : undefined}>
                <Day date={o.date} />
                <div className="grow">
                  <div className="strong" style={o.status === 'cancelled' ? { textDecoration: 'line-through' } : undefined}>{o.title}</div>
                  <div className="sub small">{o.kindLabel}{o.endDate ? ` · through ${nice(o.endDate)}` : ''}{o.startTime ? ` · ${t12(o.startTime)}${o.endTime ? `–${t12(o.endTime)}` : ''}` : ''}{o.areas ? ` · ${o.areas}` : ''}</div>
                  <div className="wrap" style={{ marginTop: 4 }}>
                    {STATUS[o.status] && <Badge level={STATUS[o.status][0]}>{o.status === 'moved' ? `Moved from ${nice(o.originalDate)}` : STATUS[o.status][1]}</Badge>}
                    {data.canManage && AUD[o.audience] && <Badge level={AUD[o.audience][0]}>{AUD[o.audience][1]}</Badge>}
                    {o.meetingId && data.canManage && <span className="sub small">From Meetings</span>}
                    {o.repeatText && <span className="sub small">{o.repeatText}</span>}
                  </div>
                </div>
              </Link>
            </React.Fragment>
          );
        })}
      </div>
      {days < 365 && <button className="btn secondary block mt" onClick={() => setDays(days + 120)}>Show more</button>}
    </Page>
  );
}

export function CalendarItem() {
  const { id } = useParams();
  const base = useBase(); const toast = useToast(); const nav = useNavigate();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/calendar/${id}`), [base, id]);
  const [moving, setMoving] = useState(null);
  const a = useAction();
  if (error) return <Page title="Calendar" back={`${base}/calendar`}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Calendar" back={`${base}/calendar`}><Loading /></Page>;
  const e = data.item;
  const act = (body, msg) => a.run(async () => { const r = await api.post(`/api${base}/calendar/${id}/date`, body); toast(msg + (r.told ? ` ${r.told} residents were told.` : '')); setMoving(null); reload(); });
  const cancel = (o) => { const note = window.prompt(`Cancel ${e.title} on ${nice(o.originalDate)}? Add a short reason residents will see (optional).`, 'Rain'); if (note === null) return; act({ date: o.originalDate, action: 'cancel', note, notify: confirmAsk('Tell residents now (app, and email for those who chose email)?') }, 'Cancelled for that date.'); };
  const remove = () => confirmAsk(`Remove "${e.title}" from the calendar, including every future date? It is kept in the records and the activity log.`) && a.run(async () => { await api.post(`/api${base}/calendar/${id}/remove`, {}); toast('Removed from the calendar.'); nav(`${base}/calendar`); });
  return (
    <Page title={e.kindLabel} back={`${base}/calendar`}>
      <div className="card">
        <div className="between"><b style={{ fontSize: 18 }}>{e.title}</b>{data.canManage && <Badge level={AUD[e.audience][0]}>{e.audienceLabel}</Badge>}</div>
        <div className="sub mt" style={{ marginTop: 6 }}>{e.repeatText || (e.endsOn ? `${nice(e.startsOn)} to ${nice(e.endsOn)}` : nice(e.startsOn))}{e.startTime ? ` · ${t12(e.startTime)}${e.endTime ? `–${t12(e.endTime)}` : ''}` : ''}</div>
        {e.areas && <div className="mt"><b>Where:</b> {e.areas}</div>}
        {e.notes && <div className="mt" style={{ whiteSpace: 'pre-wrap' }}>{e.notes}</div>}
        {data.file && <div className="mt"><FileLink id={data.file.id} name={data.file.name} /></div>}
        {data.project && <div className="mt sub">Project: {data.canManage ? <Link to={`${base}/projects/${data.project.id}`}>{data.project.name}</Link> : data.project.name}</div>}
        {data.canManage && e.remindDayBefore && <div className="sub small mt">Residents get a reminder the day before each date.</div>}
        {data.canManage && data.item.updatedBy && <div className="sub small mt">Last changed by {data.item.updatedBy}</div>}
      </div>
      <ErrorBox error={a.error} />
      <Label>{e.repeat !== 'none' ? 'Upcoming dates' : 'Date'}</Label>
      <div className="stack">
        {data.upcoming.length === 0 ? <Empty>No upcoming dates.</Empty> : data.upcoming.map((o) => (
          <div key={o.originalDate} className="row row-top">
            <Day date={o.date} />
            <div className="grow">
              <div className="strong" style={o.status === 'cancelled' ? { textDecoration: 'line-through' } : undefined}>{nice(o.date)}{o.endDate ? ` to ${nice(o.endDate)}` : ''}</div>
              {STATUS[o.status] && <Badge level={STATUS[o.status][0]}>{o.status === 'moved' ? `Moved from ${nice(o.originalDate)}` : 'Cancelled'}</Badge>}
              {o.note && <div className="sub small">{o.note}</div>}
              {data.canManage && (
                <div className="wrap" style={{ marginTop: 6 }}>
                  {o.status === 'scheduled' ? <>
                    <button className="linkbtn small" disabled={a.busy} onClick={() => setMoving(moving === o.originalDate ? null : o.originalDate)}>Move this date</button>
                    <button className="linkbtn small" disabled={a.busy} onClick={() => cancel(o)}>Cancel this date</button>
                  </> : <button className="linkbtn small" disabled={a.busy} onClick={() => act({ date: o.originalDate, action: 'restore' }, 'Back on the original date.')}>Undo</button>}
                </div>
              )}
              {moving === o.originalDate && (
                <form className="card mt" onSubmit={(ev) => { ev.preventDefault(); const f = new FormData(ev.target); act({ date: o.originalDate, action: 'move', newDate: f.get('newDate'), note: f.get('note'), notify: f.get('notify') === 'on' }, 'Moved.'); }}>
                  <Field label="New date"><input className="in" type="date" name="newDate" required defaultValue={addDays(o.originalDate, 1)} /></Field>
                  <Field label="Reason residents see (optional)"><input className="in" name="note" defaultValue="Rain delay" /></Field>
                  <label className="check"><input type="checkbox" name="notify" defaultChecked /><span>Tell residents (app, and email for those who chose email)</span></label>
                  <button className="btn mt" disabled={a.busy}>Move</button>
                </form>
              )}
            </div>
          </div>
        ))}
      </div>
      {data.canManage && (
        <>
          <Link className="btn secondary block mt" to={`${base}/calendar/${id}/edit`}>Edit</Link>
          <button className="btn danger block mt" disabled={a.busy} onClick={remove}>Remove from the calendar</button>
        </>
      )}
    </Page>
  );
}

export function CalendarEdit() {
  const { id } = useParams();
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const { data, error } = useLoad(async () => {
    const form = await api.get(`/api${base}/calendar/form`);
    const cur = id ? (await api.get(`/api${base}/calendar/${id}`)).item : null;
    return { form, cur };
  }, [base, id]);
  const [s, setS] = useState(null);
  const [file, setFile] = useState(null);
  const a = useAction();
  if (error) return <Page title="Calendar" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Calendar" back><Loading /></Page>;
  const c = data.cur;
  const v = s || {
    title: c ? c.title : '', kind: c ? c.kind : 'landscaping', startsOn: c ? c.startsOn : data.form.today, multi: !!(c && c.endsOn), endsOn: c ? c.endsOn || '' : '',
    startTime: c ? c.startTime || '' : '', endTime: c ? c.endTime || '' : '', repeat: c ? c.repeat : 'none', repeatUntil: c ? c.repeatUntil || '' : '',
    areas: c ? c.areas || '' : '', notes: c ? c.notes || '' : '', audience: c ? c.audience : 'public', projectId: c ? c.projectId || '' : '',
    remindDayBefore: c ? c.remindDayBefore : false, notify: !c, removeFile: false,
  };
  const set = (k, val) => setS({ ...v, [k]: val });
  const save = (ev) => {
    ev.preventDefault();
    const fd = new FormData();
    const body = { ...v, endsOn: v.multi && v.repeat === 'none' ? v.endsOn : '', repeatUntil: v.repeat !== 'none' ? v.repeatUntil : '' };
    for (const [k, val] of Object.entries(body)) if (!['multi'].includes(k) && val !== false && val !== '' && val != null) fd.append(k, val === true ? '1' : val);
    if (file) fd.append('file', file);
    a.run(async () => {
      const r = await api.form(`/api${base}/calendar${id ? `/${id}` : ''}`, fd);
      toast(`${id ? 'Saved' : 'Added to the calendar'}.${r.told ? ` ${r.told} residents were told.` : ''}`);
      nav(`${base}/calendar/${id || r.id}`, { replace: true });
    });
  };
  return (
    <Page title={id ? 'Edit calendar item' : 'Add to the calendar'} back={id ? `${base}/calendar/${id}` : `${base}/calendar`}>
      <form onSubmit={save}>
        <div className="card">
          <Field label="What"><input className="in" required value={v.title} onChange={(e) => set('title', e.target.value)} placeholder="Mowing and edging" /></Field>
          <Field label="Type"><select className="in" value={v.kind} onChange={(e) => set('kind', e.target.value)}>{data.form.kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></Field>
          <Field label="Repeats"><select className="in" value={v.repeat} onChange={(e) => set('repeat', e.target.value)}>{data.form.repeats.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></Field>
          <Field label={v.repeat !== 'none' ? 'First date' : v.multi ? 'Start date' : 'Date'} hint={v.repeat === 'monthly_nth' ? 'Pick the first one, e.g. the first Monday of next month.' : null}><input className="in" type="date" required value={v.startsOn} onChange={(e) => set('startsOn', e.target.value)} /></Field>
          {v.repeat === 'none' && <label className="check"><input type="checkbox" checked={v.multi} onChange={(e) => set('multi', e.target.checked)} /><span>More than one day (e.g. sealcoating Dec 8 to 10)</span></label>}
          {v.repeat === 'none' && v.multi && <Field label="End date"><input className="in" type="date" required value={v.endsOn} min={v.startsOn} onChange={(e) => set('endsOn', e.target.value)} /></Field>}
          {v.repeat !== 'none' && <Field label="Repeat until (optional)" hint="Leave empty to keep repeating, e.g. for the landscaping contract."><input className="in" type="date" value={v.repeatUntil} min={v.startsOn} onChange={(e) => set('repeatUntil', e.target.value)} /></Field>}
          <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label="Start time (optional)"><input className="in" type="time" value={v.startTime} onChange={(e) => set('startTime', e.target.value)} /></Field>
            <Field label="End time (optional)"><input className="in" type="time" value={v.endTime} onChange={(e) => set('endTime', e.target.value)} /></Field>
          </div>
          <Field label="Where (streets, buildings or areas)"><input className="in" value={v.areas} onChange={(e) => set('areas', e.target.value)} placeholder="Heron Way and the pool lot" /></Field>
          <Field label="Details for residents"><textarea className="in" value={v.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Move cars off Heron Way by 7 AM. Keep off the fresh sealcoat for 24 hours." /></Field>
        </div>
        <Label>Who sees it</Label>
        <div className="card">
          {data.form.audiences.map((o) => <label key={o.key} className="check" style={{ marginTop: 6 }}><input type="radio" name="aud" checked={v.audience === o.key} onChange={() => set('audience', o.key)} /><span>{o.label}</span></label>)}
        </div>
        <Label>Extras</Label>
        <div className="card">
          {data.form.projects.length > 0 && <Field label="Link to a project (optional)"><select className="in" value={v.projectId} onChange={(e) => set('projectId', e.target.value)}><option value="">None</option>{data.form.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
          <Field label={c && c.fileId ? 'Replace the attached schedule or map' : 'Attach a schedule or map (optional)'}><input className="in" type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
          {c && c.fileId && <label className="check"><input type="checkbox" checked={v.removeFile} onChange={(e) => set('removeFile', e.target.checked)} /><span>Remove the attached file</span></label>}
          <label className="check"><input type="checkbox" checked={v.remindDayBefore} onChange={(e) => set('remindDayBefore', e.target.checked)} /><span>Remind residents the day before each date</span></label>
          {v.audience !== 'staff' && <label className="check"><input type="checkbox" checked={v.notify} onChange={(e) => set('notify', e.target.checked)} /><span>{id ? 'Tell residents about this change now' : 'Tell residents now'} (app, and email for those who chose email)</span></label>}
        </div>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>{id ? 'Save' : 'Add to the calendar'}</button>
      </form>
    </Page>
  );
}
