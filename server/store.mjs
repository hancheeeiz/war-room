// War room store: plain JSON files in <project>/.warroom/, safe for several agents at once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keepCopy, load, tellDamaged } from './shared.mjs';

const FILES = { memory: [], features: [], 'memory-archive': [], goals: [], tasks: [], messages: [], approvals: [], runs: [], debates: [], team: [], shelf: [], addons: [], ideas: [], duty: {}, progress: {}, skills: [], chats: {} };

export const MEMORY_KINDS = ['rule', 'never', 'decision', 'pref', 'fact', 'reference', 'problem', 'idea', 'todo', 'question'];

// Look upward for .warroom, but never above the home folder: a planted /tmp or /Users/.warroom must not be picked up.
export function findRoot(start = process.env.WAR_ROOM_DIR || process.env.CLAUDE_PROJECT_DIR || process.cwd()) {
  let dir = path.resolve(start);
  const home = os.homedir();
  for (;;) {
    if (fs.existsSync(path.join(dir, '.warroom'))) return linkedRoot(path.join(dir, '.warroom'));
    const up = path.dirname(dir);
    if (up === dir || dir === home) return path.join(path.resolve(start), '.warroom');
    dir = up;
  }
}

// Another folder of the same project (a website, a bot) points at the main war room with .warroom/link.json, so its
// chats show on the same page. Only a real war room (one with config.json) inside the home folder is followed.
function linkedRoot(root) {
  if (fs.existsSync(path.join(root, 'config.json'))) return root;
  try {
    const target = path.resolve(JSON.parse(fs.readFileSync(path.join(root, 'link.json'), 'utf8')).root);
    const home = os.homedir();
    if (path.basename(target) === '.warroom' && fs.existsSync(path.join(target, 'config.json')) && (target.startsWith(`${home}${path.sep}`) || !root.startsWith(`${home}${path.sep}`))) return target;
  } catch {}
  return root;
}

// Per-user secrets live outside every project, so a cloned or downloaded project can never carry them.
export function userDir() {
  const dir = process.env.WAR_ROOM_HOME || path.join(os.homedir(), '.config', 'war-room');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function secretKey() {
  const f = path.join(userDir(), 'secret');
  if (!fs.existsSync(f)) {
    try { fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return fs.readFileSync(f, 'utf8').trim();
}

// Founder-only facts (approvals, confirmed rules) carry a signature made with the per-user key.
// Files copied from elsewhere, or edited by hand, fail the check.
export function sign(payload) {
  return crypto.createHmac('sha256', secretKey()).update(payload).digest('hex');
}

// Is this the key of the page's link? Anybody on the same Wi-Fi may ask, with anything in it. The hashes are always as long
// as each other, whatever was sent.
export function sameKey(got, key) {
  const hash = (t) => crypto.createHash('sha256').update(t).digest();
  return typeof got === 'string' && crypto.timingSafeEqual(hash(got), hash(key));
}
// The address asked for, or null when it is none.
export const addressOf = (req) => { try { return new URL(req.url, 'http://x'); } catch { return null; } };

export function verify(payload, sig) {
  if (typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(payload)));
}

// Settings that run commands or open the phone page come from the user's own config, never from a project.
export function userConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(userDir(), 'config.json'), 'utf8')); } catch { return {}; }
}

export class Store {
  constructor(root) {
    // Found from the folder (no root given): look again later if there was no war room yet.
    this.found = root === undefined;
    this.root = root ?? findRoot();
  }

  exists() {
    // A folder linked after this process started (a chat that joined its opener's war room): follow the link now.
    if (!fs.existsSync(path.join(this.root, 'config.json'))) this.root = this.found ? findRoot() : linkedRoot(this.root);
    return fs.existsSync(path.join(this.root, 'config.json'));
  }

