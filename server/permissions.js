// Who can do what. Each module declares its permissions here so access rules live
// in one place. Associations can later override these per role (settings.permissions).

const ROLES = ['owner', 'tenant', 'board', 'manager', 'bookkeeper', 'attorney'];
const ROLE_LABELS = { owner: 'Owner', tenant: 'Tenant', board: 'Board', manager: 'Management', bookkeeper: 'Bookkeeper', attorney: 'Attorney' };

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
  'records.upload': STAFF,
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
  // Resident reports (problems and complaints, with photos)
  'requests.submit': ['owner', 'tenant'],
  'requests.manage': STAFF, // see every report, reply, update the status
  // Projects & quotes
  'projects.view': ['owner', 'tenant', 'board', 'manager'],
  'projects.quotes': STAFF,
  'projects.manage': STAFF,
  'projects.select': ['board'],
};

// Which file/record visibility levels each role may see.
const VISIBILITY = {
  residents: ['owner', 'tenant', 'board', 'manager', 'bookkeeper', 'attorney'], // everyone in the HOA
  owners: ['owner', 'board', 'manager', 'bookkeeper', 'attorney'],
  staff: ['board', 'manager'],
  board: ['board'],
  privileged: ['board', 'attorney'], // attorney-client
};
const VISIBILITY_LABELS = {
  residents: 'Everyone', owners: 'Owners', staff: 'Board + management', board: 'Board only', privileged: 'Board + attorney (privileged)',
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

function canSeeVisibility(role, vis) {
  return (VISIBILITY[vis] || []).includes(role);
}

module.exports = { ROLES, ROLE_LABELS, DEFAULTS, VISIBILITY, VISIBILITY_LABELS, permsFor, canSeeVisibility };
