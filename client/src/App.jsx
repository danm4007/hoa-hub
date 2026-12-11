import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useParams } from 'react-router-dom';
import { api, HoaCtx, Icon, Loading, ErrorBox, AuthCtx, useAuth } from './ui';
import { Login, Setup, AcceptInvite, ResetPassword, PublicLookup, SignInLink } from './pages/Auth';
import Home from './pages/Home';
import { MeetingsList, MeetingNew, MeetingDetail, NoticeProof, Announcement } from './pages/Meetings';
import { InvoicesList, InvoiceNew, InvoiceDetail } from './pages/Invoices';
import { DuesHome, DuesNew, DuesAccount } from './pages/Dues';
import { InsuranceHome, InsuranceHomeDetail, PolicyForm, VendorForm } from './pages/Insurance';
import { ProjectsList, ProjectNew, ProjectDetail } from './pages/Projects';
import { ThreadsList, ThreadNew, ThreadDetail } from './pages/Threads';
import Parking from './pages/Parking';
import Todos from './pages/Todos';
import { ArcList, ArcNew, ArcDetail } from './pages/Arc';
import { LeasingList, LeasingNew, LeasingDetail } from './pages/Leasing';
import { RequestsList, RequestNew, RequestDetail } from './pages/Requests';
import Creator from './pages/Creator';
import Invitations from './pages/Invitations';
import { CalendarHome, CalendarItem, CalendarEdit } from './pages/Calendar';
import Website from './pages/Website';
import ImportFiles from './pages/ImportFiles';
import { RecordsHome, RecordsFolder } from './pages/Records';
import { Members, Settings, Account, Activity } from './pages/Admin';
import { LegalHome, LegalMatter, LegalLog, LegalSecurity } from './pages/Legal';
import { QuickBooks } from './pages/QuickBooks';
import { useAnalytics } from './analytics';

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = loading, null = signed out
  const refresh = useCallback(async () => {
    try { setMe(await api.get('/api/auth/me')); } catch { setMe(null); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useAnalytics(me && me.analyticsId);
  useEffect(() => {
    const out = () => setMe(null);
    window.addEventListener('hoahub:signedout', out);
    return () => window.removeEventListener('hoahub:signedout', out);
  }, []);

  if (me === undefined) return <Loading />;
  return (
    <AuthCtx.Provider value={{ me, refresh }}>
      <Routes>
        <Route path="/login" element={me ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/setup" element={<Setup />} />
        <Route path="/invite/:token" element={<AcceptInvite />} />
        <Route path="/reset/:token" element={<ResetPassword />} />
        <Route path="/signin/:token" element={<SignInLink />} />
        <Route path="/lookup/:token" element={<PublicLookup />} />
        <Route path="/creator" element={me ? <Creator /> : <Navigate to="/login" replace />} />
        <Route path="/a/:aid/*" element={me ? <HoaShell /> : <Navigate to="/login" replace />} />
        <Route path="*" element={<Landing />} />
      </Routes>
    </AuthCtx.Provider>
  );
}

function Landing() {
  const { me } = useAuth();
  const [setupNeeded, setSetupNeeded] = useState(null);
  useEffect(() => { if (!me) api.get('/api/auth/setup').then((r) => setSetupNeeded(r.needed)).catch(() => setSetupNeeded(false)); }, [me]);
  if (me) {
    const last = Number(localStorage.getItem('hoahub.lastAssoc'));
    const pick = me.associations.find((a) => a.id === last) || me.associations[0];
    if (pick) return <Navigate to={`/a/${pick.id}`} replace />;
    return (
      <div className="center-page">
        <h1>No HOA yet</h1>
        <p className="sub">Your account isn't linked to an HOA. Ask your board for an invitation link.</p>
        <button className="btn secondary" onClick={() => api.post('/api/auth/logout').then(() => window.location.assign('/login'))}>Sign out</button>
      </div>
    );
  }
  if (setupNeeded === null) return <Loading />;
  return <Navigate to={setupNeeded ? '/setup' : '/login'} replace />;
}

function navFor(ctx) {
  const has = (k) => ctx.modules.some((m) => m.key === k);
  const base = `/a/${ctx.association.id}`;
  const items = [{ to: base, label: 'Home', icon: 'home', end: true }];
  const role = ctx.me.role;
  if (['owner', 'tenant'].includes(role)) {
    // Meetings and parking are tiles on Home; the bar keeps the everyday ones.
    if (has('calendar')) items.push({ to: `${base}/calendar`, label: 'Calendar', icon: 'calendar' });
    else if (has('meetings')) items.push({ to: `${base}/meetings`, label: 'Meetings', icon: 'meetings' });
    if (has('arc')) items.push({ to: `${base}/arc`, label: 'Exterior', icon: 'arc' });
    if (has('requests')) items.push({ to: `${base}/requests`, label: 'Report', icon: 'requests' });
    else if (has('parking')) items.push({ to: `${base}/parking`, label: 'Parking', icon: 'parking' });
  } else if (role === 'webmaster') {
    if (has('calendar')) items.push({ to: `${base}/calendar`, label: 'Calendar', icon: 'calendar' });
    if (has('website')) items.push({ to: `${base}/website`, label: 'Website', icon: 'website' });
  } else if (role === 'bookkeeper') {
    if (has('invoices')) items.push({ to: `${base}/invoices`, label: 'Invoices', icon: 'invoices' });
    if (has('dues')) items.push({ to: `${base}/dues`, label: 'Dues', icon: 'dues' });
  } else {
    if (has('threads')) items.push({ to: `${base}/threads`, label: 'Threads', icon: 'threads' });
    if (has('todos') && ctx.me.perms['todos.view']) items.push({ to: `${base}/todos`, label: 'To-do', icon: 'records' });
    if (has('invoices')) items.push({ to: `${base}/invoices`, label: 'Invoices', icon: 'invoices' });
    if (has('arc') && ctx.me.perms['arc.view_all']) items.push({ to: `${base}/arc`, label: 'Exterior', icon: 'arc' });
    if (has('legal') && role === 'attorney') items.push({ to: `${base}/legal`, label: 'Legal', icon: 'legal' });
  }
  if (has('records')) items.push({ to: `${base}/records`, label: ['owner', 'tenant'].includes(role) ? 'Documents' : 'Records', icon: 'records' });
  items.push({ to: `${base}/account`, label: 'Account', icon: 'user' });
  return items;
}

function HoaShell() {
  const { aid } = useParams();
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try { const c = await api.get(`/api/a/${aid}/context`); setCtx(c); setError(null); localStorage.setItem('hoahub.lastAssoc', aid); }
    catch (e) { setError(e); }
  }, [aid]);
  useEffect(() => { load(); }, [load]);

  if (error) return <div className="center-page"><ErrorBox error={error} /><p><a href="/">Go to your HOA</a></p></div>;
  if (!ctx) return <Loading />;
  const has = (k) => ctx.modules.some((m) => m.key === k);
  return (
    <HoaCtx.Provider value={{ ...ctx, reloadContext: load }}>
      <div className="app">
        <Routes>
          <Route index element={<Home />} />
          {has('meetings') && <>
            <Route path="meetings" element={<MeetingsList />} />
            <Route path="meetings/new" element={<MeetingNew />} />
            <Route path="meetings/announce" element={<Announcement />} />
            <Route path="meetings/:id" element={<MeetingDetail />} />
            <Route path="meetings/notices/:nid" element={<NoticeProof />} />
          </>}
          {has('invoices') && <>
            <Route path="invoices" element={<InvoicesList />} />
            <Route path="invoices/new" element={<InvoiceNew />} />
            <Route path="invoices/:id" element={<InvoiceDetail />} />
          </>}
          {has('dues') && <>
            <Route path="dues" element={<DuesHome />} />
            <Route path="dues/new" element={<DuesNew />} />
            <Route path="dues/account/:unit" element={<DuesAccount />} />
          </>}
          {has('insurance') && <>
            <Route path="insurance" element={<InsuranceHome />} />
            <Route path="insurance/policy" element={<PolicyForm />} />
            <Route path="insurance/vendor" element={<VendorForm />} />
            <Route path="insurance/home/:unitId" element={<InsuranceHomeDetail />} />
          </>}
          {has('projects') && <>
            <Route path="projects" element={<ProjectsList />} />
            <Route path="projects/new" element={<ProjectNew />} />
            <Route path="projects/:id" element={<ProjectDetail />} />
          </>}
          {has('threads') && <>
            <Route path="threads" element={<ThreadsList />} />
            <Route path="threads/new" element={<ThreadNew />} />
            <Route path="threads/:id" element={<ThreadDetail />} />
          </>}
          {has('todos') && <Route path="todos" element={<Todos />} />}
          {has('parking') && <Route path="parking" element={<Parking />} />}
          {has('leasing') && <>
            <Route path="leasing" element={<LeasingList />} />
            <Route path="leasing/new" element={<LeasingNew />} />
            <Route path="leasing/:id" element={<LeasingDetail />} />
          </>}
          {has('arc') && <>
            <Route path="arc" element={<ArcList />} />
            <Route path="arc/new" element={<ArcNew />} />
            <Route path="arc/:id" element={<ArcDetail />} />
          </>}
          {has('requests') && <>
            <Route path="requests" element={<RequestsList />} />
            <Route path="requests/new" element={<RequestNew />} />
            <Route path="requests/:id" element={<RequestDetail />} />
          </>}
          {has('calendar') && <>
            <Route path="calendar" element={<CalendarHome />} />
            <Route path="calendar/new" element={<CalendarEdit />} />
            <Route path="calendar/:id" element={<CalendarItem />} />
            <Route path="calendar/:id/edit" element={<CalendarEdit />} />
          </>}
          {has('website') && <Route path="website" element={<Website />} />}
          {has('quickbooks') && <Route path="quickbooks" element={<QuickBooks />} />}
          {has('legal') && <>
            <Route path="legal" element={<LegalHome />} />
            <Route path="legal/log" element={<LegalLog />} />
            <Route path="legal/security" element={<LegalSecurity />} />
            <Route path="legal/:id" element={<LegalMatter />} />
          </>}
          {has('records') && <>
            <Route path="records" element={<RecordsHome />} />
            <Route path="records/import" element={<ImportFiles />} />
            <Route path="records/:fid" element={<RecordsFolder />} />
          </>}
          <Route path="members" element={<Members />} />
          <Route path="invitations" element={<Invitations />} />
          <Route path="settings" element={<Settings />} />
          <Route path="activity" element={<Activity />} />
          <Route path="account" element={<Account />} />
          <Route path="*" element={<Navigate to={`/a/${aid}`} replace />} />
        </Routes>
        <nav className="bottomnav noprint" aria-label="Main">
          <div className="bottomnav-in">
            {navFor(ctx).map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav ${isActive ? 'on' : ''}`}>
                <Icon name={n.icon} />{n.label}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </HoaCtx.Provider>
  );
}
