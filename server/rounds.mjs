// What War Room looks after by itself once a minute, beside the phone page ("hub" in bin/war-room.mjs). No model runs here.
import { runStatus } from './agents.mjs';
import { appChats } from './appchats.mjs';
import { projectName } from './brain.mjs';
import { whenText } from './broke.mjs';
import { goalSince, tellsBreak } from './carryon.mjs';
import { chatReach, namesOf } from './chats.mjs';
import { tidyFiles } from './files.mjs';
import { failing, overview, pickUpLost, reminders, rooms, storeOf } from './hub.mjs';
import { jobStates } from './jobs.mjs';
import { briefText } from './morning.mjs';
import { addGoalNews, isNight, tell } from './night.mjs';
import { pushFounder } from './push.mjs';
import { dutyOf } from './relay.mjs';
import { comingReminders, endReminder, tellAt, whenOf } from './reminders.mjs';
import { readShared, updateShared } from './shared.mjs';
import { userConfig } from './store.mjs';
import { addToThread } from './talk.mjs';
import { afterUpdate } from './updates.mjs';
import { telegramConfig } from './telegram.mjs';
import { commanderReach } from './wake.mjs';

const MIN = 60e3;
const LATE = 45 * MIN;
const LONG_STEP = 3 * 60 * MIN;
const TOO_OLD = 2 * 24 * 60 * MIN; // what waited before this version, or while the Mac was off for days, is not told now
const time = (date) => Date.parse(String(date || '').replace(' ', 'T')) || 0;
// While the Mac slept no chat could do or say anything, so silence counts from when it woke: when a round comes long after
// the one before it.
const SLEPT = 5 * MIN;
let [lastRound, woke] = [0, 0];
const silent = (sinceMs, nowMs) => nowMs - Math.max(sinceMs || 0, woke <= nowMs ? woke : 0);

// Who should be reading this message, and why nobody is. Returns null while somebody is, or will be by themselves.
function left(store, m, nowMs) {
  const cfg = store.config();
  const chats = store.read('chats');
  const boss = m.to === cfg.commander;
  const chat = boss ? chats[cfg.commanderChat] : chats[m.to] || Object.values(chats).find((c) => !c.background && namesOf(store, c).includes(m.to));
  const run = store.read('runs').filter((r) => r.name === m.to).pop();
  if ((run && runStatus(run) === 'running') || dutyOf(store, m.to)) return null;
  const reach = boss ? commanderReach(store) : chat && chatReach(store, chat.id);
  const got = !!m.deliveredTo?.length;
  // One that listens is woken for what it has not had yet. For what it had and never answered, nothing wakes it again.
  if (['working', 'limit'].includes(reach) || (reach === 'listening' && !got)) return null;
  // Its turn broke off, and that was told (broken, below).
  if (chat?.broke?.told) return null;
  // It has it: then only work or a question from the phone still owes a reply, unless the founder has already been told
  // what the chat needs from them, or it waits for others (stalled, below).
  if (got && (!m.goal || chat?.goal?.rest)) return null;
  // A chat seen a short while ago may be in one long step.
  if (chat && (got || reach === 'unsure') && silent(chat.lastMs, nowMs) < LATE) return null;
  return { boss, got, title: (reach && (chat?.title || chat?.name)) || '' };
}

// The founder's words that lie somewhere unread, or taken and not answered: told once for each message, the ones of a
// chat together, never at night.
export function chase(nowMs = Date.now()) {
  if (isNight(nowMs)) return;
  for (const { dir } of rooms()) {
    const store = storeOf(dir);
    const late = store.read('messages').filter((m) => m.open && m.wake && m.from === 'founder' && (m.words || m.answer) && !m.chased && silent(time(m.date), nowMs) >= LATE && nowMs - time(m.date) < TOO_OLD);
    const groups = new Map();
    for (const m of late) {
      const why = left(store, m, nowMs);
      if (!why) continue;
      const key = `${m.to}|${why.got}`;
      groups.set(key, { ...why, msgs: [...(groups.get(key)?.msgs || []), m] });
    }
    for (const { boss, got, title, msgs } of groups.values()) {
      const project = projectName(store);
      const said = msgs.slice(0, 5).map((m) => `「${String(m.words || m.text).replace(/\s+/g, ' ').slice(0, 60)}」`).join('、') + (msgs.length > 5 ? `，仲有 ${msgs.length - 5} 句` : '');
      const who = title ? `「${title}」` : boss ? '大佬' : `「${msgs[0].to}」`;
      const what = got ? `${who}收咗你講嗰樣，但好似停咗，未覆你：${said}` : msgs[0].answer ? `${who}未收到你嘅答覆：${said}` : `你講嗰樣未有人接：${said}`;
      const now = title ? `喺電腦開返「${title}」講句嘢就得。` : boss ? '喺電腦開個 chat 打 /war-room 就得。' : '喺電腦開返佢就得。';
      tell(`⏳ 【${project}】${what}。\n${now}`, { project, needs: true, key: `chase:${dir}:${msgs.map((m) => m.id).join(',')}`, at: nowMs });
      store.update('messages', (all) => { for (const m of all) if (msgs.some((x) => x.id === m.id)) m.chased = true; });
    }
  }
}

