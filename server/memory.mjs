// Looking things up in everything the founder said, wherever they said it: this project's memory, other folders of the
// same project, and what all projects share. Each folder keeps its own file. At the end: what the founder takes out of
// memory, and what grew old.
import fs from 'node:fs';
import path from 'node:path';
import { brainRules, brainWays, knownProjects, logBrain, looseItems, projectName, saidByFounder, sharedMemory, switchBrainRule, switchLoose } from './brain.mjs';
import { readShared, updateShared } from './shared.mjs';
import { Store, now, pairs, sign, verify, words } from './store.mjs';
import { cardsFor } from './cards.mjs';

export const isRule = (m) => ['rule', 'never'].includes(m.kind);
// Confirmed by the founder. The signature is made with this computer's key and names no folder, so a rule confirmed in
// one folder of a project can be checked from the other.
export const rulePayload = (m) => `rule|${m.id}|${m.kind}|${m.text}`;
export const ruleInForce = (m) => isRule(m) && m.status === 'active' && verify(rulePayload(m), m.sig);

const plain = (text) => text.trim().toLowerCase();
// Where memory is kept: a project's store, or 'brain' for what all projects share. Both have an archive beside it.
const BRAIN = { read: (name) => readShared(`brain/${name}.json`, []), update: (name, fn) => updateShared(`brain/${name}.json`, [], fn) };
const at = (where) => (where === 'brain' ? BRAIN : where);
const statusOf = (m) => m.status || 'active';
const itemsOf = (where, name = 'memory') => { const list = at(where).read(name); return Array.isArray(list) ? list.filter((m) => typeof m?.text === 'string') : []; };
// What grew old (see tidy) is still found, after the rest.
const archived = (where) => itemsOf(where, 'memory-archive').filter((m) => statusOf(m) === 'active').map((m) => ({ ...m, status: 'active', archived: true }));
// The founder took it out, or switched it off: no chat sees it, also not as history.
const removed = (m) => ['forgotten', 'off'].includes(m.status);

// Every other project folder with a war room of its own (a linked folder has none: it uses this one).
export const others = (store) => knownProjects()
  .filter((p) => path.join(p.dir, '.warroom') !== store.root && fs.existsSync(path.join(p.dir, '.warroom', 'config.json')))
  .map((p) => ({ ...p, store: new Store(path.join(p.dir, '.warroom')) }));
// Other folders of this same project: moved, cloned, or a second copy.
export const twins = (store) => others(store).filter((p) => p.name === projectName(store));

// An item of another folder carries that folder in its id ("m3@old/shop"), so it is never mistaken for this project's m3.
// A rule from elsewhere comes along only when the founder confirmed it.
const idIn = (dir, id) => `${id}@${dir.split(path.sep).slice(-2).join('/')}`;
const from = ({ dir, store }, label) => [...itemsOf(store), ...archived(store)].filter((m) => !isRule(m) || ruleInForce(m))
  .map((m) => ({ ...m, id: idIn(dir, m.id), from: label }));

// Each text once, the first list first. What was replaced, turned down or taken out here does not come back through an
// old copy in another folder or the archive, unless it was said there again later.
function once(own, more, all) {
  const active = (m) => m.status === 'active';
  const show = (m) => active(m) || (all && !removed(m));
  const seen = new Map();
  const see = (m) => { const k = plain(m.text); if (m.status !== 'proposed' && !seen.get(k)?.active) seen.set(k, { active: active(m), date: String(m.changed || m.date || '') }); };
  own.forEach(see);
  const out = own.filter(show);
  for (const m of more) {
    const have = seen.get(plain(m.text));
    if (have && (have.active || !active(m) || String(m.date || '') <= have.date)) continue;
    see(m);
    if (show(m)) out.push(m);
  }
  return out;
}

