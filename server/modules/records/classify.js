// Works out where a document belongs from its file name (and the file's date when the name has none).
// Returns { slug, year, path: [folder names], note, sure }. The import screen shows this to the creator to correct before filing.
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const pad = (n) => String(n).padStart(2, '0');
const monthLabel = (m) => `${pad(m)} ${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)}`;

// Vendors: [pattern, folder name]. Order matters.
const VENDORS = [
  [/advantage prop|management agreement|resumption/i, 'Advantage Property Management'],
  [/bartlett/i, 'Bartlett'],
  [/coastal irrigation/i, 'Coastal Irrigation'],
  [/coastal king/i, 'Coastal King Holiday Lighting'],
  [/dakota/i, 'Dakota Landscaping'],
  [/horizon landscape/i, 'Horizon Landscape'],
  [/tree.?experts/i, 'Tree Experts'],
  [/barb'?s.?bookkeeping/i, "Barb's Bookkeeping"],
  [/brandi|cleaning/i, 'Cleaning (Brandi)'],
  [/superior.?pool/i, 'Superior Pool Service'],
  [/abaco/i, 'Abaco Pools'],
  [/tigris/i, 'Tigris'],
  [/rocket pest/i, 'Rocket Pest'],
  [/cornerstone pest/i, 'Cornerstone Pest'],
  [/trugreen/i, 'TruGreen'],
  [/solitude/i, 'Solitude'],
  [/sherriff|sheriff/i, 'Sheriff'],
  [/AME_?.?engineering/i, 'AME Engineering'],
  [/comcast/i, 'Comcast'],
  [/all florida security/i, 'All Florida Security'],
  [/dimartino/i, 'Roy DiMartino Pavers'],
  [/sealcoat/i, 'Sealcoating'],
  [/reserve study/i, 'Reserve study company'],
];
const vendorOf = (n) => { for (const [re, v] of VENDORS) if (re.test(n)) return v; return null; };

const thisYear = new Date().getFullYear();
const plausible = (y) => (y >= 2015 && y <= thisYear + 1 ? y : null);
function dateIn(name0) {
  const name = name0.replace(/\bexp(?:ires?|\.)?\s*[\d.\-\/]+/gi, ' ').replace(/(?<=_)\d{4}(?=_from)/gi, ' ').replace(/Estimate_\d+/i, 'Estimate');
  let m;
  // 06.10.25 / 6-25-2026 / 9-15-2026 (month first)
  if ((m = name.match(/(?<!\d)(\d{1,2})[-.](\d{1,2})[-.](20\d\d)(?!\d)/))) return { month: +m[1], year: plausible(+m[3]) };
  if ((m = name.match(/(?<!\d)(\d{1,2})[-.](\d{1,2})[-.](\d\d)(?!\d)/))) return { month: +m[1], year: plausible(2000 + +m[3]) };
  // 10062026 / 05012026
  if ((m = name.match(/(?<!\d)(\d{2})(\d{2})(20\d\d)(?!\d)/))) return { month: +m[1], year: plausible(+m[3]) };
  // "August 20 2026", "Sept 2026", "july 2026"
  const lower = name.toLowerCase();
  for (let i = 0; i < 12; i++) {
    const re = new RegExp(`\\b(${MONTHS[i]}|${MON3[i]}t?)\\b[^0-9]{0,4}(\\d{1,2})?[^0-9]{0,3}(20\\d\\d)?`);
    const mm = lower.match(re);
    if (mm) { const yy = mm[3] ? +mm[3] : (/\b(20\d\d)\b/.exec(lower) || [])[1]; return { month: i + 1, year: plausible(+yy) }; }
  }
  const y = name.match(/(?<!\d)(20\d\d)(?!\d)/);
  return { month: null, year: y ? plausible(+y[1]) : null };
}

function classify(name, mtime) {
  const base = name.split('/').pop();
  const d = dateIn(base);
  const fileYear = mtime ? new Date(mtime).getFullYear() : new Date().getFullYear();
  const fileMonth = mtime ? new Date(mtime).getMonth() + 1 : null;
  const year = d.year || fileYear;
  const guessedYear = !d.year;
  const out = (slug, path, note = '', sure = true, y = year) => ({ slug, year: y, path, note: [note, guessedYear && !['governing', 'insurance', 'legal', 'rentals'].includes(slug) ? 'Year taken from the file date' : ''].filter(Boolean).join('. '), sure });
  const n = base;

  // Attorney
  if (/legal opinion|\bjacob\b|\bREBE\b/i.test(n)) {
    if (/invoice/i.test(n)) return out('legal', ['Attorney invoices'], '', true);
    return out('legal', [/rental cap/i.test(n) ? 'Rental cap opinion' : 'Opinions'], 'Privileged', true, null);
  }
  // Board-only working files and sensitive notices
  if (/roofing committee/i.test(n)) return out('board', ['Roofing'], 'Working file, not minutes');
  if (/AR aging/i.test(n)) return out('board', ['Owner balances'], 'Lists owner balances');
  if (/chargeback|vandalism/i.test(n)) return out('board', ['Spa and cabana vandalism'], '');
  if (/health.?dept|inspection/i.test(n)) return out('board', ['Pool health inspection'], '');
  // Minutes
  if (/minutes|committee meeting/i.test(n)) {
    const m = d.month || fileMonth;
    return out('meetings', m ? [monthLabel(m)] : [], d.month ? '' : 'Month taken from the file date', !!d.month);
  }
  // Rentals
  if (/security deposit/i.test(n)) return out('rentals', ['Security deposits'], 'Personal information', true);
  if (/lease|renewal exp|- renewal|renewal\.pdf/i.test(n) && !/insurance/i.test(n)) {
    const addr = n.match(/(\d{2,3})\s*(?:SW\s+)?(OTTER RUN|WALKING PATH)/i) || n.match(/\b(\d{3})(OR|WP)\b/i);
    let label = 'Address not clear';
    if (addr) { const st = /^(or|otter)/i.test(addr[2]) ? 'Otter Run' : 'Walking Path'; label = `${addr[1]} ${st}`; }
    else if (/satar/i.test(n)) label = 'Address not clear (Satar)';
    return out('rentals', [label], 'Personal information', !!addr);
  }
  // Insurance
  if (/insur|policy|\bPOL\b|crime|theft|liability/i.test(n) && !/invoice/i.test(n)) {
    const type = /crime/i.test(n) ? 'Crime' : /theft/i.test(n) ? 'Employee Theft' : /liability/i.test(n) ? 'General Liability' : /summary/i.test(n) ? 'Summaries' : 'Other';
    return out('insurance', [type], type === 'Other' ? 'Check which policy this is' : '', type !== 'Other', null);
  }
  // Financials
  if (/reserve study/i.test(n) && !/invoice/i.test(n)) return out('financials', ['Reserve Study'], '');
  if (/management ?report/i.test(n)) return out('financials', ['Management Reports'], '');
  // Playground bids all go together
  if (/playground/i.test(n)) return out('contracts', ['Playground'], 'Playground bid', true);
  const vendor = vendorOf(n);
  const isInvoice = /invoice|\binv\b/i.test(n) || (/^(bartlett|coastal irrigation|rocket pest|solitude|tigris work|trugreen|dakota landscaping railroad|horizon landscape|advantage prop)/i.test(n) && !/contract|agreement/i.test(n));
  const isQuote = /estimate|proposal|bid\b|quote/i.test(n);
  if (/agreement|contract/i.test(n) && !isInvoice) return out('contracts', [vendor || 'Other vendors', 'Contracts'], vendor ? '' : 'Vendor not clear', !!vendor);
  if (isQuote && !isInvoice) return out('contracts', [vendor || 'Other vendors', 'Quotes'], vendor ? '' : 'Vendor not clear', !!vendor);
  if (isInvoice || vendor || /^20\d{12}\.pdf$/.test(n)) return out('invoices', [vendor || 'Other vendors'], vendor ? '' : 'Vendor not clear', !!vendor);
  return { slug: null, year, path: [], note: 'Could not tell. Pick a folder.', sure: false };
}

module.exports = { classify, monthLabel };
