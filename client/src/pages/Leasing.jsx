import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, FileLink, RowLink, Pills, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const dates = (x) => (x.kind === 'sale' ? (x.startsOn ? `Closing ${fmtDate(x.startsOn)}` : '') : x.startsOn && x.endsOn ? `${fmtDate(x.startsOn)} to ${fmtDate(x.endsOn)}` : '');

// Two ways to add papers: take a photo with the phone's camera, or choose PDFs and pictures already saved.
function FilePicker({ files, setFiles }) {
  const add = (e) => { setFiles([...files, ...e.target.files]); e.target.value = ''; };
  return (
    <div>
      <div className="wrap">
        <label className="btn secondary" style={{ cursor: 'pointer' }}>Take a photo<input type="file" accept="image/*" capture="environment" hidden onChange={add} /></label>
        <label className="btn secondary" style={{ cursor: 'pointer' }}>Choose files<input type="file" accept=".pdf,image/*" multiple hidden onChange={add} /></label>
      </div>
      {files.map((f, i) => (
        <div key={i} className="wrap mt" style={{ flexWrap: 'nowrap' }}>
          <span className="small ellipsis" style={{ flex: 1 }}>{f.name}</span>
          <button type="button" className="linkbtn small" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
    </div>
  );
}

export function LeasingList() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  const { data, error } = useLoad(() => api.get(`/api${base}/leasing`), [base]);
  const [filter, setFilter] = useState('open');
  const title = 'Lease and sale applications';
  if (error) return <Page title={title}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title={title}><Loading /></Page>;
  const shown = data.applications.filter((x) => (filter === 'all' ? true : filter === 'open' ? x.status === 'submitted' : x.status !== 'submitted'));
  return (
    <Page title={title}>
      <p className="sub" style={{ marginTop: 0 }}>New leases, lease renewals and home sales for board approval. {data.writtenConsent ? 'The board decides each one at a board meeting, or by unanimous consent of every director here.' : 'The board decides each one at a board meeting and records the vote here.'} Papers are filed in Records under Rental &amp; sale files.</p>
      {data.canSubmit && <Link className="btn block mb" to={`${base}/leasing/new`}>Send an application for approval</Link>}
      <div className="wrap mb">
        {[['open', 'Waiting'], ['done', 'Decided'], ['all', 'All']].map(([k, l]) => <button key={k} type="button" className={`pill ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <div className="stack">
        {shown.length === 0 ? <Empty>No applications here.</Empty> : shown.map((x) => (
          <RowLink key={x.id} to={`${base}/leasing/${x.id}`} className="row-top">
            <div className="grow">
              <div className="strong">{x.address}</div>
              <div className="sub small">{x.kindLabel} · {x.applicant}</div>
              <div className="wrap" style={{ marginTop: 6 }}>
                <Badge level={x.level}>{x.statusLabel}</Badge>
                <span className="sub small">{dates(x) || `Sent ${fmtDate(x.createdAt, tz)}`}</span>
              </div>
            </div>
          </RowLink>
        ))}
      </div>
    </Page>
  );
}

export function LeasingNew() {
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const { data, error } = useLoad(() => api.get(`/api${base}/leasing/form`), [base]);
  const [f, setF] = useState({ kind: 'lease', unitId: '', address: '', owner: '', applicant: '', email: '', phone: '', startsOn: '', endsOn: '', notes: '' });
  const [files, setFiles] = useState([]);
  const a = useAction();
  if (error) return <Page title="Send for approval" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Send for approval" back><Loading /></Page>;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const sale = f.kind === 'sale';
  const pickUnit = (e) => {
    const u = data.units.find((x) => String(x.id) === e.target.value);
    setF({ ...f, unitId: e.target.value, address: u ? (u.address || u.label) : f.address, owner: u && u.owners ? u.owners : f.owner });
  };
  const submit = (e) => {
    e.preventDefault();
    if (!files.length) return a.setError(new Error(sale ? 'Attach the sale application (a PDF or a photo).' : 'Attach the lease application or lease (a PDF or a photo).'));
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, v));
    files.forEach((x) => fd.append('files', x));
    a.run(async () => { const r = await api.form(`/api${base}/leasing`, fd); toast('Sent. The board was notified.'); nav(`${base}/leasing/${r.id}`, { replace: true }); });
  };
  return (
    <Page title="Send for approval" back={`${base}/leasing`}>
      <form className="card" onSubmit={submit}>
        <Pills value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={Object.entries(data.kinds).map(([value, label]) => ({ value, label }))} />
        <Field label="Home">
          <select className="in" value={f.unitId} onChange={pickUnit}>
            <option value="">{data.units.length ? 'Choose the home' : 'No homes in the app yet'}</option>
            {data.units.map((u) => <option key={u.id} value={u.id}>{u.label}{u.address && u.address !== u.label ? ` · ${u.address}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Property address"><input className="in" required value={f.address} onChange={set('address')} /></Field>
        <Field label={sale ? 'Seller (current owner)' : 'Owner'}><input className="in" value={f.owner} onChange={set('owner')} /></Field>
        <Field label={sale ? 'Buyer name(s)' : 'Tenant name(s)'} hint={sale ? '' : 'Everyone who will live there and sign the lease.'}><input className="in" required value={f.applicant} onChange={set('applicant')} /></Field>
        <Field label={sale ? 'Buyer email' : 'Tenant email'}><input className="in" type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label={sale ? 'Buyer phone' : 'Tenant phone'}><input className="in" type="tel" value={f.phone} onChange={set('phone')} /></Field>
        {sale ? (
          <Field label="Expected closing date"><input className="in" type="date" value={f.startsOn} onChange={set('startsOn')} /></Field>
        ) : (
          <div className="wrap">
            <Field label="Lease starts"><input className="in" type="date" required value={f.startsOn} onChange={set('startsOn')} /></Field>
            <Field label="Lease ends"><input className="in" type="date" required value={f.endsOn} onChange={set('endsOn')} /></Field>
          </div>
        )}
        <Field label="Notes for the board" hint="For example: background check done, fee paid, pets, vehicles."><textarea className="in" value={f.notes} onChange={set('notes')} /></Field>
        <Field label={sale ? 'Sale application and papers' : 'Application and lease'} hint="Take a photo of each page, or attach PDFs. Up to 12 files.">
          <FilePicker files={files} setFiles={setFiles} />
        </Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>{a.busy ? 'Sending…' : 'Send to the board for approval'}</button>
      </form>
    </Page>
  );
}

export function LeasingDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/leasing/${id}`), [base, id]);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState('');
  const [voteNote, setVoteNote] = useState('');
  const [mtg, setMtg] = useState({ meetingId: '', meetingDate: '', votesFor: '', votesAgainst: '', votesAbstain: '', quorumPresent: false });
  const a = useAction();
  const back = `${base}/leasing`;
  if (error) return <Page title="Application" back={back}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Application" back={back}><Loading /></Page>;
  const x = data.application; const can = data.can; const board = data.board;
  const open = x.status === 'submitted';
  const comment = () => {
    const fd = new FormData(); fd.append('body', body); files.forEach((f) => fd.append('files', f));
    a.run(async () => { await api.form(`/api${base}/leasing/${id}/comments`, fd); setBody(''); setFiles([]); toast('Added.'); reload(); });
  };
  const vote = (v) => {
    if (v === 'deny' && !voteNote.trim()) return a.setError(new Error('Write your reason for denying.'));
    if (!confirmAsk(v === 'approve' ? 'Vote to approve? It is approved only if every director votes to approve.' : 'Vote to deny? If any director votes differently, it goes to the next board meeting.')) return;
    a.run(async () => {
      const r = await api.post(`/api${base}/leasing/${id}/vote`, { vote: v, note: voteNote });
      toast(r.result === 'approved' ? 'Unanimous. Approved.' : r.result === 'denied' ? 'Unanimous. Denied.' : r.result === 'meeting' ? 'Not unanimous. It goes to the next board meeting.' : `Vote recorded. ${r.voted} of ${r.total} directors have voted.`);
      setVoteNote(''); reload();
    });
  };
  const record = (decision) => {
    if (!mtg.meetingId && !mtg.meetingDate) return a.setError(new Error('Choose the board meeting, or enter the date it was held.'));
    if (mtg.votesFor === '' || mtg.votesAgainst === '') return a.setError(new Error('Enter how many directors voted for and against.'));
    if (!mtg.quorumPresent) return a.setError(new Error('Confirm that a quorum of the board was present.'));
    if (decision === 'denied' && !note.trim()) return a.setError(new Error('Write the reason for denying.'));
    if (!confirmAsk(decision === 'approved' ? 'Record that the board approved this at the meeting?' : 'Record that the board denied this at the meeting?')) return;
    a.run(async () => { await api.post(`/api${base}/leasing/${id}/decision`, { decision, note, ...mtg }); toast('Decision recorded.'); setNote(''); reload(); });
  };
  const withdraw = () => {
    const reason = window.prompt('Withdraw this application? Add a reason if you like.', '');
    if (reason === null) return;
    a.run(async () => { await api.post(`/api${base}/leasing/${id}/withdraw`, { reason }); reload(); });
  };
  const voteLabel = (v) => (v === 'approve' ? 'Approve' : v === 'deny' ? 'Deny' : 'Not voted');
  const howDecided = x.decidedVia === 'meeting'
    ? `at the board meeting on ${fmtDate(x.meetingDate)}${x.meetingTitle ? ` (${x.meetingTitle})` : ''} · vote ${x.votesFor} for, ${x.votesAgainst} against${x.votesAbstain ? `, ${x.votesAbstain} abstaining` : ''}`
    : x.decidedVia === 'consent' ? `by unanimous written consent of all ${x.votesFor || x.votesAgainst} directors` : null;
  return (
    <Page title={x.kindLabel} back={back}>
      <div className="card">
        <div className="between"><b>{x.address}</b><Badge level={x.level}>{x.statusLabel}</Badge></div>
        <div>{x.kind === 'sale' ? 'Buyer' : 'Tenant'}: {x.applicant}</div>
        {(x.email || x.phone) && <div className="sub small">{[x.email, x.phone].filter(Boolean).join(' · ')}</div>}
        {x.owner && <div className="sub small">{x.kind === 'sale' ? 'Seller' : 'Owner'}: {x.owner}</div>}
        {dates(x) && <div className="sub small">{dates(x)}</div>}
        <div className="sub small">Sent {fmtDateTimeYear(x.createdAt, tz)}</div>
        {x.notes && <><Label>Notes</Label><div style={{ whiteSpace: 'pre-wrap' }}>{x.notes}</div></>}
      </div>
      <Label>Papers</Label>
      <div className="stack">{data.files.length === 0 ? <Empty>No files.</Empty> : data.files.map((f) => <div key={f.id} className="row"><div className="grow"><FileLink id={f.id} name={f.name} /><div className="sub small">{size(f.size)}</div></div></div>)}</div>
      {x.decision && (
        <div className="card mt" style={{ borderColor: x.decision === 'approved' ? '#86EFAC' : '#FCA5A5', background: x.decision === 'approved' ? '#F0FDF4' : '#FEF2F2' }}>
          <b>{x.decision === 'approved' ? 'Approved' : 'Denied'} by the board</b> {howDecided || `(recorded by ${x.decidedBy})`} · {fmtDate(x.decidedAt, tz)}
          {x.decisionNote && <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{x.decisionNote}</div>}
        </div>
      )}
      <Label>History</Label>
      <div className="stack" style={{ gap: 8 }}>
        {data.events.map((e) => (
          <div key={e.id} className={`card ${e.kind === 'comment' ? 'msg' : ''}`} style={{ padding: 10 }}>
            <div className="between"><span className="small strong" style={{ color: 'var(--accent)' }}>{e.kind === 'comment' ? e.by : 'Update'}</span><span className="sub small">{fmtDateTimeYear(e.at, tz)}</span></div>
            <div style={{ whiteSpace: 'pre-wrap', marginTop: 2 }}>{e.body}</div>
          </div>
        ))}
      </div>
      {can.comment && (
        <form className="card mt" onSubmit={(e) => { e.preventDefault(); comment(); }}>
          <textarea className="in" aria-label="Note" placeholder="Add a note for the board and management" value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 70 }} />
          {can.addFiles && <div className="mt"><FilePicker files={files} setFiles={setFiles} /></div>}
          <button className="btn mt" disabled={a.busy || (!body.trim() && !files.length)}>Add</button>
        </form>
      )}
      <ErrorBox error={a.error} />
      {can.conflict && <div className="note mt">This is your own home, so you can't decide or vote on it. The rest of the board decides it at a board meeting.</div>}
      {open && (
        <>
          <Label>Board decision</Label>
          <div className="card">
            <div className="sub small">{board.writtenConsent ? 'Decided by the full board: at a board meeting, or by unanimous consent of every director here in the app.' : 'Decided by the board at a properly noticed board meeting. After the meeting, a director records the vote here.'}</div>
            {board.writtenConsent && x.forMeeting && <div className="note mt">The directors did not all vote the same way. Put this on the next board meeting agenda and record the decision after the meeting.</div>}
            {board.writtenConsent && !x.forMeeting && board.conflictDirector && <div className="note mt">A director owns this home, so unanimous consent isn't possible. Decide it at a board meeting.</div>}
            {board.writtenConsent && !x.forMeeting && !board.conflictDirector && (
              <>
                <div className="between mt"><b>Unanimous consent</b><span className="sub small">{board.approve} approve · {board.deny} deny · {board.total - board.approve - board.deny} waiting</span></div>
                <div className="stack mt" style={{ gap: 4 }}>
                  {board.directors.map((d, i) => (
                    <div key={i} className="between small"><span>{d.name}{d.title ? ` (${d.title})` : ''}{d.me ? ' · you' : ''}</span><Badge level={d.vote === 'approve' ? 'ok' : d.vote === 'deny' ? 'bad' : 'mute'}>{voteLabel(d.vote)}</Badge></div>
                  ))}
                </div>
                {can.vote && (
                  <div className="mt">
                    <Field label="Your conditions or reason" hint="Optional when approving. Required when denying."><textarea className="in" value={voteNote} onChange={(e) => setVoteNote(e.target.value)} /></Field>
                    <div className="wrap mt"><button className="btn" disabled={a.busy} onClick={() => vote('approve')}>Vote to approve</button><button className="btn danger" disabled={a.busy} onClick={() => vote('deny')}>Vote to deny</button></div>
                  </div>
                )}
              </>
            )}
          </div>
          {can.decide && (
            <div className="card mt">
              <b>Record a board meeting decision</b>
              <div className="sub small">Use this after the board votes on it at a meeting.</div>
              <Field label="Board meeting">
                <select className="in" value={mtg.meetingId} onChange={(e) => setMtg({ ...mtg, meetingId: e.target.value })}>
                  <option value="">{board.meetings.length ? 'Choose the meeting' : 'No board meetings in the app yet'}</option>
                  {board.meetings.map((m) => <option key={m.id} value={m.id}>{fmtDate(m.date, tz)} · {m.title}</option>)}
                </select>
              </Field>
              {!mtg.meetingId && <Field label="Or the date it was held"><input className="in" type="date" value={mtg.meetingDate} onChange={(e) => setMtg({ ...mtg, meetingDate: e.target.value })} /></Field>}
              <div className="wrap">
                <Field label="Voted for"><input className="in" type="number" min="0" style={{ width: 90 }} value={mtg.votesFor} onChange={(e) => setMtg({ ...mtg, votesFor: e.target.value })} /></Field>
                <Field label="Against"><input className="in" type="number" min="0" style={{ width: 90 }} value={mtg.votesAgainst} onChange={(e) => setMtg({ ...mtg, votesAgainst: e.target.value })} /></Field>
                <Field label="Abstained"><input className="in" type="number" min="0" style={{ width: 90 }} value={mtg.votesAbstain} onChange={(e) => setMtg({ ...mtg, votesAbstain: e.target.value })} /></Field>
              </div>
              <label className="check"><input type="checkbox" checked={mtg.quorumPresent} onChange={(e) => setMtg({ ...mtg, quorumPresent: e.target.checked })} /><span>A quorum of the board was present when this vote was taken.</span></label>
              <Field label="Conditions or reason" hint="Optional for approval. Required for denial."><textarea className="in" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <div className="wrap mt"><button className="btn" disabled={a.busy} onClick={() => record('approved')}>Board approved</button><button className="btn danger" disabled={a.busy} onClick={() => record('denied')}>Board denied</button></div>
            </div>
          )}
        </>
      )}
      {can.withdraw && <button className="btn secondary block mt" disabled={a.busy} onClick={withdraw}>Withdraw application</button>}
    </Page>
  );
}
