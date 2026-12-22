// The brain: one folder per founder (in the user folder, movable) holding what is true across projects: who the
// founder is (profile.md, written by them), facts every project should know (memory.json), which projects exist
// (projects.json), which model does which work (models.json) and what each started run used (usage.jsonl). Projects
// keep their own memory, goals and approvals; the brain only indexes them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { now, userDir } from './store.mjs';

export const PROFILE_CAP = 4000;
const MEMORY_CAP = 200;
export function brainDir() {
  const dir = path.join(userDir(), 'brain');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
const file = (name) => path.join(brainDir(), name);
const readJson = (name, dflt) => { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return dflt; } };
const writeJson = (name, value) => {
  const tmp = `${file(name)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file(name));
};

export function profile() {
  try { return fs.readFileSync(file('profile.md'), 'utf8').trim().slice(0, PROFILE_CAP); } catch { return ''; }
}

// ── Projects ─────────────────────────────────────────
// Kept relative to the home folder, so the brain folder still makes sense when it moves to another computer.
const toStored = (dir) => { const r = path.relative(os.homedir(), dir); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : dir; };
const fromStored = (p) => (path.isAbsolute(p) ? p : path.join(os.homedir(), p));

export function knownProjects() {
  const list = readJson('projects.json', []);
  return (Array.isArray(list) ? list : []).filter((p) => p && typeof p.path === 'string').map((p) => ({ dir: fromStored(p.path), name: p.name, seen: p.seen }));
}

// Called when a chat starts or speaks in a war room. Writes at most once an hour per project.
export function registerProject(store) {
  const dir = path.dirname(store.root);
  const list = readJson('projects.json', []);
  const key = toStored(dir);
  const have = list.find((p) => p.path === key);
  const name = store.config().project || path.basename(dir);
  if (have && have.name === name && Date.now() - Date.parse(have.seen || 0) < 3600e3) return;
  const entry = { path: key, name, seen: new Date().toISOString() };
  writeJson('projects.json', [...list.filter((p) => p.path !== key), entry]);
}

// ── What every project should know ───────────────────
export function sharedMemory() {
  const list = readJson('memory.json', []);
  return Array.isArray(list) ? list : [];
}

// max: the founder's own words are kept whole (see hub.mjs); what an agent writes stays short.
export function rememberEverywhere({ kind, text, source, project, max = 500 }) {
  const list = sharedMemory();
  const same = list.find((m) => m.text.trim().toLowerCase() === String(text).trim().toLowerCase());
  if (same) return same;
  const id = `b${list.reduce((n, m) => Math.max(n, Number(String(m.id).slice(1)) || 0), 0) + 1}`;
  const item = { id, kind, text: String(text).slice(0, max), date: now(), source, project };
  writeJson('memory.json', [...list, item].slice(-MEMORY_CAP));
  return item;
}

// ── Thoughts that belong to no project yet ───────────
// What the founder said that fits no known project (an idea for a game not started, say). Kept word for word until
// they say where it goes; nothing here is acted on.
const LOOSE_KEEP = 500;
export function looseThoughts() {
  const list = readJson('inbox.json', []);
  return (Array.isArray(list) ? list : []).filter((x) => x && !x.went);
}
export function keepLoose({ kind, text, about }) {
  const list = readJson('inbox.json', []);
  const id = `i${list.reduce((n, x) => Math.max(n, Number(String(x.id).slice(1)) || 0), 0) + 1}`;
  const item = { id, kind, text: String(text).slice(0, 4096), ...(about ? { about } : {}), date: now() };
  // What already found its place goes first when the list is full.
  let next = [...list, item];
  while (next.length > LOOSE_KEEP) { const i = next.findIndex((x) => x.went); next = next.filter((_, n) => n !== Math.max(0, i)); }
  writeJson('inbox.json', next);
  return item;
}
export function placeLoose(id, project) {
  const list = readJson('inbox.json', []);
  const x = list.find((y) => y.id === id && !y.went);
  if (!x) return null;
  x.went = project;
  writeJson('inbox.json', list);
  return x;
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
  const own = readJson('models.json', {});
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
