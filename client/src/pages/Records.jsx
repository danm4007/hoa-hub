import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, Icon, RowLink, FileLink, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate } from '../api';

const VIS_LEVEL = { residents: 'ok', owners: 'ok', staff: 'mute', board: 'info', privileged: 'warn' };
const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

export function RecordsHome() {
  const h = useHoa(); const base = useBase(); const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/records`), [base]);
  const [newFolder, setNewFolder] = useState(null);
  const a = useAction();
  const resident = ['owner', 'tenant'].includes(h.me.role);
  return (
    <Page title={resident ? 'Documents' : 'Records vault'}>
      <p className="sub" style={{ marginTop: 0 }}>
        {h.me.role === 'board' ? 'The HOA owns every file here. Nothing is ever deleted: removed files are archived.' : h.me.role === 'manager' ? 'You can upload. Only the board can archive. Nothing is deleted.' : h.me.role === 'attorney' ? 'Documents the board shares with you.' : 'Documents the HOA posts for residents.'}
      </p>
      <ErrorBox error={error || a.error} />
      {!data ? <Loading /> : (
        <>
          <div className="stack">
            {data.folders.map((f) => (
              <RowLink key={f.id} to={`${base}/records/${f.id}`} className="row-top">
                <Icon name="records" color="#0F766E" />
                <div className="grow">
                  <div className="strong">{f.name}</div>
                  <div className="sub small">{f.description}</div>
                  <div className="wrap" style={{ marginTop: 6 }}>
                    {!resident && <Badge level={VIS_LEVEL[f.visibility]}>{f.visibilityLabel}</Badge>}
                    <span className="sub small">{f.fileCount} file{f.fileCount === 1 ? '' : 's'}{f.retention && !resident ? ` · keep ${f.retention.toLowerCase()}` : ''}</span>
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
  const h = useHoa(); const base = useBase(); const tz = h.association.timezone; const toast = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/records/folders/${fid}${showArchived ? '?archived=1' : ''}`), [base, fid, showArchived]);
  const a = useAction();
  if (error) return <Page title="Folder" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Folder" back><Loading /></Page>;
  const upload = (e) => {
    const files = [...e.target.files]; if (!files.length) return;
    a.run(async () => {
      for (const file of files) { const fd = new FormData(); fd.append('file', file); await api.form(`/api${base}/records/folders/${fid}/upload`, fd); }
      toast(`${files.length} file${files.length > 1 ? 's' : ''} uploaded.`); e.target.value = ''; reload();
    });
  };
  const archive = (f, archived) => (!archived || confirmAsk(`Archive "${f.name}"? It stays in the HOA's records and can be restored.`)) && a.run(async () => { await api.post(`/api${base}/records/files/${f.id}/archive`, { archived }); reload(); });
  return (
    <Page title={data.folder.name} back={`${base}/records`}>
      <div className="sub">{data.folder.description}</div>
      {h.me.role !== 'owner' && h.me.role !== 'tenant' && <div className="wrap mt"><Badge level="mute">{data.folder.visibilityLabel}</Badge>{data.folder.retention && <span className="sub small">Keep {data.folder.retention.toLowerCase()}</span>}</div>}
      <ErrorBox error={a.error} />
      {data.canUpload && (
        <label className="btn block mt" style={{ cursor: 'pointer' }}>{a.busy ? 'Uploading…' : 'Upload files'}<input type="file" multiple hidden onChange={upload} /></label>
      )}
      <div className="stack mt">
        {data.files.length === 0 ? <Empty>No files yet.</Empty> : data.files.map((f) => (
          <div key={f.id} className="row">
            <Icon name="file" color="#0F766E" size={20} />
            <div className="grow">
              <FileLink id={f.id} name={f.name} />
              <div className="sub small">{fmtDate(f.created_at, tz)} · {size(f.size_bytes)}{f.uploaded_by ? ` · ${f.uploaded_by}` : ''}{f.archived ? ' · archived' : ''}</div>
            </div>
            {data.canArchive && <button className="linkbtn small" onClick={() => archive(f, !f.archived)}>{f.archived ? 'Restore' : 'Archive'}</button>}
          </div>
        ))}
      </div>
      {data.canArchive && <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /><span>Show archived files</span></label>}
    </Page>
  );
}
