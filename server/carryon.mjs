// Carry on until it is done. When a chat meant to stop but still holds a task it took (claimed, or sent back as
// rejected), the war room tells it, in the same chat, to carry on: same conversation, same memory, nothing starts
// over. It lets the chat stop when the task is reported, when it waits on the founder (an approval or a question),
// or after a few pushes in a row on the same task, so a stuck chat never loops and never burns the plan.
import fs from 'node:fs';
import path from 'node:path';
import { FLOOR, projectName } from './brain.mjs';
import { busy, chatReach, namesOf, workName } from './chats.mjs';
import { allMemory, newestFirst, rulesInForce, search, wayFor, wayNote } from './memory.mjs';
import { addGoalNews, isNight, tell } from './night.mjs';
import { now } from './store.mjs';
import { SECRET as KEYS, agentSecret, saysSecret } from './tools.mjs';
import { roomForWay } from './ways.mjs';

const DEFAULT_MAX = 8;
const held = (store, name) => (name ? store.read('tasks').filter((t) => t.agent === name && ['claimed', 'rejected'].includes(t.status)) : []);
const heldKey = (tasks) => tasks.map((t) => `${t.id}:${t.status}`).join(',');

// The founder stopped this chat: it is not pushed on the tasks it holds either.
export function leaveTasks(store, chat) {
  const mine = held(store, chat.name);
  if (mine.length) store.update('chats', (chats) => { if (chats[chat.id]) chats[chat.id].carry = { key: heldKey(mine), n: 0, gaveUp: now() }; });
}

// The turn of a chat broke off (broke.mjs). Did that leave work it would have been sent on with: a 做到完 that was not
// at rest, or a task it holds? Not one the founder stopped, or one it was already sent on with too often.
export function unfinished(store, chat) {
  if (chat.goal && !chat.goal.rest) return true;
  const left = chat.carry?.gaveUp ? chat.carry.key.split(',') : [];
  return held(store, workName(store, chat)).some((t) => t.status === 'claimed' && !left.includes(`${t.id}:${t.status}`));
}
// Or something the founder sent it from the phone or the page, not answered, or handed over in that very turn?
const RECENT = 2 * 86400e3;
export function leftUndone(store, chat) {
  const time = (date) => Date.parse(String(date || '').replace(' ', 'T')) || 0; // whole minutes
  const phone = (m) => m.from === 'founder' && m.wake && (m.deliveredTo || []).includes(chat.id)
    && (m.open ? Date.now() - time(m.date) < RECENT : m.answer && chat.endedMs && time(m.closed) > chat.endedMs - 60e3);
  return unfinished(store, chat) || store.read('messages').some(phone);
}
// Is this break told on its own (rounds.mjs)? One the war room started itself nobody can open, and the commander sees it.
export const tellsBreak = (store, chat) => !!chat.broke && !(chat.background && chat.broke.kind !== 'limit') && leftUndone(store, chat);

// It stops because it has just reported its task: the commander's chat checks that now, and the founder hears how it ends.
// Until then "it stopped" tells them nothing. When that chat is not there to check, it is said as for any other chat.
const JUST_NOW = 5 * 60e3;
export function handedIn(store, chat, nowMs = Date.now()) {
  const name = workName(store, chat);
  if (!name || !['working', 'listening'].includes(chatReach(store, store.config().commanderChat))) return;
  const fresh = (t) => t.agent === name && t.status === 'reported' && nowMs - Date.parse(String(t.report?.date).replace(' ', 'T')) < JUST_NOW;
  if (store.read('tasks').some(fresh)) addGoalNews({ kind: 'silent', chat: chat.id, project: projectName(store), at: nowMs });
}

