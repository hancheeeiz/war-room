// The one thread with War Room: what the founder said (on the page or in Telegram), who it was handed to, and what
// came back. It is kept in the founder's own folder. A reply is the line a commander writes when it closes the message.
import fs from 'node:fs';
import path from 'node:path';
import { userDir } from './store.mjs';

const KEEP = 200;
const file = () => path.join(userDir(), 'brain', 'thread.json');

export function readThread() {
  try { const t = JSON.parse(fs.readFileSync(file(), 'utf8')); return Array.isArray(t) ? t : []; } catch { return []; }
}
function save(list) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list.slice(-KEEP)), { mode: 0o600 });
  fs.renameSync(tmp, file());
}

export function addToThread(...entries) {
  const list = readThread();
  let id = list.reduce((n, e) => Math.max(n, e.id || 0), 0);
  const added = entries.map((e) => ({ id: (id += 1), at: Date.now(), ...e }));
  save([...list, ...added]);
  return added;
}

// The founder's words were handed to a commander (or to several): remember each message and the folder it is in, so
// every reply finds its way back.
export function linkMessage(entryId, link) {
  const list = readThread();
  const e = list.find((x) => x.id === entryId);
  if (e && link?.msgId) { e.links = [...(e.links || []), link]; save(list); }
}
// The project a message turned out to be about, so the next one without a name follows it.
export function aboutProject(entryId, project) {
  const list = readThread();
  const e = list.find((x) => x.id === entryId);
  if (e && e.project !== project) { e.project = project; save(list); }
}
// The project of the last thing the founder said (before entry `before`, when given).
export const lastProject = (before = Infinity) => readThread().filter((e) => e.kind === 'say' && e.id < before).pop()?.project;
// Entries written before a message could go to several projects hold one link in the entry itself.
const linksOf = (e) => e.links || (e.msgId ? [e] : []);

// Which project some words are for: a word of its name at the start picks it, otherwise where the last words went.
// named: they said which project. "Name: words" is certain (sure); a name that is only the first word may be the start of a longer, mixed message.
export function pickProject(list, text, last) {
  const named = (word) => list.filter((p) => p.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).concat(p.name.toLowerCase()).includes(word.trim().toLowerCase()));
  const colon = text.match(/^([^:：]{1,40})[:：]\s*([\s\S]+)$/);
  if (colon && named(colon[1]).length === 1) return { project: named(colon[1])[0], words: colon[2], sure: true, named: true };
  const first = text.match(/^(\S+)\s+[\s\S]+$/);
  if (first && named(first[1]).length === 1) return { project: named(first[1])[0], words: text, named: true };
  return { project: list.find((p) => p.name === last) || list[0], words: text };
}

// Take in the replies that have arrived since last time. lookup(dir, msgId) gives the stored message.
export function collectReplies(lookup, clean = (t) => t) {
  const list = readThread();
  const found = [];
  let changed = false;
  for (const e of list) {
    if (e.kind !== 'say') continue;
    for (const l of linksOf(e)) {
      if (l.answered) continue;
      let m;
      try { m = lookup(l.dir, l.msgId); } catch { continue; }
      if (!m || m.open) continue;
      l.answered = true;
      changed = true;
      const text = m.reply && clean(String(m.reply).slice(0, 1500));
      // One reply that closed several messages is shown once.
      if (text && !found.some((f) => f.text === text && f.project === l.project)) found.push({ from: 'it', kind: 'reply', project: l.project, text });
    }
  }
  if (changed) { save(list); if (found.length) addToThread(...found); }
  return readThread();
}
