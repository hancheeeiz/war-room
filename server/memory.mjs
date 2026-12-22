// Looking things up in everything the founder said, wherever they said it: this project's memory, other folders of the
// same project, and what all projects share. It only reads; each folder keeps its own file.
import fs from 'node:fs';
import path from 'node:path';
import { brainRules, knownProjects, saidByFounder, sharedMemory } from './brain.mjs';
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
  return [...once(itemsOf(store), [
    ...twins(store).flatMap((p) => from(p, 'other folder')),
    ...sharedMemory({ all }).map((m) => ({ ...m, status: m.status || 'active', from: 'all projects' })),
    ...wider.flatMap((p) => from(p, p.name).filter((m) => ['decision', 'pref', 'fact'].includes(m.kind))),
  ], all), ...rulesForAll(all)];
}
export const projectNames = () => [...new Set(knownProjects().map((p) => p.name))];

const rulesForAll = (all = false) => brainRules({ all }).map((m) => ({ ...m, from: 'all projects' }));
// The rules every chat of this project follows: those for all projects, then what was confirmed here or in another
// folder of the same project.
export function rulesInForce(store) {
  const general = rulesForAll();
  const own = once(
    itemsOf(store).filter((m) => isRule(m) && (m.status !== 'active' || ruleInForce(m))),
    twins(store).flatMap((p) => from(p, 'other folder')).filter(isRule),
  );
  return [...general, ...own.filter((m) => !general.some((g) => plain(g.text) === plain(m.text)))];
}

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
// min: leaves out what has too little to do with it. 2 is one of its tags, one word few items use, or two common ones.
export function search(items, query, { limit = 12, min = 0 } = {}) {
  const asked = terms(query);
  const rows = items.map((m) => {
    const tagged = tagHits(m, asked, String(query).toLowerCase());
    return { m, tagged, hits: new Set([...[...terms(m.text)].filter((t) => asked.has(t)), ...tagged]) };
  });
  const used = new Map();
  for (const r of rows) for (const t of r.hits) used.set(t, (used.get(t) || 0) + 1);
  const few = Math.max(3, items.length * 0.02);
  const tie = ({ hits, tagged }) => [...hits].reduce((n, t) => n + (tagged.has(t) || used.get(t) <= few ? 2 : weight(t)), 0);
  const found = rows.filter((r) => r.hits.size && tie(r) >= min).map(({ m, hits, tagged }) => {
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

// ── What a chat is told with the founder's message ───
// Words that say nothing about the subject. Without them small talk brings nothing up.
const SAYS_NOTHING = new Set(`about add after again all already also another answer any anything app ask back bad because been before being best better big bit both bug build
call can change chat check code come continue could did didn different doe doesn doing don done down each easy either else enough error even ever every everything explain extra far
few file fine finish first fix found from get give going gonna good got great had hard has have hello help her here hey him his how idea into isn issue its just keep kind know last later
left let like line list little long look lot made make many may maybe mean might mind minute more most much must name need never next nice night nothing now off okay old once one only open
other our out over page part perfect place please point possible pretty problem project put question quick quite rather read ready really right run said same save say second see seem send
set she should show side simple since small some someone something soon sorry start still stop stuff such sure take talk tell test thank than that their them then there these they thing
think this those though thought through time today together tomorrow too tried try turn two under understand until update use used using very wait want wasn way week well went were what
when where whether which while who whole why will with without won word work working would write wrong yeah yes yesterday yet you your`.split(/\s+/));
const HAN_SAYS_NOTHING = /可以|應該|因為|所以|如果|但係|不過|同埋|已經|即係|就係|一下|一齊|一樣|而家|今日|聽日|尋日|今次|下次|幫手|幫|繼續|開始|點樣|點解|點做|幾時|幾多|幾好|邊個|邊度|記得|記住|多謝|唔該|明白|早晨|晚安|辛苦|問題|睇下|試下|等下|搞掂|搞定|收到|[嘅咗緊喺係唔呢嗰啲我你佢哋冇咁乜嘢呀啊啦喇嗎咩吖㗎喎囉俾畀嚟啱好先再都想睇整做講要有個得返埋晒又咪]/g;
// The start of a long message says what it is about; what is pasted behind it does not.
const subject = (text) => String(text).slice(0, 2000).replace(HAN_SAYS_NOTHING, ' ')
  .replace(/[\p{Script=Latin}\p{N}]+/gu, (w) => (/^\d+$/.test(w) || SAYS_NOTHING.has(w.toLowerCase()) || SAYS_NOTHING.has(w.toLowerCase().replace(/s$/, '')) ? ' ' : w));

// What the founder decided, prefers or said that has to do with their message, each item once per chat (chats[id].shown).
const SHOWN = 60;
export function memoryFor(store, chat, text, limit = 3) {
  const theirs = allMemory(store).filter((m) => ['decision', 'pref'].includes(m.kind) || (m.kind === 'fact' && saidByFounder(m)));
  const shown = new Set(store.read('chats')[chat.id]?.shown || []);
  const out = search(theirs, subject(text), { limit: 2 * limit, min: 2 }).hits.filter((m) => !shown.has(m.id)).slice(0, limit);
  if (out.length) store.update('chats', (chats) => { const c = chats[chat.id]; if (c) c.shown = [...(c.shown || []), ...out.map((m) => m.id)].slice(-SHOWN); });
  return out;
}

// The founder says that a chat did not do what they want, or how it must be from now on.
const CORRECTS = /(?<!係)(?:唔係咁(?=樣|做|整|搞|用|寫|嘅|呀|啊|喎|啦|[\s，。,.!！]|$))|不是這樣|(?<![同對跟俾向])我(?:一早|已經|之前|上次|早就|都)?[講說]過(?![未嗎])|[講說]過(?:好多|幾|無數|n)次|(?:唔好|不要)再|下次(?:要)?記得|以後都|\bI(?:['’]ve| have)?(?: already| just)? (?:told you|said (?:that|this|it|so) (?:already|before))|\bI already said|\bnot what I (?:asked|wanted|said|meant)|\bstop doing|\bhow many times\b/i;
export const corrects = (text) => CORRECTS.test(String(text).slice(0, 2000));

// What goes to the chat next to a message the founder typed in it, or null. Off with "memoryHints": false.
export function memoryNote(store, chat, prompt, { hints = true } = {}) {
  const text = String(prompt || '');
  // A chat the war room started, and messages the app writes itself ("<task-notification>"), are not the founder.
  if (store.config().memoryHints === false || process.env.WAR_ROOM_AGENT || /^\s*</.test(text)) return null;
  const found = hints ? memoryFor(store, chat, text) : [];
  return [
    found.length ? `From memory, may matter here (the founder said it before):\n${found.map((m) => { const l = `- [${m.id}] ${String(m.date || '').slice(0, 10)} ${m.text.replace(/\s+/g, ' ')}`; return l.length > 200 ? `${l.slice(0, 199)}…` : l; }).join('\n')}` : '',
    corrects(text) ? 'The founder may be correcting you. Fix it, then save what they want with remember: kind pref, their own words, tags in both languages, replaces = the item it changes.' : '',
  ].filter(Boolean).join('\n\n') || null;
}

// Does this item already answer the question? At least three shared words that are half of the question or more.
export function covers(m, question) {
  const asked = [...terms(question)];
  const have = terms(m.text);
  const sum = (list) => list.reduce((n, t) => n + weight(t), 0);
  return sum(asked.filter((t) => have.has(t))) >= Math.max(3, sum(asked) / 2);
}
