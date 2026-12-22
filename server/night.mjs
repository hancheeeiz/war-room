// The founder's night (00:00 to 08:00 unless they set other hours). Chats keep working; nothing makes a sound; what
// got done waits for one message in the morning. Also the list of how each 做到完 goal ended, which that message uses.
import fs from 'node:fs';
import path from 'node:path';
import { readShared, updateShared } from './shared.mjs';
import { userDir } from './store.mjs';
import { SECRET } from './tools.mjs';

const NEWS = 'goal-news.json';
const file = () => path.join(userDir(), 'night.json');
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

// ── What War Room says by itself ─────────────────────
// One list, read by Telegram and by the Talk thread. kind: done | waiting | paused (how a 做到完 ended), line (words that
// are sent as they are), or silent (it stopped, but there is nothing to tell: the founder has the answer already, or it
// waits for another chat).
const SAID_FOR = 14 * 86400e3;

// Returns false when an entry with this key was added within 14 days: then nothing is added.
export function addGoalNews(entry) {
  return updateShared(NEWS, [], (list) => {
    const recent = (x) => x.key && Date.now() - (x.at || 0) < SAID_FOR;
    if (entry.key && list.some((x) => recent(x) && x.key === entry.key)) return false;
    const id = list.reduce((n, x) => Math.max(n, x.id || 0), 0) + 1;
    list.push({ id, at: Date.now(), ...entry });
    // The newest 100, and those whose key must still be known.
    list.splice(0, list.length, ...list.filter((x, i) => i >= list.length - 100 || recent(x)).slice(-500));
    return true;
  });
}
export const goalNews = () => readShared(NEWS, []);

// The way to tell the founder something. needs: it waits on them, so it is sent at night too (without a sound) and is
// not held back by the hourly limit. key: the same thing is not told twice within 14 days. chat: the one that stopped
// because of it, so Telegram does not say that once more by itself; with dir (its folder) an answer goes to that chat.
export function tell(text, { project = '', needs = false, key, chat, dir, at = Date.now() } = {}) {
  const safe = SECRET.test(text) ? `${project ? `【${project}】` : ''}有樣嘢要話你知，但入面有似密碼嘅嘢，冇寫出嚟。喺電腦睇。` : String(text);
  return addGoalNews({ kind: 'line', text: safe, project, needs, ...(key && { key }), ...(chat && { chat }), ...(dir && { dir }), at });
}

export function newsText(x) {
  if (x.kind === 'line') return x.text;
  const [head, what] = { done: ['🎉', '做完咗'], waiting: ['🙋', '要你決定'], paused: ['⏸', '做咗好多轉都未完，停低咗。想佢再做，覆「繼續」（手機頁：去「今日」）'] }[x.kind] || ['•', ''];
  return `${head} 【${x.project}】${x.title} ${what}${x.goal ? `\n目標：${x.goal}` : ''}${x.words ? `\n${x.words}` : ''}`;
}
