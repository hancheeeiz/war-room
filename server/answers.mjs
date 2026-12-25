// What waits for the founder's words, and where each answer goes: back to the chat that asked, which is woken for it.
// Four kinds: a chat that stopped to ask them something, a question an agent left with ask_founder, a task that failed
// too often, and a new goal to choose on. An answer is never a yes to a command: those stay with the approvals.
import crypto from 'node:crypto';
import { runStatus, wakeCommander, wakeMember } from './agents.mjs';
import { whenText } from './broke.mjs';
import { endGoal, endsGoal, goalSince, leaveTasks } from './carryon.mjs';
import { chatList, chatReach, groupAsks, stillAsked } from './chats.mjs';
import { covers } from './memory.mjs';
import { dutyOf } from './relay.mjs';
import { now } from './store.mjs';
import { callTool, founderSays, saysSecret, stuckKey, stuckText } from './tools.mjs';
import { commanderReach } from './wake.mjs';

const MOST = 4000;

// The founder's words as they may be handed on, or an error in words they can read.
export function clean(text) {
  const words = String(text ?? '').trim();
  if (!words) throw new Error('未打字。');
  if (words.length > MOST) throw new Error(`太長（最多 ${MOST} 字），未交出去。`);
  if (saysSecret(words)) throw new Error('入面好似有密碼、key 或者卡號，所以冇記低，亦冇傳俾任何人。呢啲嘢請唔好喺度講。');
  return words;
}

// ── What the founder reads: did it arrive, and what happens now ──
const nameOf = (chat) => chat?.title || chat?.name || '嗰個 chat';
const line = (reach, chat) => ({
  listening: '交咗，佢即刻做。',
  working: '佢做緊嘢，做完手頭嗰樣就睇。',
  unsure: `交咗。佢可能做緊嘢，亦可能停咗：等咗一陣都冇郁，就開返「${nameOf(chat)}」講句嘢。`,
  limit: `⛽️ 留咗俾佢，但用量到頂，${whenText(chat?.broke?.resetAt)} 先恢復。到時佢冇郁，就開返「${nameOf(chat)}」講句嘢。`,
}[reach] || `⚠️ 佢瞓咗。開返「${nameOf(chat)}」講句嘢，佢就會收到。`);
const toChat = (store, id, chat) => line(chatReach(store, id), { ...chat, broke: store.read('chats')[id]?.broke });
export const running = (store, name) => { const r = store.read('runs').filter((x) => x.name === name).pop(); return !!r && runStatus(r) === 'running'; };

// To the commander: its chat when there is one, else one started in the background.
export function toCommander(store, text, { start = true, words } = {}) {
  founderSays(store, text, { words });
  const cfg = store.config();
  const reach = commanderReach(store);
  if (reach) return line(reach, store.read('chats')[cfg.commanderChat]);
  try { if (start && wakeCommander(store)) return line('listening'); } catch {}
  return running(store, cfg.commander) ? line('working') : '交咗俾大佬，佢下次開工先睇到。';
}

// ── A chat that stopped to ask ───────────────────────
export const STOP = /^\s*(停|停低|停手|stop)\s*[喇啦呀]?\s*[。.!！]*\s*$/i; // to a chat with a 做到完, or to a project at work (hub.mjs)
const NO_MORE = /^\s*(唔使做|唔做)\s*[喇啦]?\s*[。.!！]?\s*$/; // only as an answer to "再做定停？": to anything else it is an ordinary no