export function carryOn(store, chat) {
  const cfg = store.config();
  if (cfg.carryOn === false || !chat?.name) return null;
  const mine = held(store, chat.name);
  if (!mine.length) return null;
  // Waiting on the founder is a good reason to stop: the answer, not another push, is what is missing.
  const names = [chat.name, chat.title].filter(Boolean);
  const asking = store.read('approvals').some((a) => a.status === 'pending' && !a.quiet && names.some((n) => String(a.agent || '').includes(n)))
    || store.read('memory').some((m) => m.kind === 'question' && m.status === 'active' && m.source === chat.name);
  if (asking) return null;
  const max = Number.isFinite(cfg.carryOnMax) ? cfg.carryOnMax : DEFAULT_MAX;
  const key = heldKey(mine);
  const before = store.read('chats')[chat.id]?.carry;
  const n = before?.key === key ? before.n : 0;
  if (before?.key === key && before.gaveUp) return null;
  if (n >= max) {
    store.update('chats', (chats) => { if (chats[chat.id]) chats[chat.id].carry = { key, n, gaveUp: now() }; });
    store.log({ agent: 'war-room', event: 'carry_on_gave_up', text: `${chat.name} did not finish ${mine.map((t) => t.id).join(', ')} after ${max} pushes` });
    const what = mine.map((t) => `「${String(t.title || t.id).slice(0, 60)}」`).join('、');
    const project = projectName(store);
    try { tell(`⏸ 【${project}】${chat.title || chat.name} 做極都未完：${what}。\n想佢再做，喺個 chat 講「繼續」。`, { project, needs: true, chat: chat.id, key: `carry:${chat.id}:${key}:${now().slice(0, 10)}` }); } catch {}
    return null;
  }
  store.update('chats', (chats) => { if (chats[chat.id]) chats[chat.id].carry = { key, n: n + 1, at: now() }; });
  store.log({ agent: 'war-room', event: 'carry_on', text: `${chat.name}: ${mine.map((t) => t.id).join(', ')} (${n + 1}/${max})` });
  return [
    `War room: you still hold ${mine.map((t) => `${t.id} "${String(t.title || '').slice(0, 80)}"${t.status === 'rejected' ? ' (sent back)' : ''}`).join(', ')}. Carry on in this chat until its done check passes, then report_done with the evidence.`,
    'If you need the founder\'s yes or a decision, use request_approval or ask_founder and say what is blocked, then stop. Do not stop for any other reason.',
    `(carry-on ${n + 1} of ${max})`,
  ].join('\n');
}