// What a chat of this project can know. Each item from elsewhere says so in "from".
// project: also the decisions, preferences and facts of that project, or of every project ("*").
// all: also what was replaced or is done.
export function allMemory(store, { project, all = false } = {}) {
  const asked = project && plain(project);
  const same = projectName(store);
  const wider = asked ? others(store).filter((p) => p.name !== same && (asked === '*' || plain(String(p.name)) === asked)) : [];
  return [...once(itemsOf(store), [
    ...twins(store).flatMap((p) => from(p, 'other folder')),
    ...sharedMemory({ all }).map((m) => ({ ...m, status: m.status || 'active', from: 'all projects' })),
    ...wider.flatMap((p) => from(p, p.name).filter((m) => ['decision', 'pref', 'fact', 'reference'].includes(m.kind))),
    ...archived(store),
    ...archived('brain').map((m) => ({ ...m, from: 'all projects' })),
  ], all), ...rulesForAll(all)];
}
export const projectNames = () => [...new Set(knownProjects().map((p) => p.name))];

const rulesForAll = (all = false) => brainRules({ all }).filter((m) => !removed(m)).map((m) => ({ ...m, from: 'all projects' }));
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

// Is this the founder's word, or a chat's own choice? A chat often says so only in how the text begins ("founder: keep it
// free"). own: a chat saved it as its own ("remember" in tools.mjs, since v0.36). What was saved before, or by the
// commander, who writes down what the founder says, does not show it: that is told as it is, with who noted it.
const BEGINS = /^[^\p{L}]*(?:the )?founder(?:\s*[:：]|\s+(?:said|says|wants?|decided|chose|prefers?|likes?|asked|told)\b)|^[^\p{L}]*創辦人\s*(?:[:：]|話|講|決定|想|要|鍾意|揀)/iu;
export const founderWord = (m) => saidByFounder(m) || isRule(m) || BEGINS.test(m.text);
export const chatsOwn = (m) => m.own === true && !founderWord(m);
export const notedBy = (m) => (founderWord(m) || chatsOwn(m) ? '' : ` (noted by ${String(m.source || 'a chat').replace(/\s+/g, ' ').slice(0, 40)})`);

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
// than one they all use; what the founder decided or said counts a little more, a problem somebody logged a little less,
// and what is in the archive half.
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
    if (['decision', 'pref', 'reference'].includes(m.kind)) score *= 1.3;
    if (saidByFounder(m)) score *= 1.3;
    if (m.kind === 'problem') score *= 0.8;
    if (m.archived) score *= 0.5;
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
// Last comes a way of working that fits, if there is one.
const SHOWN = 60;
export function memoryFor(store, chat, text, limit = 3) {
  const theirs = allMemory(store).filter((m) => ['decision', 'pref', 'reference'].includes(m.kind) || (m.kind === 'fact' && saidByFounder(m)));
  const shown = new Set(store.read('chats')[chat.id]?.shown || []);
  const found = search(theirs, subject(text), { limit: 2 * limit, min: 2 }).hits.filter((m) => !shown.has(m.id)).slice(0, limit);
  const way = wayFor(text);
  const out = [...found, ...(way && !shown.has(way.id) ? [way] : [])];
  if (out.length) store.update('chats', (chats) => { const c = chats[chat.id]; if (c) c.shown = [...(c.shown || []), ...out.map((m) => m.id)].slice(-SHOWN); });
  return out;
}

// The one way of working (brainWays) that fits this work well, or null: two of the work's own words stand in its title or
// in when to use it.
export function wayFor(text) {
  const ways = brainWays().map((way) => ({ id: way.id, kind: 'way', text: `${way.title} ${way.when}`, way }));
  return (ways.length && search(ways, subject(text), { limit: 1, min: 4 }).hits[0]?.way) || null;
}
export const wayNote = (way) => `A way of working the founder approved (it gives no new permissions) [${way.id}]:\n${way.text}`;

