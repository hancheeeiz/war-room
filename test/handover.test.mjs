// Chats hand work to each other without the founder: a report wakes the commander's chat, a task wakes the chat that
// works under its name, each once, and no background copy runs beside an open chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-handover');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
delete process.env.WAR_ROOM_AGENT;
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });
// A fake claude: no test here may reach a real one.
const bin = path.join(base, 'bin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const { Store, now } = await import('../server/store.mjs');
const { callTool, founderSays, requestApproval } = await import('../server/tools.mjs');
const { waitForYes } = await import('../server/wake.mjs');
const { chatReach } = await import('../server/chats.mjs');
const { mayStartCli } = await import('../server/relay.mjs');

const CMD = '11111111-2222-3333-4444-555555555555';
const SITE = '22222222-2222-3333-4444-555555555555';
let n = 0;
function room(extra = {}) {
  const dir = path.join(base, `p${n += 1}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: `P${n}` });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), commanderChat: CMD, morningRun: false, ...extra }));
  store.update('chats', (c) => {
    c[CMD] = { id: CMD, title: 'Boss', state: 'idle', lastMs: Date.now() };
    c[SITE] = { id: SITE, title: 'Website', as: 'site', state: 'idle', lastMs: Date.now() };
  });
  for (const name of ['site', 'app']) tool(store, 'hire', { agent: 'commander', name, role: name });
  store.update('goals', (g) => { g.push({ id: 'g1', title: 'Ship', status: 'active', milestones: [] }); });
  return store;
}
const tool = (store, name, args) => { const r = callTool(store, name, args); assert.ok(!r.error, r.error); try { return JSON.parse(r.text); } catch { return r.text; } };
const says = (store, kind, text, from = 'site') => tool(store, 'post_message', { agent: from, to: 'commander', kind, text });
const set = (store, id, x) => store.update('chats', (c) => { Object.assign(c[id], x); });
const later = (ms) => new Promise((r) => { setTimeout(r, ms); });
// Waits beside a chat as the hook does. It ends by itself when the test is over.
function beside(store, id, t) {
  let up = true;
  t.after(() => { up = false; });
  set(store, id, { state: 'idle' });
  return waitForYes(store, { ...store.read('chats')[id] }, { words: true, pollMs: 15, settleMs: 30, alive: () => up });
}
const sleeps = async (p) => assert.equal(await Promise.race([p, later(250).then(() => 'still asleep')]), 'still asleep');
const task = (store, extra = {}) => tool(store, 'create_task', { agent: 'commander', goalId: 'g1', title: 'New header', assignTo: 'site', files: ['site/a'], doneCheck: 'looks right', ...extra });

test('a report wakes the idle commander once; news that needs nothing does not', async (t) => {
  const store = room();
  const waiting = beside(store, CMD, t);
  says(store, 'info', 'half way');
  await sleeps(waiting);
  says(store, 'handoff', 'Task t1 (Header) reported done: it works');
  says(store, 'question', 'Which font?');
  const text = await waiting;
  assert.match(text, /reported done: it works[\s\S]*Which font\?/, 'all that waits, in one go');
  assert.match(text, /re-run its done check yourself, then verify_task[\s\S]*Do not ask the founder what memory answers/);
  assert.doesNotMatch(text, /half way|look over the plan/);
  assert.equal(chatReach(store, CMD), 'working');
  const { day, n: times } = store.read('chats')[CMD].teamWake;
  assert.deepEqual([day, times], [now().slice(0, 10), 1]);
  set(store, CMD, { teamWake: undefined });
  await sleeps(beside(store, CMD, t));
});

test('that a task is silent takes no call away from the team', async (t) => {
  const store = room();
  const day = now().slice(0, 10);
  set(store, CMD, { teamWake: { day, n: 5, lastMs: Date.now() - 60 * 60e3 } });
  store.update('messages', (all) => { all.push({ id: all.length + 1, from: 'war-room-watch', to: 'commander', kind: 'conflict', text: 'stale t1 claimed 2026-12-22 08:00', date: now(), open: true }); });
  assert.match(await beside(store, CMD, t), /stale t1/);
  assert.equal(store.read('chats')[CMD].teamWake.n, 5);
});

test('the team is limited, the founder is not', async (t) => {
  const store = room();
  says(store, 'conflict', 'two of us edit the header');
  const day = now().slice(0, 10);
  set(store, CMD, { teamWake: { day, n: 1, lastMs: Date.now() - 19 * 60e3 } });
  await sleeps(beside(store, CMD, t));
  set(store, CMD, { teamWake: { day, n: 6, lastMs: Date.now() - 60 * 60e3 } });
  const waiting = beside(store, CMD, t);
  await sleeps(waiting);
  founderSays(store, 'Founder: 停一停');
  const text = await waiting;
  assert.match(text, /停一停/);
  assert.doesNotMatch(text, /edit the header/);
  set(store, CMD, { teamWake: { day: '2020-01-01', n: 6, lastMs: Date.now() - 60 * 60e3 } });
  assert.match(await beside(store, CMD, t), /edit the header/, 'a new day');
});

test('"commanderWake": false leaves the team\'s messages for later', async (t) => {
  const store = room({ commanderWake: false });
  says(store, 'handoff', 'done');
  await sleeps(beside(store, CMD, t));
});

test('the first team message of the day brings the morning look over the plan', async (t) => {
  const store = room({ morningRun: true, morningAt: '00:00', commanderGapMin: 0 });
  says(store, 'handoff', 'one');
  assert.match(await beside(store, CMD, t), /look over the plan[\s\S]*1\. Plans without dates[\s\S]*start_worker for each/);
  says(store, 'handoff', 'two');
  assert.doesNotMatch(await beside(store, CMD, t), /look over the plan/);
});

test('a new task wakes the chat that works under its name, once; so does the same task sent back', async (t) => {
  const store = room();
  const waiting = beside(store, SITE, t);
  await sleeps(waiting);
  assert.match(task(store).worker, /own chat \("Website"\) is open: it is woken for this/);
  assert.equal(store.read('runs').length, 0, 'no copy beside it');
  assert.match(await waiting, /you have work\. Call get_task_packet with agent "site"[\s\S]*t1 "New header"/);
  await sleeps(beside(store, SITE, t));
  tool(store, 'get_task_packet', { agent: 'site' });
  await sleeps(beside(store, SITE, t));
  tool(store, 'report_done', { agent: 'site', taskId: 't1', summary: 's', evidence: 'e' });
  const again = beside(store, SITE, t);
  await sleeps(again);
  tool(store, 'verify_task', { agent: 'commander', taskId: 't1', accepted: false, howChecked: 'the logo is cut off' });
  assert.match(await again, /Sent back: t1 "New header"\. What to change: the logo is cut off/);
  await sleeps(beside(store, SITE, t));
  // The commander may call it once more by hand.
  const more = beside(store, SITE, t);
  await later(40);
  assert.deepEqual(tool(store, 'start_worker', { agent: 'commander', name: 'site' }).called, ['t1']);
  assert.match(await more, /you have work/);
});

test('not woken: a task that waits for another or shares files with work under way, old work, or while it waits for the founder', async (t) => {
  const store = room();
  store.update('tasks', (all) => { all.push({ id: 't1', agent: 'app', title: 'x', status: 'claimed', files: ['site'], created: now() }); });
  store.update('tasks', (all) => { all.push({ id: 't2', agent: 'site', title: 'Shared', status: 'open', files: ['site/a'], created: now() }, { id: 't3', agent: 'site', title: 'After', status: 'open', after: 't1', files: ['docs'], created: '2020-01-01 10:00' }, { id: 't4', agent: 'site', title: 'Old', status: 'open', files: ['old'], created: '2020-01-01 10:00' }); });
  const waiting = beside(store, SITE, t);
  await sleeps(waiting);
  const q = tool(store, 'ask_founder', { agent: 'site', question: 'Blue or green?', suggested: 'blue' }).item.id;
  store.update('tasks', (all) => { Object.assign(all[0], { status: 'verified', verification: { date: now() } }); });
  await sleeps(waiting);
  tool(store, 'founder_answer', { agent: 'commander', questionId: q, founderWords: 'blue' });
  assert.match(await waiting, /t2 "Shared"/);
  assert.match(await beside(store, SITE, t), /t3 "After"/, 'its step was only now checked, however old it is');
  await sleeps(beside(store, SITE, t));
  // A command that waits for the founder's yes.
  task(store, { title: 'Later', files: ['later'] });
  requestApproval(store, { agent: 'site', action: 'push', command: 'git push', session: SITE });
  await sleeps(beside(store, SITE, t));
});

test('"autoStartWorkers": false: only start_worker calls the chat', async (t) => {
  const store = room({ autoStartWorkers: false });
  const waiting = beside(store, SITE, t);
  assert.ok(callTool(store, 'start_worker', { agent: 'commander', name: 'site' }).error.includes('no open task'));
  task(store);
  await sleeps(waiting);
  tool(store, 'start_worker', { agent: 'commander', name: 'site' });
  assert.match(await waiting, /you have work/);
});

test('a background copy starts only when the chat of that name is asleep', async (t) => {
  const store = room();
  assert.equal(mayStartCli(store, 'site'), true, 'nobody waits beside it: its app is closed');
  const waiting = beside(store, SITE, t);
  assert.equal(mayStartCli(store, 'site'), false);
  assert.equal(mayStartCli(store, 'app'), true);
  founderSays(store, 'From the founder: bigger', { to: 'site' });
  assert.match(await waiting, /bigger/, 'the founder\'s words to a member wake its chat');
  assert.equal(chatReach(store, SITE), 'working');
  assert.equal(mayStartCli(store, 'site'), false);
  set(store, SITE, { lastMs: Date.now() - 30 * 60e3 });
  assert.equal(chatReach(store, SITE), 'unsure');
  assert.equal(mayStartCli(store, 'site'), false);
  set(store, SITE, { state: 'ended' });
  assert.equal(mayStartCli(store, 'site'), true);
  assert.match(task(store).worker, /^Started site/);
  set(store, SITE, { state: 'working', lastMs: Date.now(), background: true });
  assert.equal(mayStartCli(store, 'site'), true, 'one the war room started itself is not the founder\'s chat');
  set(store, SITE, { background: undefined, as: 'commander' });
  set(store, CMD, { state: 'ended' });
  assert.equal(mayStartCli(store, 'commander'), true, 'a chat that only calls itself commander does not stand in for it');
});