// ── 做到完：a goal the founder gives one chat, in that chat ──
// "做到完：add search" (or just 做到完, for the work already under way). Each time the chat means to stop it is sent
// on, until it says the goal is done (when it changed files, a fresh helper has to have tried the result; else it is
// asked once to check that against real evidence), says it waits on the founder, or has used its turns. The founder's
// next message gives it fresh turns; "唔使做到完" ends it.
// Work the founder gives from the phone or the page runs the same way (goalFromMessages).
// On the chat's record: goal { text, n: pushes used, since, sinceMs, checked: it said "done" once, asks: times its
// "done" was sent back for a test or a helper, edited: it changed files, phone: it began with words from the phone,
// msgIds: those messages, rest: why the chat may lie still ('founder' | 'others' | 'paused') }.
const GOAL = /^\s*做到完(?:\s*[:：]\s*|\s+|$)([\s\S]*)$/;
const GOAL_OFF = /^\s*(唔使做到完|停止做到完)\s*[。.!！]?\s*$/;
const DONE = /^\W*目標完成\s*[:：]/m;
const WAITING = /^\W*等你決定\s*[:：]/m;
const OTHERS = /^\W*等其他\s*chat\s*[:：]/im;
const GO_ON = /^\s*(繼續|再做|continue|go on)\s*[。.!！]?\s*$/i;
const GOAL_MAX = 20;
const GOAL_MAX_NIGHT = 60; // no one is there to say "go on"
const NO_WORK_MAX = 4; // from the phone, and still nothing was changed or handed out: perhaps only a question
const MAX_ASKS = 2; // then "done" is taken, and the founder reads what was not checked: a chat is never trapped here
const NOTE_ROOM = 9000; // what a hook may hand to a chat in one go is about 10,000 characters
const ASLEEP = ' The founder is asleep and wants to find this finished in the morning. Keep going. If an approval is not answered, leave that one thing and finish everything else; never look for a way around it.';
// Words that look like a key, a card or a password never leave for the phone.
const SECRET = /(sk-[a-z0-9]{10,}|AKIA[0-9A-Z]{12,}|-----BEGIN|\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b|(password|token|secret|密碼)\s*[:=：])/i;
const HOW = [
  'The founder wants to be handed something that works, not questions or half-finished work.',
  'Do not ask which option, whether to go on, or for a review along the way. Decide the way the founder would, in this order: (1) what they said in this chat; (2) the war room\'s memory: before each real choice use recall, more than once and with English words too, since most of it is written in English (kinds decision, pref, rule and never); the newest decision wins; (3) nothing recorded: what they chose, approved or turned down in similar cases before. The safest or quickest option is not the answer just because it is safe or quick.',
  'At the end list the choices that mattered, each with what it follows (a memory id, or their words), and mark the ones you had to guess. When the founder corrects one, save it with remember (kind pref), so it is known next time.',
  'If one part is blocked, finish every other part first.',
  'Done means tested. After your last change run the project\'s own checks (tests, type check, build, whatever it has) and use the thing itself the way the founder would. If anything fails, including something your own fix broke, find the cause, fix it and run everything again, round after round, until it all passes. Never delete, skip or loosen a test to make it pass. A failure that was there before you started and has nothing to do with the goal: say so, with proof.',
  'Then end your reply with a line "目標完成：" and the evidence: which checks ran after the last change, and their result.',
  'When the result is something to look at, send one picture of it with send_to_founder.',
  'Only when nothing else is left to do without the founder (a login, a password, money, an approval the war room or Claude requires, or something that cannot be undone), end with a line "等你決定：" and that one thing.',
  'Only when all that is left is in the hands of another chat or a team member, end with a line "等其他 chat：" and who does what; you are called when they stop.',
  'Write those lines in Traditional Chinese, in words the founder understands: they read them on their phone.',
  'The goal gives no new permissions: approvals work as always, and never go around one.',
].join(' ');

const setGoal = (store, id, goal) => store.update('chats', (chats) => { if (!chats[id]) return; if (goal) chats[id].goal = goal; else delete chats[id].goal; });
// A goal that goes on: not brought back when the founder has stopped it at this very moment.
const keepGoal = (store, id, goal) => store.update('chats', (chats) => { if (chats[id]?.goal) chats[id].goal = goal; });
const fresh = (goal) => ({ ...goal, n: 0, checked: false, asks: undefined, rest: undefined });
// The one who checks is not the one who made it.
const helper = (goal) => `Start one fresh helper with the Agent tool (model: ${FLOOR.test(goal.text) ? 'opus' : 'sonnet'}) and wait for its answer: it may read and run, not edit. Give it only the goal and the list of changed files, not your reasoning. It must try the result itself, and say PASS or list what fails, in short plain Traditional Chinese. Fix what it finds, and test again. Then write "目標完成：" with its verdict word for word.`;

// The founder's messages a goal came from, as long as nobody closed them. reply: what the founder reads as the answer.
const stillOpen = (goal) => (m) => m.open && (goal.msgIds || []).includes(m.id);
function closeMessages(store, goal, by, reply) {
  if (!store.read('messages').some(stillOpen(goal))) return 0;
  return store.update('messages', (all) => {
    const open = all.filter(stillOpen(goal));
    for (const m of open) Object.assign(m, { open: false, closedBy: by, closed: now(), ...(reply && { reply }) });
    return open.length;
  });
}

// Tells one goal of a chat from the next.
export const goalSince = (goal) => goal.sinceMs || goal.since;
// The founder stops it. Returns the goal, or null when there was none.
export const endsGoal = (text) => GOAL_OFF.test(text);
export function endGoal(store, chat) {
  const goal = store.read('chats')[chat.id]?.goal;
  if (!goal) return null;
  setGoal(store, chat.id, null);
  closeMessages(store, goal, 'founder');
  store.log({ agent: 'founder', event: 'chat_goal_stopped', text: chat.title || chat.id });
  return goal;
}

