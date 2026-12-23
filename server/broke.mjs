// A turn that broke off half-way: a usage limit, or another error. Claude Code then runs no Stop hook but StopFailure,
// with the error as the chat shows it ("You've hit your weekly limit · resets Dec 24, 3pm (Europe/London)").
// On the chat's record: broke { at, kind: 'limit' | 'other', resetAt (ms, null when it cannot be read), told } until it
// works again; breaks { n: times it was called back, told } until a turn ends as it should or the founder writes in it.
const MIN = 60e3;
const DAY = 86400e3;

const LIMIT = /\b(?:hit|reached) your\b[^\n]*\blimit\b|\busage limit\b|\bout of (?:extra )?usage\b|\bshared budget\b/i;
const RESETS = /\bresets?\s+(?:at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])m\b(?:\s*\(([^)]+)\))?/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export const isLimit = (text) => LIMIT.test(String(text || ''));

// What a clock in that time zone shows at a moment, and back: the moment it shows this. Both as if it were UTC.
function clockAt(ms, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
function momentOf(clock, timeZone) {
  const near = clock - (clockAt(clock, timeZone) - clock);
  return clock - (clockAt(near, timeZone) - near); // once more, for a night on which the clocks change
}

// at: when it was said. A reset within 24 hours is given without its day.
export function resetTime(text, at) {
  const m = String(text || '').match(RESETS);
  if (!m) return null;
  const [, name, day, year, hour, min = 0, half, zone] = m;
  const month = name ? MONTHS.indexOf(name.toLowerCase()) : 0;
  if (month < 0) return null;
  try {
    const today = new Date(clockAt(at, zone));
    const on = (y, mo, d) => momentOf(Date.UTC(y, mo, d, (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0), Number(min)), zone);
    const thisYear = today.getUTCFullYear();
    if (!name) {
      const t = on(thisYear, today.getUTCMonth(), today.getUTCDate());
      // A few minutes ago: the limit was still in force just after its reset.
      return t < at - 10 * MIN ? on(thisYear, today.getUTCMonth(), today.getUTCDate() + 1) : t;
    }
    const t = on(Number(year) || thisYear, month, Number(day));
    return !year && t < at - 30 * DAY ? on(thisYear + 1, month, Number(day)) : t;
  } catch { return null; } // a time zone this computer does not know
}

// What the StopFailure hook says about it.
export function readBreak(input = {}, at = Date.now()) {
  const text = [input.last_assistant_message, input.error_details].filter((t) => typeof t === 'string').join('\n');
  const limit = isLimit(text);
  return { at, kind: limit ? 'limit' : 'other', resetAt: limit ? resetTime(text, at) : null };
}

// Nothing it does now can work.
export const atLimit = (chat, nowMs = Date.now()) => chat?.broke?.kind === 'limit' && chat.broke.resetAt > nowMs;

// When a chat that broke off may be tried again, or null: not after five times, nor when the limit lasts over a day.
const WAITS = [30, 60, 120];
const MOST = 5;
export function againAt({ broke, breaks } = {}) {
  const n = breaks?.n || 0;
  if (!broke || n >= MOST) return null;
  const { at, resetAt } = broke;
  if (resetAt && resetAt > at) return resetAt - at > DAY ? null : resetAt + 2 * MIN;
  return at + WAITS[Math.min(n, WAITS.length - 1)] * MIN;
}

// "今日 15:00", for the founder, on this computer's clock.
export function whenText(ms, nowMs = Date.now()) {
  const d = new Date(ms);
  const tomorrow = new Date(nowMs);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = d.toDateString() === new Date(nowMs).toDateString() ? '今日' : d.toDateString() === tomorrow.toDateString() ? '聽日' : `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
