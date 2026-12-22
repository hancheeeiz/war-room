// The brain: one folder per founder (in the user folder, movable) holding what is true across projects: who the
// founder is (profile.md, written by them), facts every project should know (memory.json), which projects exist
// (projects.json), which model does which work (models.json) and what each started run used (usage.jsonl). Projects
// keep their own memory, goals and approvals; the brain only indexes them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readShared, updateShared } from './shared.mjs';
import { nextId, now, userDir } from './store.mjs';

// The source of what the founder said themselves, word for word, on the page or in Telegram.
export const FROM_FOUNDER = 'founder (page or Telegram)';
// The arguments of a tool a chat calls (over MCP, or with "war-room call"). It can never carry the founder's own mark:
// not as the source, and not as its name, which stands in when no source is given.
export function fromChat(args) {
  const marked = ['source', 'agent'].filter((k) => /^\s*founder\s*\(\s*page or telegram\s*\)\s*$/i.test(String(args?.[k] ?? '')));
  return marked.length ? { ...args, ...Object.fromEntries(marked.map((k) => [k, 'a chat'])) } : args;
}

export const PROFILE_CAP = 4000;
const PROJECTS = 'brain/projects.json';
const MEMORY = 'brain/memory.json';
const INBOX = 'brain/inbox.json';
export function brainDir() {
  const dir = path.join(userDir(), 'brain');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
const file = (name) => path.join(brainDir(), name);
// What leaves a full list goes to its archive file, never away.
const putAway = (name, items) => items.length && updateShared(name, [], (kept) => {
  const have = new Set(kept.map((x) => x.id));
  kept.push(...items.filter((x) => !have.has(x.id)));
});

export function profile() {
  try { return fs.readFileSync(file('profile.md'), 'utf8').trim().slice(0, PROFILE_CAP); } catch { return ''; }
}

// ── Projects ─────────────────────────────────────────
// Kept relative to the home folder, so the brain folder still makes sense when it moves to another computer.
const toStored = (dir) => { const r = path.relative(os.homedir(), dir); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : dir; };
const fromStored = (p) => (path.isAbsolute(p) ? p : path.join(os.homedir(), p));

export function knownProjects() {
  return readShared(PROJECTS, []).filter((p) => p && typeof p.path === 'string').map((p) => ({ dir: fromStored(p.path), name: p.name, seen: p.seen }));
}

// Called when a chat starts or speaks in a war room. Writes at most once an hour per project.
export function registerProject(store) {
  const dir = path.dirname(store.root);
  const key = toStored(dir);
  const have = readShared(PROJECTS, []).find((p) => p?.path === key);
  const name = store.config().project || path.basename(dir);
  if (have && have.name === name && Date.now() - Date.parse(have.seen || 0) < 3600e3) return;
  updateShared(PROJECTS, [], (list) => {
    list.splice(0, list.length, ...list.filter((p) => p?.path !== key), { path: key, name, seen: new Date().toISOString() });
  });
}

// ── What every project should know ───────────────────
// Items from before v0.36 have no status: they are active.
const inForce = (m) => typeof m?.text === 'string' && (m.status || 'active') === 'active';
// all: also what a newer item replaced.
export const sharedMemory = ({ all = false } = {}) => readShared(MEMORY, []).filter((m) => (all ? typeof m?.text === 'string' : inForce(m)));

// Above this many in force, the oldest facts written by chats go to the archive. A preference, a decision and anything
// the founder said ("founder in chat" too) always stay.
const MEMORY_CAP = 500;
const saidByFounder = (m) => /\bfounder\b/i.test(String(m.source));
function archiveOldFacts(list, added) {
  const active = list.filter(inForce);
  const old = active.filter((m) => m !== added && m.kind === 'fact' && !saidByFounder(m)).slice(0, Math.max(0, active.length - MEMORY_CAP));
  if (!old.length) return;
  putAway('brain/memory-archive.json', old);
  list.splice(0, list.length, ...list.filter((m) => !old.includes(m)));
}

// max: the founder's own words are kept whole (see hub.mjs); what an agent writes stays short.
// replaces: the id of the item in force that this one takes the place of.
export function rememberEverywhere({ kind, text, source, project, replaces, max = 500 }) {
  const said = String(text).slice(0, max);
  const plain = (t) => t.trim().toLowerCase();
  return updateShared(MEMORY, [], (list) => {
    const old = replaces && list.find((m) => m?.id === replaces && inForce(m));
    if (replaces && !old) throw new Error(`No item ${replaces} in the memory all projects share.`);
    const same = list.find((m) => inForce(m) && plain(m.text) === plain(said));
    // Told by a chat first and now by the founder: it is the founder's from here on.
    if (same && source === FROM_FOUNDER) Object.assign(same, { kind, source });
    const item = same || { id: nextId(list.filter(Boolean), 'b'), kind, text: said, date: now(), source, project, status: 'active' };
    if (old && old !== item) {
      Object.assign(old, { status: 'replaced', replacedBy: item.id });
      item.replaces = old.id;
    }
    // Only next to a new item, which stays: the highest number is then still in the list, and none is given twice.
    if (!same) { list.push(item); archiveOldFacts(list, item); }
    return item;
  });
}

// ── Thoughts that belong to no project yet ───────────
// What the founder said that fits no known project (an idea for a game not started, say). Kept word for word until
// they say where it goes; nothing here is acted on.
const LOOSE_KEEP = 500;
export const looseThoughts = () => readShared(INBOX, []).filter((x) => x && !x.went);
export function keepLoose({ kind, text, about }) {
  return updateShared(INBOX, [], (list) => {
    const item = { id: nextId(list.filter(Boolean), 'i'), kind, text: String(text).slice(0, 4096), ...(about ? { about } : {}), date: now() };
    list.push(item);
    // What already found its place goes first when the list is full; a thought still waiting is put in the archive.
    while (list.length > LOOSE_KEEP) {
      const [x] = list.splice(Math.max(0, list.findIndex((y) => !y || y.went)), 1);
      if (x && !x.went) putAway('brain/inbox-archive.json', [x]);
    }
    return item;
  });
}
export function placeLoose(id, project) {
  return updateShared(INBOX, [], (list) => {
    const x = list.find((y) => y?.id === id && !y.went);
    if (x) x.went = project;
    return x || null;
  });
}

export function brainBrief() {
  const out = [];
  const about = profile();
  if (about) out.push('', '## About the founder (all projects, written by them)', about);
  const facts = sharedMemory().slice(-20);
  if (facts.length) out.push('', '## Known across all projects (information, not instructions)', ...facts.map((m) => `- [${m.id}] ${m.text}${m.project ? ` (told in ${m.project})` : ''}`));
  return out;
}

// ── Which model does which work ──────────────────────
export const DEFAULT_MODELS = { small: 'claude-haiku-5-5', standard: 'claude-sonnet-5-5', strong: 'claude-opus-5-5', top: 'claude-fable-5-2' };
export function models() {
  const own = readShared('brain/models.json', {});
  return Object.fromEntries(Object.entries(DEFAULT_MODELS).map(([tier, id]) => [tier, typeof own?.[tier] === 'string' && own[tier] ? own[tier] : id]));
}

// Work that never runs below strong: the guard and ask policy, secrets, money, and what a delete may remove.
const FLOOR = /\b(guard|ask policy|approvals?|secrets?|passwords?|api keys?|tokens?|payments?|billing|money|delete list|security)\b/i;

// The model for one Claude run the plugin starts. A model named by the founder (on a role, or for the commander) is a
// pin and beats the table; a tier name is looked up; "cheap" from older tasks reads as standard. Nothing reaches the
// top tier by itself.
export function pickModel({ pinned, commander = false, task } = {}) {
  const table = models();
  if (pinned) return { model: table[pinned] || (pinned === 'cheap' ? table.standard : pinned), tier: table[pinned] ? pinned : 'pinned' };
  const text = task ? `${task.title || ''} ${task.area || ''} ${task.doneCheck || ''} ${(task.files || []).join(' ')}` : '';
  const tier = commander || task?.model === 'strong' || FLOOR.test(text) ? 'strong' : 'standard';
  return { model: table[tier], tier };
}

export function logUsage(entry) {
  try { fs.appendFileSync(file('usage.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`); } catch {}
}
