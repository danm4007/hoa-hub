import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, FileLink, RowLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

// Phone photos are often 3 to 10 MB. Shrink them before upload so a report sends quickly on a cell connection.
// If the browser can't read the picture (some HEIC files), the original is sent unchanged.
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || file.size < 1200000) return file;
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return file; }
}

// Two ways in: open the camera directly, or pick photos already taken.
function PhotoPicker({ files, setFiles, max }) {
  const [busy, setBusy] = useState(false);
  const [previews, setPreviews] = useState([]);
  useEffect(() => {
    const urls = files.map((f) => (/^image\//.test(f.type) ? URL.createObjectURL(f) : null));
    setPreviews(urls);
    return () => urls.forEach((u) => u && URL.revokeObjectURL(u));
  }, [files]);
  const add = async (e) => {
    const picked = [...e.target.files]; e.target.value = '';
    if (!picked.length) return;
    setBusy(true);
    const ready = [];
    for (const f of picked) ready.push(await shrink(f));
    setFiles([...files, ...ready].slice(0, max));
    setBusy(false);
  };
  const full = files.length >= max;
  return (
    <div>
      <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label className={`btn secondary block ${full ? 'disabled' : ''}`} style={{ cursor: 'pointer' }}>Take a photo<input type="file" accept="image/*" capture="environment" hidden disabled={full} onChange={add} /></label>
        <label className={`btn secondary block ${full ? 'disabled' : ''}`} style={{ cursor: 'pointer' }}>Choose photos<input type="file" accept="image/*,application/pdf" multiple hidden disabled={full} onChange={add} /></label>
      </div>
      {busy && <div className="sub small mt">Preparing photos…</div>}
      {files.length > 0 && (
        <div className="photos mt">
          {files.map((f, i) => (
            <div key={i} className="photo">
              {previews[i] ? <img src={previews[i]} alt={`Photo ${i + 1}`} /> : <div className="sub small" style={{ padding: 8 }}>{f.name}</div>}
              <button type="button" className="photo-x" aria-label={`Remove photo ${i + 1}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
        </div>
      )}
      <div className="sub small mt">{files.length} of {max} photos</div>
    </div>
  );
}

function Photos({ files }) {
  const base = useBase();
  const imgs = files.filter((f) => f.image);
  const other = files.filter((f) => !f.image);
  if (!files.length) return null;
  return (
    <>
      {imgs.length > 0 && (
        <div className="photos">
          {imgs.map((f) => (
            <a key={f.id} className="photo" href={`/api${base}/files/${f.id}`} target="_blank" rel="noreferrer" title={f.internal ? 'Internal: the resident cannot see this photo' : f.name}>
              <img src={`/api${base}/files/${f.id}`} alt={f.name} loading="lazy" style={f.internal ? { outline: '3px solid #FDE68A' } : undefined} />
            </a>
          ))}
        </div>
      )}
      {other.map((f) => <div key={f.id} className="mt"><FileLink id={f.id} name={f.name} /></div>)}
    </>
  );
}

export function RequestsList() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  const { data, error } = useLoad(() => api.get(`/api${base}/requests`), [base]);
  const [filter, setFilter] = useState('open');
  const title = data && data.staff ? 'Resident reports' : 'Report a problem';
  if (error) return <Page title="Report a problem"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Report a problem"><Loading /></Page>;
  const open = (r) => ['submitted', 'in_progress'].includes(r.status);
  const shown = data.requests.filter((r) => (filter === 'all' ? true : filter === 'open' ? open(r) : !open(r)));
  return (
    <Page title={title}>
      <p className="sub" style={{ marginTop: 0 }}>{data.staff
        ? 'Problems and complaints residents sent, with their photos. Reply, update the status, and close each one with a note saying what was done. Only you and the resident who sent it can see a report.'
        : `Something broken, a safety concern, or a neighbor breaking a rule? Send it with photos. It goes to ${data.sentTo}, and you'll be told when it's being handled and when it's resolved. Only you and the people handling it can see your report.`}</p>
      {data.canSubmit && <Link className="btn block mb" to={`${base}/requests/new`}>Report a problem</Link>}
      <div className="wrap mb">
        {[['open', 'Open'], ['done', 'Resolved'], ['all', 'All']].map(([k, l]) => <button key={k} type="button" className={`pill ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <div className="stack">
        {shown.length === 0 ? <Empty>{data.staff ? 'No reports here.' : 'You have no reports here.'}</Empty> : shown.map((r) => (
          <RowLink key={r.id} to={`${base}/requests/${r.id}`} className="row-top">
            <div className="grow">
              <div className="strong">{r.category}{r.location ? ` · ${r.location}` : ''}</div>
              <div className="sub small">{r.excerpt}</div>
              <div className="wrap" style={{ marginTop: 6 }}>
                <Badge level={r.level}>{r.statusLabel}</Badge>
                {data.staff && <span className="sub small">{[r.reporter, r.unit].filter(Boolean).join(', ')}</span>}
                {r.photos > 0 && <span className="sub small">{r.photos} photo{r.photos > 1 ? 's' : ''}</span>}
                <span className="sub small">Sent {fmtDate(r.createdAt, tz)}</span>
              </div>
            </div>
          </RowLink>
        ))}
      </div>
    </Page>
  );
}

export function RequestNew() {
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const { data, error } = useLoad(() => api.get(`/api${base}/requests/form`), [base]);
  const [s, setS] = useState({ category: '', location: '', description: '' });
  const [files, setFiles] = useState([]);
  const a = useAction();
  if (error) return <Page title="Report a problem" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Report a problem" back><Loading /></Page>;
  const set = (k, v) => setS({ ...s, [k]: v });
  const submit = (e) => {
    e.preventDefault();
    if (!s.category) return a.setError(new Error('Choose what kind of problem it is.'));
    const fd = new FormData();
    fd.append('category', s.category); fd.append('location', s.location); fd.append('description', s.description);
    files.forEach((f) => fd.append('files', f));
    a.run(async () => { const r = await api.form(`/api${base}/requests`, fd); toast(`Sent to ${r.sentTo}.`); nav(`${base}/requests/${r.id}`, { replace: true }); });
  };
  return (
    <Page title="Report a problem" back={`${base}/requests`}>
      <form onSubmit={submit}>
        <div className="card">
          <Field label="What kind of problem?">
            <select className="in" required value={s.category} onChange={(e) => set('category', e.target.value)}>
              <option value="">Choose one</option>
              {data.categories.map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Where is it?" hint={data.unit ? `For example: by the pool gate, or in front of ${data.unit}` : 'For example: by the pool gate'}>
            <input className="in" value={s.location} onChange={(e) => set('location', e.target.value)} maxLength={255} />
          </Field>
          <Field label="What happened?" hint="Include the date and time if it matters, like a noise complaint.">
            <textarea className="in" required value={s.description} onChange={(e) => set('description', e.target.value)} style={{ minHeight: 110 }} />
          </Field>
        </div>
        <Label>Photos</Label>
        <div className="card"><PhotoPicker files={files} setFiles={setFiles} max={data.maxPhotos} /></div>
        <div className="note mt">This goes to {data.sentTo}. If it's about a neighbor, they won't see your report or who sent it. For an emergency, call 911.</div>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>{a.busy ? 'Sending…' : 'Send report'}</button>
      </form>
    </Page>
  );
}

export function RequestDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/requests/${id}`), [base, id]);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState([]);
  const [internal, setInternal] = useState(false);
  const [note, setNote] = useState('');
  const a = useAction();
  if (error) return <Page title="Report" back={`${base}/requests`}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Report" back={`${base}/requests`}><Loading /></Page>;
  const r = data.request; const can = data.can;
  const comment = (e) => {
    e.preventDefault();
    const fd = new FormData(); fd.append('body', body); if (internal) fd.append('internal', '1');
    files.forEach((f) => fd.append('files', f));
    a.run(async () => { await api.form(`/api${base}/requests/${id}/comments`, fd); setBody(''); setFiles([]); setInternal(false); toast(data.staff && !internal ? 'Sent. The resident was notified.' : 'Added.'); reload(); });
  };
  const setStatus = (status) => {
    if (['resolved', 'closed'].includes(status) && !note.trim()) return a.setError(new Error('Write a note to the resident saying what was done.'));
    const msg = { in_progress: 'Mark this as being handled? The resident is notified.', resolved: 'Mark this resolved? The resident sees your note.', closed: 'Close this without resolving it? The resident sees your note.', submitted: 'Reopen this report?' }[status];
    if (!confirmAsk(msg)) return;
    a.run(async () => { await api.post(`/api${base}/requests/${id}/status`, { status, note }); setNote(''); toast('Updated. The resident was notified.'); reload(); });
  };
  const withdraw = () => {
    if (!confirmAsk('Withdraw this report? The board and manager will see that you withdrew it.')) return;
    a.run(async () => { await api.post(`/api${base}/requests/${id}/withdraw`); toast('Withdrawn.'); reload(); });
  };
  return (
    <Page title="Report" back={`${base}/requests`}>
      <div className="card">
        <div className="between"><b>{r.category}</b><Badge level={r.level}>{r.statusLabel}</Badge></div>
        {r.location && <div className="sub">{r.location}</div>}
        {data.staff && <div className="sub small">From {[r.reporter, r.unit].filter(Boolean).join(', ') || 'a resident'}{r.reporterPhone ? ` · ${r.reporterPhone}` : ''}{r.reporterEmail ? ` · ${r.reporterEmail}` : ''}</div>}
        <div className="sub small">Sent {fmtDateTimeYear(r.createdAt, tz)}{!data.staff ? ` to ${data.sentTo}` : ''}</div>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45, marginTop: 8 }}>{r.description}</div>
        {data.files.length > 0 && <div className="mt"><Photos files={data.files} /></div>}
      </div>
      {r.resolution && ['resolved', 'closed'].includes(r.status) && (
        <div className="card mt" style={{ borderColor: '#86EFAC', background: '#F0FDF4' }}>
          <b>{r.statusLabel}</b>{r.resolvedBy ? ` by ${r.resolvedBy}` : ''} · {fmtDate(r.resolvedAt, tz)}
          <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{r.resolution}</div>
        </div>
      )}
      <Label>Updates</Label>
      <div className="stack" style={{ gap: 8 }}>
        {data.comments.map((c) => (
          <div key={c.id} className={`card ${c.kind === 'event' ? '' : 'msg'}`} style={{ padding: 10, ...(c.internal ? { background: '#FFFBEB', borderColor: '#FDE68A' } : {}) }}>
            <div className="between"><span className="small strong" style={{ color: 'var(--accent)' }}>{c.kind === 'event' ? 'Update' : c.by}{c.internal ? ' · internal, resident cannot see' : ''}</span><span className="sub small">{fmtDateTimeYear(c.at, tz)}</span></div>
            <div style={{ whiteSpace: 'pre-wrap', marginTop: 2 }}>{c.body}</div>
          </div>
        ))}
      </div>
      {(can.manage || can.reply) && (
        <form className="card mt" onSubmit={comment}>
          <textarea className="in" aria-label="Note" placeholder={data.staff ? 'Reply to the resident, or add an internal note' : 'Add more information'} value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 70 }} />
          <div className="mt"><PhotoPicker files={files} setFiles={setFiles} max={8} /></div>
          {data.staff && <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /><span>Internal note (the resident will not see it)</span></label>}
          <button className="btn mt" disabled={a.busy || (!body.trim() && !files.length)}>{data.staff && !internal ? 'Send to resident' : 'Add'}</button>
        </form>
      )}
      {can.manage && (
        <>
          <Label>Status</Label>
          <div className="card">
            <Field label="Note to the resident" hint="Required to resolve or close. Say what was done, or why nothing will be done."><textarea className="in" value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 60 }} /></Field>
            <div className="wrap mt">
              {r.status === 'submitted' && <button type="button" className="btn secondary" disabled={a.busy} onClick={() => setStatus('in_progress')}>Being handled</button>}
              <button type="button" className="btn" disabled={a.busy} onClick={() => setStatus('resolved')}>Resolved</button>
              <button type="button" className="btn secondary" disabled={a.busy} onClick={() => setStatus('closed')}>Close without resolving</button>
            </div>
          </div>
        </>
      )}
      {can.reopen && <button type="button" className="btn secondary block mt" disabled={a.busy} onClick={() => setStatus('submitted')}>Reopen</button>}
      {can.withdraw && <button type="button" className="linkbtn mt" disabled={a.busy} onClick={withdraw}>Withdraw this report</button>}
      <ErrorBox error={a.error} />
    </Page>
  );
}