// A 做到完 that waits for other chats (rest 'others' in carryon.mjs) while nobody in that project has done anything for a
// while: nothing will move it any more, so it is said, once each time it waits.
export function stalled(nowMs = Date.now()) {
  if (isNight(nowMs)) return;
  for (const { dir } of rooms()) {
    const store = storeOf(dir);
    const chats = Object.values(store.read('chats'));
    const waiting = chats.filter((c) => c.goal?.rest === 'others' && !c.background && !c.broke && nowMs - (c.lastMs || 0) < TOO_OLD);
    // A turn that is still open may be one long step, or was cut off without a word: that one is given longer.
    if (!waiting.length || chats.some((c) => silent(c.lastMs, nowMs) < (c.state === 'working' ? LONG_STEP : LATE))) continue;
    if (store.read('runs').some((r) => runStatus(r) === 'running') || Object.keys(store.read('duty')).some((name) => dutyOf(store, name)?.working)) continue;
    const project = projectName(store);
    for (const c of waiting) tell(`⏳ 【${project}】「${c.title || c.name || '一個 chat'}」等緊其他 chat，但已經好一陣冇人做嘢。\n想佢自己做落去，覆「繼續」佢，或者喺電腦開返佢講。`, { project, needs: true, chat: c.id, dir, key: `stalled:${dir}:${c.id}:${c.goal.restMs || goalSince(c.goal)}`, at: nowMs });
  }
}

// Chats whose turn broke off (broke.mjs) with work left undone, told once. Those that ran into the same usage limit do so
// within minutes of each other: one line for all of them, in every project. Another error is told once for each chat
// until it works again. Never that it goes on by itself: that is not sure.
const SETTLE = 3 * MIN;
export function broken(nowMs = Date.now()) {
  if (isNight(nowMs)) return;
  const all = rooms().flatMap(({ dir }) => {
    const store = storeOf(dir);
    return Object.values(store.read('chats')).filter((c) => c.broke && !c.broke.told && nowMs - c.broke.at < TOO_OLD && tellsBreak(store, c)).map((c) => ({ dir, store, c, project: projectName(store), title: c.title || c.name || '一個 chat' }));
  });
  const told = ({ store, c }) => store.update('chats', (chats) => {
    const x = chats[c.id];
    if (x?.broke?.at !== c.broke.at) return;
    x.broke.told = true;
    if (x.broke.kind === 'other') x.breaks = { ...x.breaks, told: true };
  });
  const limits = new Map();
  for (const x of all.filter(({ c }) => c.broke.kind === 'limit')) { const key = x.c.broke.resetAt || new Date(x.c.broke.at).toDateString(); limits.set(key, [...(limits.get(key) || []), x]); }
  for (const [key, list] of limits) {
    if (nowMs - Math.min(...list.map(({ c }) => c.broke.at)) < SETTLE) continue;
    const { resetAt } = list[0].c.broke;
    const names = `${list.slice(0, 6).map((x) => `【${x.project}】${x.title}`).join('、')}${list.length > 6 ? `，仲有 ${list.length - 6} 個` : ''}`;
    const when = !resetAt ? '⛽️ 用量到頂，未知幾時恢復。' : resetAt > nowMs ? `⛽️ 用量到頂，${whenText(resetAt, nowMs)} 先恢復。` : '⛽️ 用量之前到頂，而家應該恢復咗。';
    tell(`${when}停咗：${names}。\n${resetAt && resetAt <= nowMs ? '' : '恢復之後，'}喺嗰個 chat 講「繼續」就得。`, { project: 'War Room', key: `limit:${key}`, at: nowMs });
    for (const x of list) { addGoalNews({ kind: 'silent', chat: x.c.id, project: x.project, at: nowMs }); told(x); }
  }
  for (const x of all.filter(({ c }) => c.broke.kind === 'other' && nowMs - c.broke.at >= SETTLE)) {
    if (!x.c.breaks?.told) tell(`⚠️ 【${x.project}】${x.title} 中途斷咗，未做完。\n覆「繼續」佢，或者喺電腦開返佢講。`, { project: x.project, needs: true, chat: x.c.id, dir: x.dir, key: `broke:${x.dir}:${x.c.id}:${x.c.broke.at}`, at: nowMs });
    told(x);
  }
}