// note: what goes along to the chat and is not the founder's words (a file they attached, see files.mjs).
export function answerChat(store, id, text, { note = '' } = {}) {
  const words = clean(text);
  // Handed over as words, a stop would give the chat fresh turns.
  const { goal } = store.read('chats')[id] || {};
  if (goal && (endsGoal(words) || STOP.test(words) || (goal.rest === 'paused' && NO_MORE.test(words)))) {
    const told = stopGoal(store, id);
    // What it asked is answered with that.
    store.update('chats', (chats) => { if (chats[id]) chats[id].answeredMs = Date.now(); });
    return told;
  }
  const list = chatList(store, { days: 3650 });
  const chat = list.find((c) => c.id === id);
  if (!chat) throw new Error('搵唔到嗰個 chat，可能已經封存咗。');
  // "Run 14" and "Run 15" asking the same thing were shown as one: this answers it for all of them.
  const same = groupAsks(list.filter((c) => c.needs)).find((g) => g.ids.includes(id))?.ids || [];
  store.update('chats', (chats) => {
    // A chat only the app lists so far gets its record here.
    chats[id] ||= { id, since: now(), title: chat.title, cwd: chat.cwd, folder: chat.folder, appId: chat.appId };
    for (const x of new Set([id, ...same])) if (chats[x]) chats[x].answeredMs = Date.now();
  });
  founderSays(store, `${words}${note}`, { to: id, answer: true, asked: chat.needs, ...(note && { words }) });
  return toChat(store, id, chat);
}

// ── Stopping a 做到完 ─────────────────────────────────
// It is never cut off in the middle of a step. A chat at work is told when it means to stop, so it can leave things
// working; one that lies still is not called for it.
// since: of the goal as they saw it (goalSince). What it was given after that is not ended by an older button.
export function stopGoal(store, id, since) {
  const chat = store.read('chats')[id];
  if (!chat?.goal) throw new Error('佢冇做緊「做到完」，唔使停。');
  if (since && since !== goalSince(chat.goal)) throw new Error('佢而家做緊另一樣嘢，所以冇停到佢。想停就撳「👀 做緊乜」。');
  const reach = chatReach(store, id);
  leaveTasks(store, chat);
  endGoal(store, chat);
  if (reach === 'working') founderSays(store, '唔使做到完喇。唔好開新嘢；改到一半嘅，整返用得就停', { to: id, answer: true, wake: false });
  return ['working', 'unsure'].includes(reach) ? '叫咗佢停。做完手頭嗰步就停低。' : '停咗，佢唔會再自己做落去。';
}

// ── A question an agent left with ask_founder ────────
function parts(q) {
  const m = q.text.match(/^(.*) \(suggested: (.*)\)$/s);
  return { text: m ? m[1] : q.text, suggested: m ? m[2] : '' };
}

// The chat that asked: the newest one that goes by that name. One that was closed comes last.
function asker(chats, name) {
  return Object.values(chats).filter((c) => !c.background && [c.name, c.as, c.id].includes(name))
    .sort((a, b) => (a.state === 'ended') - (b.state === 'ended') || (b.lastMs || 0) - (a.lastMs || 0))[0];
}

export function answerQuestion(store, id, text, { start = true, note = '' } = {}) {
  const words = clean(text);
  const { commander } = store.config();
  const q = store.read('memory').find((m) => m.id === id && m.kind === 'question');
  if (!q) throw new Error('搵唔到呢條問題。');
  const out = callTool(store, 'founder_answer', { agent: commander, questionId: id, founderWords: words });
  if (out.error) throw new Error(out.error);
  const said = `Founder answered ${id}: ${words}${note}`;
  const asked = parts(q).text;
  if ([commander, 'commander', 'founder'].includes(q.source)) return toCommander(store, `${said}\n(You asked: ${asked})`, { start, words });
  const chat = asker(store.read('chats'), q.source);
  // A member the war room started itself after that chat was last seen is the one that asked.
  const hired = store.read('team').some((m) => m.name === q.source);
  const run = store.read('runs').filter((r) => r.name === q.source).pop();
  if (chat && !(hired && ((run?.startedMs || 0) > (chat.lastMs || 0) || chat.state === 'ended'))) {
    founderSays(store, `${words}${note}`, { to: chat.id, answer: true, asked, ...(note && { words }) });
    return toChat(store, chat.id, chat);
  }
  if (hired) {
    const on = running(store, q.source) || dutyOf(store, q.source);
    if (on || start) founderSays(store, `${said}\n(You asked: ${asked})`, { to: q.source, words });
    if (on) return line('working');
    try { if (start && wakeMember(store, q.source)) return line('listening'); } catch {}
  }
  return toCommander(store, `${said}\n(${q.source} asked: ${asked}. It could not be reached: pass the answer on, or carry it out.)`, { start, words });
}

