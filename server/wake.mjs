// A yes wakes the chat that asked. A chat waits some minutes for the founder's answer, then stops; before this, a yes
// given later (asked at night, answered in the morning) reached nobody until the founder opened that chat.
// When a chat stops with a request open, this runs beside it as a background hook (asyncRewake) and ends with exit
// code 2 once the founder has answered, which is what makes Claude Code wake an idle chat.
// It gives no permission: the guard still checks the founder's signed yes for that exact command, once.
// The commander's chat also waits for what the founder writes from the phone or the page, so their words start work
// instead of lying there until somebody opens that chat. A chat that asked the founder something waits for the answer.
import crypto from 'node:crypto';
import { APPROVAL_TTL_MIN } from './tools.mjs';
import { appNote } from './appchats.mjs';
import { BEAT, busy, chatReach, commanderChat, deliveryText, namesOf, takeMessages, undelivered, waits } from './chats.mjs';

export { BEAT, busy, chatReach, waits };

const FRESH = APPROVAL_TTL_MIN * 60e3;
const SETTLE = 4000; // a chat that is still waiting in the guard uses the yes itself within this time

export function mine(ap, chat) {
  if (ap.type === 'rule' || ap.woke) return false;
  if (ap.session) return ap.session === chat.id;
  // names: what the chat calls itself when it asks with request_approval.
  const names = [chat.name, chat.title, ...(chat.names || [])].filter(Boolean);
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

// What the founder wrote for this chat and marked to wake it (founderSays in tools.mjs).
const wordsFor = (store, chat) => undelivered(store, chat, { founderOnly: true }).filter((m) => m.wake);
const isCommander = (store, chat) => store.config().commanderChat === chat.id;

// Can the founder's words reach the commander's chat by themselves? See chatReach; null: there is no commander chat.
export const commanderReach = (store) => (commanderChat(store) ? chatReach(store, store.config().commanderChat) : null);

// Did a chat end its turn with something for the founder to answer?
export const asksSomething = (said) => /[?？]|等你決定/.test(String(said || '').trim().slice(-400));
const openQuestion = (store, chat) => { const names = namesOf(store, chat); return store.read('memory').some((m) => m.kind === 'question' && m.status === 'active' && names.includes(m.source)); };

// Resolves to the text that wakes the chat, or null when there is nothing (left) to wait for.
// words: also for what the founder writes: always in the commander's chat, elsewhere when the chat asked them something
// (asked, or an open ask_founder question), until they type in it. When neither shows it, the app's own note on the turn
// is looked at once, after noteMs: reading it costs too much to do more often.
export async function waitForYes(store, chat, { words = false, asked = false, noteMs = 0, note = appNote, pollMs = 2000, settleMs = SETTLE, graceMs = 0, alive = () => true, clock = () => Date.now() } = {}) {
  const nap = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const from = Date.now();
  const { turns } = store.read('chats')[chat.id] || {};
  let hears = words && (asked || openQuestion(store, chat));
  let look = words && !hears && noteMs > 0;
  const listening = () => words && (hears || look || isCommander(store, chat));
  const me = () => ({ ...chat, names: namesOf(store, chat) });
  const wanted = () => listening() || store.read('approvals').some((a) => mine(a, me()) && open(a, clock()));
  // In a new war room, the step that makes this chat the commander runs at the same moment as this one.
  for (const until = Date.now() + graceMs; !wanted() && Date.now() < until && alive();) await nap(Math.min(pollMs, 500));
  if (!wanted()) return null;
  // One waits per chat: a later stop takes over from an earlier one.
  const token = crypto.randomBytes(6).toString('hex');
  store.update('chats', (chats) => { if (chats[chat.id]) Object.assign(chats[chat.id], { waiter: token, waiterPid: process.pid, waiterMs: Date.now() }); });
  let beat = Date.now();
  const leaves = (change) => store.update('chats', (chats) => { const c = chats[chat.id]; if (c?.waiter === token) { Object.assign(c, change); delete c.waiter; delete c.waiterPid; delete c.waiterMs; if (change) delete c.said; } });
  // It is about to be woken: nobody waits any more, and it counts as at work from now on.
  const starts = () => leaves({ state: 'working', lastMs: Date.now() });
  for (;;) {
    const now_ = store.read('chats')[chat.id];
    if (!alive() || now_?.waiter !== token) return null;
    // The founder is typing in it: they answer there.
    if (now_.turns > (turns || 0)) { hears = false; look = false; }
    if (look && Date.now() - from >= noteMs) { look = false; hears = !isCommander(store, chat) && note(chat.id)?.status === 'blocked'; }
    const list = store.read('approvals').filter((a) => mine(a, me()) && open(a, clock()));
    if (!list.length && !listening()) { leaves(); return null; }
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
      const got = takeMessages(store, chat, wordsFor(store, chat).slice(0, 6).map((m) => m.id));
      if (got.length) {
        store.log({ agent: 'war-room', event: 'woke_chat', id: got.map((m) => m.id).join(', '), text: `founder's words · ${chat.title || chat.name || chat.id}` });
        starts();
        return deliveryText(got, { woken: true });
      }
    }
    await nap(pollMs);
  }
}
