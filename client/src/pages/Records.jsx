import React, { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Icon, RowLink, FileLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate } from '../api';

const VIS_LEVEL = { public: 'info', residents: 'ok', owners: 'ok', staff: 'mute', board: 'info', privileged: 'warn' };
const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

export function RecordsHome() {
  const h = useHoa(); const base = useBase(); const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/records`), [base]);
  const [newFolder, setNewFolder] = useState(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState(null);
  const a = useAction();
  const search = (e) => { e.preventDefault(); if (q.trim().length < 2) return setFound(null); a.run(async () => setFound((await api.get(`/api${base}/records/search?q=${encodeURIComponent(q.trim())}`)).results)); };
  const resident = ['owner', 'tenant'].includes(h.me.role);
  return (
    <Page title={resident ? 'Documents' : 'Records vault'}>
      <p className="sub" style={{ marginTop: 0 }}>
        {h.me.role === 'board' ? 'The HOA owns every file here. Nothing is ever deleted: removed files are archived.' : h.me.role === 'manager' ? 'You can upload. Only the board can archive. Nothing is deleted.' : h.me.role === 'webmaster' ? 'Upload to public and owner folders. Files in Public folders also show on the community website. To take a document down, request removal: a board admin approves it.' : h.me.role === 'attorney' ? 'Documents the board shares with you.' : 'Documents the HOA posts for residents.'}
      </p>
      <ErrorBox error={error || a.error} />
      {!data ? <Loading /> : (
        <>
          {data.removals && data.removals.length > 0 && (
            <div className="card mb" style={{ borderColor: '#FDE68A', background: '#FFFBEB' }}>
              <b>{data.canDecideRemovals ? 'Removal requests waiting for you' : 'Your removal requests waiting for the board'}</b>
              {data.removals.map((r) => (
                <div key={r.id} className="mt">
                  <FileLink id={r.fileId} name={r.name} /> <span className="sub small">· {r.folder}{data.canDecideRemovals ? ` · requested by ${r.requestedBy}` : ''}</span>
                  <div className="sub small">Reason: {r.reason}</div>
                  {data.canDecideRemovals && <div className="wrap" style={{ marginTop: 6 }}>
                    <button className="btn" disabled={a.busy} onClick={() => confirmAsk(`Take down "${r.name}"? It is archived (kept in the records) and leaves the website and the app.`) && a.run(async () => { await api.post(`/api${base}/records/removals/${r.id}/decide`, { approve: true }); toast('Approved. The document was taken down.'); reload(); })}>Approve removal</button>
                    <button className="btn secondary" disabled={a.busy} onClick={() => a.run(async () => { await api.post(`/api${base}/records/removals/${r.id}/decide`, { approve: false }); toast('Denied. The document stays up.'); reload(); })}>Keep it up</button>
                  </div>}
                </div>
              ))}
            </div>
          )}
          <form className="wrap" onSubmit={search} style={{ marginBottom: 10 }}>
            <input className="in" style={{ flex: 1, minWidth: 0 }} type="search" aria-label="Search every folder and year" placeholder="Search all folders and years" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setFound(null); }} />
            <button className="btn secondary">Search</button>
          </form>
          {found && (
            <div className="stack" style={{ marginBottom: 12 }}>
              {found.length === 0 ? <Empty>No files match "{q}".</Empty> : found.map((x) => (
                <div key={x.id} className="row row-top"><Icon name="file" color="#0F766E" size={20} />
                  <div className="grow"><FileLink id={x.id} name={x.name} /><div className="sub small">{x.folderName}{x.year ? ` · ${x.year}` : ''} · {fmtDate(x.at, h.association.timezone)}</div></div>
                  <Link className="linkbtn small" to={`${base}/records/${x.folderId}${x.year || x.subfolderId ? `?${[x.year && `year=${x.year}`, x.subfolderId && `sub=${x.subfolderId}`].filter(Boolean).join('&')}` : ''}`}>Folder</Link></div>
              ))}
            </div>
          )}
          <div className="stack">
            {data.folders.map((f) => (
              <RowLink key={f.id} to={`${base}/records/${f.id}`} className="row-top">
                <Icon name="records" color="#0F766E" />
                <div className="grow">
                  <div className="strong">{f.name}</div>
                  <div className="sub small">{f.description}</div>
                  <div className="wrap" style={{ marginTop: 6 }}>
                    {!resident && <Badge level={VIS_LEVEL[f.visibility]}>{f.visibilityLabel}</Badge>}
                    {f.yearFolders && <Badge level="info">By year</Badge>}<span className="sub small">{f.fileCount} file{f.fileCount === 1 ? '' : 's'}{f.retention && !resident ? ` · keep ${f.retention.toLowerCase()}` : ''}</span>
                  </div>
                </div>
              </RowLink>
            ))}
          </div>
          {data.canArchive && (newFolder ? (
            <form className="card mt" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api.post(`/api${base}/records/folders`, newFolder); setNewFolder(null); reload(); }); }}>
              <Field label="Folder name"><input className="in" required value={newFolder.name} onChange={(e) => setNewFolder({ ...newFolder, name: e.target.value })} /></Field>
              <Field label="Who can see it">
                <select className="in" value={newFolder.visibility} onChange={(e) => setNewFolder({ ...newFolder, visibility: e.target.value })}>{data.visibilityOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
              </Field>
              <Field label="Keep for"><input className="in" value={newFolder.retention} onChange={(e) => setNewFolder({ ...newFolder, retention: e.target.value })} placeholder="7 years" /></Field>
              <label className="check"><input type="checkbox" checked={!!newFolder.yearFolders} onChange={(e) => setNewFolder({ ...newFolder, yearFolders: e.target.checked })} /><span>Organize into year folders (2026, 2025, ...)</span></label>
              <div className="wrap mt"><button className="btn" disabled={a.busy}>Create folder</button><button type="button" className="btn secondary" onClick={() => setNewFolder(null)}>Cancel</button></div>
            </form>
          ) : <button className="btn secondary block mt" onClick={() => setNewFolder({ name: '', visibility: 'staff', retention: '7 years' })}>New folder</button>)}
          {data.canExport && (
            <>
              <Label>The HOA's copy</Label>
              <div className="card">
                <div className="sub">Download every record and every file as one zip: meetings, notices and proof, invoices and approvals, projects and quotes, threads, passes, members and the activity log.</div>
                <a className="btn block mt" href={`/api${base}/export`} onClick={() => toast('Preparing the export. Large HOAs can take a minute.')}>Export everything</a>
              </div>
            </>
          )}
        </>
      )}
    </Page>
  );
}

export function RecordsFolder() {
  const { fid } = useParams();
  const [sp, setSp] = useSearchParams();
  const year = sp.get('year') || '';
  const sub = sp.get('sub') || '';
  const [newSub, setNewSub] = useState(null);
  const [moving, setMoving] = useState(null);
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const [newYear, setNewYear] = useState('');
  const [addingYear, setAddingYear] = useState(false);
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/records/folders/${fid}?${year ? `year=${year}&` : ''}${sub ? `sub=${sub}&` : ''}${showArchived ? 'archived=1' : ''}`), [base, fid, showArchived, year, sub]);
  const a = useAction();
  if (error) return <Page title="Folder" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Folder" back><Loading /></Page>;
  const inYears = data.yearFolders && !year;
  const upload = (e) => {
    const files = [...e.target.files]; if (!files.length) return;
    a.run(async () => {
      for (const file of files) { const fd = new FormData(); fd.append('file', file); if (year) fd.append('year', year); if (sub) fd.append('subfolder', sub); await api.form(`/api${base}/records/folders/${fid}/upload`, fd); }
      toast(`${files.length} file${files.length > 1 ? 's' : ''} uploaded.`); e.target.value = ''; reload();
    });
  };
  const archive = (f, archived) => (!archived || confirmAsk(`Archive "${f.name}"? It stays in the HOA's records and can be restored.`)) && a.run(async () => { await api.post(`/api${base}/records/files/${f.id}/archive`, { archived }); reload(); });
  const destroy = (f) => confirmAsk(`Delete "${f.name}" permanently? This removes the file for good and cannot be undone. It is logged as a creator action.`) && a.run(async () => { await api.post(`/api${base}/records/files/${f.id}/delete`, {}); toast('Deleted permanently.'); reload(); });
  const addYear = () => a.run(async () => { await api.post(`/api${base}/records/folders/${fid}/years`, { year: newYear }); setAddingYear(false); setNewYear(''); setSp({ year: newYear }); });
  const q = (o) => { const p = new URLSearchParams(); if (o.year) p.set('year', o.year); if (o.sub) p.set('sub', o.sub); const t = p.toString(); return `${base}/records/${fid}${t ? `?${t}` : ''}`; };
  const parentSub = data.crumbs && data.crumbs.length > 1 ? data.crumbs[data.crumbs.length - 2].id : '';
  const backTo = sub ? q({ year, sub: parentSub }) : year ? `${base}/records/${fid}` : `${base}/records`;
  const makeSub = () => a.run(async () => { await api.post(`/api${base}/records/folders/${fid}/subfolders`, { name: newSub, year: year || undefined, parent: sub || undefined }); setNewSub(null); reload(); });
  const renameSub = (c) => { const name = window.prompt('New name for this folder', c.name); if (name && name.trim() && name !== c.name) a.run(async () => { await api.post(`/api${base}/records/subfolders/${c.id}/rename`, { name }); reload(); }); };
  const removeSub = (c) => confirmAsk(`Remove the empty folder "${c.name}"?`) && a.run(async () => { await api.post(`/api${base}/records/subfolders/${c.id}/delete`, {}); reload(); });
  const requestRemoval = (f) => { const reason = window.prompt(`Why should "${f.name}" come down? A board admin approves before it is removed.`); if (reason && reason.trim()) a.run(async () => { await api.post(`/api${base}/records/files/${f.id}/request-removal`, { reason }); toast('Sent to the board for approval. It stays up until then.'); reload(); }); };
  const setVisibility = (v) => confirmAsk(v === 'public' ? 'Make this folder public? Its files will show on the community website for anyone to see.' : 'Change who can see this folder and its files?') && a.run(async () => { await api.post(`/api${base}/records/folders/${fid}/settings`, { visibility: v }); toast('Updated.'); reload(); });
  const moveTo = (f, subfolderId) => a.run(async () => { await api.post(`/api${base}/records/files/${f.id}/move`, { subfolderId: subfolderId || null }); setMoving(null); toast('Moved.'); reload(); });
  return (
    <Page title={sub && data.crumbs.length ? data.crumbs[data.crumbs.length - 1].name : year ? `${data.folder.name} · ${year}` : data.folder.name} back={backTo}>
      {(year || sub) && <div className="sub small"><Link to={`${base}/records/${fid}`}>{data.folder.name}</Link>{year ? <> / <Link to={q({ year })}>{year}</Link></> : null}{(data.crumbs || []).map((c) => <span key={c.id}> / <Link to={q({ year, sub: c.id })}>{c.name}</Link></span>)}</div>}
      <div className="sub">{data.folder.description}</div>
      {h.me.role !== 'owner' && h.me.role !== 'tenant' && <div className="wrap mt"><Badge level={data.visibility === 'public' ? 'info' : 'mute'}>{data.folder.visibilityLabel}</Badge>{data.folder.retention && <span className="sub small">Keep {data.folder.retention.toLowerCase()}</span>}</div>}
      {data.visibilityOptions && h.me.isAdmin && !year && !sub && (
        <Field label="Who can see this folder"><select className="in" value={data.visibility} disabled={a.busy} onChange={(e) => setVisibility(e.target.value)}>{data.visibilityOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></Field>
      )}
      <ErrorBox error={a.error} />
      {inYears ? (
        <>
          <div className="stack mt">
            {data.years.map((y) => (
              <RowLink key={y.year} to={`${base}/records/${fid}?year=${y.year}`} className="row-top">
                <Icon name="records" color="#0F766E" />
                <div className="grow"><div className="strong">{y.year}</div><div className="sub small">{y.count} file{y.count === 1 ? '' : 's'}</div></div>
              </RowLink>
            ))}
          </div>
          {data.canManage && (addingYear ? (
            <form className="card mt" onSubmit={(e) => { e.preventDefault(); addYear(); }}>
              <Field label="Add an earlier year" hint="Use this to upload records from past years."><input className="in" required inputMode="numeric" pattern="\d{4}" maxLength={4} placeholder="2019" value={newYear} onChange={(e) => setNewYear(e.target.value)} /></Field>
              <div className="wrap mt"><button className="btn" disabled={a.busy}>Add year</button><button type="button" className="btn secondary" onClick={() => setAddingYear(false)}>Cancel</button></div>
            </form>
          ) : <button className="btn secondary block mt" onClick={() => setAddingYear(true)}>Add an earlier year</button>)}
        </>
      ) : (
        <>
          {(data.subfolders || []).length > 0 && (
            <div className="stack mt">
              {data.subfolders.map((c) => (
                <div key={c.id} className="row">
                  <Link to={q({ year, sub: c.id })} className="grow" style={{ display: 'flex', gap: 10, alignItems: 'center', color: 'inherit', textDecoration: 'none' }}>
                    <Icon name="records" color="#0F766E" />
                    <span className="grow"><span className="strong">{c.name}</span><span className="sub small" style={{ display: 'block' }}>{c.folders ? `${c.folders} folder${c.folders === 1 ? '' : 's'}, ` : ''}{c.files} file{c.files === 1 ? '' : 's'}</span></span>
                  </Link>
                  {data.canManage && <button className="linkbtn small" onClick={() => renameSub(c)}>Rename</button>}
                  {data.canManage && !c.files && !c.folders && <button className="linkbtn small" onClick={() => removeSub(c)}>Remove</button>}
                </div>
              ))}
            </div>
          )}
          {data.canManage && (newSub !== null ? (
            <form className="card mt" onSubmit={(e) => { e.preventDefault(); makeSub(); }}>
              <Field label="Folder name" hint="For example a vendor, a project, or a home address."><input className="in" required autoFocus value={newSub} onChange={(e) => setNewSub(e.target.value)} /></Field>
              <div className="wrap mt"><button className="btn" disabled={a.busy}>Create folder</button><button type="button" className="btn secondary" onClick={() => setNewSub(null)}>Cancel</button></div>
            </form>
          ) : <button className="btn secondary block mt" onClick={() => setNewSub('')}>New folder here</button>)}
          {data.canUpload && (
            <label className="btn block mt" style={{ cursor: 'pointer' }}>{a.busy ? 'Uploading…' : sub ? 'Upload to this folder' : year ? `Upload to ${year}` : 'Upload files'}<input type="file" multiple hidden onChange={upload} /></label>
          )}
          <div className="stack mt">
            {data.files.length === 0 ? <Empty>No files yet.</Empty> : data.files.map((f) => (
              <div key={f.id} className="row">
                <Icon name="file" color="#0F766E" size={20} />
                <div className="grow">
                  <FileLink id={f.id} name={f.name} />
                  <div className="sub small">{fmtDate(f.created_at, tz)} · {size(f.size_bytes)}{f.uploaded_by ? ` · ${f.uploaded_by}` : ''}{f.archived ? ' · archived' : ''}</div>
                  {f.removalPending && <Badge level="warn">Removal waiting for the board</Badge>}
                </div>
                {data.canRequestRemoval && !f.archived && !f.removalPending && <button className="linkbtn small" onClick={() => requestRemoval(f)}>Request removal</button>}
                {data.canManage && <button className="linkbtn small" onClick={() => setMoving(moving === f.id ? null : f.id)}>Move</button>}
                {data.canArchive && <button className="linkbtn small" onClick={() => archive(f, !f.archived)}>{f.archived ? 'Restore' : 'Archive'}</button>}
                {data.isCreator && f.deletable && <button className="linkbtn small" style={{ color: '#B42318' }} onClick={() => destroy(f)}>Delete</button>}
                {moving === f.id && (
                  <select className="in" style={{ flexBasis: '100%' }} defaultValue="" onChange={(e) => e.target.value !== '' && moveTo(f, e.target.value === 'top' ? null : e.target.value)}>
                    <option value="">Move to…</option>
                    <option value="top">{year ? `${data.folder.name} / ${year} (top level)` : `${data.folder.name} (top level)`}</option>
                    {(data.allSubfolders || []).map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
                  </select>
                )}
              </div>
            ))}
          </div>
          {data.canArchive && <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /><span>Show archived files</span></label>}
        </>
      )}
    </Page>
  );
}
