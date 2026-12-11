// Turns an app address into the page name Google Analytics is allowed to see.
// Only the kind of page goes to Google: never an HOA, invoice, unit, file or thread number, a sign-in token,
// a search, or anything typed on the page. Legal is never counted. Pages outside an HOA (sign-in,
// invitations, reset links) are not counted either. Returns null when a page must not be counted.
const SECTIONS = {
  '': 'Home', meetings: 'Meetings', invoices: 'Invoices', dues: 'Dues', insurance: 'Insurance', projects: 'Projects',
  threads: 'Threads', todos: 'To-do', parking: 'Parking', leasing: 'Leasing', arc: 'Exterior changes', requests: 'Reports',
  calendar: 'Calendar', website: 'Community website', quickbooks: 'QuickBooks', records: 'Records', members: 'Members',
  settings: 'Settings', account: 'Account', activity: 'Activity', invitations: 'Invitations',
};
// Fixed words in addresses. Anything else in a page address is a number or name and is replaced.
const WORDS = new Set(['new', 'announce', 'notices', 'policy', 'vendor', 'home', 'account', 'edit', 'import']);

export function analyticsPage(pathname) {
  const segs = String(pathname || '').split(/[?#]/)[0].split('/').filter(Boolean);
  if (segs[0] !== 'a' || !segs[1]) return null;
  const section = segs[2] || '';
  if (section === 'legal' || !(section in SECTIONS)) return null;
  const rest = segs.slice(3).map((s) => (WORDS.has(s) ? s : ':id'));
  return { path: ['', 'a', ':hoa', section, ...rest].filter((s, i) => i === 0 || s).join('/') || '/', title: SECTIONS[section] };
}
