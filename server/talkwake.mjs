// Work the founder hands over from the phone (Talk or Telegram) must not wait for a chat they have not opened. So a
// background commander is started for it, even while the commander chat in the app exists. Guard rails: a limit per
// day, a message is tried at most twice, and a message the background commander could not take stays visible to the
// app chat. The founder's own words are all that is handed over; the guard and its approvals apply to the run as ever.
import fs from 'node:fs';
import path from 'node:path';
import { userDir } from './store.mjs';
import { runStatus, wakeCommander } from './agents.mjs';

const RUNS_PER_DAY = 20;
const TRIES = 2;
const counterFile = () => path.join(userDir(), 'talk-runs.json');

const today = () => new Date().toDateString();
function runsToday() {
  try { const c = JSON.parse(fs.readFileSync(counterFile(), 'utf8')); return c.day === today() ? c.n : 0; } catch { return 0; }
}
const countRun = () => fs.writeFileSync(counterFile(), JSON.stringify({ day: today(), n: runsToday() + 1 }));

export const talkMessages = (store) => store.read('messages').filter((m) => m.open && m.talk === true && m.from === 'founder' && m.to === 'commander');

const unmark = (store, ids) => store.update('messages', (all) => { for (const m of all) if (ids.includes(m.id)) m.talk = false; });

// started | running | none | limit | cannot
export function wakeForTalk(store) {
  const open = talkMessages(store);
  if (!open.length) return 'none';
  const last = store.read('runs').filter((r) => r.name === store.config().commander).pop();
  if (last && runStatus(last) === 'running') return 'running';
  const limit = Number.isFinite(store.config().talkRunsPerDay) ? store.config().talkRunsPerDay : RUNS_PER_DAY;
  if (runsToday() >= limit) return 'limit';
  let run = null;
  if (!process.env.WAR_ROOM_NO_BACKGROUND) try { run = wakeCommander(store, { talk: true }); } catch {}
  if (!run) return 'cannot';
  countRun();
  store.update('messages', (all) => { for (const m of all) if (open.some((o) => o.id === m.id)) m.talkWakes = (m.talkWakes || 0) + 1; });
  return 'started';
}

// Called when a message is handed over. Marks it as the background commander's, or leaves it for the app chat.
export function handToBackground(store, id) {
  store.update('messages', (all) => { const m = all.find((x) => x.id === id); if (m) m.talk = true; });
  const how = wakeForTalk(store);
  if (how === 'cannot' || how === 'limit') unmark(store, [id]);
  return how;
}

// Every half minute (from the page's process): start the commander again for messages it has not answered, and give
// up on one after two tries so it never loops and never uses up the plan.
export function tickTalk(store) {
  const open = talkMessages(store);
  if (!open.length) return;
  const last = store.read('runs').filter((r) => r.name === store.config().commander).pop();
  if (last && runStatus(last) === 'running') return;
  const spent = open.filter((m) => (m.talkWakes || 0) >= TRIES);
  if (spent.length) {
    store.update('messages', (all) => {
      for (const m of all) if (spent.some((s) => s.id === m.id)) Object.assign(m, { open: false, talk: false, reply: '大佬處理咗但冇留低回覆。可以問我「狀態」睇做到邊。', closedBy: 'war-room', closed: new Date().toISOString() });
    });
  }
  if (open.length > spent.length) {
    const how = wakeForTalk(store);
    if (how === 'cannot' || how === 'limit') unmark(store, open.map((m) => m.id));
  }
}
