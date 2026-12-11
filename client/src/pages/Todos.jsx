import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Pills, useLoad, useAction, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate } from '../api';

function when(t) {
  if (!t.dueOn) return null;
  if (t.overdue) return <Badge level="bad">Overdue · {fmtDate(t.dueOn)}</Badge>;
  return <Badge level={t.daysLeft <= 7 ? 'warn' : 'info'}>Due {fmtDate(t.dueOn)}</Badge>;
}

export default function Todos() {
  const base = useBase();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/todos`), [base]);
  const a = useAction();
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [f, setF] = useState({ title: '', owner: '', dueOn: '', audience: 'board_manager', detail: '' });
  if (error) return <Page title="To-do list"><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="To-do list"><Loading /></Page>;

  const open = data.items.filter((t) => !t.done);
  const done = data.items.filter((t) => t.done);
  const link = (l) => (l && l.startsWith('/') ? base + l : l);

  const finish = (t) => {
    const note = window.prompt('Add a note (optional), for example the date or where the paperwork is filed:', '');
    if (note === null) return;
    a.run(async () => { await api.post(`/api${base}/todos/${t.id}/done`, { note }); toast('Marked done.'); reload(); });
  };
  const reopen = (t) => a.run(async () => { await api.post(`/api${base}/todos/${t.id}/reopen`, {}); reload(); });
  const remove = (t) => confirmAsk(`Delete "${t.title}"?`) && a.run(async () => { await api.post(`/api${base}/todos/${t.id}/delete`, {}); reload(); });
  const add = (e, notify = true) => {
    e.preventDefault();
    a.run(async () => {
      await api.post(`/api${base}/todos`, { ...f, notify });
      toast(notify ? 'Added. The people it is for were notified.' : 'Added. Nobody was notified.');
      setF({ title: '', owner: '', dueOn: '', audience: f.audience, detail: '' });
      setAdding(false);
      reload();
    });
  };

  return (
    <Page title="To-do list">
      <ErrorBox error={a.error} />
      <div className="sub">Open items show in "Needs attention" on the Home screen. Mark one done when it is finished.</div>
      {data.canManage && !adding && <button className="btn block mt" onClick={() => setAdding(true)}>Add a to-do</button>}
      {data.canManage && adding && (
        <form className="card mt" onSubmit={add}>
          <div className="strong">New to-do</div>
          <Field label="What needs to be done"><input className="in" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Schedule the poolhouse backflow test" /></Field>
          <Field label="Who does it (optional)"><input className="in" maxLength={80} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} placeholder="Adam" /></Field>
          <Field label="Due date (optional)"><input className="in" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /></Field>
          <Field label="Who sees it">
            <Pills value={f.audience} onChange={(v) => setF({ ...f, audience: v })} options={data.audiences.map((x) => ({ value: x.key, label: x.label }))} />
          </Field>
          <Field label="Details (optional)"><textarea className="in" rows={3} maxLength={4000} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} /></Field>
          <button className="btn block mt" disabled={a.busy}>Add and notify</button>
          {data.canAddQuietly && <button type="button" className="btn secondary block mt" disabled={a.busy || !f.title.trim()} onClick={(e) => add(e, false)}>Add without notifying</button>}
          <button type="button" className="btn secondary block mt" onClick={() => setAdding(false)}>Cancel</button>
        </form>
      )}

      <Label>To do ({open.length})</Label>
      {open.length === 0 ? <Empty>Nothing waiting. Nice work.</Empty> : (
        <div className="stack">
          {open.map((t) => (
            <div key={t.id} className="card">
              <div className="between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div className="strong grow">{t.owner ? `${t.owner}: ` : ''}{t.title}</div>
                {when(t)}
              </div>
              {t.detail && <div className="sub mt" style={{ whiteSpace: 'pre-wrap' }}>{t.detail}</div>}
              <div className="sub small mt">{t.audienceLabel}{t.link ? <> · <Link to={link(t.link)}>Open the topic</Link></> : null}</div>
              <div className="wrap mt" style={{ gap: 8 }}>
                {data.canDone && <button className="btn" disabled={a.busy} onClick={() => finish(t)}>Mark done</button>}
                {data.canManage && <button className="btn secondary" disabled={a.busy} onClick={() => remove(t)}>Delete</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {done.length > 0 && (
        <>
          <div className="between"><Label>Done ({done.length})</Label><button className="linkbtn small" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'}</button></div>
          {showDone && (
            <div className="stack">
              {done.map((t) => (
                <div key={t.id} className="card">
                  <div className="strong">{t.owner ? `${t.owner}: ` : ''}{t.title}</div>
                  <div className="sub small">Done {fmtDate(t.doneAt)}{t.doneBy ? ` by ${t.doneBy}` : ''}{t.doneNote ? ` · ${t.doneNote}` : ''}</div>
                  {data.canDone && <button className="linkbtn small" onClick={() => reopen(t)}>Reopen</button>}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Page>
  );
}
