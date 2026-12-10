// Date math for the calendar. Dates are 'YYYY-MM-DD' strings, handled in UTC so a day is always a day.
const DAY = 86400000;
const parse = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fmt = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (s, n) => fmt(parse(s) + n * DAY);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(parse(s)) && fmt(parse(s)) === s;
const weekday = (s) => new Date(parse(s)).getUTCDay();
const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const REPEATS = {
  none: 'Does not repeat',
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month on the same date',
  monthly_nth: 'Every month on the same weekday (e.g. first Monday)',
};
const NTH = ['first', 'second', 'third', 'fourth', 'last'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Which "nth weekday" a date is (0 = first ... 3 = fourth, 4 = last when it is the last one in its month).
function nthOf(s) {
  const d = new Date(parse(s));
  const n = Math.floor((d.getUTCDate() - 1) / 7);
  const nextWeek = new Date(parse(s) + 7 * DAY);
  return nextWeek.getUTCMonth() !== d.getUTCMonth() && n >= 3 ? 4 : n;
}
function nthWeekdayOfMonth(y, m, wd, n) {
  if (n === 4) { // last
    const last = Date.UTC(y, m + 1, 0);
    const back = (new Date(last).getUTCDay() - wd + 7) % 7;
    return fmt(last - back * DAY);
  }
  const first = Date.UTC(y, m, 1);
  const fwd = (wd - new Date(first).getUTCDay() + 7) % 7;
  const t = first + (fwd + 7 * n) * DAY;
  return new Date(t).getUTCMonth() === m ? fmt(t) : null;
}

function describeRepeat(e) {
  if (!e.repeat_rule || e.repeat_rule === 'none') return null;
  const until = e.repeat_until ? ` until ${e.repeat_until}` : '';
  const s = String(e.starts_on).slice(0, 10);
  if (e.repeat_rule === 'weekly') return `Every ${DAYS[weekday(s)]}${until}`;
  if (e.repeat_rule === 'biweekly') return `Every other ${DAYS[weekday(s)]}${until}`;
  if (e.repeat_rule === 'monthly') return `Every month on day ${Number(s.slice(8))}${until}`;
  if (e.repeat_rule === 'monthly_nth') return `The ${NTH[nthOf(s)]} ${DAYS[weekday(s)]} of every month${until}`;
  return null;
}

// Start dates of an item from `from` to `to` (inclusive), before exceptions. Caps at 400 dates.
function startDates(e, from, to) {
  const s = String(e.starts_on).slice(0, 10);
  const end = e.repeat_until ? String(e.repeat_until).slice(0, 10) : to;
  const limit = end < to ? end : to;
  const len = e.ends_on ? Math.max(0, Math.round((parse(String(e.ends_on).slice(0, 10)) - parse(s)) / DAY)) : 0;
  const out = [];
  const keep = (d) => { if (d >= s && d <= limit && addDays(d, len) >= from) out.push(d); };
  const rule = e.repeat_rule || 'none';
  if (rule === 'none') { keep(s); return out; }
  if (rule === 'weekly' || rule === 'biweekly') {
    const step = rule === 'weekly' ? 7 : 14;
    let d = s;
    if (from > s) { const k = Math.floor((parse(from) - parse(s)) / DAY / step); d = addDays(s, Math.max(0, k - 1) * step); }
    for (let i = 0; d <= limit && i < 400; i++, d = addDays(d, step)) keep(d);
    return out;
  }
  const startMonth = new Date(parse(s));
  let y = startMonth.getUTCFullYear(); let m = startMonth.getUTCMonth();
  const fromD = new Date(parse(from > s ? from : s));
  const skip = (fromD.getUTCFullYear() - y) * 12 + (fromD.getUTCMonth() - m) - 1;
  if (skip > 0) { m += skip; y += Math.floor(m / 12); m %= 12; }
  const day = Number(s.slice(8)); const wd = weekday(s); const n = nthOf(s);
  for (let i = 0; i < 400; i++) {
    let d;
    if (rule === 'monthly') {
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      d = fmt(Date.UTC(y, m, Math.min(day, last)));
    } else d = nthWeekdayOfMonth(y, m, wd, n);
    if (d && d > limit) break;
    if (d) keep(d);
    m += 1; if (m > 11) { m = 0; y += 1; }
  }
  return out;
}

// Occurrences of an item from `from` to `to`, with cancelled and moved dates applied.
function occurrences(e, exceptions, from, to) {
  const len = e.ends_on ? Math.max(0, Math.round((parse(String(e.ends_on).slice(0, 10)) - parse(String(e.starts_on).slice(0, 10))) / DAY)) : 0;
  const ex = new Map((exceptions || []).map((x) => [String(x.on_date).slice(0, 10), x]));
  const out = [];
  for (const d of startDates(e, addDays(from, -len - 60), to)) {
    const x = ex.get(d);
    let date = d; let status = 'scheduled'; let note = null;
    if (x && x.action === 'cancel') { status = 'cancelled'; note = x.note; }
    if (x && x.action === 'move' && x.new_date) { date = String(x.new_date).slice(0, 10); status = 'moved'; note = x.note; }
    const endDate = len ? addDays(date, len) : null;
    if ((endDate || date) < from || date > to) continue;
    out.push({ eventId: e.id, originalDate: d, date, endDate, status, note });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

module.exports = { parse, fmt, addDays, isDate, today, weekday, REPEATS, DAYS, describeRepeat, occurrences, startDates };
