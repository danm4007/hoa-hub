// Who can do what. Each module declares its permissions here so access rules live
// in one place. Associations can later override these per role (settings.permissions).

const ROLES = ['owner', 'tenant', 'board', 'manager', 'bookkeeper', 'attorney', 'webmaster'];
const ROLE_LABELS = { owner: 'Owner', tenant: 'Tenant', board: 'Board', manager: 'Management', bookkeeper: 'Bookkeeper', attorney: 'Attorney', webmaster: 'Webmaster' };

const ALL = ROLES;
const STAFF = ['board', 'manager'];
// Money people: the board, management and the HOA's bookkeeper or accountant.
const FIN = ['board', 'manager', 'bookkeeper'];

const DEFAULTS = {
  // Core
  'members.view': ['board'],
  'members.manage': ['board:admin'],
  'settings.manage': ['board:admin'],
  'audit.view': ['board'],
  // Records vault
  'records.view': ALL,
  'records.upload': [...STAFF, 'webmaster'], // the webmaster only into public and owner folders
  'records.request_removal': ['webmaster'], // ask the board to take a document down; a board admin approves
  'records.archive': ['board'],
  'records.export': ['board:admin'],
  'records.manage': ['board:admin'], // add year folders, organize a folder by year
  // Meetings & notices
  'meetings.view': ['owner', 'tenant', 'board', 'manager'],
  'meetings.manage': STAFF,
  // Topic threads
  'threads.view': ['board', 'manager', 'attorney'],
  'threads.create': ['board'],
  'threads.decide': ['board'],
  'threads.archive': ['board:admin'], // archive or restore a thread, remove or restore any message
  // To-do list (action items for the board and the property manager)
  'todos.view': STAFF,
  'todos.manage': ['board'],
  'todos.done': STAFF,
  // Invoices
  'invoices.view': FIN,
  'invoices.upload': FIN, // send an invoice or payment request to the board
  'invoices.approve': ['board'],
  'invoices.pay': FIN,
  'invoices.export': FIN,
  'invoices.post': ['bookkeeper', 'manager'], // mark entered in the accounting books
  // QuickBooks Online: connect or disconnect the HOA's QuickBooks company (Intuit also requires a QuickBooks admin).
  'quickbooks.connect': ['board:admin', 'bookkeeper'],
  // Legal has no permission entries on purpose: only directors and the attorney get in, and that rule is fixed
  // in server/modules/legal so a custom permission setting can never open it to anyone else.
  // Dues & delinquencies
  'dues.view': ['board', 'manager', 'bookkeeper', 'attorney'],
  'dues.report': FIN, // upload the delinquency report
  'dues.note': ['board', 'manager', 'bookkeeper', 'attorney'], // log a reminder, call, payment
  'dues.decide': ['board'], // payment plans, attorney referral, holds
  // Insurance
  'insurance.view': ['owner', 'board', 'manager', 'bookkeeper', 'attorney'], // the HOA's own policies
  'insurance.manage': STAFF, // add and renew HOA policies and vendor certificates
  'insurance.owners': STAFF, // see every home's policy (owners never see each other's)
  'insurance.vendors': FIN, // vendor certificates of insurance
  'insurance.upload_own': ['owner'], // upload the policy for their own home
  // Parking
  'parking.request': ['owner', 'tenant'],
  'parking.manage': STAFF,
  // Architectural requests (applications to change the outside of a home)
  'arc.submit': ['owner'],
  'arc.view_all': STAFF,
  'arc.review': STAFF, // comment, ask for more information, recommend
  'arc.decide': ['board'], // approve or deny
  // Lease and sale applications (new leases, renewals, home sales) sent to the board for approval
  'leasing.view': STAFF,
  'leasing.submit': STAFF, // enter an application with its papers or phone photos
  'leasing.decide': ['board'], // record the board's decision, or vote where written consent is on
  // Resident reports (problems and complaints, with photos)
  'requests.submit': ['owner', 'tenant'],
  'requests.manage': STAFF, // see every report, reply, update the status
  // Calendar (landscaping, sealcoating, pool, meetings and other schedules)
  'calendar.view': ['owner', 'tenant', 'board', 'manager', 'webmaster'],
  'calendar.manage': [...STAFF, 'webmaster'],
  // Community website (public pages and news posts)
  'website.manage': [...STAFF, 'webmaster'],
  // Projects & quotes
  'projects.view': ['owner', 'tenant', 'board', 'manager'],
  'projects.quotes': STAFF,
  'projects.manage': STAFF,
  'projects.select': ['board'],
};

// Which file/record visibility levels each role may see.
const VISIBILITY = {
  public: ['owner', 'tenant', 'board', 'manager', 'bookkeeper', 'attorney', 'webmaster'], // also on the community website
  residents: ['owner', 'tenant', 'board', 'manager', 'bookkeeper', 'attorney', 'webmaster'], // everyone in the HOA
  owners: ['owner', 'board', 'manager', 'bookkeeper', 'attorney', 'webmaster'],
  staff: ['board', 'manager'],
  board: ['board'],
  privileged: ['board', 'attorney'], // attorney-client
};
const VISIBILITY_LABELS = {
  public: 'Public (also on the community website)',
  residents: 'Everyone in the HOA', owners: 'Owners', staff: 'Board + management', board: 'Board only', privileged: 'Board + attorney access',
};

function permsFor(membership, overrides) {
  const table = { ...DEFAULTS, ...(overrides || {}) };
  const out = {};
  for (const [perm, who] of Object.entries(table)) {
    out[perm] = who.some((w) => {
      const [role, flag] = w.split(':');
      return role === membership.role && (!flag || (flag === 'admin' && membership.is_admin));
    });
  }
  return out;
}

// Folders the webmaster may upload into: never staff, board or attorney folders.
const WEBMASTER_FOLDERS = ['public', 'residents', 'owners'];

function canSeeVisibility(role, vis) {
  return (VISIBILITY[vis] || []).includes(role);
}

module.exports = { ROLES, ROLE_LABELS, DEFAULTS, VISIBILITY, VISIBILITY_LABELS, WEBMASTER_FOLDERS, permsFor, canSeeVisibility };
