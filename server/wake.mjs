// A yes wakes the chat that asked. A chat waits some minutes for the founder's answer, then stops; before this, a yes
// given later (asked at night, answered in the morning) reached nobody until the founder opened that chat.
// When a chat stops with a request open, this runs beside it as a background hook (asyncRewake) and ends with exit
// code 2 once the founder has answered, which is what makes Claude Code wake an idle chat.
// It gives no permission: the guard still checks the founder's signed yes for that exact command, once.
// The commander's chat also waits for what the founder writes from the phone or the page, so their words start work
// instead of lying there until somebody opens that chat.
import crypto from 'node:crypto';
import { APPROVAL_TTL_MIN } from './tools.mjs';
import { commanderChat, deliveryText, undelivered } from './chats.mjs';

const FRESH = APPROVAL_TTL_MIN * 60e3;
const SETTLE = 4000; // a chat that is still waiting in the guard uses the yes itself within this time

export function mine(ap, chat) {
  if (ap.type === 'rule' || ap.woke) return false;
  if (ap.session) return ap.session === chat.id;
  // role: what the commander's chat calls itself when it asks with request_approval.
  const names = [chat.name, chat.title, chat.role].filter(Boolean);
  return names.some((n) => ap.agent === n || ap.agent === `chat "${n}"`);
}
const open = (ap, nowMs) => ap.status === 'pending' || (ap.status === 'approved' && !ap.used && nowMs - ap.decidedMs < FRESH);

export function wakeText(ap) {
  const what = ap.chosen
    ? `They allowed only these items: ${ap.chosen.join(', ')}. Delete only those, within ${APPROVAL_TTL_MIN} minutes.`
    : ap.command
      ? `Run this exact command again now, unchanged (it is allowed once, within ${APPROVAL_TTL_MIN} minutes):\n${String(ap.command).slice(0, 6000)}\n`
      : `What they said yes to: ${String(ap.action).slice(0, 600)}.`;
  return `War room: the founder said yes to ${ap.id} after you had stopped. ${what}
Some time may have passed since you asked (${ap.asked}): first check that it still makes sense (process numbers, files, the branch). If it must change, the changed command needs a new yes; if it is no longer needed, skip it. Then carry on with the work it was holding up, to the end, without waiting for the founder to write.`;
}

// What the founder wrote for the commander and marked to wake it (the hub does that; see hub.mjs).
const wordsFor = (store, chat) => undelivered(store, chat, { founderOnly: true }).filter((m) => m.wake);
const isCommander = (store, chat) => store.config().commanderChat === chat.id;
// The number of a finished process can go to another program, so the one that waits also leaves a sign of life.
const BEAT = 60e3;
const waits = (rec) => { if (!rec?.waiterPid || Date.now() - (rec.waiterMs || 0) > 3 * BEAT) return false; try { process.kill(rec.waiterPid, 0); return true; } catch { return false; } };
// Seen at work a short while ago. A turn that ended without a word (Esc, a usage limit) leaves "working" behind, so that
// alone must not keep a chat from being woken; waking one that is still busy only puts the words next in its queue.
const BUSY = 10 * 60e3;
const busy = (rec) => rec?.state === 'working' && Date.now() - (rec.lastMs || 0) < BUSY;

// Can the founder's words reach the commander's chat by themselves? 'working': it reads them when it stops ·
// 'listening': it is idle and is woken · 'unsure': it began a turn, but nothing was seen of it for a while (one long
// step, or the turn broke off) · 'asleep': the founder has to open it · null: no commander chat.
export function commanderReach(store) {
  const c = commanderChat(store);
  if (!c) return null;
  const rec = store.read('chats')[store.config().commanderChat];
  if (busy(rec)) return 'working';
  if (waits(rec)) return 'listening';
  return c.now === 'working' ? 'unsure' : 'asleep';
}

// Resolves to the text that wakes the chat, or null when there is nothing (left) to wait for.
export async function waitForYes(store, chat, { words = false, pollMs = 2000, settleMs = SETTLE, graceMs = 0, alive = () => true, clock = () => Date.now() } = {}) {
  const nap = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const listening = () => words && isCommander(store, chat);
  const me = () => (isCommander(store, chat) ? { ...chat, role: store.config().commander } : chat);
  const wanted = () => listening() || store.read('approvals').some((a) => mine(a, me()) && open(a, clock()));
  // In a new war room, the step that makes this chat the commander runs at the same moment as this one.
  for (const until = Date.now() + graceMs; !wanted() && Date.now() < until && alive();) await nap(Math.min(pollMs, 500));
  if (!wanted()) return null;
  // One waits per chat: a later stop takes over from an earlier one.
  const token = crypto.randomBytes(6).toString('hex');
  store.update('chats', (chats) => { if (chats[chat.id]) Object.assign(chats[chat.id], { waiter: token, waiterPid: process.pid, waiterMs: Date.now() }); });
  let beat = Date.now();
  // It is about to be woken: nobody waits any more, and it counts as at work from now on.
  const starts = () => store.update('chats', (chats) => { const c = chats[chat.id]; if (c?.waiter === token) { Object.assign(c, { state: 'working', lastMs: Date.now() }); delete c.said; delete c.waiter; delete c.waiterPid; delete c.waiterMs; } });
  for (;;) {
    if (!alive() || store.read('chats')[chat.id]?.waiter !== token) return null;
    const list = store.read('approvals').filter((a) => mine(a, me()) && open(a, clock()));
    if (!list.length && !listening()) return null;
    if (Date.now() - beat > BEAT) { beat = Date.now(); store.update('chats', (chats) => { if (chats[chat.id]?.waiter === token) chats[chat.id].waiterMs = beat; }); }
    const yes = list.find((a) => a.status === 'approved');
    if (yes) {
      await nap(settleMs);
      if (!alive()) return null;
      const woken = store.update('approvals', (all) => {
        const a = all.find((x) => x.id === yes.id);
        if (!a || a.used || a.woke || a.usedItems?.length) return null;
        a.woke = true;
        return { ...a };
      });
      if (woken) {
        store.log({ agent: 'war-room', event: 'woke_chat', id: woken.id, text: chat.title || chat.name || chat.id });
        starts();
        return wakeText(woken);
      }
    }
    // A chat that is working picks its messages up by itself when it stops.
    if (listening() && wordsFor(store, chat).length && !busy(store.read('chats')[chat.id])) {
      await nap(settleMs);
      const rec = store.read('chats')[chat.id];
      if (!alive() || rec?.state === 'ended') return null;
      if (rec?.waiter !== token || busy(rec)) continue;
      const ids = wordsFor(store, chat).map((m) => m.id);
      const got = !ids.length ? [] : store.update('messages', (all) => {
        const now_ = all.filter((m) => ids.includes(m.id) && m.open && !(m.deliveredTo || []).includes(chat.id)).slice(0, 6);
        for (const m of now_) m.deliveredTo = [...(m.deliveredTo || []), chat.id];
        return now_.map((m) => ({ ...m }));
      });
      if (got.length) {
        store.log({ agent: 'war-room', event: 'woke_chat', id: got.map((m) => m.id).join(', '), text: `founder's words · ${chat.title || chat.name || chat.id}` });
        starts();
        return deliveryText(got, { woken: true });
      }
    }
    await nap(pollMs);
  }
}
