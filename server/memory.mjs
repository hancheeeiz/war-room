// Looking things up in everything the founder said, wherever they said it: this project's memory, other folders of the
// same project, and what all projects share. It only reads; each folder keeps its own file.
import fs from 'node:fs';
import path from 'node:path';
import { knownProjects, saidByFounder, sharedMemory } from './brain.mjs';
import { Store, pairs, verify, words } from './store.mjs';

export const isRule = (m) => ['rule', 'never'].includes(m.kind);
// Confirmed by the founder. The signature is made with this computer's key and names no folder, so a rule confirmed in
// one folder of a project can be checked from the other.
export const rulePayload = (m) => `rule|${m.id}|${m.kind}|${m.text}`;
export const ruleInForce = (m) => isRule(m) && m.status === 'active' && verify(rulePayload(m), m.sig);

const plain = (text) => text.trim().toLowerCase();
const itemsOf = (store) => { const list = store.read('memory'); return Array.isArray(list) ? list.filter((m) => typeof m?.text === 'string') : []; };
const nameOf = (store) => store.config().project || path.basename(path.dirname(store.root));

// Every other project folder with a war room of its own (a linked folder has none: it uses this one).
const others = (store) => knownProjects()
  .filter((p) => path.join(p.dir, '.warroom') !== store.root && fs.existsSync(path.join(p.dir, '.warroom', 'config.json')))
  .map((p) => ({ ...p, store: new Store(path.join(p.dir, '.warroom')) }));
// Other folders of this same project: moved, cloned, or a second copy.
export const twins = (store) => others(store).filter((p) => p.name === nameOf(store));

// An item of another folder carries that folder in its id ("m3@old/shop"), so it is never mistaken for this project's m3.
// A rule from elsewhere comes along only when the founder confirmed it.
const from = ({ dir, store }, label) => itemsOf(store).filter((m) => !isRule(m) || ruleInForce(m))
  .map((m) => ({ ...m, id: `${m.id}@${dir.split(path.sep).slice(-2).join('/')}`, from: label }));

// Each text once, the first list first. What was replaced or turned down here does not come back through an old copy in
// another folder, unless it was said there again later.
function once(own, more, all) {
  const active = (m) => m.status === 'active';
  const seen = new Map();
  const see = (m) => { const k = plain(m.text); if (m.status !== 'proposed' && !seen.get(k)?.active) seen.set(k, { active: active(m), date: String(m.date || '') }); };
  own.forEach(see);
  const out = own.filter((m) => all || active(m));
  for (const m of more) {
    const have = seen.get(plain(m.text));
    if (have && (have.active || !active(m) || String(m.date || '') <= have.date)) continue;
    see(m);
    if (all || active(m)) out.push(m);
  }
  return out;
}

// What a chat of this project can know. Each item from elsewhere says so in "from".
// project: also the decisions, preferences and facts of that project, or of every project ("*").
// all: also what was replaced.
export function allMemory(store, { project, all = false } = {}) {
  const asked = project && plain(project);
  const same = nameOf(store);
  const wider = asked ? others(store).filter((p) => p.name !== same && (asked === '*' || plain(String(p.name)) === asked)) : [];
  return once(itemsOf(store), [
    ...twins(store).flatMap((p) => from(p, 'other folder')),
    ...sharedMemory({ all }).map((m) => ({ ...m, status: m.status || 'active', from: 'all projects' })),
    ...wider.flatMap((p) => from(p, p.name).filter((m) => ['decision', 'pref', 'fact'].includes(m.kind))),
  ], all);
}
export const projectNames = () => [...new Set(knownProjects().map((p) => p.name))];

// The rules every chat of this project follows: confirmed here, or in another folder of the same project.
export const rulesInForce = (store) => once(
  itemsOf(store).filter((m) => isRule(m) && (m.status !== 'active' || ruleInForce(m))),
  twins(store).flatMap((p) => from(p, 'other folder')).filter(isRule),
);

export const newestFirst = (list) => list.map((m, i) => ({ m, i }))
  .sort((a, b) => String(b.m.date || '').localeCompare(String(a.m.date || '')) || b.i - a.i).map((x) => x.m);

// ── Searching ────────────────────────────────────────
// Words, and for Chinese (written without spaces, also right against an English word) the pairs of neighbouring
// characters. A pair says about half of what a word says. "Refund" finds "refunds".
const HAN = /\p{Script=Han}/u;
const weight = (term) => (HAN.test(term) ? 0.5 : 1);
const terms = (text) => new Set([...words(String(text).replace(/\p{Script=Han}+/gu, ' ')).map((w) => w.replace(/(?<=[a-z]{2}[^s])s$/, '')), ...pairs(text)]);
// What an item's tags have in common with the query. A tag was chosen on purpose, so one too short to count as a word
// ("ui", 錢) counts too.
function tagHits(m, asked, said) {
  const short = (t) => (HAN.test(t) ? said.includes(t) : t.length > 1 && said.split(/[^a-z0-9]+/).includes(t));
  return new Set((Array.isArray(m.tags) ? m.tags : []).filter((t) => typeof t === 'string').map((t) => t.trim().toLowerCase()).flatMap((t) => {
    const own = [...terms(t)];
    return own.length ? own.filter((x) => asked.has(x)) : short(t) ? [t] : [];
  }));
}

// The items that have to do with the query, best first, and how many more there are. A word few items use counts more
// than one they all use; what the founder decided or said counts a little more, a problem somebody logged a little less.
export function search(items, query, { limit = 12 } = {}) {
  const asked = terms(query);
  const rows = items.map((m) => {
    const tagged = tagHits(m, asked, String(query).toLowerCase());
    return { m, tagged, hits: new Set([...[...terms(m.text)].filter((t) => asked.has(t)), ...tagged]) };
  });
  const used = new Map();
  for (const r of rows) for (const t of r.hits) used.set(t, (used.get(t) || 0) + 1);
  const found = rows.filter((r) => r.hits.size).map(({ m, hits, tagged }) => {
    let score = 0;
    for (const t of hits) score += weight(t) * Math.log(1 + items.length / used.get(t)) * (tagged.has(t) ? 2 : 1);
    if (['decision', 'pref'].includes(m.kind)) score *= 1.3;
    if (saidByFounder(m)) score *= 1.3;
    if (m.kind === 'problem') score *= 0.8;
    return { m, score };
  });
  const order = new Map(newestFirst(found.map((x) => x.m)).map((m, i) => [m, i]));
  found.sort((a, b) => b.score - a.score || order.get(a.m) - order.get(b.m));
  return { hits: found.slice(0, limit).map((x) => x.m), more: Math.max(0, found.length - limit) };
}

// Does this item already answer the question? At least three shared words that are half of the question or more.
export function covers(m, question) {
  const asked = [...terms(question)];
  const have = terms(m.text);
  const sum = (list) => list.reduce((n, t) => n + weight(t), 0);
  return sum(asked.filter((t) => have.has(t))) >= Math.max(3, sum(asked) / 2);
}
