// A yes wakes the chat that asked. A chat waits some minutes for the founder's answer, then stops; before this, a yes
// given later (asked at night, answered in the morning) reached nobody until the founder opened that chat.
// When a chat stops with a request open, this runs beside it as a background hook (asyncRewake) and ends with exit
// code 2 once the founder has answered, which is what makes Claude Code wake an idle chat.
// It gives no permission: the guard still checks the founder's signed yes for that exact command, once.
import crypto from 'node:crypto';
import { APPROVAL_TTL_MIN } from './tools.mjs';

const FRESH = APPROVAL_TTL_MIN * 60e3;
const SETTLE = 4000; // a chat that is still waiting in the guard uses the yes itself within this time

export function mine(ap, chat) {
  if (ap.type === 'rule' || ap.woke) return false;
  if (ap.session) return ap.session === chat.id;
  const names = [chat.name, chat.title].filter(Boolean);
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

// Resolves to the text that wakes the chat, or null when there is nothing (left) to wait for.
export async function waitForYes(store, chat, { pollMs = 2000, settleMs = SETTLE, alive = () => true, clock = () => Date.now() } = {}) {
  const nap = (ms) => new Promise((r) => { setTimeout(r, ms); });
  if (!store.read('approvals').some((a) => mine(a, chat) && open(a, clock()))) return null;
  // One waits per chat: a later stop takes over from an earlier one.
  const token = crypto.randomBytes(6).toString('hex');
  store.update('chats', (chats) => { if (chats[chat.id]) chats[chat.id].waiter = token; });
  for (;;) {
    if (!alive() || store.read('chats')[chat.id]?.waiter !== token) return null;
    const list = store.read('approvals').filter((a) => mine(a, chat) && open(a, clock()));
    if (!list.length) return null;
    const yes = list.find((a) => a.status === 'approved');
    if (yes) {
      await nap(settleMs);
      const woken = store.update('approvals', (all) => {
        const a = all.find((x) => x.id === yes.id);
        if (!a || a.used || a.woke || a.usedItems?.length) return null;
        a.woke = true;
        return { ...a };
      });
      if (woken) {
        store.log({ agent: 'war-room', event: 'woke_chat', id: woken.id, text: chat.title || chat.name || chat.id });
        return wakeText(woken);
      }
    }
    await nap(pollMs);
  }
}
