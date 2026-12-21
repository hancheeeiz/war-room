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

// The founder's words were handed to a commander: remember which message, so its reply finds its way back.
export function linkMessage(entryId, msgId) {
  const list = readThread();
  const e = list.find((x) => x.id === entryId);
  if (e && msgId) { e.msgId = msgId; save(list); }
}

// Which project some words are for: a word of its name at the start picks it, otherwise where the last words went.
export function pickProject(list, text, last) {
  const named = (word) => list.filter((p) => p.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).concat(p.name.toLowerCase()).includes(word.trim().toLowerCase()));
  for (const m of [text.match(/^([^:：]{1,40})[:：]\s*([\s\S]+)$/), text.match(/^(\S+)\s+([\s\S]+)$/)]) {
    if (m && named(m[1]).length === 1) return { project: named(m[1])[0], words: m[2] };
  }
  return { project: list.find((p) => p.name === last) || list[0], words: text };
}

// Take in the replies that have arrived since last time. lookup(dir, msgId) gives the stored message.
export function collectReplies(lookup, clean = (t) => t) {
  const list = readThread();
  const found = [];
  let changed = false;
  for (const e of list) {
    if (e.kind !== 'say' || e.answered || !e.msgId) continue;
    let m;
    try { m = lookup(e.dir, e.msgId); } catch { continue; }
    if (!m || m.open) continue;
    e.answered = true;
    changed = true;
    const text = m.reply && clean(String(m.reply).slice(0, 1500));
    // One reply that closed several messages is shown once.
    if (text && !found.some((f) => f.text === text && f.project === e.project)) found.push({ from: 'it', kind: 'reply', project: e.project, text });
  }
  if (changed) { save(list); if (found.length) addToThread(...found); }
  return readThread();
}
