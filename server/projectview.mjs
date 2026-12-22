// What one war room looks like when the founder asks "how far is this project, and who is doing what?": the goal's
// percent, its milestones grouped as working on / late / next / done, and the chats working under each, with the one
// line each chat reports about what it is doing now. The numbers come from what chats actually did (the hooks), so a
// project whose work happens outside the plan still shows that it is alive.
import path from 'node:path';
import { address, chatList } from './chats.mjs';
import { progress } from './tools.mjs';

const DAY = 86400e3;
const open = (t) => t.status !== 'verified' && t.status !== 'dropped';

const view = (c) => ({ id: c.id, title: c.name || c.title || `chat ${c.id.slice(0, 8)}`, doing: c.doing || null, model: c.model ? c.model.replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2') : null, now: c.now, agoMs: c.lastMs || 0, group: c.group || c.folder || null });

// The next step of the plan, in the plan's own words: the first thing left on today's list, else the first check that
// is still open. goals: the main one first.
export function nextStep(goals, tasks) {
  const checks = goals.flatMap((g) => (g.milestones || []).flatMap((m) => m.checks || []));
  const checked = new Set(checks.filter((c) => c.verified).map((c) => c.id));
  const item = goals.flatMap((g) => progress(g, tasks).today).find((it) => !it.done && !checked.has(it.checkId));
  return (item || checks.find((c) => !c.verified))?.text || null;
}

export function projectView(store, { chats = chatList(store, { days: 14 }) } = {}) {
  const goals = store.read('goals').filter((g) => ['approved', 'active'].includes(g.status));
  const goal = goals.find((g) => g.milestones?.length) || goals[0] || null;
  const tasks = store.read('tasks');
  const nowMs = Date.now();
  // stop: the folder that ⏹ needs, for a chat on a 做到完.
  const live = (c) => ({ ...view(c), ...(c.goal && { stop: path.dirname(store.root) }) });
  const working = chats.filter((c) => c.now === 'working');
  const activity = {
    working: working.length,
    today: chats.filter((c) => nowMs - (c.lastMs || 0) < DAY && !['ended'].includes(c.now)).length,
    total: chats.length,
  };
  const next = nextStep(goal ? [goal, ...goals.filter((g) => g !== goal)] : [], tasks);
  const out = { goal: null, groups: { working: [], late: [], next: [], done: [] }, other: [], activity, working: working.slice(0, 12).map(live), next };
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
