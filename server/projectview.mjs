// What one war room looks like when the founder asks "how far is this project, and who is doing what?": the goal's
// percent, its milestones grouped as working on / late / next / done, and the chats working under each, with the one
// line each chat reports about what it is doing now. The numbers come from what chats actually did (the hooks), so a
// project whose work happens outside the plan still shows that it is alive.
import fs from 'node:fs';
import path from 'node:path';
import { CARD_MOST, projectName, writtenCard } from './brain.mjs';
import { goalSince } from './carryon.mjs';
import { address, chatList, publicLine } from './chats.mjs';
import { now } from './store.mjs';
import { agentSecret, progress, saysSecret } from './tools.mjs';

const DAY = 86400e3;
const SOON = 7; // days
const open = (t) => t.status !== 'verified' && t.status !== 'dropped';

const view = (c) => ({ id: c.id, title: publicLine(c.name || c.title) || `chat ${c.id.slice(0, 8)}`, doing: publicLine(c.doing) || null, model: c.model ? c.model.replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2') : null, now: c.now, agoMs: c.lastMs || 0, group: c.group || c.folder || null });

// The next step of the plan, in the plan's own words: the first thing left on today's list, else the first check that
// is still open. goals: the main one first.
export function nextStep(goals, tasks) {
  const checks = goals.flatMap((g) => (g.milestones || []).flatMap((m) => m.checks || []));
  const checked = new Set(checks.filter((c) => c.verified).map((c) => c.id));
  const item = goals.flatMap((g) => progress(g, tasks).today).find((it) => !it.done && !checked.has(it.checkId));
  return (item || checks.find((c) => !c.verified))?.text || null;
}

// The goals under way, the main one first.
function goalsOf(store) {
  const goals = store.read('goals').filter((g) => ['approved', 'active'].includes(g.status));
  const main = goals.find((g) => g.milestones?.length);
  return main ? [main, ...goals.filter((g) => g !== main)] : goals;
}

// The first plain paragraph of a README: no headings, badges, lists, tables or code.
function firstParagraph(text) {
  const blocks = text.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?(?:```|$)/g, '\n\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/^#{1,6}\s.*$/gm, '\n').replace(/^.+\n[=-]{3,}\s*$/gm, '\n').split(/\n\s*\n/);
  for (const b of blocks) {
    if (/^\s*(?:[>|<]|[-*+]\s|\d+[.)]\s|\[[^\]]*\]:|[-*_]{3,}\s*$)/.test(b)) continue;
    const plain = b.replace(/\[?!\[[^\]]*\]\([^)]*\)(?:\]\([^)]*\))?/g, '').replace(/\[([^\]]+)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1').replace(/<[^>]+>/g, '').replace(/[*`]|(?<!\w)_+|_+(?!\w)/g, '').replace(/\s+/g, ' ').trim();
    if (/\p{L}/u.test(plain)) return plain;
  }
  return '';
}
const README_BYTES = 16384;
function readme(dir) {
  let fd;
  try {
    fd = fs.openSync(path.join(dir, 'README.md'), 'r');
    const buf = Buffer.alloc(README_BYTES);
    return firstParagraph(buf.toString('utf8', 0, fs.readSync(fd, buf, 0, README_BYTES, 0)));
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// What this project is, in one line: { what, by } as the founder or a chat wrote it, else a guess from its main goal or
// its README ({ what, guess: true }), else null. No model is asked.
export function cardOf(name, store, goals = goalsOf(store)) {
  const written = writtenCard(name);
  if (written) return written;
  const [goal] = goals;
  const found = [goal?.intake?.what, goal?.title].find((t) => typeof t === 'string' && t.trim()) || readme(path.dirname(store.root));
  const what = String(found).replace(/\s+/g, ' ').trim();
  if (!what || agentSecret(what) || saysSecret(what)) return null;
  return { what: what.length > CARD_MOST ? `${what.slice(0, CARD_MOST - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : what, guess: true };
}

// The dates of every goal under way: milestones that are late, and those due within a week, the first one first.
// other: of a goal that is not the main one. days: until it is due.
function datesOf(goals, tasks) {
  const today = Date.parse(now().slice(0, 10));
  const due = goals.flatMap((g, i) => progress(g, tasks).milestones.map((m) => ({ ...m, other: i > 0 }))).filter((m) => typeof m.due === 'string' && m.due && m.percent < 100).sort((a, b) => a.due.localeCompare(b.due));
  const row = ({ id, title, due: day, other }) => ({ id, title, due: day, ...(other && { other }) });
  const days = (m) => Math.round((Date.parse(m.due) - today) / DAY);
  return { late: due.filter((m) => m.overdue).map(row), soon: due.filter((m) => !m.overdue && days(m) <= SOON).map((m) => ({ ...row(m), days: days(m) })) };
}

export function projectView(store, { chats = chatList(store, { days: 14 }) } = {}) {
  const goals = goalsOf(store);
  const goal = goals[0] || null;
  const tasks = store.read('tasks');
  const nowMs = Date.now();
  // stop: the folder that ⏹ needs, for a chat on a 做到完. since: which one that is.
  // ending: its turn ended a moment ago (the Stop hook ran), and the app has not written that down yet.
  const ending = (c) => c.state === 'idle' && c.endedMs && (c.lastMs || 0) - c.endedMs < 60e3;
  const live = (c) => ({ ...view(c), ...(c.goal && { stop: path.dirname(store.root), since: goalSince(c.goal) }), ...(ending(c) && { ending: true }) });
  const working = chats.filter((c) => c.now === 'working');
  const activity = {
    working: working.length,
    today: chats.filter((c) => nowMs - (c.lastMs || 0) < DAY && !['ended'].includes(c.now)).length,
    total: chats.length,
  };
  const next = nextStep(goals, tasks);
  const out = { card: cardOf(projectName(store), store, goals), ...datesOf(goals, tasks), goal: null, groups: { working: [], late: [], next: [], done: [] }, other: [], activity, working: working.slice(0, 12).map(live), next };
  if (!goal) { out.other = out.working; return out; }

  const p = progress(goal, tasks);
  const [done, total] = p.verifiedChecks.split('/').map(Number);
  out.goal = { title: goal.title, pct: p.percent, done, total };

  // A chat is tied to a milestone through the task it holds (the task names the check it proves).
  const milestoneOfCheck = new Map();
  for (const m of goal.milestones || []) for (const c of m.checks || []) milestoneOfCheck.set(c.id, m.id);
  const under = new Map();
  const tied = new Set();
  for (const c of working) {
    const names = new Set([c.name, address(c)].filter(Boolean));
    const t = tasks.find((x) => open(x) && x.checkId && names.has(x.agent) && milestoneOfCheck.has(x.checkId));
    if (!t) continue;
    const mid = milestoneOfCheck.get(t.checkId);
    under.set(mid, [...(under.get(mid) || []), live(c)]);
    tied.add(c.id);
  }
  for (const m of p.milestones) {
    const chatsHere = under.get(m.id) || [];
    const row = { id: m.id, title: m.title, pct: m.percent, due: m.due || null, late: !!m.overdue, chats: chatsHere };
    const g = m.percent >= 100 ? 'done' : chatsHere.length ? 'working' : m.overdue ? 'late' : 'next';
    out.groups[g].push(row);
  }
  out.groups.next.sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')));
  out.other = working.filter((c) => !tied.has(c.id)).slice(0, 12).map(live);
  return out;
}
