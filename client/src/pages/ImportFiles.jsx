import React, { useState } from 'react';
import { api, Page, Loading, ErrorBox, Badge, Empty, useBase, useAction, useToast } from '../ui';

// Creator only: choose a pile of documents, check where each one will be filed, then file them all.
export default function ImportFiles() {
  const base = useBase(); const toast = useToast();
  const [rows, setRows] = useState(null);
  const [folders, setFolders] = useState([]);
  const [progress, setProgress] = useState(null);
  const [report, setReport] = useState(null);
  const a = useAction();

  const pick = (e) => {
    const files = [...e.target.files].filter((f) => !/^(\.|~\$)/.test(f.name) && !/^(thumbs\.db|desktop\.ini)$/i.test(f.name));
    if (!files.length) return;
    a.run(async () => {
      const res = await api.post(`/api${base}/records/import/plan`, { files: files.map((f) => ({ name: f.webkitRelativePath || f.name, size: f.size, mtime: f.lastModified })) });
      setFolders(res.folders);
      const seen = new Map();
      setRows(res.items.map((it, i) => {
        const f = files[i];
        const key = `${f.size}|${f.name.split('.').pop().toLowerCase()}`;
        const twin = seen.get(key);
        if (!twin) seen.set(key, f.name);
        const skip = it.exists || !!twin;
        return { ...it, file: f, use: !skip, pathText: it.path.join(' / '), note: [it.note, it.exists ? 'Already filed' : '', twin ? `Same size as "${twin}", likely a duplicate` : ''].filter(Boolean).join('. ') };
      }));
      setReport(null);
    });
  };
  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const chosen = rows ? rows.filter((r) => r.use && r.slug) : [];
  const go = () => a.run(async () => {
    let done = 0, skipped = 0; const failed = [];
    setProgress({ done: 0, total: chosen.length });
    for (const r of chosen) {
      const fd = new FormData();
      fd.append('file', r.file); fd.append('slug', r.slug); if (r.year) fd.append('year', r.year);
      fd.append('path', JSON.stringify(r.pathText.split('/').map((s) => s.trim()).filter(Boolean)));
      try { const res = await api.form(`/api${base}/records/import/file`, fd); if (res.skipped) skipped++; } catch (e) { failed.push(`${r.file.name}: ${e.message}`); }
      done++; setProgress({ done, total: chosen.length });
    }
    setProgress(null); setReport({ filed: done - skipped - failed.length, skipped, failed });
    toast('Import finished.');
    setRows((rs) => rs.filter((r) => !(r.use && r.slug) || failed.some((f) => f.startsWith(r.file.name + ':'))));
  });
  const unsure = rows ? rows.filter((r) => r.use && (!r.slug || !r.sure)).length : 0;

  return (
    <Page title="Import files" back={`${base}/records`}>
      <p className="sub" style={{ marginTop: 0 }}>Choose the documents from your computer. Each one is matched to a folder from its name. Check the list, fix anything wrong, then file them. Files already filed with the same name and size are skipped, so you can run this again safely.</p>
      <ErrorBox error={a.error} />
      <div className="wrap">
        <label className="btn" style={{ cursor: 'pointer' }}>Choose files<input type="file" multiple hidden onChange={pick} /></label>
        <label className="btn secondary" style={{ cursor: 'pointer' }}>Choose a whole folder<input type="file" hidden webkitdirectory="" directory="" multiple onChange={pick} /></label>
      </div>
      {a.busy && !progress && <Loading />}
      {report && (
        <div className="card mt" style={{ borderColor: report.failed.length ? '#FCA5A5' : '#86EFAC' }}>
          <b>{report.filed} filed</b>{report.skipped ? `, ${report.skipped} already there` : ''}{report.failed.length ? `, ${report.failed.length} failed:` : '.'}
          {report.failed.map((f) => <div key={f} className="small">{f}</div>)}
        </div>
      )}
      {rows && (rows.length === 0 ? <Empty>Nothing left to file.</Empty> : (
        <>
          <div className="wrap mt"><Badge level="info">{chosen.length} of {rows.length} will be filed</Badge>{unsure > 0 && <Badge level="warn">{unsure} to double-check</Badge>}</div>
          <div className="stack mt">
            {rows.map((r, i) => (
              <div key={i} className="card" style={{ opacity: r.use ? 1 : 0.55, borderColor: r.use && (!r.slug || !r.sure) ? '#FBBF24' : undefined }}>
                <label className="check"><input type="checkbox" checked={r.use} onChange={(e) => set(i, { use: e.target.checked })} /><span className="strong" style={{ wordBreak: 'break-word' }}>{r.file.name}</span></label>
                <div className="wrap mt">
                  <select className="in" style={{ flex: '1 1 200px' }} value={r.slug} onChange={(e) => { const f = folders.find((x) => x.slug === e.target.value); set(i, { slug: e.target.value, year: f && f.yearFolders ? (r.year || new Date(r.file.lastModified).getFullYear()) : null }); }}>
                    <option value="">Choose a folder…</option>
                    {folders.map((f) => <option key={f.slug} value={f.slug}>{f.name}</option>)}
                  </select>
                  {folders.find((f) => f.slug === r.slug && f.yearFolders) && <input className="in" style={{ width: 90 }} inputMode="numeric" maxLength={4} aria-label="Year" value={r.year || ''} onChange={(e) => set(i, { year: e.target.value })} />}
                  <input className="in" style={{ flex: '2 1 220px' }} aria-label="Folders inside, separated by a slash" placeholder="Folders inside, like Dakota Landscaping / Contracts" value={r.pathText} onChange={(e) => set(i, { pathText: e.target.value })} />
                </div>
                {r.note && <div className="sub small" style={{ marginTop: 4 }}>{r.note}</div>}
              </div>
            ))}
          </div>
          <button className="btn block mt" disabled={a.busy || !chosen.length} onClick={go}>{progress ? `Filing ${progress.done} of ${progress.total}…` : `File ${chosen.length} document${chosen.length === 1 ? '' : 's'}`}</button>
          <p className="sub small">Leases, balances and chargeback letters go to staff or board-only folders, so owners never see them.</p>
        </>
      ))}
    </Page>
  );
}