// ── A task that failed too often (failTask in tools.mjs) ──
// Kept on the task until it is handed out again: the commander may act on it from then on.
export function answerStuck(store, id, text, { start = true, tell = true, note = '' } = {}) {
  const words = clean(text);
  const t = store.update('tasks', (tasks) => {
    const x = tasks.find((y) => y.id === id && y.status === 'stuck' && !y.answered);
    if (x) x.answered = { text: words, date: now() };
    return x && { ...x };
  });
  if (!t) throw new Error('呢樣已經處理咗，或者搵唔到。');
  if (!tell) return '';
  return toCommander(store, `The founder answered about the stuck task ${t.id} (${t.title}): ${words}${note}\n(It failed ${t.fails} times and nothing restarts it by itself. Carry out what they say: reassign_task to start it again, verify_task accepted: true to take it as it is, or leave it when they want it dropped.)`, { start, words });
}

// ── A new goal ───────────────────────────────────────
export const CHOICES = ['keep', 'improve', 'later', 'drop'];
// What they choose on: other words or another better version make it another choice.
export const goalMark = (g) => keyOf(g.id, g.title, g.verdict?.strongerVersion, g.verdict?.recommendation);

// mark: of the goal as they saw it (goalMark). One that was judged again since is not decided on unseen.
export function decideGoal(store, id, choice, mark) {
  const c = String(choice);
  if (!CHOICES.includes(c)) throw new Error('唔識呢個選擇。');
  const goal = store.read('goals').find((g) => g.id === String(id));
  if (!goal) throw new Error('搵唔到呢個目標。');
  if (mark && mark !== goalMark(goal)) throw new Error('呢個目標啱啱改咗，未揀到。睇多次先。');
  const out = callTool(store, 'decide_goal', { agent: store.config().commander, goalId: goal.id, choice: c, founderWords: `chose "${c}" with a button` });
  if (out.error) throw new Error(goal.decision ? '呢個目標已經揀咗。' : out.error);
  // A kept goal needs a plan next: the commander carries on without the founder opening a chat. Nothing is started for
  // one that is put aside.
  const go = ['keep', 'improve'].includes(c);
  const told = toCommander(store, `Founder chose "${c}" for goal ${goal.id} with a button. ${go ? 'Plan it: set_plan, hire the roles it needs, hand out the first tasks.' : `It is ${c === 'later' ? 'put aside for later' : 'dropped'}: plan nothing for it, and stop work that was only for it.`}`, { start: go, words: go ? `開始目標：${goal.title}` : undefined });
  return go ? told : c === 'later' ? '記低咗：遲啲先做。' : '記低咗：唔做。';
}

