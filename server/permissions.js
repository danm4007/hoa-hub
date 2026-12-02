// Who can do what. Each module declares its permissions here so access rules live
// in one place. Associations can later override these per role (settings.permissions).

const ROLES = ['owner', 'tenant', 'board', 'manager', 'attorney'];
const ROLE_LABELS = { owner: 'Owner', tenant: 'Tenant', board: 'Board', manager: 'Management', attorney: 'Attorney' };

const ALL = ROLES;
const STAFF = ['board', 'manager'];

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
  // Meetings & notices
  'meetings.view': ['owner', 'tenant', 'board', 'manager'],
  'meetings.manage': STAFF,
  // Topic threads
  'threads.view': ['board', 'manager', 'attorney'],
  'threads.create': ['board'],
  'threads.decide': ['board'],
  // Invoices
  'invoices.view': STAFF,
  'invoices.upload': STAFF,
  'invoices.approve': ['board'],
  'invoices.pay': STAFF,
  // Parking
  'parking.request': ['owner', 'tenant'],
  'parking.manage': STAFF,
  // Projects & quotes
  'projects.view': ['owner', 'tenant', 'board', 'manager'],
  'projects.quotes': STAFF,
  'projects.manage': STAFF,
  'projects.select': ['board'],
};

// Which file/record visibility levels each role may see.
const VISIBILITY = {
  residents: ['owner', 'tenant', 'board', 'manager', 'attorney'], // everyone in the HOA
  owners: ['owner', 'board', 'manager', 'attorney'],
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