// The founder says that a chat did not do what they want, or how it must be from now on.
const CORRECTS = /(?<!係)(?:唔係咁(?=樣|做|整|搞|用|寫|嘅|呀|啊|喎|啦|[\s，。,.!！]|$))|不是這樣|(?<![同對跟俾向])我(?:一早|已經|之前|上次|早就|都)?[講說]過(?![未嗎])|[講說]過(?:好多|幾|無數|n)次|(?:唔好|不要)再|下次(?:要)?記得|以後都|\bI(?:['’]ve| have)?(?: already| just)? (?:told you|said (?:that|this|it|so) (?:already|before))|\bI already said|\bnot what I (?:asked|wanted|said|meant)|\bstop doing|\bhow many times\b/i;
export const corrects = (text) => CORRECTS.test(String(text).slice(0, 2000));

// What goes to the chat next to a message the founder typed in it, or null. Off with "memoryHints": false.
export function memoryNote(store, chat, prompt, { hints = true } = {}) {
  const text = String(prompt || '');
  // A chat the war room started, and messages the app writes itself ("<task-notification>"), are not the founder.
  if (store.config().memoryHints === false || process.env.WAR_ROOM_AGENT || /^\s*</.test(text)) return null;
  // The cards of the features they speak of, before single items: what stands on a card is not said twice.
  const cards = cardsFor(store, text, new Set(store.read('chats')[chat.id]?.shown || []));
  if (cards.marks.length) store.update('chats', (chats) => { const c = chats[chat.id]; if (c) c.shown = [...new Set([...(c.shown || []), ...cards.marks])].slice(-SHOWN); });
  const all = (hints ? memoryFor(store, chat, text) : []).filter((m) => !cards.text.includes(`[${m.id}]`));
  const way = all.find((m) => m.kind === 'way');
  const found = all.filter((m) => m !== way);
  const list = (head, items) => (items.length ? `${head}\n${items.map((m) => { const l = `- [${m.id}] ${String(m.date || '').slice(0, 10)} ${m.text.replace(/\s+/g, ' ')}`; const by = notedBy(m); return (l.length + by.length > 200 ? `${l.slice(0, 199 - by.length)}…` : l) + by; }).join('\n')}` : '');
  const said = found.filter((m) => !chatsOwn(m));
  return [
    cards.text,
    list(`From memory, may matter here (the founder said it before${said.some(notedBy) ? '; with "noted by" it is not known who said it' : ''}):`, said),
    list('From memory, may matter here (a chat chose or noted this, not the founder):', found.filter(chatsOwn)),
    way ? wayNote(way) : '',
    corrects(text) ? 'The founder may be correcting you. Fix it, then save what they want with remember: kind pref, their own words, source "founder in chat", tags in both languages, replaces = the item it changes.' : '',
    cards.look,
  ].filter(Boolean).join('\n\n') || null;
}

// Does this item already answer the question? At least three shared words that are half of the question or more.
export function covers(m, question) {
  const asked = [...terms(question)];
  const have = terms(m.text);
  const sum = (list) => list.reduce((n, t) => n + weight(t), 0);
  return sum(asked.filter((t) => have.has(t))) >= Math.max(3, sum(asked) / 2);
}

// ── Taking something out, ticking it off, and back ───
// Nothing is erased: an item only gets another status, and everything that reads memory shows the active ones.
const GONE = ['forgotten', 'done'];
const isGone = (m) => GONE.includes(m.status) || (m.status === 'replaced' && !!m.changedMs && !isRule(m));
export const TICKED = ['todo', 'idea']; // what can be "done"
// What the founder confirmed for all projects: rules and ways of working, on or off.
const fromRules = () => [...brainRules({ all: true }), ...brainWays({ all: true })];
const sameItem = (a, b) => a.kind === b.kind && plain(a.text) === plain(b.text);
const offPayload = (m) => `off|${rulePayload(m)}`;

// An archived item somebody points at goes back to the memory, in front of what is newer. First in, then out: a crash
// between the two leaves it twice, never lost.
export function bringBack(where, id) {
  const has = (list) => list.some((m) => m?.id === id);
  const old = !has(itemsOf(where)) && itemsOf(where, 'memory-archive').find((m) => m.id === id);
  if (!old) return;
  at(where).update('memory', (list) => { if (!has(list)) list.unshift(old); });
  at(where).update('memory-archive', (list) => { list.splice(0, list.length, ...list.filter((m) => m?.id !== id)); });
}

// Something newer takes the place of an item: it, and the same words saved more than once, go out of force. The mark
// (changedMs) lets the founder bring them back together. to: the id of what is newer.
const inForce = (m) => typeof m?.text === 'string' && statusOf(m) === 'active' && (!isRule(m) || ruleInForce(m));
export function giveWay(list, old, to, by, ms = Date.now()) {
  for (const m of [old, ...list.filter((x) => inForce(x) && x.id !== to && sameItem(old, x))]) Object.assign(m, { status: 'replaced', replacedBy: to, changed: now(), changedBy: by, changedMs: ms });
}
// The same in the other folders of this project, or the old word stays in force there.
export function giveWayElsewhere(store, old) {
  const same = (x) => inForce(x) && sameItem(old, x);
  for (const { store: s } of twins(store)) if (itemsOf(s).some(same)) s.update('memory', (list) => { const m = list.find(same); if (m) giveWay(list, m, idIn(path.dirname(store.root), old.replacedBy), old.changedBy, old.changedMs); });
}

function change(m, status, { by, how, ms }) {
  // A rule loses its signature when it is switched off. offSig shows that the founder once confirmed these very words,
  // so a rule somebody else wrote in the file as "forgotten" cannot be turned on.
  if (isRule(m) && status === 'active') { m.sig = sign(rulePayload(m)); delete m.offSig; }
  else if (isRule(m)) { m.offSig = sign(offPayload(m)); delete m.sig; }
  Object.assign(m, { status, changed: now(), changedBy: by });
  // The mark of being taken out stays after it is taken back, so a second try finds the copies that failed the first time.
  if (status !== 'active') m.changedMs = ms;
  if (status === 'done' && how) m.how = how; else delete m.how;
  if (status === 'active') delete m.replacedBy;
}
// What is in force now in place of an item that gave way, also after more than one step.
function newer(list, m) {
  const byId = new Map(list.filter(Boolean).map((x) => [x.id, x]));
  const seen = new Set();
  let x = m;
  while (x?.replacedBy && !seen.has(x.id)) { seen.add(x.id); x = byId.get(x.replacedBy); }
  return x && x !== m && !isRule(x) && inForce(x) ? x : null;
}

// When what is newer was saved in another folder of the project (giveWayElsewhere): its id, with that folder in it.
function newerElsewhere(list, m) {
  const seen = new Set();
  let x = m;
  while (x?.replacedBy && !x.replacedBy.includes('@') && !seen.has(x.id)) { seen.add(x.id); x = list.find((y) => y?.id === x.replacedBy); }
  return x?.replacedBy?.includes('@') ? x.replacedBy : '';
}

// Sets an item to 'forgotten', 'done' (a to-do or an idea) or back to 'active'. where: a project's store, or 'brain'.
// The same words saved more than once go together, also in "also": the other folders of that project. Taking it back
// brings back what went with it. Only the founder's own buttons call this (changeMemory in hub.mjs), except that a chat
// may tick something off ("remember" with done). Returns the item; throws in the founder's language.
export function setMemory(where, id, status, { by = 'founder', how, also = [] } = {}) {
  const back = status === 'active';
  if (!back && !GONE.includes(status)) throw new Error('唔識呢個做法。');
  if (where === 'brain' && /^[rw]\d+$/.test(id)) {
    const rule = fromRules().find((r) => r.id === id);
    if (!rule || status === 'done') throw new Error('搵唔到呢條規矩。');
    if (rule.status !== (back ? 'active' : 'off') && !switchBrainRule(id, back)) throw new Error('呢條規矩已經變咗，冇改到。');
    return fromRules().find((r) => r.id === id) || rule;
  }
  if (where === 'brain' && /^i\d+$/.test(id)) {
    if (status === 'done') throw new Error('淨係待辦同諗法先可以剔「做完」。');
    if (!switchLoose(id, status)) throw new Error('搵唔到呢樣嘢。');
    return looseItems().find((x) => x.id === id);
  }
  bringBack(where, id);
  const fits = (m, x) => typeof x?.text === 'string' && sameItem(m, x) && (back
    ? isGone(x) && x.changedMs === m.changedMs && (!isRule(x) || verify(offPayload(x), x.offSig))
    : inForce(x));
  // Taken back after something newer had its place: that one goes, and can be taken back the same way.
  let instead = null;
  let away = '';
  const apply = (place, list, m, ms) => {
    const hit = list.filter((x) => fits(m, x));
    if (back && place === where) { const x = newer(list, m); if (x) { giveWay(list, x, m.id, by); instead = { ...x }; } else away = newerElsewhere(list, m); }
    else if (back) {
      const own = away.slice(0, away.indexOf('@'));
      const x = instead ? list.find((y) => inForce(y) && sameItem(instead, y)) : away && idIn(path.dirname(place.root), own) === away ? newer(list, { id: '', replacedBy: own }) : null;
      if (x) { giveWay(list, x, hit[0]?.id || idIn(path.dirname(where.root), m.id), by, instead?.changedMs); instead ||= { ...x }; }
    }
    for (const x of hit) change(x, status, { by, how, ms });
    if (hit.length) (place === 'brain' ? logBrain : (e) => place.log(e))({ agent: by, event: `memory_${back ? 'restored' : status}`, id: hit.map((x) => x.id).join(', '), text: m.text });
  };
  const item = at(where).update('memory', (list) => {
    const m = list.find((x) => x?.id === id && typeof x.text === 'string');
    if (!m) throw new Error('搵唔到呢樣嘢。');
    if (status === 'done' && !TICKED.includes(m.kind)) throw new Error('淨係待辦同諗法先可以剔「做完」。');
    if (m.kind === 'question') throw new Error('呢樣係等緊你答嘅問題，唔喺度改。');
    if (statusOf(m) !== status) {
      if (!fits(m, m)) throw new Error('呢樣已經變咗，冇改到。');
      apply(where, list, m, Date.now());
    }
    return { ...m };
  });
  if (item.changedMs) for (const s of also) s.update('memory', (list) => apply(s, list, item, item.changedMs));
  return instead ? { ...item, instead: instead.text } : item;
}

// The folder an item is in, as allMemory names it: "m3" is here, "m3@old/shop" in another folder of this project.
export function locate(store, id) {
  if (!id.includes('@')) return { where: store, id };
  const own = id.slice(0, id.indexOf('@'));
  const p = twins(store).find(({ dir }) => idIn(dir, own) === id);
  return p ? { where: p.store, id: own } : null;
}

// ── What grew old ────────────────────────────────────
// Problems and facts that chats wrote, not touched for 90 days and not about a task that is still open, move to
// memory-archive.json, where recall still finds them. Everything else stays: what the founder said or decided, and what
// does not say who wrote it. Called with every daily check; an item gets old at midnight, so it moves once a day at most.
const OLD_DAYS = 90;
export function tidy(store, today = now().slice(0, 10)) {
  const cut = new Date(Date.parse(today) - OLD_DAYS * 86400e3).toISOString().slice(0, 10);
  const open = store.read('tasks').filter((t) => !['verified', 'dropped'].includes(t.status));
  const touched = (m) => [m.date, m.last, m.changed].filter((d) => typeof d === 'string').sort().pop() || '';
  const linked = (m) => { const named = new Set([...(m.tags || []), ...m.text.split(/[^\w-]+/)]); return open.some((t) => named.has(t.id) || (t.rules || []).includes(m.id)); };
  const items = itemsOf(store);
  // The highest number stays, so none is given twice.
  const top = Math.max(0, ...items.map((m) => Number(String(m.id).slice(1)) || 0));
  const old = items.filter((m) => ['problem', 'fact'].includes(m.kind) && m.status === 'active' && m.source && !saidByFounder(m)
    && /^\d{4}-\d\d-\d\d/.test(touched(m)) && touched(m).slice(0, 10) < cut && m.id !== `m${top}` && !linked(m));
  if (!old.length) return 0;
  const was = new Map(old.map((m) => [m.id, JSON.stringify(m)]));
  store.update('memory-archive', (list) => { list.splice(0, list.length, ...list.filter((m) => !was.has(m?.id)), ...old); });
  // One that changed since the look above stays, and is found here first.
  const moved = store.update('memory', (list) => {
    const gone = list.filter((m) => was.has(m?.id) && was.get(m.id) === JSON.stringify(m));
    list.splice(0, list.length, ...list.filter((m) => !gone.includes(m)));
    return gone;
  });
  const n = (kind) => moved.filter((m) => m.kind === kind).length;
  store.log({ agent: 'war-room', event: 'memory_tidied', text: `${n('problem')} old problem(s) and ${n('fact')} old fact(s) moved to memory-archive.json` });
  return moved.length;
}

// ── What the founder looks at ────────────────────────
export const KIND_NAME = { rule: '規矩', never: '規矩', way: '做法', decision: '決定', pref: '喜好', fact: '資料', reference: '參考', problem: '問題', idea: '諗法', todo: '待辦', loose: '未分項目' };

// places: [{ dir, name, where }], where dir is 'brain' for what all projects share. What the founder said, decided or
// prefers comes first, the newest first, and each text once per project. q: search instead, also in the archive.
// Returns { items, more, removed }: removed is what was taken out last.
export function memoryList(places, { q = '', most = 20 } = {}) {
  const rows = newestFirst(places.flatMap(({ dir, name, where }) => [
    ...(where === 'brain' ? [...fromRules(), ...looseItems()] : []), ...itemsOf(where).filter((m) => m.kind !== 'way'), ...(q ? archived(where) : []),
  ].filter((m) => KIND_NAME[m.kind]).map((m) => ({ ...m, status: statusOf(m), dir, project: name, inForce: where === 'brain' || !isRule(m) || ruleInForce(m) }))));
  const single = (list) => { const seen = new Set(); return list.filter((m) => { const k = `${m.project}|${m.kind}|${plain(m.text)}`; return !seen.has(k) && seen.add(k); }); };
  const active = single(rows.filter((m) => m.status === 'active' && m.inForce));
  const split = (list, first) => [...list.filter(first), ...list.filter((m) => !first(m))];
  // The very letters they typed come first: one character is too short for search(), but not for them.
  const typed = q.trim().toLowerCase();
  const found = typed
    ? [...new Set([...split(active.filter((m) => m.text.toLowerCase().includes(typed)), (m) => !m.archived), ...search(active, typed, { limit: Infinity }).hits])]
    : split(active, (m) => isRule(m) || ['decision', 'pref', 'reference'].includes(m.kind) || saidByFounder(m));
  const gone = single(rows.filter((m) => isGone(m) || m.status === 'off').sort((a, b) => (b.changedMs || 0) - (a.changedMs || 0)))
    .filter((m) => !active.some((x) => x.project === m.project && sameItem(x, m)));
  return { items: found.slice(0, most), more: Math.max(0, found.length - most), removed: gone.slice(0, 10) };
}
// These very items, in this order, whatever became of them; null for one that is not there.
export const memoryAt = (places, refs) => refs.map(([dir, id]) => {
  const p = places.find((x) => x.dir === dir);
  const m = p && [...(p.where === 'brain' ? [...fromRules(), ...looseItems()] : []), ...itemsOf(p.where), ...archived(p.where)].find((x) => x.id === id);
  return m ? { ...m, status: statusOf(m), dir, project: p.name } : null;
});