// Work given to others since the goal began.
function handedOut(store, chat, goal) {
  const names = namesOf(store, { ...store.read('chats')[chat.id], id: chat.id });
  const since = (t) => [t.created, t.reassigned].some((d) => d && d >= goal.since);
  return store.read('tasks').filter((t) => !names.includes(t.agent) && since(t));
}
// Is there anybody to wait for? Such a task that is still to be done, or another chat at work in this project.
export function waitsOn(store, chat, goal) {
  return handedOut(store, chat, goal).some((t) => ['open', 'claimed', 'rejected'].includes(t.status))
    || Object.values(store.read('chats')).some((c) => c.id !== chat.id && busy(c));
}
// They have stopped, so the chat that waited for them goes on (see wake.mjs). Counted as a push, so it always ends.
export function backToGoal(store, chat) {
  return store.update('chats', (chats) => {
    const goal = chats[chat.id]?.goal;
    if (goal?.rest !== 'others') return null;
    delete goal.rest;
    goal.n += 1;
    return { text: `War room: the chats you were waiting for have stopped or reported (the founder did not type this). ${aim(goal)} Look at what they did (war_room_status, read_messages), check it yourself, and carry on to the end.` };
  });
}

const cut = (t) => (t.length > 1500 ? `${t.slice(0, 700)} … ${t.slice(-750)}` : t);
const aim = (goal) => (goal.text ? `The founder's goal for this chat: "${cut(goal.text)}".` : 'The founder asked for the work under way here to be finished.');
const numbers = (ids) => ids.map((id) => `#${id}`).join(', ');
// A question from the phone ends with its answer; only real work goes on until 目標完成.
const closing = (ids) => `About ${numbers(ids)} from the founder: if it is only a question, or needs no work, close it with read_messages and the answer as its reply, and stop. Otherwise do not close it yourself: your "目標完成：" line is sent to them as its reply.`;

// What is already known about how the founder likes things, handed over with the goal: their latest preferences, and
// the decisions that share words with the goal, and a way of working that fits it, in at most this many characters. The
// chat looks up the rest itself with recall.
function known(store, words, room = NOTE_ROOM - HOW.length) {
  const all = allMemory(store);
  const everywhere = (m) => m.from === 'all projects';
  const prefs = newestFirst(all.filter((m) => m.kind === 'pref'));
  const close = search([...all.filter((m) => m.kind === 'decision'), ...rulesInForce(store)], words, { limit: 8 }).hits;
  const list = [...new Map([...prefs.filter((m) => !everywhere(m)).slice(0, 12), ...close, ...prefs.filter(everywhere).slice(0, 8)].map((m) => [m.id, m])).values()];
  let left = room - 150;
  const fits = wayFor(words);
  const way = fits && wayNote(fits).length < left ? `\n\n${wayNote(fits)}` : '';
  left -= way.length;
  const lines = list.map((m) => `- [${m.id}] ${m.kind}, ${m.date}: ${m.text.slice(0, 200)}`).filter((l) => (left -= l.length + 1) >= 0);
  return way + (lines.length ? `\n\nFrom memory (what the founder said or chose before; a part of it, recall has the rest):\n${lines.join('\n')}` : '');
}

// The founder's message, as the chat receives it. Returns a note for the chat, or null.
export function goalFromPrompt(store, chat, prompt) {
  const text = String(prompt || '');
  if (GOAL_OFF.test(text)) return endGoal(store, chat) && 'War room: the founder ended "做到完" for this chat. Stop when your turn is done, as usual.';
  const has = store.read('chats')[chat.id]?.goal;
  const m = text.match(GOAL);
  if (m) {
    const words = m[1].trim().slice(0, 2000);
    // What they gave from the phone and is not done yet stays part of it.
    const open = store.read('messages').filter(stillOpen(has || {})).map((x) => x.id);
    setGoal(store, chat.id, { text: [words, open.length && has.text].filter(Boolean).join('\n另外：'), n: 0, since: now(), sinceMs: Date.now(), ...(open.length && { msgIds: open }) });
    store.log({ agent: 'founder', event: 'chat_goal', text: `${chat.title || chat.id}: ${words.slice(0, 200) || '(the work under way)'}` });
    return `War room: the founder wants this carried through to the end in this chat${words ? '' : ' (the work already under way here)'}. ${HOW}${known(store, words)}`;
  }
  if (has) setGoal(store, chat.id, fresh(has));
  return null;
}