// ── What waits for them, for the page and the secretary ──
// key: the same thing keeps its key, so it is told once. Digits do not count ("run 14", "run 15").
const keyOf = (...x) => crypto.createHash('sha256').update(x.join('|')).digest('hex').slice(0, 16);
const plain = (t) => String(t || '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
const time = (date) => Date.parse(String(date || '').replace(' ', 'T')) || 0;

export function waitingFor(store, { chats, project = '' }) {
  const recs = store.read('chats');
  const { commander, commanderChat } = store.config();
  // chat: the one that waits for the answer.
  const chatOf = (source) => ([commander, 'commander'].includes(source) ? commanderChat : asker(recs, source)?.id);
  const coming = new Set(store.read('messages').filter((m) => m.open && m.answer).map((m) => m.to));
  const answered = (c) => coming.has(c.id) || (recs[c.id]?.answeredMs || 0) >= (c.lastMs || 0);
  const asks = groupAsks(chats.filter((c) => c.now === 'needs' && stillAsked(c) && !answered(c)));
  // A 做到完 that used up its turns: go on, or stop?
  const paused = chats.filter((c) => recs[c.id]?.goal?.rest === 'paused' && c.now !== 'working' && !answered(c) && !asks.some((g) => g.ids.includes(c.id)));
  const over = new Set(store.read('goals').filter((g) => ['done', 'dropped', 'later'].includes(g.status)).map((g) => g.id));
  const waiting = [
    ...paused.map((c) => ({ kind: 'chat', key: keyOf('paused', project, c.id, recs[c.id].goal.sinceMs), id: c.id, who: nameOf(c), text: `做咗好多轉都未完${recs[c.id].goal.text ? `：「${recs[c.id].goal.text.replace(/\s+/g, ' ').slice(0, 120)}」` : ''}。再做定停？`, suggested: '繼續', recommendation: '', atMs: c.lastMs || 0, count: 1 })),
    ...asks.map((g) => ({ kind: 'chat', key: keyOf('chat', project, plain(g.title), plain(g.needs)), id: g.chatId, who: g.title, text: g.needs === 'waiting for the founder' ? '佢停低咗等你，但冇寫低要乜。喺電腦睇返佢最後嗰段。' : g.needs, suggested: '', recommendation: '', atMs: g.lastMs, count: g.count })),
    ...store.read('memory').filter((m) => m.kind === 'question' && m.status === 'active').map((q) => {
      const { text, suggested } = parts(q);
      return { kind: 'question', key: keyOf('question', project, q.id, plain(text)), id: q.id, chat: chatOf(q.source), who: asker(recs, q.source)?.title || q.source, text, suggested, recommendation: '', atMs: time(q.date) };
    }),
    // told: the key it was told with (tell in night.mjs), so Telegram shows it once.
    ...store.read('tasks').filter((t) => t.status === 'stuck' && !t.answered && !over.has(t.goalId)).map((t) => ({ kind: 'task', key: keyOf('task', project, t.id, t.lastFail?.date || ''), id: t.id, chat: commanderChat, who: t.agent, title: saysSecret(t.title) ? '' : t.title, text: `${stuckText(saysSecret(t.lastFail?.why) ? { ...t, lastFail: { why: '（入面有似密碼嘅嘢，冇顯示）' } } : t)}\n想點做？`, suggested: '', recommendation: '', atMs: time(t.lastFail?.date), told: stuckKey(store, t) })),
    ...store.read('goals').filter((g) => g.status === 'judged').map((g) => {
      const v = g.verdict || {};
      return { kind: 'goal', key: keyOf('goal', project, goalMark(g)), mark: goalMark(g), id: g.id, who: '', text: g.title, suggested: v.strongerVersion && v.strongerVersion !== 'none' ? v.strongerVersion : '', recommendation: v.recommendation || '', reason: v.reason || '', atMs: time(v.date) };
    }),
  ].sort((a, b) => b.atMs - a.atMs);
  return { asks, waiting: waiting.filter((w) => w.kind !== 'chat' || !askedBefore(waiting, w.id, w.text)) };
}

// A chat that left a question with ask_founder, or whose task is stuck, often ends its turn on the same thing. Only when
// most of its words are in what already waits: anything more it needs is told too. A short question has few words to
// count, so the same letters are the same question, also with a word or two more or less around them.
const letters = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function sameAsk(asked, words) {
  const [a, b] = [letters(asked), letters(words)];
  return !!b && (a === b || (b.length >= 4 && a.includes(b)) || (a.length >= 4 && b.includes(a) && b.length <= a.length + Math.min(5, Math.max(3, a.length / 2))));
}
export const askedBefore = (waiting, chatId, words) => waiting.some((w) => ['question', 'task'].includes(w.kind) && w.chat === chatId && (sameAsk(w.text, words) || covers({ text: `${w.text} ${w.suggested}` }, words)));