  init({ project = path.basename(path.dirname(this.root)), commander = 'commander' } = {}) {
    fs.mkdirSync(this.root, { recursive: true });
    for (const [name, empty] of Object.entries(FILES)) {
      const f = path.join(this.root, `${name}.json`);
      if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify(empty, null, 2));
    }
    const cfg = path.join(this.root, 'config.json');
    // With the phone page or Telegram on, what a new project asks goes there too, as in the projects that were there then.
    const onPhone = userConfig().phoneHub === true ? { approveIn: 'page' } : {};
    if (!fs.existsSync(cfg)) fs.writeFileSync(cfg, JSON.stringify({ project, commander, staleHours: 2, dailyEventBudget: 300, remoteApprovals: true, ...onPhone, created: now() }, null, 2));
    const gi = path.join(this.root, '.gitignore');
    if (!fs.existsSync(gi)) fs.writeFileSync(gi, '# Project memory can hold private notes; commit it only on purpose.\n*\n');
    return this.config();
  }

  config() {
    return readJson(path.join(this.root, 'config.json'), {});
  }

  // A file that was cut off (a crash, a full disk) is read from its daily copy, and put aside at the next change.
  look(name) {
    const was = load(path.join(this.root, `${name}.json`), FILES[name] ?? []);
    if (!was.damaged) return was;
    // What happened after the copy is not known any more: no yes comes back to life out of it, no order is handed over a
    // second time (the founder reads that instead, as its reply), and no 做到完 that has ended goes on again.
    if (name === 'approvals') for (const a of was.data) if (a?.status === 'approved' && a.type !== 'rule') Object.assign(a, { status: 'expired', expired: now(), note: 'the file was damaged' });
    if (name === 'messages') for (const m of was.data) if (m?.from === 'founder' && m.open && !m.deliveredTo?.length) Object.assign(m, { open: false, closedBy: 'war-room', closed: now(), reply: `訊息檔案壞過，唔知呢句做咗未：「${String(m.words || m.text).replace(/\s+/g, ' ').slice(0, 60)}」。未做就再講一次。` });
    if (name === 'chats') for (const c of Object.values(was.data)) for (const k of ['goal', 'carry', 'broke']) delete c?.[k];
    return was;
  }

  read(name) {
    try { return this.look(name).data; } catch { return structuredClone(FILES[name]); }
  }

  // Read-modify-write under a lock so two agents never overwrite each other.
  update(name, fn) {
    let damaged;
    let copyMs;
    const out = this.locked(() => {
      const file = path.join(this.root, `${name}.json`);
      const was = this.look(name);
      const result = fn(was.data);
      copyMs = keepCopy(file, was);
      writeJson(file, was.data);
      damaged = was.damaged;
      return result;
    });
    if (damaged) tellDamaged(name, copyMs, { name: this.config().project || path.basename(path.dirname(this.root)), root: this.root });
    return out;
  }

  log(event) {
    fs.mkdirSync(this.root, { recursive: true });
    fs.appendFileSync(path.join(this.root, 'log.jsonl'), `${JSON.stringify({ at: now(), ...event })}\n`);
  }

  readLog(limit = 10) {
    const f = path.join(this.root, 'log.jsonl');
    if (!fs.existsSync(f)) return [];
    const lines = fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean);
    // One line half-written by two processes at once must not stop everything that reads the log.
    return lines.slice(-limit).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  }

  locked(fn) {
    fs.mkdirSync(this.root, { recursive: true });
    return withLock(path.join(this.root, 'lock'), fn);
  }
}

// Runs fn while holding this lock file, one process at a time. fn must not ask for the same lock again.
export function withLock(lock, fn) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // A lock older than 10 s belongs to a crashed process.
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.rmSync(lock, { force: true }); } catch {}
      if (Date.now() > deadline) throw new Error('war room is busy (lock held); try again');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { force: true }); }
}

export function now(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function nextId(list, prefix) {
  const n = list.reduce((m, x) => Math.max(m, Number(String(x.id).slice(prefix.length)) || 0), 0);
  return `${prefix}${n + 1}`;
}

const STOP = new Set('the a an and or of to in on for with is are be it this that at by from as not no do does we you i they my our your will can should must was were has have had but if then so all any each every new use only'.split(' '));

export function words(text) {
  return [...new Set(String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])].filter((w) => w.length > 2 && !STOP.has(w));
}

export function overlap(a, b) {
  const wb = new Set(words(b));
  return words(a).filter((w) => wb.has(w)).length;
}

// How much a text has to do with a search, for looking things up only. Chinese has no spaces, so there the pairs of
// neighbouring characters are compared.
const SAYS_LITTLE = new Set(['唔好', '可以', '因為', '所以', '我哋', '佢哋', '呢個', '嗰個', '一個', '如果', '而家', '唔係', '就係', '即係', '同埋', '已經']);
export const pairs = (t) => new Set((String(t).match(/\p{Script=Han}{2,}/gu) || []).flatMap((run) => Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))).filter((x) => !SAYS_LITTLE.has(x)));
export function likeness(a, b) {
  const pb = pairs(b);
  return overlap(a, b) + [...pairs(a)].filter((x) => pb.has(x)).length;
}

// Two memory items are about the same thing only when they share several real words AND those words are most of
// the shorter one. Numbers (dates, times, ids) never count: two unrelated facts saved the same minute share them.
// In Chinese a whole sentence is one word, so there the pairs of neighbouring characters are compared too.
export function sameTopic(a, b) {
  const [pa, pb] = [pairs(a), pairs(b)];
  const both = [...pa].filter((x) => pb.has(x)).length;
  if (both >= 4 && both / Math.min(pa.size, pb.size) >= 0.5) return true;
  const real = (t) => words(t).filter((w) => !/^\d+$/.test(w));
  const wa = real(a);
  const wb = new Set(real(b));
  const shared = wa.filter((w) => wb.has(w)).length;
  return shared >= 3 && shared / Math.max(1, Math.min(wa.length, wb.size)) >= 0.5;
}

function readJson(f, fallback) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return structuredClone(fallback); }
}

function writeJson(f, data) {
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, f);
}