// Messages the chat has just been given (takeMessages). Work the founder gave from the phone or the page becomes its
// goal, or joins the one it is on. Only founderSays marks such a message: no tool a chat can call does. Returns a note
// for the chat, or null. Off with "phoneGoals": false.
export function goalFromMessages(store, chat, msgs) {
  const cfg = store.config();
  const mine = msgs.filter((m) => m.from === 'founder' && m.goal && m.words);
  if (!mine.length || cfg.carryOn === false || cfg.phoneGoals === false) return null;
  const has = store.read('chats')[chat.id]?.goal;
  const ids = mine.map((m) => m.id);
  const words = mine.map((m) => m.words.trim()).filter((w) => !has || !GO_ON.test(w)).join('\n').slice(0, 4000);
  setGoal(store, chat.id, has
    ? { ...fresh(has), text: words ? `${has.text || 'The work that was already under way here'}\n另外：${words}` : has.text, msgIds: [...(has.msgIds || []), ...ids] }
    : { text: words, phone: true, msgIds: ids, n: 0, since: now(), sinceMs: Date.now() });
  store.log({ agent: 'founder', event: 'chat_goal', text: `${chat.title || chat.id} (from the phone): ${words.slice(0, 200)}` });
  const how = closing(ids);
  if (has) return `War room: this is added to the goal you are already on in this chat: carry both through to the end. ${how}`;
  const told = `War room: the founder wants what they ask here carried through to the end, until it works. ${how} For work: ${HOW}`;
  return told + known(store, words, NOTE_ROOM - told.length - mine.reduce((n, m) => n + m.text.length, 0));
}

