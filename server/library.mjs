// What a project keeps for the founder, for the one app (hub.mjs): the shelf (documents to reread) and their tools
// (add-ons: a lesson page, a simulator). Every project shows them in the same place, so no project needs a page of its
// own. Two folders of one project are one project here too: the same document or tool is listed once.
import crypto from 'node:crypto';
import { addonInForce, addonList, approveAddon, startAddons } from './addons.mjs';
import { toCommander } from './answers.mjs';
import { chooseIdea, newIdeas } from './ideas.mjs';
import { KNOWN, SKILL, SOURCE, decideSkill, skillUrl } from './skills.mjs';
import { markdownToHtml, readShelfItem } from './shelf.mjs';
import { markRead, studyProgress } from './tools.mjs';

// What the founder saw when they approved: a tool that changed in between is not approved by that tap.
const markOf = (a) => crypto.createHash('sha256').update(JSON.stringify([a.name, a.url || '', a.start || '', a.waiting || ''])).digest('hex').slice(0, 16);

export const answers = (url, ms = 800) => fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' }).then(() => true, () => false);

const once = (list, key) => [...list.reduce((m, x) => (m.has(key(x)) ? m : m.set(key(x), x)), new Map()).values()];

// places: [{ dir, store }], the folders of one project, the leading one first.
export async function library(places) {
  const shelf = once(places.flatMap(({ dir, store }) => store.read('shelf').map((b) => ({ dir, id: b.id, path: b.path, title: b.title || b.path, category: b.category || '文件', read: !!b.readAt }))), (b) => b.path);
  const study = places.flatMap(({ store }) => store.read('goals').filter((g) => ['approved', 'active'].includes(g.status) && g.verdict?.learn?.length).map((g) => ({ id: g.id, title: g.title, ...studyProgress(g, store.read('shelf')) })));
  const found = places.flatMap(({ dir, store }) => addonList(store).map((a) => ({ dir, a })));
  const tools = await Promise.all(once(found.sort((x, y) => y.a.active - x.a.active), (x) => x.a.name).map(async ({ dir, a }) => ({
    dir, name: a.name, title: a.title || a.name, purpose: a.purpose || '', active: a.active, off: !!a.off, mark: markOf(a), runs: [a.start, a.waiting].filter(Boolean), url: a.url || '',
    canStart: !!a.start, up: a.active && !!a.url && await answers(a.url), waiting: a.waitingNow?.items || [], ...(a.waitingNow?.error && { failed: true }),
  })));
  const ideas = once(places.flatMap(({ dir, store }) => newIdeas(store).map((i) => ({ kind: 'feature', dir, id: i.id, title: i.title, why: i.why }))), (i) => i.title);
  const skills = once(places.flatMap(({ dir, store }) => store.read('skills').filter((s) => ['suggested', 'installing', 'failed'].includes(s.status) && SOURCE.test(s.source || '') && SKILL.test(s.skill || '')).map((s) => ({
    kind: 'skill', dir, id: s.id, title: s.skill, why: s.need || '', status: s.status, source: s.source, url: skillUrl(s), stars: Number(s.stars) || 0, known: KNOWN.includes(s.source.split('/')[0].toLowerCase()),
  }))), (s) => `${s.source}@${s.title}`);
  return { shelf, study: once(study, (s) => s.title), tools, ideas: [...ideas, ...skills.slice(-6)] };
}

// The founder's choice on what War Room proposed: a feature to build, or a skill to install for every agent.
export function choose(store, { kind, id, yes }) {
  if (typeof yes !== 'boolean') throw new Error('唔明你想點。');
  if (kind === 'skill') { decideSkill(store, { id, approve: yes }); return { line: yes ? '裝緊…' : '記低咗：唔裝。' }; }
  const i = chooseIdea(store, id, yes);
  if (!yes) return { line: '記低咗：唔整。' };
  return { line: toCommander(store, `The founder said yes to your idea ${i.id} "${i.title}" (${i.why})${i.goalId ? `, for goal ${i.goalId}` : ''}. Build it inside this project, test that it works, then register it with add_feature.`, { words: `整：${i.title}` }) };
}

export function book(store, id) {
  const b = store.read('shelf').find((x) => x.id === id);
  if (!b) throw new Error('儲物室冇呢份嘢，可能啱啱攞走咗。');
  const r = readShelfItem(store, b);
  if (r.error) throw new Error('開唔到呢份文件：檔案可能搬咗、改咗名，或者太大。');
  return { id: b.id, title: b.title || b.path, category: b.category || '文件', read: !!b.readAt, html: markdownToHtml(r.text) };
}

export function readBook(store, { id, read }) {
  if (!store.read('shelf').some((x) => x.id === id)) throw new Error('儲物室冇呢份嘢，可能啱啱攞走咗。');
  return { read: !!markRead(store, { id, read: read === true }).readAt };
}

// how: on (approve, or switch on again), off, or start. Only an approved tool is ever started.
export async function tool(store, { name, how, mark }, { wait = 8000 } = {}) {
  const a = store.read('addons').find((x) => x.name === name);
  if (!a) throw new Error('搵唔到呢個工具。');
  if (how === 'off') { approveAddon(store, { name, approve: false }); return { line: '熄咗。' }; }
  if (how === 'on') {
    if (mark !== markOf(a)) throw new Error('呢個工具啱啱改過，未批准。睇多次先再撳。');
    approveAddon(store, { name });
    return { line: '批准咗。' };
  }
  if (how !== 'start') throw new Error('唔明你想點。');
  if (!addonInForce(a)) throw new Error('呢個工具要你批准咗先開得。');
  if (a.url && await answers(a.url)) return { up: true };
  if (!a.start) throw new Error('呢個工具冇寫點樣開。叫大佬補返。');
  await startAddons(store, { only: name });
  if (!a.url) return { up: true };
  for (const end = Date.now() + wait; Date.now() < end;) {
    if (await answers(a.url)) return { up: true };
    await new Promise((r) => { setTimeout(r, 250); });
  }
  throw new Error('開唔到。話俾大佬知，佢睇到個工具寫低嘅錯誤。');
}
