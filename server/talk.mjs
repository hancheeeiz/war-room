// The one thread with War Room: what the founder said (on the page or in Telegram), who it was handed to, and what
// came back. It is kept in the founder's own folder. A reply is the line a commander writes when it closes the message.
import { readShared, updateShared } from './shared.mjs';

const THREAD = 'brain/thread.json';
const KEEP = 200;
const KEEP_NEWS = 60;

export const readThread = () => readShared(THREAD, []);

// The newest are kept. What War Room says by itself (kind 'news') is counted apart, so it never pushes out the
// founder's words.
function trim(list) {
  const news = list.filter((e) => e.kind === 'news');
  const talk = list.filter((e) => e.kind !== 'news');
  const old = new Set([...news.slice(0, -KEEP_NEWS), ...talk.slice(0, -KEEP)]);
  if (old.size) list.splice(0, list.length, ...list.filter((e) => !old.has(e)));
}
function add(list, entries) {
  let id = list.reduce((n, e) => Math.max(n, e.id || 0), 0);
  const added = entries.map((e) => ({ id: (id += 1), at: Date.now(), ...e }));
  list.push(...added);
  trim(list);
  return added;
}

export const addToThread = (...entries) => updateShared(THREAD, [], (list) => add(list, entries));

// The founder's words were handed to a commander (or to several): remember each message and the folder it is in, so
// every reply finds its way back.
export function linkMessage(entryId, link) {
  if (!link?.msgId) return;
  updateShared(THREAD, [], (list) => {
    const e = list.find((x) => x.id === entryId);
    if (e) e.links = [...(e.links || []), link];
  });
}
// The project a message turned out to be about, so the next one without a name follows it.
export function aboutProject(entryId, project) {
  updateShared(THREAD, [], (list) => {
    const e = list.find((x) => x.id === entryId);
    if (e) e.project = project;
  });
}
// The secretary is done with it, well or not (thinking: the process it was asked in). False when it was already.
export const thoughtOver = (entryId) => updateShared(THREAD, [], (list) => {
  const e = list.find((x) => x.id === entryId && x.thinking);
  if (e) delete e.thinking;
  return !!e;
});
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

// Closed without a word: they hear that much. Not when they stopped it themselves.
const closedOnly = (m, e) => (m.closedBy === 'founder' ? '' : `處理咗：「${String(m.words || e.text).replace(/\s+/g, ' ').trim().slice(0, 60)}」（冇留低說明）`);

// Take in the replies that have arrived since last time. lookup(dir, msgId) gives the stored message.
export function collectReplies(lookup, clean = (t) => t) {
  const list = readThread();
  const arrived = [];
  for (const e of list) {
    if (e.kind !== 'say') continue;
    for (const { dir, msgId, answered } of linksOf(e)) {
      if (answered) continue;
      let m;
      try { m = lookup(dir, msgId); } catch { continue; }
      if (m && !m.open) arrived.push({ entry: e.id, dir, msgId, text: m.reply ? clean(String(m.reply).slice(0, 1500)) : closedOnly(m, e) });
    }
  }
  if (!arrived.length) return list;
  try {
    return updateShared(THREAD, [], (now) => {
      const found = [];
      for (const { entry, dir, msgId, text } of arrived) {
        const e = now.find((x) => x.id === entry);
        const l = e && linksOf(e).find((x) => x.dir === dir && x.msgId === msgId);
        // Another process may have taken it in since the look above.
        if (!l || l.answered) continue;
        l.answered = true;
        // One reply that closed several messages is shown once.
        if (text && !found.some((f) => f.text === text && f.project === l.project)) found.push({ from: 'it', kind: 'reply', project: l.project, text });
      }
      add(now, found);
      return now;
    });
  } catch (e) { console.error(e.message); return list; } // taken in at the next look
}
