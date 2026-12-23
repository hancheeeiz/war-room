// Work given from the phone runs until it works: how it starts, ends, waits for others, is stopped, and is chased.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = path.join(ROOT, 'test', '.scratch-phonegoal');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
delete process.env.WAR_ROOM_AGENT;
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store, now } = await import('../server/store.mjs');
const { callTool, founderSays } = await import('../server/tools.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { goalNews } = await import('../server/night.mjs');
const { overview, say, sayTo, stopChat, thread } = await import('../server/hub.mjs');
const { answerChat, askedBefore, waitingFor } = await import('../server/answers.mjs');
const { backToGoal, carryOn,goalFromMessages, goalFromPrompt, goalOnStop } = await import('../server/carryon.mjs');
const { chatList, chatReach, takeMessages, undelivered } = await import('../server/chats.mjs');
const { waitForYes } = await import('../server/wake.mjs');
const { chase, round } = await import('../server/rounds.mjs');

const CMD = '11111111-2222-3333-4444-555555555555';
const B = '22222222-2222-3333-4444-555555555555';
const boss = { id: CMD, title: 'Boss' };
const NOON = new Date(2026, 11, 22, 12, 0).getTime();
function room(project, extra = {}) {
  const dir = path.join(base, project);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false, commanderChat: CMD, ...extra }));
  store.update('chats', (c) => { c[CMD] = { id: CMD, title: 'Boss', state: 'idle', lastMs: Date.now() }; c[B] = { id: B, title: 'Website', state: 'idle', lastMs: Date.now() }; });
  registerProject(store);
  return { dir, store };
}
const tool = (store, name, args) => { const r = callTool(store, name, args); assert.ok(!r.error, r.error); return JSON.parse(r.text); };
const rec = (store, id = CMD) => store.read('chats')[id];
const set = (store, id, change) => store.update('chats', (c) => { Object.assign(c[id], change); });
const take = (store, chat = boss) => { const got = takeMessages(store, chat, undelivered(store, chat).map((m) => m.id)); return goalFromMessages(store, chat, got); };
const at = NOON;
const stops = (store, said, look) => goalOnStop(store, boss, said, look, at);
const texts = (project) => thread().filter((e) => e.from === 'it' && e.project === project && e.kind !== 'ack').map((e) => e.text);
const news = (project) => goalNews().filter((x) => x.project === project && x.kind !== 'silent').map((x) => x.kind);
const EDITED = { edited: true, tested: true }; // and no helper has checked it: see secondcheck.test.mjs
const CHECKED = { ...EDITED, checked: true };

