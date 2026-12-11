import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, Page, Badge, Label, Loading, ErrorBox, useLoad, useAction, useHoa, useBase, useToast, confirmAsk } from '../ui';
import { fmtDateTimeYear } from '../api';

export function QuickBooks() {
  const base = useBase(); const h = useHoa(); const tz = h.association.timezone; const toast = useToast();
  const [sp] = useSearchParams();
  const { data, error, reload } = useLoad(() => api.get(`/api${base}/quickbooks`), [base]);
  const a = useAction();
  const c = data && data.connection;
  return (
    <Page title="QuickBooks Online" back>
      {sp.get('connected') && <div className="note">QuickBooks is connected. New unpaid bills will show up under Invoices.</div>}
      {sp.get('error') && <div className="err">{sp.get('error')}</div>}
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <>
          <div className="card mt">
            <div className="strong">How it works</div>
            <ol className="sub" style={{ paddingLeft: 18, lineHeight: 1.5 }}>
              <li>The bookkeeper enters bills in QuickBooks as usual, with the vendor's invoice attached.</li>
              <li>Every 15 minutes, new bills come in here as invoices for the board to approve, with their attached files. Files added to a bill later come in too.</li>
              <li>When the board approves or rejects one, the decision is written on the bill's private note in QuickBooks.</li>
              <li>When the bill is paid in QuickBooks, it is marked paid here. A bill paid before the board approved it, or after it was rejected, is flagged.</li>
              <li>If the amount changes in QuickBooks, the invoice shows the new amount and keeps the approved one. An unpaid bill goes back to the board for approval.</li>
            </ol>
            <div className="sub small">Bills entered after QuickBooks was first connected are brought in, including any entered while it was disconnected. The app never pays anything.</div>
          </div>
          <Label>Connection</Label>
          <div className="card">
            {!data.configured ? (
              <div className="sub">QuickBooks isn't set up on the server yet. Whoever runs the app adds QBO_CLIENT_ID, QBO_CLIENT_SECRET and QBO_ENVIRONMENT in the hosting settings, with {data.redirectUri} as the redirect URI in the Intuit developer app.</div>
            ) : !data.encryptionReady ? (
              <div className="sub">QuickBooks needs ENCRYPTION_KEY in the hosting settings, a random value of at least 32 characters, so the connection is stored encrypted. If it is already there, it is too short.</div>
            ) : c ? (
              <>
                <div className="wrap"><b>{c.company || 'QuickBooks company'}</b>{c.sandbox && <Badge level="warn">Sandbox (test)</Badge>}{c.lastError ? <Badge level="bad">Needs attention</Badge> : <Badge level="ok">Connected</Badge>}</div>
                <div className="sub small mt">Connected {fmtDateTimeYear(c.connectedAt, tz)}{c.lastSyncAt ? ` · last checked ${fmtDateTimeYear(c.lastSyncAt, tz)}` : ''}</div>
                {c.lastError && <div className="err">{c.lastError}</div>}
                <div className="sub mt">{data.imported} bill{data.imported === 1 ? '' : 's'} brought in so far, {data.waiting} waiting for approval.{data.notesFailed ? ` ${data.notesFailed} decision${data.notesFailed === 1 ? '' : 's'} could not be written to QuickBooks yet; the app keeps trying.` : ''}{data.notesFull ? ` ${data.notesFull} decision${data.notesFull === 1 ? ' was' : 's were'} not written because the bill's note in QuickBooks is full.` : ''}{data.flagged ? ` ${data.flagged} bill${data.flagged === 1 ? ' is' : 's are'} flagged for the board to look at.` : ''}</div>
                <ErrorBox error={a.error} />
                <div className="wrap mt">
                  {data.canSync && <button className="btn" disabled={a.busy} onClick={() => a.run(async () => { const r = await api.post(`/api${base}/quickbooks/sync`); toast(`Checked QuickBooks: ${r.imported || 0} new bill${r.imported === 1 ? '' : 's'}, ${r.paid || 0} marked paid.${r.more ? ' More bills are still coming in.' : ''}`); reload(); })}>Check QuickBooks now</button>}
                  <Link className="btn secondary" to={`${base}/invoices`}>Invoices</Link>
                  {data.canConnect && <button className="btn secondary" disabled={a.busy} onClick={() => confirmAsk('Disconnect QuickBooks? Invoices already brought in stay here.') && a.run(async () => { await api.post(`/api${base}/quickbooks/disconnect`); toast('QuickBooks disconnected.'); reload(); })}>Disconnect</button>}
                </div>
              </>
            ) : data.canConnect ? (
              <>
                <div className="sub">Not connected. You'll sign in to Intuit and choose the company. Intuit only lets a QuickBooks admin approve the connection.{data.environment === 'sandbox' ? ' This server is set to the sandbox (test) company.' : ''}</div>
                <a className="btn block mt" href={`/api${base}/quickbooks/connect`}>Connect to QuickBooks</a>
              </>
            ) : (
              <div className="sub">Not connected. The bookkeeper or a board admin can connect it.</div>
            )}
          </div>
        </>
      )}
    </Page>
  );
}
