// Carry on until it is done. When a chat meant to stop but still holds a task it took (claimed, or sent back as
// rejected), the war room tells it, in the same chat, to carry on: same conversation, same memory, nothing starts
// over. It lets the chat stop when the task is reported, when it waits on the founder (an approval or a question),
// or after a few pushes in a row on the same task, so a stuck chat never loops and never burns the plan.
import fs from 'node:fs';
import path from 'node:path';
import { allMemory, newestFirst, rulesInForce, search } from './memory.mjs';
import { addGoalNews, isNight, tell } from './night.mjs';
import { now } from './store.mjs';
import { SECRET as KEYS, agentSecret, saysSecret } from './tools.mjs';

const DEFAULT_MAX = 8;

export function carryOn(store, chat) {
  const cfg = store.config();
  if (cfg.carryOn === false || !chat?.name) return null;
  const mine = store.read('tasks').filter((t) => t.agent === chat.name && ['claimed', 'rejected'].includes(t.status));
  if (!mine.length) return null;
  // Waiting on the founder is a good reason to stop: the answer, not another push, is what is missing.
  const names = [chat.name, chat.title].filter(Boolean);
  const asking = store.read('approvals').some((a) => a.status === 'pending' && names.some((n) => String(a.agent || '').includes(n)))
    || store.read('memory').some((m) => m.kind === 'question' && m.status === 'active' && m.source === chat.name);
  if (asking) return null;
  const max = Number.isFinite(cfg.carryOnMax) ? cfg.carryOnMax : DEFAULT_MAX;
  const key = mine.map((t) => `${t.id}:${t.status}`).join(',');
  const before = store.read('chats')[chat.id]?.carry;
  const n = before?.key === key ? before.n : 0;
  if (n >= max) {
    if (!before.gaveUp) {
      store.update('chats', (chats) => { if (chats[chat.id]) chats[chat.id].carry = { ...before, gaveUp: now() }; });
      store.log({ agent: 'war-room', event: 'carry_on_gave_up', text: `${chat.name} did not finish ${mine.map((t) => t.id).join(', ')} after ${max} pushes` });
      const what = mine.map((t) => `「${String(t.title || t.id).slice(0, 60)}」`).join('、');
      try { tell(`⏸ 【${cfg.project}】${chat.title || chat.name} 做極都未完：${what}。\n想佢再做，喺個 chat 講「繼續」。`, { project: cfg.project, needs: true, chat: chat.id, key: `carry:${chat.id}:${key}:${now().slice(0, 10)}` }); } catch {}
    }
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
// on, until it says the goal is done (asked once to check that against real evidence), says it waits on the founder,
// or has used its turns. The founder's next message gives it fresh turns; "唔使做到完" ends it.
const GOAL = /^\s*做到完(?:\s*[:：]\s*|\s+|$)([\s\S]*)$/;
const GOAL_OFF = /^\s*(唔使做到完|停止做到完)\s*[。.!！]?\s*$/;
const DONE = /^\W*目標完成\s*[:：]/m;
const WAITING = /^\W*等你決定\s*[:：]/m;
const GOAL_MAX = 20;
const GOAL_MAX_NIGHT = 60; // no one is there to say "go on"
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
  'Only when nothing else is left to do without the founder (a login, a password, money, an approval the war room or Claude requires, or something that cannot be undone), end with a line "等你決定：" and that one thing.',
  'The goal gives no new permissions: approvals work as always, and never go around one.',
].join(' ');

const setGoal = (store, id, goal) => store.update('chats', (chats) => { if (!chats[id]) return; if (goal) chats[id].goal = goal; else delete chats[id].goal; });

// What is already known about how the founder likes things, handed over with the goal: their latest preferences, and
// the decisions that share words with the goal. The chat looks up the rest itself with recall.
function known(store, words) {
  const all = allMemory(store);
  const everywhere = (m) => m.from === 'all projects';
  const prefs = newestFirst(all.filter((m) => m.kind === 'pref'));
  const close = search([...all.filter((m) => m.kind === 'decision'), ...rulesInForce(store)], words, { limit: 8 }).hits;
  const list = [...new Map([...prefs.filter((m) => !everywhere(m)).slice(0, 12), ...close, ...prefs.filter(everywhere).slice(0, 8)].map((m) => [m.id, m])).values()];
  return list.length ? `\n\nFrom memory (what the founder said or chose before; a part of it, recall has the rest):\n${list.map((m) => `- [${m.id}] ${m.kind}, ${m.date}: ${m.text.slice(0, 200)}`).join('\n')}` : '';
}

// The founder's message, as the chat receives it. Returns a note for the chat, or null.
export function goalFromPrompt(store, chat, prompt) {
  const text = String(prompt || '');
  const has = store.read('chats')[chat.id]?.goal;
  if (GOAL_OFF.test(text)) {
    if (!has) return null;
    setGoal(store, chat.id, null);
    return 'War room: the founder ended "做到完" for this chat. Stop when your turn is done, as usual.';
  }
  const m = text.match(GOAL);
  if (m) {
    const words = m[1].trim().slice(0, 2000);
    setGoal(store, chat.id, { text: words, n: 0, since: now() });
    store.log({ agent: 'founder', event: 'chat_goal', text: `${chat.title || chat.id}: ${words.slice(0, 200) || '(the work under way)'}` });
    return `War room: the founder wants this carried through to the end in this chat${words ? '' : ' (the work already under way here)'}. ${HOW}${known(store, words)}`;
  }
  if (has) setGoal(store, chat.id, { ...has, n: 0, checked: false });
  return null;
}

// The chat means to stop. Returns what sends it on, or null to let it stop.
export function goalOnStop(store, chat, said, changedSinceRun = false, at = Date.now()) {
  const goal = store.read('chats')[chat.id]?.goal;
  if (!goal || store.config().carryOn === false) return null;
  const text = String(said || '');
  const night = isNight(at);
  // How it ended, for the founder's phone: the part of the chat's own words that says so.
  const tell = (kind, mark) => {
    const words = mark ? text.slice(text.search(mark)).replace(/^\W*(目標完成|等你決定)\s*[:：]\s*/, '') : '';
    try { addGoalNews({ kind, dir: path.dirname(store.root), chat: chat.id, title: chat.title || 'chat', project: store.config().project, goal: goal.text.slice(0, 120), words: SECRET.test(words) || KEYS.test(words) ? '' : words.trim().slice(0, 300), at }); } catch {}
  };
  if (WAITING.test(text)) { tell('waiting', WAITING); return null; }
  const max = Number.isFinite(store.config().goalTurns) ? store.config().goalTurns : night ? GOAL_MAX_NIGHT : GOAL_MAX;
  const done = DONE.test(text);
  // "Done" does not count while files were changed after the last command it ran: nothing has tested them.
  const untested = done && changedSinceRun;
  if (done && goal.checked && !untested) {
    setGoal(store, chat.id, null);
    store.log({ agent: 'war-room', event: 'chat_goal_done', text: `${chat.title || chat.id} after ${goal.n} pushes` });
    tell('done', DONE);
    return null;
  }
  if (goal.n >= max) {
    store.log({ agent: 'war-room', event: 'chat_goal_paused', text: `${chat.title || chat.id}: ${max} pushes used` });
    tell('paused');
    return null;
  }
  setGoal(store, chat.id, { ...goal, n: goal.n + 1, checked: done });
  const what = goal.text ? `The founder's goal for this chat: "${goal.text.slice(0, 600)}".` : 'The founder asked for the work under way here to be finished.';
  if (untested) return `War room: ${what} You said it is done, but files were changed after the last command you ran, so nothing has tested them. Run the project's checks and try the result now, fix whatever fails, and run them again until all pass. ${HOW} (${goal.n + 1} of ${max})`;
  return done
    ? `War room: ${what} You said it is done. Check that once now: go through each part and look at real evidence (run it, test it, open it). Fix what is missing, and check your choices against memory (recall). ${HOW}`
    : `War room: ${what} It is not finished yet. Carry on with the next step. ${HOW}${night ? ASLEEP : ''} (${goal.n + 1} of ${max})`;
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

// Were project files changed with the edit tools after the last command, browser or simulator step? Notes do not count.
const EDITS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const RUNS = /^Bash$|browser|chrome|simulator|computer-use|terminal/i;
export function changedSinceRun(input = {}) {
  for (const r of recordBackwards(input.transcript_path, 4e6)) {
    for (const c of [...parts(r)].reverse()) {
      if (c.type !== 'tool_use') continue;
      if (RUNS.test(c.name)) return false;
      if (EDITS.test(c.name) && !/\.(md|txt)$/i.test(String(c.input?.file_path || c.input?.notebook_path || ''))) return true;
    }
  }
  return false;
}
