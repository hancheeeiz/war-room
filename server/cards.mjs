// One card for each feature or system of a project: which app or thing it follows, and what the founder decided about it.
// A card holds key points only. It is no file of its own: it is what memory has with that feature's name on it, so a
// newer word takes the place of an older one here as everywhere.
import { allMemory, chatsOwn, newestFirst, notedBy, twins } from './memory.mjs';
import { saidByFounder } from './brain.mjs';

export const KEY_POINT = 300; // characters: one key point, not a report
const HAN = /\p{Script=Han}/u;
const plain = (t) => String(t).toLowerCase().replace(/\s+/g, ' ').trim();
const listed = (s) => { const l = s.read('features'); return Array.isArray(l) ? l.filter((f) => typeof f?.name === 'string') : []; };

// The features, each with every name it goes by, also from the other folders of this project.
export function features(store) {
  const out = new Map();
  for (const f of [store, ...twins(store).map((p) => p.store)].flatMap(listed)) {
    const names = [f.name, ...(Array.isArray(f.aliases) ? f.aliases : [])].map(plain).filter(Boolean);
    const have = [...out.values()].find((x) => names.includes(plain(x.name)) || x.names.includes(plain(f.name)));
    if (have) have.names = [...new Set([...have.names, ...names])]; else out.set(plain(f.name), { name: f.name, names: [...new Set(names)] });
  }
  return [...out.values()];
}
export const featureOf = (store, name) => features(store).find((f) => f.names.includes(plain(name)));

// Makes the card, or adds to the names it goes by. A name another feature has stays with that one.
export function nameFeature(store, name, aliases = []) {
  const have = featureOf(store, name);
  const taken = new Set(features(store).filter((f) => f !== have).flatMap((f) => f.names));
  const more = [name, ...aliases].map((a) => String(a).replace(/\s+/g, ' ').trim().slice(0, 40)).filter((a) => a.length > 1 && !taken.has(plain(a)));
  const title = have?.name || more[0] || String(name).trim();
  store.update('features', (list) => {
    let f = list.find((x) => plain(x.name) === plain(title));
    if (!f) list.push(f = { name: title, aliases: [] });
    f.aliases = [...new Map([...(f.aliases || []), ...more].filter((a) => plain(a) !== plain(title)).map((a) => [plain(a), a])).values()].slice(0, 12);
  });
  return { name: title, isNew: !have };
}

// Which features a text speaks of. A Latin name counts as a whole word, a Chinese one wherever it stands.
const speaksOf = (text, name) => {
  if (HAN.test(name)) return text.includes(name);
  return new RegExp(`(?<![a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(text);
};
export function featuresIn(store, text) {
  const said = plain(String(text).slice(0, 4000));
  return features(store).filter((f) => f.names.some((n) => speaksOf(said, n)));
}

const ON_CARD = ['reference', 'decision', 'pref', 'never', 'rule'];
// What stands on it: what was saved for this feature, and what was tagged with one of its names before there were cards.
export function cardItems(f, memory) {
  const its = (m) => (m.feature ? f.names.includes(plain(m.feature)) : (Array.isArray(m.tags) ? m.tags : []).some((t) => f.names.includes(plain(t))));
  const on = memory.filter((m) => m.status === 'active' && !m.archived && its(m) && (ON_CARD.includes(m.kind) || (m.kind === 'fact' && (m.feature || saidByFounder(m)))));
  const rest = newestFirst(on.filter((m) => m.kind !== 'reference'));
  return { follows: newestFirst(on.filter((m) => m.kind === 'reference')), points: [...rest.filter((m) => !chatsOwn(m)), ...rest.filter(chatsOwn)] };
}
const line = (m, head = '') => { const by = chatsOwn(m) ? ' (chosen by a chat)' : notedBy(m); const t = `- ${head}[${m.id}] ${String(m.date || '').slice(0, 10)} ${m.text.replace(/\s+/g, ' ')}`; return (t.length > 260 ? `${t.slice(0, 259)}…` : t) + by; };
export function cardText(f, memory, most = 6) {
  const { follows, points } = cardItems(f, memory);
  if (!follows.length && !points.length) return '';
  const more = points.length - most;
  return [`Card of "${f.name}":`, ...follows.slice(0, 3).map((m) => line(m, 'FOLLOWS ')), ...points.slice(0, most).map((m) => line(m)), more > 0 ? `- … ${more} more: recall "${f.name}"` : ''].filter(Boolean).join('\n');
}
export const cardIds = (f, memory) => { const { follows, points } = cardItems(f, memory); return [...follows, ...points].map((m) => m.id); };

// What each feature follows, one line each.
export function followsList(store, memory = allMemory(store), most = 15) {
  const known = features(store);
  const of = (m) => known.find((f) => f.names.includes(plain(m.feature)))?.name || m.feature;
  const all = newestFirst(memory.filter((m) => m.status === 'active' && m.kind === 'reference'));
  return all.slice(0, most).map((m) => { const t = `- ${of(m) || '?'}: [${m.id}] ${m.text.replace(/\s+/g, ' ')}`; return t.length > 200 ? `${t.slice(0, 199)}…` : t; });
}

// The founder speaks of an app or a thing something was modelled on, or of something they said before.
const MODEL = /\breferences?\b|\binspired by\b|\bmodell?ed (?:on|after)\b|\bthat app\b|參考|参考|嗰個\s*app|那個\s*app|(?:咩|乜|邊個|什麼)\s*app|\bapp\s*(?:叫|係)?(?:咩|乜|邊)/i;
const BEFORE = /(?:之前|以前|上次|一早|早就|曾經)[^。！？\n]{0,12}(?:講|提|說|用|俾|話)|[講說提]過|唔記得|記唔記得|記得唔|忘記|\bremember (?:when|the|that|what|which|i)\b|\bi (?:already )?(?:told|said|mentioned)\b/i;
export const asksModel = (text) => MODEL.test(String(text).slice(0, 4000));
export const asksBefore = (text) => asksModel(text) || BEFORE.test(String(text).slice(0, 4000));

// What goes to a chat beside the founder's message: the cards of what they speak of. A card is shown again only when it
// changed, or when they ask about what was said. shown: marks of what this chat has seen. look: when they ask about what
// was said, where else to look. Returns { text, look, marks }.
export function cardsFor(store, text, shown = new Set()) {
  const memory = allMemory(store);
  const again = asksBefore(text);
  const marks = [];
  const out = [];
  for (const f of featuresIn(store, text).slice(0, 3)) {
    const card = cardText(f, memory);
    const mark = `card:${f.name}:${cardIds(f, memory).join(',')}`.slice(0, 200);
    if (!card || (shown.has(mark) && !again)) continue;
    marks.push(mark);
    out.push(card);
  }
  // They named no feature, or one whose card says nothing of it: every reference there is.
  if (asksModel(text) && !out.some((c) => c.includes('FOLLOWS '))) {
    const all = followsList(store, memory);
    if (all.length) out.push(`What each feature follows:\n${all.join('\n')}`);
  }
  const look = again ? 'The founder speaks of something they said or used before. If it is not above, look with recall first: it also goes through the old notes and what they typed in earlier chats. Try the words in English and in Chinese. Never guess a name, and say "not recorded" only after that. What you find goes on the card: remember, with feature.' : '';
  return { text: out.join('\n\n'), look, marks };
}
