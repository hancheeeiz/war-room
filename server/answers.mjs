// What waits for the founder's words, and where each answer goes: back to the chat that asked, which is woken for it.
// Three kinds: a chat that stopped to ask them something, a question an agent left with ask_founder, and a new goal to
// choose on. An answer is never a yes to a command: those stay with the approvals.
import crypto from 'node:crypto';
import { runStatus, wakeCommander, wakeMember } from './agents.mjs';
import { chatList, chatReach, groupAsks } from './chats.mjs';
import { dutyOf } from './relay.mjs';
import { now } from './store.mjs';
import { callTool, founderSays, saysSecret } from './tools.mjs';
import { commanderReach } from './wake.mjs';

const MOST = 4000;

function clean(text) {
  const words = String(text ?? '').trim();
  if (!words) throw new Error('未打字。');
  if (words.length > MOST) throw new Error(`太長（最多 ${MOST} 字），未交出去。`);
  if (saysSecret(words)) throw new Error('入面好似有密碼、key 或者卡號，所以冇記低，亦冇傳俾任何人。呢啲嘢請唔好喺度講。');
  return words;
}

// ── What the founder reads: did it arrive, and what happens now ──
const line = (reach, title) => ({
  listening: '交咗，佢即刻做。',
  working: '佢做緊嘢，做完手頭嗰樣就睇。',
  unsure: `交咗。佢可能做緊嘢，亦可能停咗：等咗一陣都冇郁，就開返「${title}」講句嘢。`,
}[reach] || `⚠️ 佢瞓咗。開返「${title}」講句嘢，佢就會收到。`);
const nameOf = (chat) => chat?.title || chat?.name || '嗰個 chat';
const running = (store, name) => { const r = store.read('runs').filter((x) => x.name === name).pop(); return !!r && runStatus(r) === 'running'; };

// To the commander: its chat when there is one, else one started in the background.
function toCommander(store, text, { start = true } = {}) {
  founderSays(store, text);
  const cfg = store.config();
  const reach = commanderReach(store);
  if (reach) return line(reach, nameOf(store.read('chats')[cfg.commanderChat]));
  try { if (start && wakeCommander(store)) return line('listening'); } catch {}
  return running(store, cfg.commander) ? line('working') : '交咗俾大佬，佢下次開工先睇到。';
}

// ── A chat that stopped to ask ───────────────────────
export function answerChat(store, id, text) {
  const words = clean(text);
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
  founderSays(store, words, { to: id, answer: true, asked: chat.needs });
  return line(chatReach(store, id), nameOf(chat));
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

export function answerQuestion(store, id, text, { start = true } = {}) {
  const words = clean(text);
  const { commander } = store.config();
  const q = store.read('memory').find((m) => m.id === id && m.kind === 'question');
  if (!q) throw new Error('搵唔到呢條問題。');
  const out = callTool(store, 'founder_answer', { agent: commander, questionId: id, founderWords: words });
  if (out.error) throw new Error(out.error);
  const said = `Founder answered ${id}: ${words}`;
  const asked = parts(q).text;
  if ([commander, 'commander', 'founder'].includes(q.source)) return toCommander(store, `${said}\n(You asked: ${asked})`, { start });
  const chat = asker(store.read('chats'), q.source);
  // A member the war room started itself after that chat was last seen is the one that asked.
  const hired = store.read('team').some((m) => m.name === q.source);
  const run = store.read('runs').filter((r) => r.name === q.source).pop();
  if (chat && !(hired && ((run?.startedMs || 0) > (chat.lastMs || 0) || chat.state === 'ended'))) {
    founderSays(store, words, { to: chat.id, answer: true, asked });
    return line(chatReach(store, chat.id), nameOf(chat));
  }
  if (hired) {
    const on = running(store, q.source) || dutyOf(store, q.source);
    if (on || start) founderSays(store, `${said}\n(You asked: ${asked})`, { to: q.source });
    if (on) return line('working');
    try { if (start && wakeMember(store, q.source)) return line('listening'); } catch {}
  }
  return toCommander(store, `${said}\n(${q.source} asked: ${asked}. It could not be reached: pass the answer on, or carry it out.)`, { start });
}

// ── A new goal ───────────────────────────────────────
export const CHOICES = ['keep', 'improve', 'later', 'drop'];

export function decideGoal(store, id, choice) {
  const c = String(choice);
  if (!CHOICES.includes(c)) throw new Error('唔識呢個選擇。');
  const goal = store.read('goals').find((g) => g.id === String(id));
  if (!goal) throw new Error('搵唔到呢個目標。');
  const out = callTool(store, 'decide_goal', { agent: store.config().commander, goalId: goal.id, choice: c, founderWords: `chose "${c}" with a button` });
  if (out.error) throw new Error(goal.decision ? '呢個目標已經揀咗。' : out.error);
  // A kept goal needs a plan next: the commander carries on without the founder opening a chat. Nothing is started for
  // one that is put aside.
  const go = ['keep', 'improve'].includes(c);
  const told = toCommander(store, `Founder chose "${c}" for goal ${goal.id} with a button. ${go ? 'Plan it: set_plan, hire the roles it needs, hand out the first tasks.' : `It is ${c === 'later' ? 'put aside for later' : 'dropped'}: plan nothing for it, and stop work that was only for it.`}`, { start: go });
  return go ? told : c === 'later' ? '記低咗：遲啲先做。' : '記低咗：唔做。';
}

// ── What waits for them, for the page and the secretary ──
// key: the same thing keeps its key, so it is told once. Digits do not count ("run 14", "run 15").
const keyOf = (...x) => crypto.createHash('sha256').update(x.join('|')).digest('hex').slice(0, 16);
const plain = (t) => String(t || '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
const time = (date) => Date.parse(String(date || '').replace(' ', 'T')) || 0;

export function waitingFor(store, { chats, project = '' }) {
  const recs = store.read('chats');
  const coming = new Set(store.read('messages').filter((m) => m.open && m.answer).map((m) => m.to));
  const answered = (c) => coming.has(c.id) || (recs[c.id]?.answeredMs || 0) >= (c.lastMs || 0);
  const asks = groupAsks(chats.filter((c) => c.now === 'needs' && !answered(c)));
  const waiting = [
    ...asks.map((g) => ({ kind: 'chat', key: keyOf('chat', project, plain(g.title), plain(g.needs)), id: g.chatId, who: g.title, text: g.needs === 'waiting for the founder' ? '佢停低咗等你，但冇寫低要乜。喺電腦睇返佢最後嗰段。' : g.needs, suggested: '', recommendation: '', atMs: g.lastMs, count: g.count })),
    ...store.read('memory').filter((m) => m.kind === 'question' && m.status === 'active').map((q) => {
      const { text, suggested } = parts(q);
      return { kind: 'question', key: keyOf('question', project, q.id, plain(text)), id: q.id, who: asker(recs, q.source)?.title || q.source, text, suggested, recommendation: '', atMs: time(q.date) };
    }),
    ...store.read('goals').filter((g) => g.status === 'judged').map((g) => {
      const v = g.verdict || {};
      return { kind: 'goal', key: keyOf('goal', project, g.id, plain(g.title)), id: g.id, who: '', text: g.title, suggested: v.strongerVersion && v.strongerVersion !== 'none' ? v.strongerVersion : '', recommendation: v.recommendation || '', reason: v.reason || '', atMs: time(v.date) };
    }),
  ].sort((a, b) => b.atMs - a.atMs);
  return { asks, waiting };
}
