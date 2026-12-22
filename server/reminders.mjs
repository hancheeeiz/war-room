// Reminders the founder just says ("星期五提我交稅"): kept in their own words and told once, when the time comes
// (rounds.mjs). The secretary reads the time out of their words; here it is checked. A time is what the clock on this
// computer shows, as they said it.
import { isNight } from './night.mjs';
import { readShared, updateShared } from './shared.mjs';
import { nextId, now } from './store.mjs';

const FILE = 'brain/reminders.json'; // [{ id, at: "2026-12-25 09:00", words, project, made, done, how }]
const YEARS = 2;
const KEEP_DONE = 50;
const two = (n) => String(n).padStart(2, '0');

function momentOf(at) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d{1,2}):(\d\d)$/.exec(String(at ?? '').trim());
  if (!m) return null;
  const [y, month, day, h, min] = m.slice(1).map(Number);
  const t = new Date(y, month - 1, day, h, min);
  // 31 February is no day. An hour the clock skips in March becomes the next one.
  return h < 24 && min < 60 && t.getMonth() === month - 1 && t.getDate() === day ? t.getTime() : null;
}
// What the secretary read, as a moment: null unless it is a real time that is still to come, within two years.
export function readAt(at, nowMs = Date.now()) {
  const ms = momentOf(at);
  return ms !== null && ms > nowMs && ms <= new Date(nowMs).setFullYear(new Date(nowMs).getFullYear() + YEARS) ? ms : null;
}

// When it is told: at that time, or when the night it falls in is over.
export function tellAt(ms) {
  let t = ms;
  for (let i = 0; i < 24 && isNight(t); i += 1) t = new Date(t).setMinutes(60, 0, 0);
  return t;
}

const DAYS = '日一二三四五六';
export function whenOf(ms, nowMs = Date.now()) {
  const d = new Date(ms);
  return `${d.getFullYear() === new Date(nowMs).getFullYear() ? '' : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日（${DAYS[d.getDay()]}）${two(d.getHours())}:${two(d.getMinutes())}`;
}

// Those still to be told, the first one first, each with its moment in ms.
export const comingReminders = () => readShared(FILE, []).filter((r) => r && !r.done && typeof r.words === 'string')
  .map((r) => ({ ...r, ms: momentOf(r.at) })).filter((r) => r.ms !== null).sort((a, b) => a.ms - b.ms);

export function addReminder({ ms, words, project, nowMs = Date.now() }) {
  const d = new Date(ms);
  const at = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  return updateShared(FILE, [], (list) => {
    const same = list.find((r) => r && !r.done && r.at === at && r.words === words);
    if (same) return same;
    const item = { id: nextId(list.filter(Boolean), 't'), at, words, ...(project && { project }), made: now(new Date(nowMs)) };
    list.push(item);
    const old = new Set(list.filter((r) => r?.done).slice(0, -KEEP_DONE));
    if (old.size) list.splice(0, list.length, ...list.filter((r) => !old.has(r)));
    return item;
  });
}

// how: 'told', or 'dropped' by the founder. Returns the reminder, or null when it was done already.
export function endReminder(id, how) {
  return updateShared(FILE, [], (list) => {
    const r = list.find((x) => x?.id === id && !x.done);
    return r ? Object.assign(r, { done: now(), how }) : null;
  });
}
