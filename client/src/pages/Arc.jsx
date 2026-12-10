import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, FileLink, RowLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate, fmtDateTimeYear } from '../api';

const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

export function ArcList() {
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone;
  const { data, error } = useLoad(() => api.get(`/api${base}/arc`), [base]);
  const [filter, setFilter] = useState('open');
  if (error) return <Page title="Architectural requests"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Architectural requests"><Loading /></Page>;
  const open = (r) => ['submitted', 'info_needed'].includes(r.status);
  const shown = data.requests.filter((r) => (filter === 'all' ? true : filter === 'open' ? open(r) : !open(r)));
  return (
    <Page title="Architectural requests">
      <p className="sub" style={{ marginTop: 0 }}>{data.staff ? 'Applications from owners to change the outside of their homes. The board decides each one at a board meeting and records the vote here. Decisions are filed in the records vault by year.' : `Apply before changing the outside of your home. Work cannot begin until you receive approval in writing. Reviews take up to ${data.reviewDays} business days.`}</p>
      {data.noUnit && <div className="note">Your account isn't linked to a home yet. Ask the board.</div>}
      {data.canSubmit && <Link className="btn block mb" to={`${base}/arc/new`}>New application</Link>}
      <div className="wrap mb">
        {[['open', 'Open'], ['done', 'Decided'], ['all', 'All']].map(([k, l]) => <button key={k} type="button" className={`pill ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <div className="stack">
        {shown.length === 0 ? <Empty>No requests here.</Empty> : shown.map((r) => (
          <RowLink key={r.id} to={`${base}/arc/${r.id}`} className="row-top">
            <div className="grow">
              <div className="strong">{r.address}</div>
              <div className="sub small">{[...r.categories, r.other && `Other: ${r.other}`].filter(Boolean).join(', ')}</div>
              <div className="wrap" style={{ marginTop: 6 }}>
                <Badge level={r.level}>{r.overdue ? 'Past review date' : r.statusLabel}</Badge>
                {data.staff && <span className="sub small">{r.owner}</span>}
                <span className="sub small">{open(r) && r.dueOn ? `Answer due ${fmtDate(r.dueOn)}` : `Submitted ${fmtDate(r.createdAt, tz)}`}</span>
              </div>
            </div>
          </RowLink>
        ))}
      </div>
    </Page>
  );
}

// The owner's application. Same questions, checkboxes and agreements as the paper ACC form.
export function ArcNew() {
  const base = useBase(); const nav = useNavigate(); const toast = useToast();
  const { data, error } = useLoad(() => api.get(`/api${base}/arc/form`), [base]);
  const [f, setF] = useState(null);
  const [files, setFiles] = useState([]);
  const a = useAction();
  if (error) return <Page title="New application" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="New application" back><Loading /></Page>;
  const s = f || { owner: data.defaults.owner, address: data.defaults.address, phone: data.defaults.phone, email: data.defaults.email, categories: [], other: '', description: '', attachmentsChecked: [], commenceOn: '', completionTime: '', acks: data.agreements.map(() => false), initials: '', signature: '' };
  const set = (k, v) => setF({ ...s, [k]: v });
  const toggle = (k, v) => set(k, s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v]);
  const addFile = (e) => { setFiles([...files, ...[...e.target.files].map((file) => ({ file, label: '' }))]); e.target.value = ''; };
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData();
    for (const k of ['owner', 'address', 'phone', 'email', 'other', 'description', 'commenceOn', 'completionTime', 'initials', 'signature']) fd.append(k, s[k]);
    fd.append('categories', JSON.stringify(s.categories)); fd.append('attachmentsChecked', JSON.stringify(s.attachmentsChecked)); fd.append('acks', JSON.stringify(s.acks));
    fd.append('labels', JSON.stringify(files.map((x) => x.label)));
    files.forEach((x) => fd.append('files', x.file));
    a.run(async () => { const r = await api.form(`/api${base}/arc`, fd); toast('Application submitted.'); nav(`${base}/arc/${r.id}`, { replace: true }); });
  };
  return (
    <Page title="Architectural application" back={`${base}/arc`}>
      <p className="sub" style={{ marginTop: 0 }}>{data.association}. Reviews take up to {data.reviewDays} business days. Do not begin work until you receive approval in writing.</p>
      <form onSubmit={submit}>
        <div className="card">
          <Field label="Name of owner(s)"><input className="in" required value={s.owner} onChange={(e) => set('owner', e.target.value)} /></Field>
          <Field label="Property address"><input className="in" required value={s.address} onChange={(e) => set('address', e.target.value)} /></Field>
          <Field label="Daytime telephone"><input className="in" type="tel" value={s.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Email address"><input className="in" type="email" value={s.email} onChange={(e) => set('email', e.target.value)} /></Field>
        </div>
        <Label>What do you want to change? (check all that apply)</Label>
        <div className="card">
          {data.categories.map((c) => <label key={c} className="check"><input type="checkbox" checked={s.categories.includes(c)} onChange={() => toggle('categories', c)} /><span>{c}</span></label>)}
          <Field label="Other (describe)"><input className="in" value={s.other} onChange={(e) => set('other', e.target.value)} /></Field>
        </div>
        <Label>Description of improvements</Label>
        <div className="card"><textarea className="in" required style={{ minHeight: 110 }} aria-label="Description of improvements" placeholder="What, where, size, materials and colors" value={s.description} onChange={(e) => set('description', e.target.value)} /></div>
        <Label>What you are attaching (check and attach, as applicable)</Label>
        <div className="card">
          {data.attachments.map((c) => <label key={c} className="check"><input type="checkbox" checked={s.attachmentsChecked.includes(c)} onChange={() => toggle('attachmentsChecked', c)} /><span>{c}</span></label>)}
          <div className="mt">
            <label className="btn secondary block" style={{ cursor: 'pointer' }}>Attach files or photos<input type="file" multiple hidden onChange={addFile} /></label>
            {files.map((x, i) => (
              <div key={i} className="wrap mt" style={{ flexWrap: 'nowrap' }}>
                <span className="small ellipsis" style={{ flex: 1 }}>{x.file.name}</span>
                <select className="in" style={{ width: 'auto', minHeight: 36, fontSize: 13 }} aria-label={`What ${x.file.name} is`} value={x.label} onChange={(e) => setFiles(files.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))}>
                  <option value="">Type of file</option>{data.attachments.map((c) => <option key={c}>{c}</option>)}
                </select>
                <button type="button" className="linkbtn small" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
          </div>
        </div>
        <Label>Schedule</Label>
        <div className="card">
          <Field label="Anticipated commencement date"><input className="in" value={s.commenceOn} onChange={(e) => set('commenceOn', e.target.value)} placeholder="e.g. March 3, 2027" /></Field>
          <Field label="Anticipated time for completion"><input className="in" value={s.completionTime} onChange={(e) => set('completionTime', e.target.value)} placeholder="e.g. 2 weeks" /></Field>
        </div>
        <Label>By agreeing below, you acknowledge</Label>
        <div className="card">
          {data.agreements.map((t, i) => <label key={i} className="check"><input type="checkbox" required checked={s.acks[i]} onChange={(e) => set('acks', s.acks.map((x, j) => (j === i ? e.target.checked : x)))} /><span style={{ fontSize: 14, lineHeight: 1.4 }}>{t}</span></label>)}
        </div>
        <Label>Sign</Label>
        <div className="card">
          <Field label="Your initials"><input className="in" required maxLength={10} value={s.initials} onChange={(e) => set('initials', e.target.value)} /></Field>
          <Field label="Owner's signature (type your full name)" hint="Typing your name here is your signature. The date, time and your connection are recorded."><input className="in" required value={s.signature} onChange={(e) => set('signature', e.target.value)} /></Field>
        </div>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>{a.busy ? 'Submitting…' : 'Sign and submit'}</button>
      </form>
    </Page>
  );
}

export function ArcDetail() {
  const { id } = useParams();
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/arc/${id}`), [base, id]);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState('');
  const [voteNote, setVoteNote] = useState('');
  const [mtg, setMtg] = useState({ meetingId: '', meetingDate: '', votesFor: '', votesAgainst: '', votesAbstain: '', quorumPresent: false });
  const a = useAction();
  if (error) return <Page title="Application" back={`${base}/arc`}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Application" back={`${base}/arc`}><Loading /></Page>;
  const r = data.request; const can = data.can;
  const comment = (requestInfo) => {
    const fd = new FormData(); fd.append('body', body); if (internal) fd.append('internal', '1'); if (requestInfo) fd.append('requestInfo', '1');
    files.forEach((x) => fd.append('files', x));
    a.run(async () => { await api.form(`/api${base}/arc/${id}/comments`, fd); setBody(''); setFiles([]); setInternal(false); toast(requestInfo ? 'Owner asked for more information.' : 'Added.'); reload(); });
  };
  const board = data.board;
  const vote = (v) => {
    if (v === 'deny' && !voteNote.trim()) return a.setError(new Error('Write your reason for denying.'));
    if (!confirmAsk(v === 'approve' ? 'Vote to approve? It is approved only if every director votes to approve.' : 'Vote to deny? If any director votes differently, it goes to the next board meeting.')) return;
    a.run(async () => {
      const res = await api.post(`/api${base}/arc/${id}/vote`, { vote: v, note: voteNote });
      toast(res.result === 'approved' ? 'Unanimous. Approved, letter filed in the records.' : res.result === 'denied' ? 'Unanimous. Denied, letter filed in the records.' : res.result === 'meeting' ? 'Not unanimous. It goes to the next board meeting.' : `Vote recorded. ${res.voted} of ${res.total} directors have voted.`);
      setVoteNote(''); reload();
    });
  };
  const record = (decision) => {
    if (!mtg.meetingId && !mtg.meetingDate) return a.setError(new Error('Choose the board meeting, or enter the date it was held.'));
    if (mtg.votesFor === '' || mtg.votesAgainst === '') return a.setError(new Error('Enter how many directors voted for and against.'));
    if (Number(mtg.votesFor) + Number(mtg.votesAgainst) < 1) return a.setError(new Error('Record how the directors voted. At least one director must have voted for or against.'));
    if (!mtg.quorumPresent) return a.setError(new Error('Confirm that a quorum of the board was present.'));
    if (decision === 'denied' && !note.trim()) return a.setError(new Error('Write the reason for denying. The owner will see it.'));
    if (!confirmAsk(decision === 'approved' ? 'Record that the board approved this at the meeting? The approval letter is filed and the owner is notified.' : 'Record that the board denied this at the meeting? The denial letter is filed and the owner is notified.')) return;
    a.run(async () => { await api.post(`/api${base}/arc/${id}/decision`, { decision, note, ...mtg }); toast('Decision recorded. Letter filed in the records.'); setNote(''); reload(); });
  };
  const voteLabel = (v) => (v === 'approve' ? 'Approve' : v === 'deny' ? 'Deny' : 'Not voted');
  const howDecided = r.decidedVia === 'meeting'
    ? `at the board meeting on ${fmtDate(r.meetingDate)}${r.meetingTitle ? ` (${r.meetingTitle})` : ''} · vote ${r.votesFor} for, ${r.votesAgainst} against${r.votesAbstain ? `, ${r.votesAbstain} abstaining` : ''}`
    : r.decidedVia === 'consent' ? `by unanimous written consent of all ${r.votesFor || r.votesAgainst} directors` : null;
  return (
    <Page title="Application" back={`${base}/arc`}>
      <div className="card">
        <div className="between"><b>{r.address}</b><Badge level={r.level}>{r.overdue ? 'Past review date' : r.statusLabel}</Badge></div>
        <div className="sub">{r.owner}{r.phone ? ` · ${r.phone}` : ''}{r.email ? ` · ${r.email}` : ''}</div>
        <div className="sub small">Submitted {fmtDateTimeYear(r.createdAt, tz)}{['submitted', 'info_needed'].includes(r.status) && r.dueOn ? ` · answer due ${fmtDate(r.dueOn)}` : ''}</div>
        <Label>Requested</Label>
        <div>{[...r.categories, r.other && `Other: ${r.other}`].filter(Boolean).join(', ')}</div>
        <Label>Description</Label>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{r.description}</div>
        {(r.commenceOn || r.completionTime) && <div className="sub small mt">Start: {r.commenceOn || 'not given'} · Time to complete: {r.completionTime || 'not given'}</div>}
        {r.attachmentsChecked.length > 0 && <div className="sub small mt">Owner says they are providing: {r.attachmentsChecked.join('; ')}</div>}
        <div className="sub small mt">Signed by {r.signature} (initials {r.initials}) on {fmtDateTimeYear(r.signedAt, tz)}, agreeing to all {data.agreements.length} statements on the application.</div>
      </div>
      {data.files.length > 0 && (
        <>
          <Label>Attachments</Label>
          <div className="stack">{data.files.map((f) => <div key={f.id} className="row"><div className="grow"><FileLink id={f.id} name={f.name} /><div className="sub small">{[f.label, size(f.size)].filter(Boolean).join(' · ')}</div></div></div>)}</div>
        </>
      )}
      {r.decision && (
        <div className="card mt" style={{ borderColor: r.decision === 'approved' ? '#86EFAC' : '#FCA5A5', background: r.decision === 'approved' ? '#F0FDF4' : '#FEF2F2' }}>
          <b>{r.decision === 'approved' ? 'Approved' : 'Denied'} by the board</b> {howDecided || `(recorded by ${r.decidedBy})`} · {fmtDate(r.decidedAt, tz)}
          {r.decisionNote && <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{r.decisionNote}</div>}
          {r.decisionFileId && <div className="mt"><FileLink id={r.decisionFileId} name="Open the decision letter (PDF)" /></div>}
        </div>
      )}
      <Label>Conversation</Label>
      <div className="stack" style={{ gap: 8 }}>
        {data.comments.map((c) => (
          <div key={c.id} className={`card ${c.kind === 'event' ? '' : 'msg'}`} style={{ padding: 10, ...(c.internal ? { background: '#FFFBEB', borderColor: '#FDE68A' } : {}) }}>
            <div className="between"><span className="small strong" style={{ color: 'var(--accent)' }}>{c.kind === 'event' ? 'Update' : c.by}{c.kind === 'info_request' ? ' asked for more information' : ''}{c.internal ? ' · internal, owner cannot see' : ''}</span><span className="sub small">{fmtDateTimeYear(c.at, tz)}</span></div>
            <div style={{ whiteSpace: 'pre-wrap', marginTop: 2 }}>{c.body}</div>
          </div>
        ))}
      </div>
      {(can.review || can.reply) && (
        <form className="card mt" onSubmit={(e) => { e.preventDefault(); comment(false); }}>
          <textarea className="in" aria-label="Note" placeholder={can.review ? 'Add a note, or ask the owner a question' : 'Reply or add information'} value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 70 }} />
          <input type="file" multiple aria-label="Attach files" className="mt" style={{ fontSize: 13 }} onChange={(e) => setFiles([...e.target.files])} />
          {can.review && <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /><span>Internal note (the owner will not see it)</span></label>}
          <div className="wrap mt">
            <button className="btn" disabled={a.busy || (!body.trim() && !files.length)}>{can.review ? 'Add note' : 'Send reply'}</button>
            {can.review && !internal && <button type="button" className="btn secondary" disabled={a.busy || !body.trim()} onClick={() => comment(true)}>Ask owner for more information</button>}
          </div>
        </form>
      )}
      <ErrorBox error={a.error} />
      {can.conflict && <div className="note mt">This is an application for your own home, so you can't vote on it. The rest of the board decides it at a board meeting.</div>}
      {board && ['submitted', 'info_needed'].includes(r.status) && (
        <>
          <Label>Board decision</Label>
          <div className="card">
            <div className="sub small">{board.writtenConsent ? 'Architectural requests are approved or denied only by the full board: at a board meeting, or by unanimous consent of every director here in the app.' : 'Architectural requests are decided by the board at a properly noticed board meeting. Put this on the agenda, then record the vote below after the meeting.'}</div>
            {board.writtenConsent && r.forMeeting && <div className="note mt">The directors did not all vote the same way. Put this on the next board meeting agenda and record the decision below after the meeting.</div>}
            {board.writtenConsent && !r.forMeeting && board.conflictDirector && <div className="note mt">A director applied for this home, so unanimous consent isn't possible. Decide it at a board meeting.</div>}
            {board.writtenConsent && !r.forMeeting && !board.conflictDirector && (
              <>
                <div className="between mt"><b>Unanimous consent</b><span className="sub small">{board.approve} approve · {board.deny} deny · {board.total - board.approve - board.deny} waiting</span></div>
                <div className="stack mt" style={{ gap: 4 }}>
                  {board.directors.map((d, i) => (
                    <div key={i} className="between small">
                      <span>{d.name}{d.title ? ` (${d.title})` : ''}{d.me ? ' · you' : ''}</span>
                      <Badge level={d.vote === 'approve' ? 'ok' : d.vote === 'deny' ? 'bad' : 'mute'}>{voteLabel(d.vote)}</Badge>
                    </div>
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
              <Field label="Conditions or reason" hint="Optional for approval (for example, setbacks or colors). Required for denial: the owner sees it in the letter."><textarea className="in" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <div className="wrap mt"><button className="btn" disabled={a.busy} onClick={() => record('approved')}>Board approved</button><button className="btn danger" disabled={a.busy} onClick={() => record('denied')}>Board denied</button></div>
            </div>
          )}
        </>
      )}
      {can.withdraw && <button className="btn secondary block mt" onClick={() => confirmAsk('Withdraw this application?') && a.run(async () => { await api.post(`/api${base}/arc/${id}/withdraw`, {}); reload(); })}>Withdraw application</button>}
    </Page>
  );
}
