// What was never put in memory: the project's own written notes, and what the founder typed in earlier chats. Claude Code
// keeps those chats on this computer already, so nothing is copied or kept here: it is looked through when memory has no
// answer, and only then.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { knownProjects, projectName } from './brain.mjs';
import { asksModel } from './cards.mjs';
import { search, twins } from './memory.mjs';

const LINE = 320;
const cut = (t) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > LINE ? `${s.slice(0, LINE)}…` : s; };
const DAY = /\b(20\d\d-\d\d-\d\d)\b/;

// Every folder this project has or had a war room in.
const foldersOf = (store) => [...new Set([path.dirname(store.root), ...twins(store).map((p) => p.dir), ...knownProjects().filter((p) => p.name === projectName(store)).map((p) => p.dir)])];

// ── Written notes ────────────────────────────────────
const NOTE_DIRS = ['.', '.forge', 'docs', 'notes'];
const SKIP = /^(node_modules|worktrees|vendor|build|dist|Pods)$/;
const MOST_FILES = 600;
function noteFiles(dir) {
  const out = [];
  const walk = (at, deep) => {
    let list = [];
    try { list = fs.readdirSync(at, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (out.length >= MOST_FILES) return;
      const file = path.join(at, e.name);
      if (e.isFile() && /\.(md|txt)$/i.test(e.name)) out.push(file);
      else if (deep && e.isDirectory() && !e.name.startsWith('.') && !SKIP.test(e.name)) walk(file, deep - 1);
    }
  };
  for (const d of NOTE_DIRS) walk(path.join(dir, d), d === '.' ? 0 : 4);
  return out;
}
// iCloud took it off this disk: reading it would wait for the download.
const onlyInCloud = (s) => process.platform === 'darwin' && s.size > 0 && s.blocks === 0;
// One note is a list item or a paragraph, with the heading it stands under.
function notesIn(file, dir) {
  let text = '';
  try { const s = fs.statSync(file); if (s.size > 2e6 || onlyInCloud(s)) return []; text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const where = path.relative(dir, file);
  const out = [];
  let head = '';
  for (const part of text.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s|#)/)) {
    const h = part.match(/^\s*#+\s*(.+)/);
    if (h) head = h[1].trim();
    const body = h ? part.slice(part.indexOf(h[1]) + h[1].length) : part;
    if (body.trim().length < 12) continue;
    out.push({ text: body.trim(), tags: head ? [head] : [], where, date: (body.match(DAY) || where.match(DAY) || [])[1] });
  }
  return out;
}

// ── What the founder typed ───────────────────────────
const slug = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');
const chatsHome = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
function cwdOf(folder) {
  for (const f of fs.readdirSync(folder).filter((n) => n.endsWith('.jsonl')).slice(0, 3)) {
    const fd = fs.openSync(path.join(folder, f), 'r');
    try {
      const b = Buffer.alloc(65536);
      const m = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)).match(/"cwd":("(?:[^"\\]|\\.)*")/);
      if (m) return JSON.parse(m[1]);
    } finally { fs.closeSync(fd); }
  }
  return '';
}
// The chats of these folders and their worktrees. A folder of the same name that is gone from the disk is this project
// before it was moved.
function chatFiles(dirs) {
  const home = chatsHome();
  let names = [];
  try { names = fs.readdirSync(home); } catch { return []; }
  const roots = new Set(dirs.map(slug));
  for (const n of names) {
    if (roots.has(n) || !dirs.some((d) => n.endsWith(`-${slug(path.basename(d))}`))) continue;
    try { const was = cwdOf(path.join(home, n)); if (was && slug(was) === n && dirs.some((d) => path.basename(d) === path.basename(was)) && !fs.existsSync(was)) roots.add(n); } catch {}
  }
  return names.filter((n) => [...roots].some((r) => n === r || n.startsWith(`${r}--claude-worktrees-`))).flatMap((n) => {
    try { return fs.readdirSync(path.join(home, n)).filter((f) => f.endsWith('.jsonl')).map((f) => { const file = path.join(home, n, f); const s = fs.statSync(file); return { file, size: s.size, ms: s.mtimeMs, away: onlyInCloud(s) }; }).filter((f) => !f.away); } catch { return []; }
  }).sort((a, b) => b.ms - a.ms);
}
// The app marks what a person typed. What other chats, tasks and hooks send carries another mark, or none.
const TYPED = Buffer.from('"kind":"human"');
const NL = 10;
// While this program runs it remembers how far it read each chat, so only the first look takes seconds.
const read = new Map(); // file → { pos, list }
function typedIn({ file, size }, buf, until) {
  let was = read.get(file);
  if (!was || was.pos > size) read.set(file, was = { pos: 0, list: [] });
  if (was.pos === size) return was;
  const take = (m) => was.list.push(m);
  const fd = fs.openSync(file, 'r');
  try {
    let { pos } = was;
    while (pos < size) {
      if (Date.now() > until) return was;
      const got = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!got) break;
      const last = buf.lastIndexOf(NL, got - 1);
      // A line longer than the buffer is no typed message: go past it.
      const end = pos + got >= size || last < 0 ? got : last + 1;
      for (let i = buf.indexOf(TYPED); i >= 0 && i < end; i = buf.indexOf(TYPED, i)) {
        const from = buf.lastIndexOf(NL, i) + 1;
        const next = buf.indexOf(NL, i);
        const to = next < 0 || next > end ? end : next;
        try {
          const o = JSON.parse(buf.toString('utf8', from, to));
          if (o.type === 'user' && o.origin?.kind === 'human' && !o.isMeta) {
            const c = o.message?.content;
            const text = (typeof c === 'string' ? [c] : (c || []).filter((x) => x?.type === 'text').map((x) => x.text)).join('\n')
              .replace(/<(system-reminder|pasted_content|local-command-[a-z]+|command-[a-z]+)\b[^>]*>[\s\S]*?<\/\1>/g, ' ').trim();
            if (text.length > 3 && !text.startsWith('<')) take({ text: text.slice(0, 1500), date: String(o.timestamp || '').slice(0, 10), at: o.timestamp });
          }
        } catch {}
        i = to;
      }
      was.pos = pos += end;
    }
    return was;
  } finally { fs.closeSync(fd); }
}
function typedBefore(dirs, ms) {
  const until = Date.now() + ms;
  let buf;
  const seen = new Map();
  let whole = true;
  for (const f of chatFiles(dirs)) {
    // What a chat that carried on from another has copied from it is said once.
    try {
      const was = typedIn(f, buf ||= Buffer.allocUnsafe(16 << 20), until);
      for (const m of was.list) { const k = `${m.at}|${m.text.slice(0, 80)}`; if (!seen.has(k)) seen.set(k, m); }
      whole &&= was.pos >= f.size;
    } catch {}
  }
  return { list: [...seen.values()], whole };
}
// A long message is shown around the words that were looked for.
function around(text, query) {
  const low = text.toLowerCase();
  const at = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2).map((w) => low.indexOf(w)).filter((i) => i >= 0);
  const from = text.length > LINE && at.length ? Math.max(0, Math.min(...at) - 100) : 0;
  return `${from ? '…' : ''}${cut(text.slice(from))}`;
}

// safe: leaves out what looks like a password or a key.
export function dig(store, query, { most = 4, ms = 12000, safe = () => true } = {}) {
  const dirs = foldersOf(store);
  // Old notes say it in many ways.
  if (asksModel(query)) query += ' reference inspired modelled 參考';
  const fits = (list) => search(list.filter((x) => safe(x.text)), query, { limit: most, min: 2 }).hits;
  const once = new Map();
  const until = Date.now() + ms / 2;
  let all = true;
  for (const d of dirs) for (const f of noteFiles(d)) {
    if (Date.now() > until) { all = false; break; }
    for (const n of notesIn(f, d)) if (!once.has(n.text)) once.set(n.text, n);
  }
  const typed = typedBefore(dirs, ms);
  // The question they just asked is no answer to it.
  const before = new Date(Date.now() - 3600e3).toISOString();
  return {
    notes: fits([...once.values()]).map((n) => ({ where: n.where, ...(n.date && { date: n.date }), text: around(n.text, query) })),
    typed: fits(typed.list.filter((m) => !(m.at > before))).map((m) => ({ date: m.date, text: around(m.text, query) })),
    whole: all && typed.whole,
  };
}