test('words from the phone wake the commander with a goal; no tool can set one', async () => {
  const { store } = room('Start');
  const waiting = waitForYes(store, boss, { words: true, pollMs: 20, settleMs: 40 });
  say('Start: 加個搜尋');
  const text = await waiting;
  assert.match(text, /Founder: 加個搜尋/);
  assert.match(text, /carried through to the end[\s\S]*#1[\s\S]*only a question[\s\S]*目標完成/);
  const { goal } = rec(store);
  assert.deepEqual([goal.text, goal.phone, goal.msgIds, goal.n], ['加個搜尋', true, [1], 0]);

  const other = room('NoTool').store;
  tool(other, 'post_message', { agent: 'founder', to: 'commander', kind: 'info', text: 'do x', goal: true, words: 'do x', wake: true });
  assert.equal(take(other), null);
  assert.equal(rec(other).goal, undefined);

  const off = room('Off', { phoneGoals: false }).store;
  say('Off: 加個搜尋');
  assert.equal(take(off), null, 'the off switch');
  assert.equal(rec(off).goal, undefined);
});

test('the real hooks: handed over with a prompt or at a stop', () => {
  const { dir, store } = room('Hooks');
  const hook = (event, extra = {}) => JSON.parse(spawnSync(process.execPath, [path.join(ROOT, 'bin/war-room.mjs'), 'hook-chat', event], { cwd: dir, input: JSON.stringify({ session_id: CMD, cwd: dir, ...extra }), encoding: 'utf8', env: { ...process.env, WAR_ROOM_DIR: dir } }).stdout || 'null');
  say('Hooks: 加個搜尋');
  assert.match(hook('prompt', { prompt: 'hi' }).hookSpecificOutput.additionalContext, /加個搜尋[\s\S]*carried through to the end/);
  say('Hooks: 同埋個 footer');
  assert.match(hook('stop', { last_assistant_message: '寫緊' }).reason, /footer[\s\S]*added to the goal you are already on/);
  assert.equal(rec(store).goal.text, '加個搜尋\n另外：同埋個 footer');
  assert.match(hook('stop', { last_assistant_message: '寫緊' }).reason, /not finished yet[\s\S]*#1, #2/);
});

test('done: it must be checked, then one reply reaches the founder, not two', () => {
  const { store } = room('Done');
  say('Done: 加個搜尋');
  take(store);
  assert.match(stops(store, '寫好一半', EDITED), /not finished/);
  assert.match(stops(store, '目標完成：搜尋用得', { edited: true, tested: false }), /nothing has tested/);
  // They type a goal in the chat itself meanwhile: what came from the phone stays part of it.
  goalFromPrompt(store, boss, '做到完：改埋個 logo');
  assert.equal(rec(store).goal.text, '改埋個 logo\n另外：加個搜尋');
  assert.match(stops(store, '目標完成：搜尋用得', EDITED), /Start one fresh helper/);
  assert.equal(stops(store, '目標完成：搜尋用得，12 個測試過', CHECKED), null);
  assert.equal(rec(store).goal, undefined);
  assert.deepEqual(texts('Done'), ['做完咗：搜尋用得，12 個測試過']);
  assert.deepEqual(texts('Done').length, 1, 'also at the next look');
  assert.deepEqual(news('Done'), []);
});

test('work whose message was closed early is still carried on, and its end is told as news', () => {
  const { store } = room('Early');
  say('Early: 加個搜尋');
  take(store);
  tool(store, 'read_messages', { agent: 'commander', close: [1], reply: '開始做' });
  assert.match(stops(store, '寫緊', EDITED), /not finished/);
  // The change is no longer in the part of the record that is read.
  assert.match(stops(store, '寫緊', { edited: false, tested: true }), /not finished/);
  assert.ok(stops(store, '目標完成：得', EDITED));
  assert.equal(stops(store, '目標完成：得', CHECKED), null);
  assert.deepEqual(news('Early'), ['done']);
  assert.deepEqual(texts('Early').sort(), ['開始做', '🎉 【Early】Boss 做完咗\n目標：加個搜尋\n得']);
});

test('a plain question ends with its answer, and never becomes a long loop', () => {
  const { store } = room('Ask');
  say('Ask: 幾時出街？');
  take(store);
  tool(store, 'read_messages', { agent: 'commander', close: [1], reply: '星期五' });
  assert.equal(stops(store, '覆咗：星期五', { edited: false, tested: true }), null);
  assert.equal(rec(store).goal, undefined);
  assert.deepEqual(texts('Ask'), ['星期五']);
  say('Ask: 點解？');
  take(store);
  let n = 0;
  while (stops(store, '唔知') && n < 30) n += 1;
  assert.equal(n, 4, 'one it does not close: a few times, not 20');
  assert.deepEqual(news('Ask'), ['paused']);
  assert.equal(stops(store, '唔知'), null);
  assert.deepEqual(news('Ask'), ['paused'], 'told once');
  // A goal typed in the chat is not ended by a question from the phone.
  const typed = room('Typed').store;
  set(typed, CMD, { goal: { text: 'the shop', n: 3, since: now() } });
  say('Typed: 去到邊？');
  take(typed);
  tool(typed, 'read_messages', { agent: 'commander', close: [1], reply: '一半' });
  assert.match(stops(typed, '覆咗'), /the shop/);
});

test('waiting for another chat: only when there is one, and it goes on when that one stops', async () => {
  const { store } = room('Wait');
  say('Wait: 改個 logo');
  take(store);
  assert.match(stops(store, '等其他 chat：designer 畫緊'), /No other chat is at work/);
  store.update('tasks', (t) => { t.push({ id: 't1', agent: 'designer', title: 'Logo', status: 'claimed', created: '2020-01-01 10:00' }); });
  assert.match(stops(store, '等其他 chat：designer 畫緊'), /No other chat is at work/, 'one from before the goal is not it');
  store.update('tasks', (t) => { t[0].created = now(); });
  assert.equal(stops(store, '等其他 chat：designer 畫緊'), null);
  assert.equal(rec(store).goal.rest, 'others');
  assert.deepEqual(news('Wait'), []);

  const waiting = waitForYes(store, boss, { words: true, pollMs: 20, settleMs: 40 });
  assert.equal(await Promise.race([waiting, new Promise((r) => { setTimeout(r, 200, 'still waiting'); })]), 'still waiting');
  store.update('tasks', (t) => { t[0].status = 'reported'; });
  assert.match(await waiting, /have stopped or reported[\s\S]*改個 logo/);
  assert.equal(rec(store).goal.rest, undefined);
  assert.ok(stops(store, '睇緊'), 'it goes on');
  tool(store, 'read_messages', { agent: 'commander', close: [1], reply: '換咗' });
  assert.ok(stops(store, '搞掂'), 'handed-out work is work, not a question');

  set(store, B, { state: 'working', lastMs: Date.now() });
  assert.equal(stops(store, '等其他 chat：Website 做緊'), null, 'another chat at work');
  set(store, CMD, { goal: { ...rec(store).goal, n: 20, rest: undefined } });
  assert.equal(stops(store, '等其他 chat：Website 做緊'), null);
  assert.equal(rec(store).goal.rest, 'paused', 'waiting again and again uses up its turns too');
});

test('a chat does not wait for itself, nor for a task nobody takes', () => {
  const { store } = room('Itself');
  say('Itself: 改個 logo');
  take(store);
  const wait = () => { set(store, CMD, { goal: { ...rec(store).goal, n: 0, rest: undefined } }); return stops(store, '等其他 chat：designer 畫緊') === null; };
  const task = (id, x) => ({ id, agent: 'designer', title: id, status: 'open', created: now(), ...x });
  const tasks = (...list) => store.update('tasks', (t) => { t.splice(0, t.length, ...list); });
  tasks(task('t1'));
  assert.equal(wait(), false, 'nobody goes by that name');
  store.update('team', (t) => { t.push({ name: 'designer', role: 'x' }); });
  assert.equal(wait(), true, 'a worker is started for it');
  tasks(task('t1', { status: 'reported' }), task('t2', { after: 't1' }));
  assert.equal(wait(), false, 't2 comes after t1, and only the commander can check t1');
  tasks(task('t1', { status: 'reported' }), task('t2', { after: 't1', review: true }), task('t3', { after: 't2' }));
  assert.equal(wait(), true, 'a review starts by itself on a report');
  tasks(task('t1', { status: 'stuck' }), task('t2', { after: 't1' }), task('t3', { after: 't2' }));
  assert.equal(wait(), false, 'a stuck one is the founder\'s');
  tasks(task('t1', { status: 'claimed' }), task('t2', { after: 't1' }));
  assert.equal(wait(), true);
  store.update('team', (t) => { t[0].use = 'app'; });
  tasks(task('t1'));
  assert.equal(wait(), false, 'only its own app takes it, and that is not there');
  set(store, B, { name: 'designer', waiterPid: process.pid, waiterMs: Date.now() });
  assert.equal(wait(), true, 'its chat is woken for it');
});

test('it waits for others and nobody does anything any more: said once', () => {
  const { dir, store } = room('Stalled');
  const lines = () => goalNews().filter((x) => x.project === 'Stalled' && x.kind === 'line');
  const ago = (id, minutes) => set(store, id, { lastMs: NOON - minutes * 60e3 });
  set(store, CMD, { goal: { text: 'x', n: 1, since: '2026-12-22 08:00', rest: 'others' }, waiterPid: process.pid, waiterMs: Date.now() });
  ago(CMD, 60);
  ago(B, 44);
  round(NOON);
  assert.equal(lines().length, 0, 'somebody was at work a moment ago');
  ago(B, 46);
  round(new Date(2026, 11, 22, 3, 0).getTime());
  assert.equal(lines().length, 0, 'not at night');
  set(store, B, { state: 'working' });
  round(NOON);
  assert.equal(lines().length, 0, 'its turn is still open: perhaps one long step');
  ago(B, 181);
  round(NOON);
  round(NOON);
  assert.deepEqual(lines().map((x) => [x.text.split('\n')[0], x.chat, x.dir, x.needs]), [['⏳ 【Stalled】「Boss」等緊其他 chat，但已經好一陣冇人做嘢。', CMD, dir, true]]);
});

test('Claude Code ends a turn after 8 refused stops in a row: the goal is let go before that, and the founder hears it', () => {
  const { dir, store } = room('Row');
  const record = path.join(dir, 'record.jsonl');
  fs.writeFileSync(record, '');
  const stop = () => spawnSync(process.execPath, [path.join(ROOT, 'bin/war-room.mjs'), 'hook-chat', 'stop'], { cwd: dir, input: JSON.stringify({ session_id: CMD, cwd: dir, transcript_path: record, last_assistant_message: '寫緊' }), encoding: 'utf8', env: { ...process.env, WAR_ROOM_DIR: dir } }).stdout;
  set(store, CMD, { goal: { text: 'the shop', n: 0, since: now() } });
  for (let i = 0; i < 4; i += 1) assert.ok(stop());
  // It did something: the count starts again.
  fs.appendFileSync(record, `${JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() + 1).toISOString(), message: { content: [{ type: 'tool_use', name: 'Read', input: {} }] } })}\n`);
  for (let i = 0; i < 7; i += 1) assert.ok(stop(), `refused ${i + 1}`);
  assert.equal(stop(), '');
  assert.deepEqual([rec(store).goal.rest, rec(store).goal.n], ['paused', 11]);
  assert.deepEqual(news('Row'), ['paused']);
  // The same for a task it holds.
  set(store, CMD, { goal: undefined });
  store.update('tasks', (t) => { t.push({ id: 't1', agent: 'site', title: 'Site', status: 'claimed' }); });
  set(store, B, { name: 'site' });
  assert.equal(carryOn(store, rec(store, B), { row: 7 }), null);
  assert.ok(rec(store, B).carry.gaveUp);
});

test('a task that a background worker of the same name is doing is not pushed on the chat', () => {
  const { store } = room('Twice');
  set(store, B, { name: 'site' });
  store.update('tasks', (t) => { t.push({ id: 't1', agent: 'site', title: 'Site', status: 'claimed', run: 'r1' }); });
  store.update('runs', (r) => { r.push({ id: 'r1', name: 'site', pid: process.pid }); });
  assert.equal(carryOn(store, rec(store, B)), null);
  store.update('runs', (r) => { r[0].pid = 999999999; });
  assert.match(carryOn(store, rec(store, B)), /you still hold t1/, 'that one has ended');
});

test('⏹: the goal ends; a chat at work is told once, one that lies still is not called', () => {
  const { dir, store } = room('Stop');
  const working = () => overview().find((r) => r.name === 'Stop').project.working.map((c) => [c.id, c.stop]);
  say('Stop: 加個搜尋');
  take(store);
  set(store, CMD, { state: 'working', lastMs: Date.now(), name: undefined });
  assert.deepEqual(working(), [[CMD, dir]]);
  assert.equal(stopChat({ dir, id: CMD }), '叫咗佢停。做完手頭嗰步就停低。');
  assert.deepEqual(working(), [[CMD, undefined]]);
  assert.equal(store.read('messages')[0].open, false);
  assert.deepEqual(texts('Stop'), [], 'they stopped it: nothing to report');
  const got = undelivered(store, boss, { founderOnly: true });
  assert.deepEqual(got.map((m) => [/唔使做到完/.test(m.text), m.wake]), [[true, undefined]]);
  assert.equal(take(store), null);
  assert.throws(() => stopChat({ dir, id: CMD }), /冇做緊/);
  assert.throws(() => stopChat({ dir: '/nowhere', id: CMD }), /搵唔到/);

  // One that also holds a task is not pushed on with that either.
  store.update('tasks', (t) => { t.push({ id: 't1', agent: 'site', title: 'Site', status: 'claimed' }); });
  set(store, B, { name: 'site', goal: { text: 'x', n: 1, since: now() } });
  assert.equal(stopChat({ dir, id: B }), '停咗，佢唔會再自己做落去。');
  assert.equal(undelivered(store, { id: B, name: 'site' }).length, 0);
  assert.equal(carryOn(store, rec(store, B)), null);
});

test('"唔使做到完" from the phone does the same for the project spoken of last', () => {
  const { store } = room('Words');
  say('Words: 加個搜尋');
  take(store);
  set(store, B, { goal: { text: 'typed here', n: 0, since: now() } });
  say('Words: 仲有個 footer');
  const line = say('唔使做到完');
  assert.match(line, /^【Words】「Boss」：[\s\S]*1 句會照送/);
  assert.equal(rec(store).goal, undefined);
  assert.ok(rec(store, B).goal, 'what they typed in another chat goes on');
  assert.equal(take(store), null, 'the words still arrive, without a goal');
  assert.match(say('唔使做到完'), /「Website」/, 'nothing from the phone is left: then that one');
  assert.match(say('唔使做到完'), /冇嘢要停/);
  assert.equal(store.read('messages').length, 2, 'never handed over as work');
});

test('「停」 alone stops the job that runs there, and is ordinary words when none does', () => {
  const { store } = room('Halt');
  say('Halt: 加個搜尋');
  take(store);
  set(store, CMD, { state: 'working', lastMs: Date.now() });
  say('Halt: 仲有個 footer');
  assert.match(say('停'), /^【Halt】「Boss」：叫咗佢停。[\s\S]*未開工，已經收返，唔會做：「仲有個 footer」$/);
  assert.equal(rec(store).goal, undefined);
  assert.ok(!store.read('messages').some((m) => m.words === '停'), 'not handed over as work');
  assert.deepEqual(undelivered(store, boss).map((m) => /唔使做到完/.test(m.text)), [true], 'the footer never reaches it, only that it is to stop');
  take(store);
  const n = store.read('messages').length;
  say('停');
  assert.equal(store.read('messages').length, n + 1, 'nothing to stop: it goes to the commander as before');
  // A job of several words, and an answer to something else, are no stop.
  take(store);
  say('Halt: 停咗首頁個動畫');
  assert.equal(store.read('messages').at(-1).words, '停咗首頁個動畫');
  const [here] = overview().filter((r) => r.name === 'Halt');
  sayTo(here, '唔做', { sure: true, re: '💡 有個新做法' });
  assert.equal(store.read('messages').at(-1).words, '唔做');
  assert.ok(rec(store).goal);
  // Nor is an ordinary no, to something small the secretary asked.
  for (const no of ['唔做', '唔使做']) {
    say(no);
    assert.equal(store.read('messages').at(-1).words, no);
    assert.ok(rec(store).goal);
  }
  assert.match(sayTo(here, 'Stop!', { sure: true, re: '✅ 停咗' }), /「Boss」/);
});

test('「停」 takes back an order no chat has taken; a commander in the background may have read it, so it is told', () => {
  const { store } = room('Back');
  set(store, CMD, { state: 'working', lastMs: Date.now() });
  say('Back: 刪走成個舊網站，換個新嘅');
  assert.equal(say('停'), '【Back】未開工，已經收返，唔會做：「刪走成個舊網站，換個新嘅」');
  assert.equal(undelivered(store, boss).length, 0);
  assert.deepEqual(texts('Back'), [], 'they took it back: nothing to report');

  const off = room('BackRun', { commanderChat: undefined }).store;
  off.update('runs', (r) => { r.push({ id: 'r1', name: 'commander', pid: process.pid }); });
  say('BackRun: 加個搜尋');
  assert.match(say('停'), /收返咗：「加個搜尋」\n[\s\S]*留咗話叫佢停/);
  const [left, ...more] = tool(off, 'read_messages', { agent: 'commander' });
  assert.match(left.text, /^Founder: 停\n[\s\S]*#1 "加個搜尋"/);
  assert.equal(more.length, 0);
});

test('「停」 as the answer to what a goal waits for ends it, and a no does not', () => {
  const { store } = room('Decide');
  const waits = () => { set(store, CMD, { goal: { text: 'the shop', n: 19, since: now(), rest: 'founder' } }); };
  waits();
  answerChat(store, CMD, '唔做');
  assert.ok(rec(store).goal, 'the answer to its question');
  assert.equal(take(store), null);
  waits();
  assert.equal(answerChat(store, CMD, '停'), '停咗，佢唔會再自己做落去。');
  assert.equal(rec(store).goal, undefined);
  assert.equal(undelivered(store, boss).length, 0, 'it is not called for that');
  assert.equal(stops(store, '好，停咗。', EDITED), null);
});

test('used up its turns: it waits for an answer, and a "go on" reaches that chat', async () => {
  const { store } = room('Turns');
  const site = { id: B, title: 'Website' };
  set(store, B, { goal: { text: 'the shop', n: 20, since: now() } });
  assert.equal(goalOnStop(store, site, '做緊', null, at), null);
  const [w] = waitingFor(store, { chats: chatList(store), project: 'Turns' }).waiting;
  assert.deepEqual([w.kind, w.id, w.suggested], ['chat', B, '繼續']);
  assert.match(w.text, /未完：「the shop」/);
  const waiting = waitForYes(store, site, { words: true, pollMs: 20, settleMs: 40 });
  for (let i = 0; i < 500 && chatReach(store, B) !== 'listening'; i += 1) await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(answerChat(store, B, '繼續'), '交咗，佢即刻做。');
  assert.match(await waiting, /創辦人答咗你：繼續/);
  assert.equal(rec(store, B).goal.rest, undefined);
  assert.match(goalOnStop(store, site, '做緊', null, at), /1 of 20/);
  set(store, B, { goal: { text: 'the shop', n: 20, since: now() }, state: 'idle' });
  goalOnStop(store, site, '做緊', null, at);
  assert.match(answerChat(store, B, '停'), /停咗/);
  assert.equal(rec(store, B).goal, undefined);
  assert.equal(waitingFor(store, { chats: chatList(store), project: 'Turns' }).waiting.length, 0);
});

test('done, and still something only the founder can choose: it waits, and one message says both', () => {
  const { store } = room('Both');
  say('Both: 加個搜尋');
  take(store);
  assert.equal(stops(store, '搞掂。\n\n目標完成：搜尋用得，12 個測試過\n\n**等你決定：** 要唔要上線？', CHECKED), null);
  assert.equal(rec(store).goal.rest, 'founder');
  assert.ok(store.read('messages')[0].open, 'not closed as done');
  assert.deepEqual(texts('Both'), ['🙋 【Both】Boss 要你決定\n目標：加個搜尋\n要唔要上線？\n佢話做完咗：搜尋用得，12 個測試過']);
  // The other way round, and with nothing to choose after all.
  take(store);
  say('Both: 上');
  take(store);
  assert.equal(stops(store, '等你決定：要唔要買個域名？\n目標完成：上咗', CHECKED), null);
  assert.match(texts('Both').at(-1), /\n要唔要買個域名？\n佢話做完咗：上咗$/);
  say('Both: 唔使');
  take(store);
  assert.equal(stops(store, '目標完成：上咗\n等你決定：冇', CHECKED), null);
  assert.equal(rec(store).goal, undefined);
});

test('done, with a line that nothing is needed: it is done', () => {
  const { store } = room('None');
  const closes = (words, before = '') => { set(store, CMD, { goal: { text: 'x', n: 1, since: now() } }); goalOnStop(store, boss, `${before}目標完成：用得\n等你決定：${words}`, CHECKED, at); return !rec(store).goal; };
  for (const w of ['冇', '冇嘢要你決定。', '暫時冇', '目前沒有', '不需要', '無需決定', '（冇）', '沒有需要你決定的事', '冇其他嘢', '唔使，已經上線', 'nil', 'Nothing needed.']) assert.ok(closes(w), w);
  for (const w of ['冇 domain，要你買一個', '暫時冇，但要你登入一次', '沒有權限 push，請你撳 Allow', '不用 Stripe 定用 PayPal？', '要唔要上線？', '無論點都要你揀個名']) assert.ok(!closes(w), w);
  // Without 目標完成 it is no end.
  set(store, CMD, { goal: { text: 'x', n: 1, since: now() } });
  stops(store, '等你決定：暫時冇', EDITED);
  assert.ok(rec(store).goal);
});

test('each time it waits for others and nobody works is said, not only the first', () => {
  const { store } = room('Again');
  const lines = () => goalNews().filter((x) => x.project === 'Again' && x.kind === 'line').length;
  const wait = (ms) => {
    set(store, B, { state: 'working', lastMs: Date.now() });
    assert.equal(goalOnStop(store, boss, '等其他 chat：Website 做緊', EDITED, ms), null);
    for (const id of [CMD, B]) set(store, id, { state: 'idle', lastMs: ms });
    for (let i = 0; i < 2; i += 1) round(ms + 50 * 60e3);
  };
  set(store, CMD, { goal: { text: 'x', n: 1, since: '2026-12-22 08:00' } });
  wait(NOON - 60 * 60e3);
  assert.equal(lines(), 1);
  backToGoal(store, boss);
  wait(NOON - 55 * 60e3);
  assert.equal(lines(), 2);
});

test('a yes gives a waiting goal fresh turns', async () => {
  const { store } = room('Yes');
  set(store, CMD, { goal: { text: 'x', n: 19, asks: 2, checked: true, since: now(), rest: 'founder' } });
  store.update('approvals', (all) => { all.push({ id: 'a1', agent: 'Boss', chat: CMD, status: 'pending', action: 'x', why: 'x', date: now(), askedMs: Date.now() }); });
  const waiting = waitForYes(store, boss, { words: true, pollMs: 10, settleMs: 10 });
  store.update('approvals', (all) => { Object.assign(all[0], { status: 'approved', decided: now(), decidedMs: Date.now() }); });
  assert.ok(await waiting);
  const { n, asks, rest } = rec(store).goal;
  assert.deepEqual([n, asks, rest], [0, undefined, undefined]);
});

test('with "carryOn": false a typed 做到完 is no goal, and one from before the switch goes', () => {
  const { store } = room('Off', { carryOn: false });
  assert.match(goalFromPrompt(store, boss, '做到完：整好個搜尋'), /switched off in this project/);
  assert.equal(rec(store).goal, undefined);
  assert.equal(goalFromPrompt(store, boss, '整好個搜尋'), null);
  set(store, CMD, { goal: { text: 'x', n: 1, since: now() } });
  assert.equal(stops(store, '做緊'), null);
  assert.equal(rec(store).goal, undefined);
});

test('a question with few words is told once, in whatever way it is written', () => {
  const asked = (text, words) => askedBefore([{ kind: 'question', chat: CMD, text, suggested: '' }], CMD, words);
  for (const [text, words] of [['個掣要咩色？', '個掣要咩色'], ['掣用咩色？', '我想知掣用咩色'], ['上線？', ' 上線 '], ['個掣要咩色，紫定藍？', '個掣要咩色']]) assert.ok(asked(text, words), words);
  for (const [text, words] of [['個掣要咩色？', '個掣要幾大'], ['個掣要咩色？', '個掣要咩色？另外要你登入 App Store Connect 一次'], ['個掣要咩色？', ''], ['上線？', '要唔要上線之前先改埋個價錢']]) assert.ok(!asked(text, words), words);
});

test('after the Mac slept, silence counts from when it woke', () => {
  const { store } = room('Slept');
  const { store: waits } = room('SleptToo');
  const lines = () => goalNews().filter((x) => x.project.startsWith('Slept') && x.kind === 'line').length;
  const MIN = 60e3;
  const start = NOON + 60 * MIN;
  const when = new Date(start - 2 * MIN);
  say('Slept: 加個搜尋');
  store.update('messages', (all) => { all.at(-1).date = `2026-12-22 ${String(when.getHours()).padStart(2, '0')}:${when.getMinutes()}`; });
  set(waits, CMD, { goal: { text: 'x', n: 1, since: '2026-12-22 08:00', rest: 'others', restMs: start }, waiterPid: process.pid, waiterMs: Date.now(), lastMs: start });
  set(waits, B, { state: 'working', lastMs: start });
  round(start);
  const awake = start + 5 * 60 * MIN;
  for (let m = 0; m < 45; m += 4) round(awake + m * MIN);
  assert.equal(lines(), 0, 'it woke a moment ago');
  for (let m = 45; m <= 60; m += 4) round(awake + m * MIN);
  assert.equal(lines(), 1, 'nobody took it since');
});

test('closed without a word: the founder hears that much', () => {
  const { store } = room('Quiet');
  say('Quiet: 加個搜尋');
  tool(store, 'read_messages', { agent: 'commander', close: [1] });
  assert.deepEqual(texts('Quiet'), ['處理咗：「加個搜尋」（冇留低說明）']);
  assert.equal(texts('Quiet').length, 1);
});

test('nobody picks it up: said once after 45 minutes, not at night, not when somebody is on it', () => {
  const { store } = room('Chase');
  const lines = () => goalNews().filter((x) => x.project === 'Chase' && x.kind === 'line').map((x) => x.text);
  const when = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const MIN = 60e3;
  const sent = (minutes) => store.update('messages', (all) => { all.at(-1).date = when(NOON - minutes * MIN); });
  say('Chase: 加個搜尋');
  sent(44);
  round(NOON);
  assert.deepEqual(lines(), []);
  sent(46);
  round(new Date(2026, 11, 22, 3, 0).getTime());
  assert.deepEqual(lines(), []);
  set(store, CMD, { state: 'working', lastMs: Date.now() });
  round(NOON);
  assert.deepEqual(lines(), [], 'at work: it reads it when it stops');
  set(store, CMD, { state: 'idle' });
  round(NOON);
  assert.deepEqual(lines(), ['⏳ 【Chase】你講嗰樣未有人接：「加個搜尋」。\n喺電腦開返「Boss」講句嘢就得。']);
  round(NOON);
  assert.equal(lines().length, 1, 'once');

  // Taken, and then the app was closed.
  say('Chase: 改個 footer');
  take(store);
  sent(60);
  set(store, CMD, { lastMs: NOON - 10 * MIN });
  round(NOON);
  assert.equal(lines().length, 1);
  set(store, CMD, { lastMs: NOON - 50 * MIN });
  set(store, CMD, { goal: { ...rec(store).goal, rest: 'founder' } });
  round(NOON);
  assert.equal(lines().length, 1, 'they know already what it needs');
  set(store, CMD, { goal: { ...rec(store).goal, rest: undefined } });
  round(NOON);
  assert.match(lines()[1], /「Boss」收咗你講嗰樣，但好似停咗，未覆你：「改個 footer」/);
  // One that listens has it too: nothing wakes it for that again.
  store.update('messages', (all) => { delete all.at(-1).chased; });
  set(store, CMD, { waiterPid: process.pid, waiterMs: Date.now() });
  chase(NOON);
  assert.ok(store.read('messages').at(-1).chased);
  set(store, CMD, { waiterPid: undefined, waiterMs: undefined });

  // An answer a sleeping chat has not received.
  founderSays(store, '綠色', { to: B, answer: true, asked: 'Which colour?' });
  sent(50);
  round(NOON);
  assert.match(lines()[2], /「Website」未收到你嘅答覆：「綠色」。\n喺電腦開返「Website」/);
  founderSays(store, '藍色', { to: B, answer: true });
  sent(3 * 24 * 60);
  round(NOON);
  say('Chase: 答咗嘅');
  sent(50);
  tool(store, 'read_messages', { agent: 'commander', close: [store.read('messages').length], reply: 'ok' });
  chase(NOON);
  assert.equal(lines().length, 3, 'nor something days old, nor what was answered');
});