// Scheduled jobs of the Claude app that fail time after time (jobs.mjs): said once, and once when it goes well again.
const JOBS = 'jobs.json'; // { job id: when it was told }
export function jobs(nowMs = Date.now()) {
  if (isNight(nowMs)) return;
  const told = readShared(JOBS, {});
  for (const j of jobStates(appChats())) {
    const fails = j.state === 'failing' && !told[j.id] && nowMs - j.at < TOO_OLD;
    if (!fails && !(j.state === 'good' && told[j.id])) continue;
    updateShared(JOBS, {}, (all) => { if (fails) all[j.id] = nowMs; else delete all[j.id]; });
    const why = String(j.why).replace(/\s+/g, ' ').trim().slice(0, 160);
    tell(fails ? `🔁 定時工作「${j.title}」連續兩次失敗：${j.asks ? '停低咗等人答' : ''}${j.asks && why ? '：' : ''}${why || (j.asks ? '' : '冇講原因')}\n喺 Claude app 開返最近嗰次睇下。` : `🔁 定時工作「${j.title}」又做得返。`, { needs: fails, at: nowMs });
  }
}

// What the founder asked to be reminded of (reminders.mjs), once each. What fell in the night comes when it is over; what
// was missed while the Mac slept comes late, and says so.
const ON_TIME = 10 * MIN;
export function remind(nowMs = Date.now()) {
  if (isNight(nowMs)) return;
  for (const r of comingReminders()) {
    const due = tellAt(r.ms);
    if (due > nowMs) continue;
    const late = nowMs - due > ON_TIME ? `\n（遲咗，本來係 ${whenOf(r.ms, nowMs)}）` : '';
    // Told first: the key keeps it from being told twice when it cannot be crossed off after that.
    // Their own words may say "tomorrow": from which day on is said with them.
    const [said, today] = [time(r.made), nowMs].map((ms) => ms && whenOf(ms, nowMs).split('（')[0]);
    const fresh = tell(`⏰ 你${said && said !== today ? ` ${said}` : ''}叫我提你：「${r.words}」${late}`, { project: r.project, needs: true, onTime: true, key: `remind:${r.id}:${r.at}`, at: nowMs });
    endReminder(r.id, 'told');
    if (fresh && !telegramConfig()) pushFounder('War Room: 你叫我提你嘅嘢到時間，開手機頁「對話」睇。');
  }
}

// The morning brief for whoever has no Telegram: once a day in the Talk thread, facts only. Off with "morningBrief": false
// in the user's own config.
const BRIEF = 'brain/brief.json'; // { day }
const MORNING = [8, 20]; // hours, as in Telegram
export function morning(nowMs = Date.now()) {
  const hour = new Date(nowMs).getHours();
  const day = new Date(nowMs).toDateString();
  if (isNight(nowMs) || hour < MORNING[0] || hour >= MORNING[1] || telegramConfig() || userConfig().morningBrief === false || readShared(BRIEF, {}).day === day) return;
  const projects = overview().map((r) => ({ name: r.name, rooms: [r] }));
  if (!projects.length) return;
  const text = briefText({ projects, reminders: reminders(), jobs: failing(), nowMs });
  updateShared(BRIEF, {}, (s) => {
    if (s.day === day) return;
    addToThread({ from: 'it', kind: 'news', project: 'War Room', text, at: nowMs });
    s.day = day;
  });
}

// Pictures and files that were sent are kept for 30 days. Looked at once an hour.
let tidied = 0;
function tidy(nowMs) {
  if (nowMs - tidied < 60 * MIN) return;
  tidied = nowMs;
  tidyFiles(rooms().map(({ dir }) => storeOf(dir).root), nowMs);
}

// A new version: do the tools of every project still work? Told by day.
const adapt = (nowMs) => { if (!isNight(nowMs)) afterUpdate(rooms().map(({ dir }) => storeOf(dir)), { at: nowMs }); };

// One that fails never holds up the others.
export function round(nowMs = Date.now()) {
  if (lastRound && nowMs - lastRound > SLEPT) woke = nowMs;
  lastRound = Math.max(lastRound, nowMs);
  for (const job of [pickUpLost, remind, broken, jobs, chase, stalled, morning, tidy, adapt]) try { job(nowMs); } catch (e) { console.error(e.message); }
}

export function startRounds({ every = MIN, clock = () => Date.now() } = {}) {
  const timer = setInterval(() => round(clock()), every);
  return () => clearInterval(timer);
}
