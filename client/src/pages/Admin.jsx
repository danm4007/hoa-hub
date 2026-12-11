import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, Field, Empty, useLoad, useAction, useHoa, useBase, useToast, useAuth, confirmAsk } from '../ui';
import { fmtDateTimeYear, ago } from '../api';

const ROLE_LEVEL = { board: 'info', manager: 'mute', bookkeeper: 'mute', attorney: 'warn', owner: 'ok', tenant: 'ok', webmaster: 'info' };
const ROLE_NAME = { board: 'Board', manager: 'Management', bookkeeper: 'Bookkeeper', attorney: 'Attorney', owner: 'Owner', tenant: 'Tenant', webmaster: 'Webmaster' };

export function Members() {
  const h = useHoa(); const base = useBase(); const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/members`), [base]);
  const [inv, setInv] = useState(null);
  const [link, setLink] = useState(null);
  const [q, setQ] = useState('');
  const a = useAction();
  const canManage = h.me.perms['members.manage'];
  if (error) return <Page title="People & access" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="People & access" back><Loading /></Page>;

  const sendInvite = (e) => {
    e.preventDefault();
    a.run(async () => {
      const r = await api.post(`/api${base}/members/invite`, inv);
      setLink({ url: r.link, email: inv.email, emailed: r.emailStatus === 'sent' });
      setInv(null); reload();
    });
  };
  const update = (m, body, msg) => a.run(async () => { await api.post(`/api${base}/members/${m.id}`, body); toast(msg); reload(); });
  const mgmt = (active) => confirmAsk(active ? 'Restore access for the management company?' : 'Remove every management company login now? All records stay with the HOA.') &&
    a.run(async () => { const r = await api.post(`/api${base}/members/management`, { active }); toast(active ? `Restored ${r.changed} login(s).` : `Removed ${r.changed} login(s). Every record stays with the HOA.`); reload(); });
  const shown = data.members.filter((m) => !q || `${m.name} ${m.email} ${m.unit || ''} ${m.role}`.toLowerCase().includes(q.toLowerCase()));
  const hasManagers = data.members.some((m) => m.role === 'manager');

  return (
    <Page title="People & access" back={base}>
      <div className="card sub">Account owner: {h.association.name}. Board admins control who has access. The management company and attorney are guests the board can add or remove at any time.</div>
      <ErrorBox error={a.error} />
      {link && (
        <div className="note mt">
          Invitation for <b>{link.email}</b> {link.emailed ? 'was emailed. Only they get the link.' : 'is ready. The email did not go out, so send them this link:'}
          {link.url && <div style={{ wordBreak: 'break-all', marginTop: 6 }}><a href={link.url}>{link.url}</a></div>}
          {link.url && <button className="btn secondary mt" onClick={() => { navigator.clipboard && navigator.clipboard.writeText(link.url); toast('Link copied.'); }}>Copy link</button>}
        </div>
      )}
      {canManage && (inv ? (
        <form className="card mt" onSubmit={sendInvite}>
          <div className="strong">Invite someone</div>
          <Field label="Role">
            <select className="in" value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })}>
              {data.roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </Field>
          <Field label="Email"><input className="in" type="email" required value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></Field>
          <Field label="Name"><input className="in" value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></Field>
          {['owner', 'tenant'].includes(inv.role) && <Field label="Unit" hint="Exactly as listed in HOA settings, e.g. Unit 112."><input className="in" required value={inv.unit} onChange={(e) => setInv({ ...inv, unit: e.target.value })} /></Field>}
          {['board', 'manager'].includes(inv.role) && <Field label="Title"><input className="in" value={inv.title} onChange={(e) => setInv({ ...inv, title: e.target.value })} placeholder={inv.role === 'board' ? 'Treasurer' : 'Community manager'} /></Field>}
          {['manager', 'bookkeeper', 'attorney'].includes(inv.role) && <Field label="Company / firm"><input className="in" value={inv.company} onChange={(e) => setInv({ ...inv, company: e.target.value })} /></Field>}
          {inv.role === 'webmaster' && <div className="note mt">The webmaster can upload to public and owner folders, and post to the calendar and the community website. They can't delete documents (they ask the board), and they never see invoices, dues, threads, applications or anyone's personal details.</div>}
          {inv.role === 'board' && <label className="check"><input type="checkbox" checked={inv.isAdmin} onChange={(e) => setInv({ ...inv, isAdmin: e.target.checked })} /><span>Board admin (can invite and remove people, change settings, export everything)</span></label>}
          <div className="wrap mt"><button className="btn" disabled={a.busy}>Send invitation</button><button type="button" className="btn secondary" onClick={() => setInv(null)}>Cancel</button></div>
        </form>
      ) : <button className="btn block mt" onClick={() => { setLink(null); setInv({ role: 'owner', email: '', name: '', unit: '', title: '', company: '', isAdmin: false }); }}>Invite someone</button>)}

      {canManage && hasManagers && (
        <div className="card mt">
          <div className="between"><b>Management company access</b><Badge level={data.managementActive ? 'ok' : 'bad'}>{data.managementActive ? 'Active' : 'Removed'}</Badge></div>
          <div className="sub mt" style={{ marginTop: 6 }}>One switch for every management login. Removing it never removes any records.</div>
          <button className={`btn ${data.managementActive ? 'danger' : ''} block mt`} disabled={a.busy} onClick={() => mgmt(!data.managementActive)}>{data.managementActive ? 'Remove management access' : 'Restore management access'}</button>
        </div>
      )}

      {canManage && <Link className="btn secondary block mt" to={`${base}/invitations`}>Resend invitations or email everyone the sign-in link</Link>}

      {data.invites.length > 0 && (
        <>
          <Label>Waiting to accept</Label>
          <div className="stack">
            {data.invites.map((i) => <div key={i.id} className="row"><div className="grow"><div className="strong">{i.name || i.email}</div><div className="sub small">{i.email}{i.unit ? ` · ${i.unit}` : ''} · expires {fmtDateTimeYear(i.expires_at, h.association.timezone)}</div></div><Badge level={ROLE_LEVEL[i.role]}>{ROLE_NAME[i.role]}</Badge></div>)}
          </div>
        </>
      )}

      <Label>People ({data.members.filter((m) => m.active).length} active)</Label>
      <input className="in mb" placeholder="Search by name, email or unit" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
      <div className="stack">
        {shown.length === 0 ? <Empty>No one matches.</Empty> : shown.map((m) => (
          <div key={m.id} className="row row-top" style={{ opacity: m.active ? 1 : 0.6 }}>
            <div className="grow">
              <div className="strong">{m.name}{m.title ? ` · ${m.title}` : ''}</div>
              <div className="sub small">{m.email}{m.unit ? ` · ${m.unit}` : ''}{m.company ? ` · ${m.company}` : ''}</div>
              <div className="sub small">{m.email_consent ? 'Email notices OK' : 'Mail notices'}{m.last_login_at ? ` · last in ${ago(m.last_login_at.replace(' ', 'T') + 'Z')}` : ' · never signed in'}</div>
              {canManage && (
                <div className="wrap" style={{ marginTop: 6 }}>
                  {m.role === 'board' && m.active ? <button className="linkbtn small" onClick={() => update(m, { isAdmin: !m.is_admin }, m.is_admin ? 'Admin removed.' : 'Made a board admin.')}>{m.is_admin ? 'Remove admin' : 'Make admin'}</button> : null}
                  <button className="linkbtn small" onClick={() => (m.active ? confirmAsk(`Remove ${m.name}'s access?`) : true) && update(m, { active: !m.active }, m.active ? 'Access removed.' : 'Access restored.')}>{m.active ? 'Remove access' : 'Restore access'}</button>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
              <Badge level={m.active ? ROLE_LEVEL[m.role] : 'mute'}>{ROLE_NAME[m.role]}</Badge>
              {m.is_admin ? <Badge level="info">Admin</Badge> : null}
              {!m.active && <Badge level="bad">Removed</Badge>}
            </div>
          </div>
        ))}
      </div>
    </Page>
  );
}

