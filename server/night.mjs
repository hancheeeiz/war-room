// The founder's night (00:00 to 08:00 unless they set other hours). Chats keep working; nothing makes a sound; what
// got done waits for one message in the morning. Also the list of how each 做到完 goal ended, which that message uses.
import fs from 'node:fs';
import path from 'node:path';
import { userDir } from './store.mjs';

const file = () => path.join(userDir(), 'night.json');
const newsFile = () => path.join(userDir(), 'goal-news.json');
const read = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(tmp, f); };

export function nightHours() {
  const n = read(file(), {});
  const ok = (h) => Number.isInteger(h) && h >= 0 && h <= 23;
  return ok(n.from) && ok(n.to) ? { from: n.from, to: n.to } : { from: 0, to: 8 };
}
// "0-8", "23-7" or "off".
export function setNight(text) {
  const m = String(text).match(/^(\d{1,2})-(\d{1,2})$/);
  const v = text === 'off' ? { from: 0, to: 0 } : m && { from: Number(m[1]), to: Number(m[2]) };
  if (!v || v.from > 23 || v.to > 23) throw new Error('Give two hours from 0 to 23, or off. Example: --night 0-8');
  write(file(), v);
  return v;
}
export function isNight(ms = Date.now()) {
  const { from, to } = nightHours();
  const h = new Date(ms).getHours();
  return from <= to ? h >= from && h < to : h >= from || h < to;
}

// kind: done | waiting | paused
export function addGoalNews(entry) {
  const list = read(newsFile(), []);
  const id = list.reduce((n, x) => Math.max(n, x.id || 0), 0) + 1;
  write(newsFile(), [...list, { id, at: Date.now(), ...entry }].slice(-100));
}
export const goalNews = () => read(newsFile(), []);