// The chat means to stop. look: what its record shows (workSince). Returns what sends it on, or null to let it stop.
export function goalOnStop(store, chat, said, look, at = Date.now()) {
  const cfg = store.config();
  const goal = store.read('chats')[chat.id]?.goal;
  if (!goal || cfg.carryOn === false) return null;
  const text = String(said || '');
  const night = isNight(at);
  const { edited: changed = false, tested = true, checked = false, helped = false } = look || {};
  const edited = changed || !!goal.edited;
  const worked = edited || handedOut(store, chat, goal).length > 0;
  const open = store.read('messages').filter(stillOpen(goal)).map((m) => m.id);
  // How it ended, for the founder's phone: the part of the chat's own words that says so.
  const ending = (mark, most = 300) => {
    const words = text.slice(text.search(mark)).replace(/^\W*(目標完成|等你決定)\s*[:：]\s*/, '');
    return SECRET.test(words) || KEYS.test(words) ? '' : words.trim().slice(0, most);
  };
  // 'silent': nothing for the founder to read; Telegram then does not say "it stopped" either.
  const news = (kind, words = '') => { try { addGoalNews({ kind, dir: path.dirname(store.root), chat: chat.id, title: chat.title || 'chat', project: projectName(store), goal: goal.text.slice(0, 120), since: goalSince(goal), words, at }); } catch {} };
  const rest = (why) => { keepGoal(store, chat.id, { ...goal, rest: why, ...(edited && { edited }) }); return null; };
  const end = (how) => { setGoal(store, chat.id, null); store.log({ agent: 'war-room', event: 'chat_goal_done', text: `${chat.title || chat.id} ${how}` }); return null; };

  if (WAITING.test(text)) { news('waiting', ending(WAITING)); return rest('founder'); }
  const most = Number.isFinite(cfg.goalTurns) ? cfg.goalTurns : night ? GOAL_MAX_NIGHT : GOAL_MAX;
  const max = goal.phone && !worked ? Math.min(most, NO_WORK_MAX) : most;
  const others = OTHERS.test(text);
  if (others && goal.n < max && waitsOn(store, chat, goal)) { news('silent'); return rest('others'); }
  // It was only a question: the answer is on its way to them as the reply.
  if (goal.phone && !open.length && !worked) { news('silent'); return end('answered'); }

  const done = DONE.test(text);
  // "Done" does not count while files were changed after the last check it ran: nothing has tested them.
  const untested = done && !tested;
  // Nor, when it changed files, before a helper has looked at the last change. Off with "secondCheck": false.
  const second = edited && cfg.secondCheck !== false;
  const asks = goal.asks || 0;
  const unseen = done && second && !checked && !(asks && helped);
  const missing = [untested && '未見有測試', unseen && '未經第二個 chat 檢查'].filter(Boolean);
  if (done && (missing.length ? second && (asks >= MAX_ASKS || goal.n >= max) : second || goal.checked)) {
    end(`after ${goal.n} pushes${missing.length ? `, without ${[untested && 'a test', unseen && 'a second check'].filter(Boolean).join(' and ')} since its last change` : ''}`);
    const but = missing.length ? `\n（最後改動之後，${missing.join('，亦')}）` : '';
    // What came from the phone gets this as its reply. The reply and the goal's own news would say the same thing twice.
    const replied = closeMessages(store, goal, 'war-room', `做完咗：${ending(DONE, 1200) || '詳情喺電腦嗰個 chat 睇。'}${but}`);
    news(replied ? 'silent' : 'done', `${ending(DONE)}${but}`.trim());
    return null;
  }
  if (goal.n >= max) {
    if (goal.rest === 'paused') return null;
    store.log({ agent: 'war-room', event: 'chat_goal_paused', text: `${chat.title || chat.id}: ${max} pushes used` });
    news('paused');
    return rest('paused');
  }
  keepGoal(store, chat.id, { ...goal, n: goal.n + 1, checked: done, ...(missing.length && { asks: asks + 1 }), rest: undefined, ...(edited && { edited }) });
  const what = aim(goal);
  const count = `(${goal.n + 1} of ${max})`;
  // Sent back before and still changed since, so there was something to find out; and after this one no "done" is sent back.
  let save = '';
  try { if (second && asks && asks + 1 >= MAX_ASKS && roomForWay(store)) save = ' If the way you got there would help next time, save it with save_way before that last line.'; } catch {}
  if (untested) return `War room: ${what} You said it is done, but files were changed after the last check you ran, so nothing has tested them. Run the project's checks and try the result now, fix whatever fails, and run them again until all pass.${unseen ? ` When they pass: ${helper(goal)}` : ''} ${HOW}${save} ${count}`;
  if (unseen) return `War room: ${what} You said it is done. ${asks ? 'No helper has looked at it since your last change.' : 'Before the founder hears that, somebody who did not make it has to try it.'} ${helper(goal)} ${HOW}${save} ${count}`;
  if (done) return `War room: ${what} You said it is done. Check that once now: go through each part and look at real evidence (run it, test it, open it). Fix what is missing, and check your choices against memory (recall). ${HOW}`;
  return [
    `War room: ${what} It is not finished yet.`,
    others ? 'No other chat is at work on it now, so there is nobody to wait for: carry on yourself.' : 'Carry on with the next step.',
    ...(open.length ? [closing(open)] : []),
    `${HOW}${night ? ASLEEP : ''} ${count}`,
  ].join(' ');
}

// The end of the chat's own record, newest entry first.
function recordBackwards(file, bytes) {
  try {
    const size = fs.statSync(file).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
    return buf.toString('utf8').split('\n').reverse().flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  } catch { return []; }
}
const parts = (r) => (r.type === 'assistant' && Array.isArray(r.message?.content) ? r.message.content : []);

