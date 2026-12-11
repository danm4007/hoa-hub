import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDate } from '../api';

// The HOA's community website: intro, contacts, photo and news posts. The calendar and public folders feed it too.
export default function Website() {
  const h = useHoa(); const base = useBase(); const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/website`), [base]);
  const [s, setS] = useState(null);
  const [post, setPost] = useState(null);
  const a = useAction();
  if (error) return <Page title="Community website" back={base}><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="Community website" back={base}><Loading /></Page>;
  const cur = data.settings;
  const v = s || { ...cur, domains: cur.domains.join(', ') };
  const set = (k, val) => setS({ ...v, [k]: val });
  const save = (ev) => { ev.preventDefault(); a.run(async () => { await api.post(`/api${base}/website/settings`, v); setS(null); toast('Website updated.'); reload(); }); };
  const upload = (ev, what) => { const f = ev.target.files[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); a.run(async () => { await api.form(`/api${base}/website/${what}`, fd); toast(what === 'logo' ? 'Logo updated.' : 'Photo updated.'); reload(); }); };
  const savePost = (ev) => {
    ev.preventDefault();
    a.run(async () => { await api.post(`/api${base}/website/posts${post.id ? `/${post.id}` : ''}`, post); toast(post.id ? 'Post saved.' : 'Posted.'); setPost(null); reload(); });
  };
  const removePost = (p) => confirmAsk(`Take down "${p.title}"? It is kept in the records and the activity log.`) && a.run(async () => { await api.post(`/api${base}/website/posts/${p.id}/remove`, {}); toast('Taken down.'); reload(); });
  return (
    <Page title="Community website" back={base}>
      <div className="card">
        {data.siteUrl ? <>
          <div className="between"><b>Live at</b><Badge level="ok">On</Badge></div>
          <a href={data.siteUrl} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{data.siteUrl}</a>
        </> : <div className="sub">The website is not switched on yet.{data.canEditDomains ? ' Add its address below and turn it on.' : ' A board admin turns it on.'}</div>}
        <div className="sub small mt">It updates by itself from the app: news marked public, <Link to={`${base}/calendar`}>calendar</Link> items marked public, meetings scheduled in Meetings, {cur.showProjects ? 'current projects, ' : ''}and the documents in public folders{data.publicFolders.length ? `: ${data.publicFolders.map((f) => `${f.name} (${f.files})`).join(', ')}` : ''}. Minutes, financials and governing documents stay in the owner sign-in area.</div>
      </div>
      <ErrorBox error={a.error} />

      <Label>News posts</Label>
      {post ? (
        <form className="card" onSubmit={savePost}>
          <Field label="Title"><input className="in" required value={post.title} onChange={(e) => setPost({ ...post, title: e.target.value })} /></Field>
          <Field label="Post"><textarea className="in" required value={post.body} onChange={(e) => setPost({ ...post, body: e.target.value })} style={{ minHeight: 140 }} /></Field>
          <Field label="Who sees it"><select className="in" value={post.audience} onChange={(e) => setPost({ ...post, audience: e.target.value })}>{data.audiences.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></Field>
          <label className="check"><input type="checkbox" checked={!!post.pinned} onChange={(e) => setPost({ ...post, pinned: e.target.checked })} /><span>Pin to the top</span></label>
          {!post.id && <label className="check"><input type="checkbox" checked={!!post.notify} onChange={(e) => setPost({ ...post, notify: e.target.checked })} /><span>Notify residents in the app</span></label>}
          <div className="wrap mt"><button className="btn" disabled={a.busy}>{post.id ? 'Save' : 'Post'}</button><button type="button" className="btn secondary" onClick={() => setPost(null)}>Cancel</button></div>
        </form>
      ) : <button className="btn block" onClick={() => setPost({ title: '', body: '', audience: 'public', pinned: false, notify: false })}>Write a news post</button>}
      <div className="stack mt">
        {data.posts.length === 0 ? <Empty>No posts yet.</Empty> : data.posts.map((p) => (
          <div key={p.id} className="row row-top">
            <div className="grow">
              <div className="strong">{p.title}</div>
              <div className="sub small">{fmtDate(p.createdAt, h.association.timezone)}{p.by ? ` · ${p.by}` : ''}</div>
              <div className="wrap" style={{ marginTop: 4 }}>{p.pinned && <Badge level="warn">Pinned</Badge>}<Badge level={p.audience === 'public' ? 'info' : 'ok'}>{p.audience === 'public' ? 'Public' : 'Residents'}</Badge></div>
              <div className="wrap" style={{ marginTop: 6 }}>
                <button className="linkbtn small" onClick={() => setPost({ ...p })}>Edit</button>
                <button className="linkbtn small" onClick={() => removePost(p)}>Take down</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <Label>Website content</Label>
      <form className="card" onSubmit={save}>
        <Field label="Tagline" hint="One line under the community name."><input className="in" value={v.tagline} onChange={(e) => set('tagline', e.target.value)} placeholder="A 186-home townhome community in Stuart, Florida" /></Field>
        <Field label="About the community"><textarea className="in" value={v.about} onChange={(e) => set('about', e.target.value)} /></Field>
        <Field label="Contact" hint="Management company, phone and email. Phone numbers and emails become tappable."><textarea className="in" value={v.contact} onChange={(e) => set('contact', e.target.value)} /></Field>
        <Field label="Office hours (optional)"><textarea className="in" value={v.officeHours} onChange={(e) => set('officeHours', e.target.value)} style={{ minHeight: 60 }} /></Field>
        <Field label="Amenities" hint="One per line. Each shows as a check-marked item."><textarea className="in" value={v.amenities} onChange={(e) => set('amenities', e.target.value)} placeholder={'Heated pool and spa\nNature trail'} /></Field>
        <Field label="Location (optional)"><textarea className="in" value={v.location} onChange={(e) => set('location', e.target.value)} style={{ minHeight: 70 }} /></Field>
        <Field label="Board of directors" hint="One per line: Name, Title"><textarea className="in" value={v.board} onChange={(e) => set('board', e.target.value)} placeholder={'Pat Smith, President\nLee Jones, Treasurer'} /></Field>
        <Field label="Committees (optional)" hint="One per line: Committee: members"><textarea className="in" value={v.committees} onChange={(e) => set('committees', e.target.value)} placeholder="Finance: Pat Smith (board liaison), Lee Jones" /></Field>
        <Field label="Useful links (optional)" hint="One per line: Name | https://address. Shown at the bottom of every page."><textarea className="in" value={v.links} onChange={(e) => set('links', e.target.value)} placeholder="AlertMartin emergency alerts | https://www.martin.fl.us/AlertMartin" style={{ minHeight: 70 }} /></Field>
        <div className="sub small">{data.duesUrl ? <>The Pay dues button goes to {data.duesUrl}.</> : 'To show a Pay dues button, a board admin adds the dues payment link in HOA settings.'}</div>
        {data.canEditDomains && <>
          <Field label="Website address" hint="For example whitemarsh.ourhoaoffice.com. Add the HOA's own domain too, separated by a comma, once it points here."><input className="in" value={v.domains} onChange={(e) => set('domains', e.target.value)} placeholder="whitemarsh.ourhoaoffice.com" /></Field>
          <label className="check"><input type="checkbox" checked={!!v.enabled} onChange={(e) => set('enabled', e.target.checked)} /><span>The website is on</span></label>
          <Field label="Google Analytics measurement ID (optional)" hint="Counts visits to this website in your HOA's own Google Analytics. It starts with G-. Leave it empty for no Analytics."><input className="in" value={v.analyticsId || ''} onChange={(e) => set('analyticsId', e.target.value)} placeholder="G-AB12CD34EF" autoCapitalize="characters" spellCheck={false} /></Field>
          <label className="check"><input type="checkbox" checked={!!v.showProjects} onChange={(e) => set('showProjects', e.target.checked)} /><span>Show current projects on the website (name, description and status from Projects; never quotes or costs)</span></label>
        </>}
        <button className="btn block mt" disabled={a.busy}>Save website content</button>
      </form>
      <div className="card mt">
        <b>Logo</b>
        {cur.logoFileId ? <img src={`/api${base}/files/${cur.logoFileId}`} alt="" style={{ display: 'block', height: 48, marginTop: 8 }} /> : <div className="sub small">No logo yet. A PNG with a clear background works best. Without one, the site shows a house icon.</div>}
        <label className="btn secondary block mt" style={{ cursor: 'pointer' }}>{cur.logoFileId ? 'Change logo' : 'Add a logo'}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(ev) => upload(ev, 'logo')} /></label>
      </div>
      <div className="card mt">
        <b>Top photo</b>
        {cur.photoFileId ? <img src={`/api${base}/files/${cur.photoFileId}`} alt="" style={{ width: '100%', borderRadius: 10, marginTop: 8, maxHeight: 220, objectFit: 'cover' }} /> : <div className="sub small">No photo yet, so the site shows a drawing. A wide photo of the entrance, the lake or the pool works best.</div>}
        <label className="btn secondary block mt" style={{ cursor: 'pointer' }}>{cur.photoFileId ? 'Change photo' : 'Add a photo'}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(ev) => upload(ev, 'photo')} /></label>
      </div>
    </Page>
  );
}
