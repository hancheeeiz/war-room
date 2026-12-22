// What War Room looks after by itself once a minute, beside the phone page ("hub" in bin/war-room.mjs). No model runs here.
import { runStatus } from './agents.mjs';
import { chatReach, namesOf } from './chats.mjs';
import { rooms, storeOf } from './hub.mjs';
import { isNight, tell } from './night.mjs';
import { dutyOf } from './relay.mjs';
import { commanderReach } from './wake.mjs';

const MIN = 60e3;
const LATE = 45 * MIN;
const TOO_OLD = 2 * 24 * 60 * MIN; // what waited before this version, or while the Mac was off for days, is not told now
const time = (date) => Date.parse(String(date || '').replace(' ', 'T')) || 0;

// Who should be reading this message, and why nobody is. Returns null while somebody is, or will be by themselves.
function left(store, m, nowMs) {
  const cfg = store.config();
  const chats = store.read('chats');
  const boss = m.to === cfg.commander;
  const chat = boss ? chats[cfg.commanderChat] : chats[m.to] || Object.values(chats).find((c) => !c.background && namesOf(store, c).includes(m.to));
  const run = store.read('runs').filter((r) => r.name === m.to).pop();
  if ((run && runStatus(run) === 'running') || dutyOf(store, m.to)) return null;
  const reach = boss ? commanderReach(store) : chat && chatReach(store, chat.id);
  if (reach === 'working' || reach === 'listening') return null;
  const got = !!m.deliveredTo?.length;
  // It has it: then only work or a question from the phone still owes a reply, unless the founder has already been told
  // what the chat needs from them.
  if (got && (!m.goal || ['founder', 'paused'].includes(chat?.goal?.rest))) return null;
  // A chat seen a short while ago may be in one long step.
  if (chat && (got || reach === 'unsure') && nowMs - (chat.lastMs || 0) < LATE) return null;
  return { boss, got, title: (reach && (chat?.title || chat?.name)) || '' };
}

// The founder's words that lie somewhere unread, or taken and not answered: told once for each message, the ones of a
// chat together, never at night.
export function chase(nowMs = Date.now()) {
  if (isNight(nowMs)) return;
  for (const { dir } of rooms()) {
    const store = storeOf(dir);
    const late = store.read('messages').filter((m) => m.open && m.wake && m.from === 'founder' && (m.words || m.answer) && !m.chased && nowMs - time(m.date) >= LATE && nowMs - time(m.date) < TOO_OLD);
    const groups = new Map();
    for (const m of late) {
      const why = left(store, m, nowMs);
      if (!why) continue;
      const key = `${m.to}|${why.got}`;
      groups.set(key, { ...why, msgs: [...(groups.get(key)?.msgs || []), m] });
    }
    for (const { boss, got, title, msgs } of groups.values()) {
      const { project } = store.config();
      const said = msgs.slice(0, 5).map((m) => `「${String(m.words || m.text).replace(/\s+/g, ' ').slice(0, 60)}」`).join('、') + (msgs.length > 5 ? `，仲有 ${msgs.length - 5} 句` : '');
      const who = title ? `「${title}」` : boss ? '大佬' : `「${msgs[0].to}」`;
      const what = got ? `${who}收咗你講嗰樣，但好似停咗，未覆你：${said}` : msgs[0].answer ? `${who}未收到你嘅答覆：${said}` : `你講嗰樣未有人接：${said}`;
      const now = title ? `喺電腦開返「${title}」講句嘢就得。` : boss ? '喺電腦開個 chat 打 /war-room 就得。' : '喺電腦開返佢就得。';
      tell(`⏳ 【${project}】${what}。\n${now}`, { project, needs: true, key: `chase:${dir}:${msgs.map((m) => m.id).join(',')}`, at: nowMs });
      store.update('messages', (all) => { for (const m of all) if (msgs.some((x) => x.id === m.id)) m.chased = true; });
    }
  }
}

// One that fails never holds up the others.
export function round(nowMs = Date.now()) {
  for (const job of [chase]) try { job(nowMs); } catch (e) { console.error(e.message); }
}

export function startRounds({ every = MIN, clock = () => Date.now() } = {}) {
  const timer = setInterval(() => round(clock()), every);
  return () => clearInterval(timer);
}
