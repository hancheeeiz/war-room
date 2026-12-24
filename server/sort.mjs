// One message, several things in it, several projects: this sorts them. A small model only points at pieces of what the
// founder wrote and says where each belongs; what is handed on is always cut from the founder's own message here, never
// the model's wording. So a wrong guess can put words in the wrong place, but never put words in the founder's mouth.
import { FROM_FOUNDER } from './brain.mjs';
import { SECRET } from './tools.mjs';
import { likeness } from './store.mjs';

export { FROM_FOUNDER };
export const KINDS = ['do', 'idea', 'remember', 'remind'];
const MAX_PARTS = 30;

// ── Memory the secretary may read ────────────────────
const SHOWN = new Set(['rule', 'never', 'decision', 'pref', 'fact', 'reference', 'idea', 'todo', 'problem']);
const NEWEST = 30;
const FOUND = 25;
const THEIRS = 20; // what the founder said themselves stays in sight longer: it is in their language, a search in English misses it
const LINE = 260;

// The newest things a project knows, plus what matches the words searched for. A project can live in more than one
// folder whose memories have grown apart, so the same sentence is listed once. What a newer word may replace shows its id.
export const REPLACEABLE = ['pref', 'decision', 'fact'];
export function memoryLines(lists, search = '') {
  const seen = new Set();
  const all = lists.flat()
    .filter((m) => m && m.status === 'active' && SHOWN.has(m.kind) && typeof m.text === 'string' && !SECRET.test(m.text))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .filter((m) => { const k = m.text.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const hits = search
    ? all.map((m) => ({ m, n: likeness(`${m.text} ${(m.tags || []).join(' ')}`, search) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, FOUND).map((x) => x.m)
    : [];
  const picked = new Set([...hits, ...all.slice(0, NEWEST), ...all.filter((m) => m.source === FROM_FOUNDER).slice(0, THEIRS)]);
  return all.filter((m) => picked.has(m)).map((m) => `- ${/^m\d+$/.test(m.id) && REPLACEABLE.includes(m.kind) ? `[${m.id}] ` : ''}[${m.kind}] ${String(m.date).slice(0, 10)} ${m.text.replace(/\s+/g, ' ').slice(0, LINE)}`);
}

// ── The founder's own words ──────────────────────────
const LETTER = /[\p{L}\p{N}]/u;
// The letters and digits of a text, each with its place, so spacing and punctuation the model changed do not matter.
function letters(text) {
  let flat = '';
  const at = [];
  for (let i = 0; i < text.length;) {
    const c = String.fromCodePoint(text.codePointAt(i));
    if (LETTER.test(c)) { const low = c.toLowerCase(); flat += low; for (let k = 0; k < low.length; k += 1) at.push([i, i + c.length]); }
    i += c.length;
  }
  return { flat, at };
}

// Every place where a piece stands in the message, as [start, end].
function places(message, piece) {
  const m = letters(message);
  const p = letters(String(piece || '')).flat;
  const out = [];
  if (p) for (let i = m.flat.indexOf(p); i >= 0; i = m.flat.indexOf(p, i + 1)) out.push([m.at[i][0], m.at[i + p.length - 1][1]]);
  return out;
}
export const locate = (message, piece) => places(message, piece)[0] || null;

const isBreak = (s, i) => /[，。！？；\n]/.test(s[i]) || (/[,.;!?]/.test(s[i]) && (i + 1 >= s.length || /\s/.test(s[i + 1])));
const hasBreak = (s) => [...s].some((_, i) => isBreak(s, i));
// Words that turn a sentence around. (唔該, 唔知 and the like do not.)
const NOT = /唔(?!該|知|好意思|記得)|[冇未咪別勿]|不(?!如|過|錯)|千祈|\b(?:never|not|no|stop|without)\b|n['’]t\b/i;
// "Never, ever, push": a clause that is only the "not" belongs to what follows it.
const ONLY_NOT = /^\s*(?:(?:please|and|but|so|never|ever|no|not|do not|don['’]t|千祈|記住|切記|唔好|咪|但係|不過|呀|啊|喇|呢)\s*)+$/i;

// The clause a piece stands in: [start, end] between two breaks.
function clauseOf(message, [start, end]) {
  const back = (i) => { let a = i; while (a > 0 && !isBreak(message, a - 1)) a -= 1; return a; };
  let a = back(start);
  while (a > 0 && /[，,]/.test(message[a - 1])) { const b = back(a - 1); if (!ONLY_NOT.test(message.slice(b, a - 1))) break; a = b; }
  let b = end;
  while (b < message.length && !isBreak(message, b)) b += 1;
  return [a, b];
}

// A piece is widened to the clause it stands in, so "do not" in front of it is never cut off. It does not run into
// another piece, unless a "not" may hold for both: it stands in front of that piece's own words, or an "and" joins
// the two. A long rest of a clause behind the piece
// is left out only when the whole message goes along (near).
const NEAR = 24;
const JOINS = /^\s*(?:同|或者|或|及|、|,|and\b|or\b|nor\b)/i;
function wide(message, span, others, near) {
  const [start, end] = span;
  const [from, to] = clauseOf(message, span);
  const before = Math.max(0, ...others.filter((o) => o[1] <= start).map((o) => o[1]));
  let a = from;
  if (before > from) {
    // What stands before the last piece in front, without the words other pieces hold.
    let loose = '';
    for (let i = from; i < before; i += 1) loose += others.some((o) => o[0] <= i && i < o[1]) ? ' ' : message[i];
    const both = NOT.test(loose) || (NOT.test(message.slice(from, before)) && JOINS.test(message.slice(before, start)));
    if (!both) a = before;
  }
  let b = Math.min(to, ...others.filter((o) => o[0] >= end).map((o) => o[0]));
  if (b - end > near) b = end;
  // What stands after an "and" already leads to the next piece.
  const and = b < to ? message.slice(end, b).search(/\s*(?:同埋|跟住|然後|仲有|另外|\band\b|\bthen\b)/i) : -1;
  if (and >= 0) b = end + and;
  while (b > end && /\s/.test(message[b - 1])) b -= 1;
  while (a < start && !LETTER.test(String.fromCodePoint(message.codePointAt(a))) && /[\s，。！？；、,.;!?]/.test(message[a])) a += 1;
  return [a, b];
}
export const widen = (message, span, others = [], near = NEAR) => message.slice(...wide(message, span, others, near)).trim();

// The clauses a piece most likely means when the model changed a word or two of it: most of its neighbouring pairs of
// letters stand there, and in no other clause. When too much of it stands nowhere, it is not certain (null).
function nearly(message, piece) {
  const pairs = (t) => { const f = letters(t).flat; return new Set(Array.from({ length: Math.max(0, f.length - 1) }, (_, i) => f.slice(i, i + 2))); };
  const want = pairs(String(piece || ''));
  if (want.size < 4) return null;
  const found = [];
  for (let i = 0; i < message.length;) {
    const [, b] = clauseOf(message, [i, i]);
    if (LETTER.test(message.slice(i, b))) { const have = pairs(message.slice(i, b)); found.push({ span: [i, b], have, n: [...want].filter((x) => have.has(x)).length / want.size }); }
    i = b + 1;
  }
  if (!found.length) return null;
  const top = found.reduce((best, x, i) => (x.n > found[best].n ? i : best), 0);
  // The clauses beside it belong to the piece too when most of each stands in it ("…, except the home page").
  const belongs = (x) => !!x && x.have.size > 0 && [...x.have].filter((y) => want.has(y)).length / x.have.size >= 0.6;
  let [a, b] = [top, top];
  while (belongs(found[a - 1])) a -= 1;
  while (belongs(found[b + 1])) b += 1;
  if (found.some((x, i) => (i < a || i > b) && x.n > found[top].n - 0.2)) return null;
  const all = new Set(found.slice(a, b + 1).flatMap((x) => [...x.have]));
  const held = [...want].filter((x) => all.has(x)).length / want.size;
  return held >= (hasBreak(String(piece).trim().slice(0, -1)) ? 0.8 : 0.6) ? [found[a].span[0], found[b].span[1]] : null;
}

// ── Reading what the model said ──────────────────────
const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const nameWords = (s) => String(s || '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// The project meant by a name: exactly, or the only one with those whole words in its name ("cat" is not "Catalog").
export function projectNamed(list, name) {
  const n = plain(name);
  if (!n) return null;
  const exact = list.filter((p) => plain(p.name) === n);
  if (exact.length === 1) return exact[0];
  const holds = (p) => {
    if (/\p{Script=Han}/u.test(n)) return n.length >= 2 && plain(p.name).includes(n);
    const w = nameWords(p.name);
    return n.length >= 3 && w.some((_, i) => w.some((__, j) => j >= i && w.slice(i, j + 1).join('') === n));
  };
  const some = list.filter(holds);
  return some.length === 1 ? some[0] : null;
}

// Does a text name this project, by a word no other project has?
const COMMON = new Set(['the', 'app', 'project', 'game', 'site', 'web', 'new', 'and']);
function names(text, project, projects) {
  const all = (p) => new Set([...nameWords(p.name), ...String(p.name).toLowerCase().split(/[^\p{L}\p{N}]+/u)]);
  const others = projects.filter((p) => p.name !== project.name).map(all);
  const low = text.toLowerCase();
  return [...all(project)].some((w) => {
    if (COMMON.has(w) || others.some((o) => o.has(w))) return false;
    if (/\p{Script=Han}/u.test(w)) return w.length >= 2 && low.includes(w);
    return w.length >= 3 && new RegExp(`(?<![a-z0-9])${w}(?![a-z0-9])`).test(low);
  });
}

const kindOf = (p) => String(p?.kind || '').trim().toLowerCase();
const listOf = (raw) => (Array.isArray(raw) ? raw : []).filter((p) => p && typeof p === 'object');
const ALL_PROJECTS = '*';

// What to do with each piece: { kind, project (a known one, or null), about (the name given when it is none), words,
// everywhere (it holds for every project), exact (false: the founder's own words for it were not found, so words is the
// whole message), at (where it stands), replaces (the id of what they changed their mind about; the hub checks it), when
// (the time of a reminder as the model read it; reminders.mjs checks it) }.
// only: the founder put this project's name in front. Work for another project they also name still goes there.
// usual: the project they spoke of last; work that names no project goes to it, because work must reach somebody.
export function readParts(raw, message, projects, { only = null, usual = null } = {}) {
  const pieces = listOf(raw).filter((p) => KINDS.includes(kindOf(p))).slice(0, MAX_PARTS).map((p) => {
    const named = projectNamed(projects, p.project);
    const kind = kindOf(p);
    const project = only && !(named && named.name !== only.name && names(message, named, projects)) ? only : named || (kind === 'do' && !plain(p.project) ? usual : null);
    return { kind, project, everywhere: !project && String(p.project).trim() === ALL_PROJECTS, about: project || !plain(p.project) ? '' : String(p.project).replace(/\s+/g, ' ').trim().slice(0, 40), all: places(message, p.words), said: p.words, span: null, replaces: kind === 'remember' && /^[mb]\d+$/.test(p.replaces) ? p.replaces : undefined, when: kind === 'remind' ? String(p.at ?? '') : undefined };
  });
  // Words that stand in the message more than once: the place that names the piece's project, then one no piece has yet.
  for (const x of [...pieces].sort((a, b) => a.all.length - b.all.length)) {
    const taken = pieces.filter((y) => y !== x && y.span).map((y) => y.span);
    const worth = (s) => (x.project && names(message.slice(...clauseOf(message, s)), x.project, projects) ? 2 : 0) + (taken.some((t) => s[0] < t[1] && t[0] < s[1]) ? 0 : 1);
    x.span = x.all.reduce((best, s) => (!best || worth(s) > worth(best) ? s : best), null) || nearly(message, x.said);
  }
  // Work that also takes in an idea or a reminder next to it gives that part up: neither is an order.
  for (const x of pieces) if (x.span && x.kind === 'do') for (const y of pieces) {
    if (!y.span || !['idea', 'remind'].includes(y.kind) || y.span[0] < x.span[0] || y.span[1] > x.span[1]) continue;
    const front = message.slice(x.span[0], y.span[0]);
    const back = message.slice(y.span[1], x.span[1]);
    if (!LETTER.test(front) && LETTER.test(back) && hasBreak(back.slice(0, back.search(LETTER)))) x.span = [y.span[1] + back.search(LETTER), x.span[1]];
    else if (LETTER.test(front) && !LETTER.test(back) && hasBreak(front.match(/[^\p{L}\p{N}]*$/u)[0])) x.span = [x.span[0], y.span[0]];
  }
  // One sentence with one thing in it: then the whole message is what they meant.
  const single = !hasBreak(message.trim().slice(0, -1)) && listOf(raw).length === 1;
  const out = [];
  for (const { kind, project, everywhere, about, span, replaces, when } of pieces) {
    const at = span ? wide(message, span, pieces.map((y) => y.span).filter((s) => s && s !== span), kind === 'do' ? NEAR : Infinity) : [0, message.length];
    const words = message.slice(...at).trim();
    if (!out.some((o) => o.words === words && o.kind === kind && o.project?.name === project?.name && o.when === when)) out.push({ kind, project, about, everywhere, words, exact: !!span || single, at, ...(replaces && { replaces }), ...(when !== undefined && { when }) });
  }
  return out;
}

// Pieces the model gave that cannot be used (too many, or a kind that does not exist), in the founder's own words.
export function refusedParts(raw, message) {
  const list = listOf(raw);
  const used = new Set(list.filter((p) => KINDS.includes(kindOf(p))).slice(0, MAX_PARTS));
  return list.filter((p) => !used.has(p)).map((p) => locate(message, p.words)).filter(Boolean).map((at) => ({ words: widen(message, at), at }));
}

// What is left of the message that no piece holds, when it is more than a few words.
const FEW = 10;
const size = (t) => (t.match(/\p{Script=Han}/gu) || []).length + 2 * (t.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}]+/gu) || []).length;
export function leftOver(message, parts) {
  const held = parts.map((p) => p.at).sort((x, y) => x[0] - y[0]);
  const out = [];
  let from = 0;
  for (const [a, b] of [...held, [message.length, message.length]]) { if (a > from) out.push(message.slice(from, a)); from = Math.max(from, b); }
  return out.map((t) => t.replace(/^[^\p{L}\p{N}]+/u, '').trim()).filter((t) => size(t) >= FEW);
}