// What the chat last said: from the hook when it gives it, else from its record.
export function lastSaid(input = {}) {
  if (typeof input.last_assistant_message === 'string') return input.last_assistant_message;
  for (const r of recordBackwards(input.transcript_path, 400e3)) {
    const t = parts(r).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (t) return t;
  }
  return '';
}

// The end of what a chat said, fit for the founder's phone: without the lines that look like a key, a card or a
// password. The value may stand on the line after its name ("Password:"), so that one goes too.
const secret = (t) => SECRET.test(t) || agentSecret(t) || saysSecret(t);
const NAMES_ONE = /(password|passcode|token|secret|key|密碼)\W{0,3}[:=：]\W{0,3}$/i;
export function publicWords(text, most = 300) {
  const lines = String(text || '').replace(/-----BEGIN[\s\S]*?(-----END[^\n]*|$)/g, '').split('\n').map((l) => l.trimEnd()).filter(Boolean);
  const kept = lines.filter((l, i) => !secret(l) && !NAMES_ONE.test(lines[i - 1] || '')).join('\n').trim();
  if (secret(kept)) return '';
  return (kept.length > most ? `…${kept.slice(1 - most)}` : kept).replace(/^…[\uDC00-\uDFFF]/, '…');
}

// Does this shell command try something out? Looking at files, committing or installing does not, whatever words stand in it.
const CHECKS = /\b(tests?|type-?check|tsc|lint|eslint|build|vitest|jest|pytest|node|python3?|curl|xcodebuild|make)\b|\b(npm|pnpm|yarn|bun) run\b|^\.\//i;
const LOOKS = /^(cd|ls|cat|head|tail|less|wc|diff|grep|rg|find|git|gh|echo|printf|sed|awk|cp|mv|rm|mkdir|touch|chmod|which|open|sleep|kill|pkill|\[|test\s+-\w|(npm|pnpm|yarn|bun)\s+(i|install|ci|add|remove)|\S+\s+(--version|-v)$)(?![\w-])/i;
export function isCheck(command) {
  // What is written into a file, and quoted words (but not a command in quotes: bash -c "npm test"), are not run.
  const run = String(command || '').replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\s|$)/g, '').replace(/(\b(?:ba|z)?sh\s+-l?c\s+)?(["'])[\s\S]*?\2/g, (all, c) => (c ? `; ${all.slice(c.length + 1, -1)}` : '""'));
  return run.split(/&&|\|\||[;|\n]/).map((s) => s.replace(/^[\s(]*(?:(?:\w+=\S*|env|time|timeout\s+\S+|if|then|else|do)\s+)*/, '').trim()).some((s) => CHECKS.test(s) && !LOOKS.test(s));
}

// What the chat's record shows, read once from the end. edited: project files were changed with the edit tools since the
// goal began (notes do not count). After the last change: tested: a check, browser or simulator step; checked: a helper
// that was asked for a PASS; helped: any helper.
const EDITS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const RUNS = /browser|chrome|simulator|computer-use|terminal/i;
const HELPER = /^(Agent|Task)$/;
export function workSince(input = {}, goal = {}) {
  const from = goal.sinceMs || Date.parse(String(goal.since || '').replace(' ', 'T')) || 0;
  const seen = { tested: false, checked: false, helped: false };
  for (const r of recordBackwards(input.transcript_path, 4e6)) {
    for (const c of [...parts(r)].reverse()) {
      if (c.type !== 'tool_use') continue;
      if (c.name === 'Bash' ? isCheck(c.input?.command) : RUNS.test(c.name)) seen.tested = true;
      if (HELPER.test(c.name)) { seen.helped = true; if (/\bPASS\b/.test(c.input?.prompt || '')) seen.checked = true; }
      if (EDITS.test(c.name) && !/\.(md|txt)$/i.test(String(c.input?.file_path || c.input?.notebook_path || ''))) return { edited: !r.timestamp || Date.parse(r.timestamp) >= from, ...seen };
    }
  }
  return { edited: false, ...seen, tested: true };
}