export function Settings() {
  const h = useHoa(); const base = useBase(); const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/settings`), [base]);
  const [f, setF] = useState(null);
  const [units, setUnits] = useState('');
  const a = useAction();
  if (error) return <Page title="HOA settings" back><ErrorBox error={error} /></Page>;
  if (!data) return <Page title="HOA settings" back><Loading /></Page>;
  const s = f || {
    name: data.name, timezone: data.timezone, threshold: data.invoiceRule.thresholdCents / 100, under: data.invoiceRule.under, over: data.invoiceRule.over,
    guestMaxDays: data.parking.guestMaxDays, residentMonths: data.parking.residentMonths, ownersSeeQuotes: data.projects.ownersSeeQuotes,
    modules: data.modules.filter((m) => m.enabled).map((m) => m.key),
    duesUrl: (data.dues && data.dues.paymentUrl) || '', duesLabel: (data.dues && data.dues.paymentLabel) || 'Pay HOA dues',
    insRequired: !!(data.insurance && data.insurance.ownersRequired), insRequirement: (data.insurance && data.insurance.requirement) || '',
    arcDays: (data.arc && data.arc.reviewDays) || 15, arcConsent: !!(data.arc && data.arc.writtenConsent), leaseConsent: !!(data.leasing && data.leasing.writtenConsent), creatorAccess: data.creatorAccess !== false,
  };
  const set = (k, v) => setF({ ...s, [k]: v });
  const save = (extra = {}) => a.run(async () => {
    await api.post(`/api${base}/settings`, {
      name: s.name, timezone: s.timezone, modules: s.modules,
      invoiceRule: { threshold: s.threshold, under: s.under, over: s.over },
      parking: { guestMaxDays: s.guestMaxDays, residentMonths: s.residentMonths, ...extra.parking },
      projects: { ownersSeeQuotes: s.ownersSeeQuotes },
      dues: { paymentUrl: s.duesUrl.trim(), paymentLabel: s.duesLabel },
      insurance: { ownersRequired: s.insRequired, requirement: s.insRequirement },
      arc: { reviewDays: s.arcDays, writtenConsent: s.arcConsent }, leasing: { writtenConsent: s.leaseConsent }, creatorAccess: s.creatorAccess,
    });
    toast('Settings saved.'); setF(null); await reload(); h.reloadContext();
  });
  return (
    <Page title="HOA settings" back={base}>
      <ErrorBox error={a.error} />
      <div className="card">
        <Field label="HOA name"><input className="in" value={s.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Time zone" hint="Used for meeting times and notice deadlines."><input className="in" value={s.timezone} onChange={(e) => set('timezone', e.target.value)} /></Field>
      </div>
      <Label>Invoice approval rule</Label>
      <div className="card">
        <Field label="Amount that needs more approvals ($)"><input className="in" inputMode="decimal" value={s.threshold} onChange={(e) => set('threshold', e.target.value)} /></Field>
        <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="Directors needed under it"><input className="in" type="number" min="1" max="9" value={s.under} onChange={(e) => set('under', e.target.value)} /></Field>
          <Field label="Directors needed at or above it"><input className="in" type="number" min="1" max="9" value={s.over} onChange={(e) => set('over', e.target.value)} /></Field>
        </div>
      </div>
      <Label>Parking</Label>
      <div className="card">
        <Field label="Longest guest pass (days)"><input className="in" type="number" min="1" max="90" value={s.guestMaxDays} onChange={(e) => set('guestMaxDays', e.target.value)} /></Field>
        <Field label="Private lookup link for security or towing" hint="Anyone with this link can check whether a plate has a pass. They see the pass number, unit and dates, nothing else.">
          <input className="in" readOnly value={data.lookupUrl} onFocus={(e) => e.target.select()} />
        </Field>
        <div className="wrap mt">
          <button className="btn secondary" onClick={() => { navigator.clipboard && navigator.clipboard.writeText(data.lookupUrl); toast('Link copied.'); }}>Copy link</button>
          <button className="btn secondary" onClick={() => confirmAsk('Make a new link? The old one stops working.') && save({ parking: { newLookupLink: true } })}>Make a new link</button>
        </div>
      </div>
      <Label>Projects</Label>
      <div className="card"><label className="check" style={{ marginTop: 0 }}><input type="checkbox" checked={s.ownersSeeQuotes} onChange={(e) => set('ownersSeeQuotes', e.target.checked)} /><span>Owners can see quote amounts and vendors (off: owners see project status and timeline only)</span></label></div>
      <Label>Dues</Label>
      <div className="card">
        <Field label="Where owners pay dues" hint="The HOA's own payment page from its bank or payment service, for example its AssociationPrime (SouthState Bank) payment page. Owners see a Pay button on their home screen. Leave blank to hide it.">
          <input className="in" type="url" inputMode="url" placeholder="https://" value={s.duesUrl} onChange={(e) => set('duesUrl', e.target.value)} />
        </Field>
        <Field label="Button text"><input className="in" value={s.duesLabel} onChange={(e) => set('duesLabel', e.target.value)} /></Field>
      </div>
      <Label>Insurance</Label>
      <div className="card">
        <label className="check" style={{ marginTop: 0 }}><input type="checkbox" checked={s.insRequired} onChange={(e) => set('insRequired', e.target.checked)} /><span>Owners must keep a current home insurance policy on file (they get reminders, and the board sees which homes are missing one)</span></label>
        <Field label="What owners must carry" hint="Shown to owners when they upload. Copy it from your declaration or rules, so it matches your documents.">
          <textarea className="in" value={s.insRequirement} onChange={(e) => set('insRequirement', e.target.value)} placeholder="e.g. A homeowners policy covering the full replacement cost of your townhome, with the HOA listed as additional interest" />
        </Field>
      </div>
      <Label>Architectural requests</Label>
      <div className="card">
        <Field label="Review time (business days)" hint="Owners are told when to expect an answer. Requests past this date show as overdue to the board and manager."><input className="in" type="number" min="1" max="60" value={s.arcDays} onChange={(e) => set('arcDays', e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={s.arcConsent} onChange={(e) => set('arcConsent', e.target.checked)} /><span>Allow directors to decide by unanimous written consent in the app. Leave this off unless your association's attorney has confirmed it fits your governing documents and state law. In Florida, bodies that approve architectural decisions are covered by the meeting rules, and directors may not vote by email.</span></label>
      </div>
      <Label>Lease and sale applications</Label>
      <div className="card">
        <label className="check" style={{ marginTop: 0 }}><input type="checkbox" checked={s.leaseConsent} onChange={(e) => set('leaseConsent', e.target.checked)} /><span>Allow directors to decide lease and sale applications by unanimous written consent in the app. Leave this off unless your association's attorney has confirmed it fits your governing documents and state law. When it is off, the board decides each application at a board meeting and records the vote in the app.</span></label>
      </div>
      <Label>Creator support access</Label>
      <div className="card">
        <label className="check" style={{ marginTop: 0 }}><input type="checkbox" checked={s.creatorAccess} onChange={(e) => set('creatorAccess', e.target.checked)} /><span>Let the app's creator sign in to this HOA to help set it up and fix problems. Turn this off to lock them out. Everything they do is marked in the activity log.</span></label>
      </div>
      <Label>Features</Label>
      <div className="card">
        <p className="sub" style={{ marginTop: 0 }}>Turn features on or off for this HOA. Turning one off hides it; nothing is deleted.</p>
        {data.modules.map((m) => (
          <label key={m.key} className="check"><input type="checkbox" checked={s.modules.includes(m.key)} onChange={(e) => set('modules', e.target.checked ? [...s.modules, m.key] : s.modules.filter((k) => k !== m.key))} /><span>{m.name}</span></label>
        ))}
      </div>
      <button className="btn block mt" disabled={a.busy} onClick={() => save()}>Save settings</button>
      <Label>Email</Label>
      <div className="card">
        {data.email.configured ? (
          <>
            <div className="sub">Notices and invitations are sent from <b>{data.email.from}</b>.</div>
            <button className="btn secondary block mt" disabled={a.busy} onClick={() => a.run(async () => {
              const r = await api.post(`/api${base}/settings/test-email`, {});
              if (r.status === 'sent') toast(`Test email sent to ${r.to}. Check your inbox (and spam).`);
              else throw new Error(`The test email did not send: ${r.error || r.status}`);
            })}>Send me a test email</button>
          </>
        ) : <div className="sub">Email is not set up yet. Invitations show a link to copy, and notices are recorded with letters to mail.</div>}
      </div>
      <Label>Homes</Label>
      <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await api.post(`/api${base}/units`, { labels: units }); toast(`${r.added} home(s) added.`); setUnits(''); }); }}>
        <Field label="Add homes" hint="One unit name or address per line. Existing ones are skipped."><textarea className="in" value={units} onChange={(e) => setUnits(e.target.value)} /></Field>
        <button className="btn secondary block mt" disabled={a.busy || !units.trim()}>Add homes</button>
      </form>
    </Page>
  );
}

export function Account() {
  const h = useHoa(); const { me, refresh } = useAuth(); const nav = useNavigate(); const toast = useToast();
  const u = me.user;
  const [f, setF] = useState({ name: u.name, phone: u.phone || '', emailConsent: u.emailConsent, currentPassword: '', newPassword: '' });
  const a = useAction();
  const save = (e) => { e.preventDefault(); a.run(async () => { await api.post('/api/auth/me', f); toast('Saved.'); setF({ ...f, currentPassword: '', newPassword: '' }); refresh(); }); };
  const signOut = async () => { await api.post('/api/auth/logout'); await refresh(); nav('/login'); };
  return (
    <Page title="Account">
      <div className="card">
        <div className="strong">{u.name}</div>
        <div className="sub">{u.email}</div>
        <div className="sub">{h.me.roleLabel}{h.me.title ? ` · ${h.me.title}` : ''}{h.me.unit ? ` · ${h.me.unit.label}` : ''} at {h.association.name}</div>
      </div>
      {me.associations.length > 1 && (
        <>
          <Label>Switch HOA</Label>
          <div className="stack">{me.associations.map((x) => <Link key={x.id} to={`/a/${x.id}`} className="row" onClick={() => setTimeout(() => window.location.reload(), 50)}><span className="grow">{x.name}</span><Badge level="mute">{x.roleLabel}</Badge></Link>)}</div>
        </>
      )}
      <form className="card mt" onSubmit={save}>
        <Field label="Name"><input className="in" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Mobile phone"><input className="in" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.emailConsent} onChange={(e) => setF({ ...f, emailConsent: e.target.checked })} /><span>Send me official HOA notices by email instead of by mail.</span></label>
        <Label>Change password</Label>
        <Field label="Current password"><input className="in" type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></Field>
        <Field label="New password" hint="At least 10 characters. Leave blank to keep your password."><input className="in" type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} /></Field>
        <ErrorBox error={a.error} />
        <button className="btn block mt" disabled={a.busy}>Save</button>
      </form>
      <button className="btn secondary block mt" onClick={signOut}>Sign out</button>
    </Page>
  );
}

const ACTION_LABELS = {
  'setup': 'Set up the HOA', 'invite.accept': 'Accepted an invitation', 'member.invite': 'Invited someone', 'member.update': 'Changed a member',
  'management.remove': 'Removed management access', 'management.restore': 'Restored management access', 'settings.update': 'Changed settings', 'units.add': 'Added homes',
  'file.upload': 'Uploaded a file', 'file.delete': 'Deleted a file permanently', 'records.year.add': 'Added a year folder', 'records.folder.years': 'Changed year folders', 'records.folder.delete': 'Deleted a folder',
  'thread.archive': 'Archived a thread', 'thread.restore': 'Restored a thread', 'thread.delete': 'Deleted a thread permanently', 'thread.message.remove': 'Removed a message', 'thread.message.restore': 'Restored a message', 'thread.message.delete': 'Deleted a message permanently',
  'creator.access.on': 'Allowed creator support access', 'creator.access.off': 'Turned off creator support access', 'creator.hoa.create': 'Creator set up this HOA',
  'arc.submit': 'Architectural request submitted', 'arc.info_request': 'Asked for more information on an architectural request', 'arc.approve': 'Approved an architectural request', 'arc.deny': 'Denied an architectural request', 'arc.withdraw': 'Architectural request withdrawn', 'file.archive': 'Archived a file', 'file.restore': 'Restored a file', 'export': 'Exported all records',
  'meeting.create': 'Scheduled a meeting', 'meeting.update': 'Edited a meeting', 'meeting.cancelled': 'Cancelled a meeting', 'meeting.held': 'Marked a meeting held',
  'notice.send': 'Sent a notice', 'notice.letter_mailed': 'Marked a letter mailed', 'notice.letters_mailed': 'Marked letters mailed',
  'invoice.upload': 'Sent an invoice or payment for approval', 'invoice.approve': 'Approved an invoice', 'invoice.reject': 'Rejected an invoice', 'invoice.paid': 'Recorded a payment',
  'invoice.posted': 'Entered an item in the books', 'invoice.export': 'Downloaded invoices for the books', 'dues.report': 'Sent a delinquency report', 'dues.action': 'Recorded a step on a past-due account', 'dues.export': 'Downloaded the delinquency list',
  'project.create': 'Created a project', 'project.update': 'Updated a project', 'project.quote.add': 'Added a quote', 'project.quote.withdraw': 'Removed a quote', 'project.select': 'Selected a quote', 'project.stage': 'Moved a project',
  'thread.create': 'Started a thread', 'thread.decision': 'Recorded a decision', 'thread.access': 'Changed thread access', 'thread.archive': 'Archived a thread',
  'parking.request': 'Requested a parking pass', 'parking.issue': 'Issued a parking pass', 'parking.deny': 'Denied a parking pass', 'parking.revoke': 'Revoked a parking pass',
  'records.folder.create': 'Created a folder', 'email.test': 'Sent a test email',
  'records.removal.request': 'Asked to take a document down', 'records.removal.approve': 'Approved taking a document down', 'records.removal.deny': 'Kept a document up', 'records.folder.visibility': 'Changed who sees a folder',
  'calendar.create': 'Added to the calendar', 'calendar.update': 'Changed a calendar item', 'calendar.remove': 'Removed a calendar item', 'calendar.date.cancel': 'Cancelled a calendar date', 'calendar.date.move': 'Moved a calendar date', 'calendar.date.restore': 'Restored a calendar date',
  'website.settings': 'Changed the community website', 'website.photo': 'Changed the website photo', 'website.post.create': 'Posted news', 'website.post.update': 'Edited a news post', 'website.post.remove': 'Took down a news post',
  'member.reinvite': 'Sent an invitation again', 'member.signin_reminder': 'Emailed everyone the sign-in link',
  'requests.submit': 'Sent a resident report', 'requests.comment': 'Added to a resident report', 'requests.status': 'Changed a resident report status', 'requests.withdraw': 'Withdrew a resident report',
  'insurance.policy.add': 'Added an HOA insurance policy', 'insurance.policy.renew': 'Added an HOA policy renewal', 'insurance.policy.update': 'Edited an HOA insurance policy', 'insurance.policy.remove': 'Removed an HOA insurance policy',
  'insurance.owner.upload': 'Uploaded a home insurance policy', 'insurance.owner.reject': 'Asked an owner for a new policy copy', 'insurance.owner.request': 'Asked owners to upload their policies', 'insurance.export': 'Downloaded the owner insurance list',
  'insurance.vendor.add': 'Added a vendor insurance certificate', 'insurance.vendor.remove': 'Removed a vendor insurance certificate',
};

export function Activity() {
  const h = useHoa(); const base = useBase();
  const { data, error } = useLoad(() => api.get(`/api${base}/audit`), [base]);
  return (
    <Page title="Activity log" back={base}>
      <p className="sub" style={{ marginTop: 0 }}>Every change anyone makes, with who and when. This log can't be edited or deleted.</p>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>{data.entries.map((e) => (
              <tr key={e.id}><td className="small">{fmtDateTimeYear(e.created_at, h.association.timezone)}</td><td>{e.user_name || 'System'}</td><td>{e.byCreator && <Badge level="warn">Creator</Badge>} {ACTION_LABELS[e.action] || e.action}{e.details && (e.details.name || e.details.vendor || e.details.topic || e.details.email || e.details.plate) ? <span className="sub"> · {e.details.name || e.details.vendor || e.details.topic || e.details.email || e.details.plate}</span> : null}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
