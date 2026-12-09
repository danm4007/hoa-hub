import React from 'react';
import { Link } from 'react-router-dom';
import { api, Page, Badge, Icon, Label, Loading, ErrorBox, useLoad, useHoa, useBase, useAuth } from '../ui';
import { ago } from '../api';

export default function Home() {
  const h = useHoa();
  const base = useBase();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/home`), [base]);
  const me = h.me;
  const auth = useAuth();
  const greeting = me.unit ? me.unit.label : me.title || me.roleLabel;
  const adminTiles = [];
  if (me.perms['members.view']) adminTiles.push({ to: `${base}/members`, icon: 'members', name: 'People & access', hint: 'Invite, remove, roles' });
  if (me.perms['members.manage']) adminTiles.push({ to: `${base}/invitations`, icon: 'bell', name: 'Invitations & sign-in link', hint: 'Resend invites, email the app address' });
  if (me.perms['settings.manage']) adminTiles.push({ to: `${base}/settings`, icon: 'settings', name: 'HOA settings', hint: 'Rules, features, homes' });
  if (me.perms['audit.view']) adminTiles.push({ to: `${base}/activity`, icon: 'activity', name: 'Activity log', hint: 'Every change, time-stamped' });
  if (auth && auth.me && auth.me.user && auth.me.user.isCreator) adminTiles.push({ to: '/creator', icon: 'creator', name: 'Creator console', hint: 'All HOAs, set up a new one' });
  const markRead = async () => { await api.post(`/api${base}/notifications/read`, {}); reload(); };
  const fixLink = (l) => (l && l.startsWith('/') ? base + l : l);

  return (
    <Page title={h.association.name}>
      <div style={{ fontSize: 20, fontWeight: 700 }}>Hi {me.name.split(' ')[0]}</div>
      <div className="sub">{me.roleLabel}{greeting && greeting !== me.roleLabel ? ` · ${greeting}` : ''}</div>
      {h.association.duesPayment && (
        <a className="btn block mt" href={h.association.duesPayment.url} target="_blank" rel="noopener noreferrer">{h.association.duesPayment.label}</a>
      )}
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : null}
      {data && data.alerts.length > 0 && (
        <>
          <Label>Needs attention</Label>
          <div className="stack">
            {data.alerts.map((a, i) => (
              <Link key={i} to={fixLink(a.link)} className="row"><Badge level={a.level}>{a.tag}</Badge><span className="grow" style={{ fontSize: 14, lineHeight: 1.35 }}>{a.text}</span></Link>
            ))}
          </div>
        </>
      )}
      {data && data.notifications.length > 0 && (
        <>
          <div className="between"><Label>Updates</Label><button className="linkbtn small" onClick={markRead}>Mark all read</button></div>
          <div className="stack">
            {data.notifications.slice(0, 8).map((n) => (
              <Link key={n.id} to={fixLink(n.link) || base} className="row row-top">
                <Icon name="bell" size={18} color="#0F766E" />
                <span className="grow"><span style={{ fontSize: 14 }}>{n.title}</span><span className="sub small" style={{ display: 'block' }}>{ago(n.created_at)}</span></span>
              </Link>
            ))}
          </div>
        </>
      )}
      <Label>Tools</Label>
      <div className="grid2">
        {h.modules.map((m) => (
          <Link key={m.key} to={`${base}/${m.key}`} className="tile"><Icon name={m.key} color="#0F766E" /><span className="t">{m.nameFor}</span><span className="sub small">{m.hint}</span></Link>
        ))}
        {adminTiles.map((t) => (
          <Link key={t.to} to={t.to} className="tile"><Icon name={t.icon} color="#0F766E" /><span className="t">{t.name}</span><span className="sub small">{t.hint}</span></Link>
        ))}
      </div>
    </Page>
  );
}
