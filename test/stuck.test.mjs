import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-stuck');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
// A fake claude that ends at once: whatever is started leaves only its run record.
const bin = path.join(base, 'bin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
Object.assign(process.env, { HOME: path.join(base, 'home'), WAR_ROOM_HOME: path.join(base, 'home'), WAR_ROOM_APP_DIR: path.join(base, 'app'), WAR_ROOM_NO_PUSH: '1', PATH: `${bin}${path.delimiter}${process.env.PATH}` });
delete process.env.WAR_ROOM_AGENT;

const { Store } = await import('../server/store.mjs');
const { addBrainRule, pickModel } = await import('../server/brain.mjs');
const { setMemory } = await import('../server/memory.mjs');
const { brief, callTool } = await import('../server/tools.mjs');
const { commanderNeeds, sweepWork } = await import('../server/engine.mjs');
const { goalNews, tell } = await import('../server/night.mjs');
const { carryOn } = await import('../server/carryon.mjs');
const { stepState } = await import('../server/relay.mjs');
const { renderDashboard } = await import('../server/dashboard.mjs');
const { runStatus } = await import('../server/agents.mjs');
const { runApi } = await import('../server/secretary.mjs');
const { waitingFor } = await import('../server/answers.mjs');
const { answer, overview } = await import('../server/hub.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');

let n = 0;
function room({ team = [{ name: 'maker', role: 'Maker' }, { name: 'other', role: 'Other' }], ...cfg } = {}) {
  n += 1;
  process.env.WAR_ROOM_HOME = path.join(base, `home${n}`);
  fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });
  const store = new Store(path.join(base, `p${n}`, '.warroom'));
  store.init({ project: 'Shop' });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoStartWorkers: false, ...cfg }));
  store.update('team', (list) => { list.push(...team); });
  store.update('goals', (list) => { list.push({ id: 'g1', title: 'Ship', status: 'active', milestones: [{ id: 'g1.m1', title: 'A', due: '2099-12-31', checks: [{ id: 'g1.m1.c1', text: 'c1' }] }] }); });
  return store;
}
const call = (store, name, args) => { const r = callTool(store, name, { agent: 'commander', ...args }); if (r.error) return { error: r.error }; try { return JSON.parse(r.text); } catch { return { text: r.text }; } };
const add = (store, more = {}) => call(store, 'create_task', { goalId: 'g1', title: 'Make the page', assignTo: 'maker', doneCheck: 'it opens', ...more });
const task = (store, id = 't1') => store.read('tasks').find((t) => t.id === id);
const fail = (store, why = 'the button is dead', agent = task(store).agent) => {
  call(store, 'get_task_packet', { agent });
  assert.ok(!call(store, 'report_done', { agent, taskId: 't1', summary: 'done', evidence: 'e' }).error);
  return call(store, 'verify_task', { taskId: 't1', accepted: false, howChecked: why });
};
const usage = () => fs.readFileSync(path.join(process.env.WAR_ROOM_HOME, 'brain', 'usage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const lines = () => goalNews().filter((x) => x.kind === 'line');

test('three rejections: the task stops, the founder is told once, nothing starts it again, reassigning does', () => {
  const s = room();
  fs.mkdirSync(path.join(process.env.WAR_ROOM_HOME, 'brain'), { recursive: true });
  add(s, { checkId: 'g1.m1.c1', files: ['page.html'] });
  assert.equal(fail(s).status, 'rejected');
  assert.equal(fail(s).status, 'rejected');
  assert.deepEqual(lines(), []);
  fs.writeFileSync(path.join(s.root, 'config.json'), JSON.stringify({ ...s.config(), autoStartWorkers: true }));
  const third = fail(s, 'the button\nis still dead');
  assert.equal(third.status, 'stuck');
  assert.match(third.next, /founder was told/);
  assert.deepEqual(lines().map((x) => [x.text, x.needs, x.project]), [['🛑 【Shop】「Make the page」試咗三次都唔得，停低咗。\n原因：the button is still dead\n想點做，直接覆我。', true, 'Shop']]);

  // Nothing picks it up: not the verdict itself, not the sweep, not a chat with that name.
  assert.deepEqual(s.read('runs'), []);
  assert.deepEqual(sweepWork(s), { started: [], skipped: [] });
  assert.match(call(s, 'get_task_packet', { agent: 'maker' }).text, /t1 failed 3 times and is stopped/);
  assert.match(call(s, 'report_done', { agent: 'maker', taskId: 't1', summary: 'x', evidence: 'e' }).error, /"stuck"/);
  assert.equal(carryOn(s, { id: 'c', name: 'maker' }), null);
  // The commander and the page say so, and its report is no longer waiting.
  assert.deepEqual(commanderNeeds(s), ['1 stuck task(s) to decide']);
  assert.match(brief(s, 'commander'), /## Stuck: decide[^\n]*\n- t1 by maker: Make the page\. Failed 3 times, last: the button/);
  assert.deepEqual(stepState(task(s), s.read('tasks')), ['back', 'Stuck: needs a decision']);
  const page = renderDashboard(s);
  assert.match(page, /node s-stopped" data-to="maker"/);
  assert.match(page, /Failed 3 times: the button/);
  assert.ok(!s.read('messages').some((m) => m.open));

  fs.writeFileSync(path.join(s.root, 'config.json'), JSON.stringify({ ...s.config(), autoStartWorkers: false }));
  // Its files are free for other work, and it starts from zero when it is handed out again.
  assert.ok(!add(s, { title: 'Another way', assignTo: 'other', files: ['page.html'] }).error);
  call(s, 'reassign_task', { taskId: 't1', assignTo: 'other', reason: 'the founder said try again' });
  assert.equal(task(s).status, 'open');
  assert.equal(task(s).fails, undefined);
  assert.equal(fail(s).status, 'rejected');
  assert.equal(task(s).fails, 1);
});

test('it waits for the founder until they answered, once for all copies of the project, and the commander waits with it', () => {
  const s = room();
  registerProject(s);
  add(s);
  for (let i = 0; i < 3; i += 1) fail(s, 'the button\nis dead');
  // The same project in another folder, as after a move.
  const copy = new Store(path.join(base, `p${n}-copy`, '.warroom'));
  copy.init({ project: 'Shop' });
  copy.update('tasks', (all) => { all.push(structuredClone(task(s))); });
  registerProject(copy);
  const waits = () => overview().flatMap((r) => r.waiting);
  assert.deepEqual(waits().map((w) => [w.kind, w.id, w.who, w.text, w.suggested]), [['task', 't1', 'maker', '「Make the page」試咗三次都唔得，停低咗。\n原因：the button is dead\n想點做？', '']]);
  const [w] = waits();
  assert.equal(w.told, goalNews().find((x) => x.kind === 'line').key);

  const again = (reason) => call(s, 'reassign_task', { taskId: 't1', assignTo: 'other', reason });
  assert.match(again('try another role').error, /the founder was asked[\s\S]*until the founder has answered/);
  assert.match(again('settled by m99').error, /founder was asked/, 'no such memory');
  assert.equal(task(s).status, 'stuck');
  assert.match(brief(s, 'commander'), /last: the button\nis dead\. The founder has not answered yet\./);

  assert.throws(() => answer({ dir: w.dir, kind: 'task', id: 't1', text: ' ' }), /[一-鿿]/);
  assert.equal(waits().length, 1);
  assert.match(answer({ dir: w.dir, kind: 'task', id: 't1', text: '用第二個方法' }), /[一-鿿]/);
  assert.deepEqual([waits(), waitingFor(copy, { chats: [], project: 'Shop' }).waiting], [[], []]);
  assert.throws(() => answer({ dir: w.dir, kind: 'task', id: 't1', text: '再答' }), /已經處理咗/);
  const mail = [s, copy].flatMap((x) => x.read('messages')).filter((m) => m.from === 'founder');
  assert.equal(mail.length, 1);
  assert.match(mail[0].text, /answered about the stuck task t1 \(Make the page\): 用第二個方法/);
  assert.match(brief(s, 'commander'), /THE FOUNDER ANSWERED \([^)]+\): 用第二個方法/);
  assert.deepEqual(commanderNeeds(s).filter((x) => /stuck/.test(x)), ['1 stuck task(s) to decide']);
  assert.ok(!again('as they said').error);
  assert.equal(task(s).answered, undefined);
  for (let i = 0; i < 3; i += 1) fail(s, 'still dead');
  assert.equal(waitingFor(s, { chats: [], project: 'Shop' }).waiting.length, 1, 'stopped again is asked again');
});

test('what memory settles starts it again without an answer; a goal put away asks nothing', () => {
  const s = room();
  add(s);
  for (let i = 0; i < 3; i += 1) fail(s);
  const waiting = () => waitingFor(s, { chats: [], project: 'Shop' }).waiting.length;
  assert.equal(waiting(), 1);
  s.update('goals', (all) => { all[0].status = 'later'; });
  assert.equal(waiting(), 0);
  const again = (reason) => call(s, 'reassign_task', { taskId: 't1', assignTo: 'other', reason }).error;
  assert.equal(s.read('memory').find((m) => m.id === 'm1').kind, 'problem');
  assert.match(again('m1 says so'), /founder was asked/, 'the note of the failure itself settles nothing');
  s.update('memory', (all) => { all.push({ id: 'm50', kind: 'decision', status: 'active', text: 'A dead button: use a link', date: '2026-12-01' }); });
  setMemory(s, 'm50', 'forgotten');
  assert.match(again('m50 says to use a link'), /founder was asked/, 'nor does what the founder took out');
  setMemory(s, 'm50', 'active');
  assert.ok(!again('m50 says to use a link'));
  for (let i = 0; i < 3; i += 1) fail(s);
  assert.match(again('r1 says so'), /founder was asked/);
  addBrainRule('A dead button becomes a link');
  assert.ok(!again('r1 says so'), 'a rule for all projects counts too');
});

test('a task taken again starts the count of its chat from zero', () => {
  const s = room({ carryOnMax: 1 });
  add(s);
  const c = { id: 'c1', name: 'maker', title: 'Builder' };
  s.update('chats', (all) => { all.c1 = { ...c }; all.c2 = { id: 'c2', name: 'other', carry: { key: 'x', n: 1 } }; });
  call(s, 'get_task_packet', { agent: 'maker' });
  assert.match(carryOn(s, c), /1 of 1/);
  assert.equal(carryOn(s, c), null);
  assert.ok(s.read('chats').c1.carry.gaveUp);
  call(s, 'get_task_packet', { agent: 'maker' });
  assert.ok(s.read('chats').c1.carry, 'looked at once more is not taken again');
  call(s, 'reassign_task', { taskId: 't1', assignTo: 'maker', reason: 'again' });
  call(s, 'get_task_packet', { agent: 'maker' });
  assert.equal(s.read('chats').c1.carry, undefined);
  assert.ok(s.read('chats').c2.carry, 'nobody else\'s');
  assert.match(carryOn(s, c), /1 of 1/);
});

test('stopped work can be accepted as it is', () => {
  const s = room();
  add(s, { checkId: 'g1.m1.c1' });
  for (let i = 0; i < 3; i += 1) fail(s);
  assert.match(call(s, 'verify_task', { taskId: 't1', accepted: false, howChecked: 'x' }).error, /not reported/);
  assert.equal(call(s, 'verify_task', { taskId: 't1', accepted: true, howChecked: 'the founder says it is fine' }).status, 'verified');
  assert.equal(s.read('goals')[0].milestones[0].checks[0].verified, true);
});

test('a review and the commander count together; the review that stopped it is not one more thing to check', () => {
  const s = room();
  add(s);
  add(s, { title: 'Review', assignTo: 'other', after: 't1', review: true });
  const review = () => {
    call(s, 'get_task_packet', { agent: 'maker' });
    call(s, 'report_done', { agent: 'maker', taskId: 't1', summary: 'v', evidence: 'e' });
    call(s, 'get_task_packet', { agent: 'other' });
    return call(s, 'report_done', { agent: 'other', taskId: 't2', summary: 'too small', evidence: 'e', verdict: 'fail' }).next;
  };
  fail(s);
  assert.match(review(), /round 2 of 3/);
  assert.equal(task(s).sentBackBy, 'other');
  assert.match(review(), /commander decides/);
  assert.equal(task(s).status, 'stuck');
  assert.equal(lines().length, 1);
  assert.deepEqual(commanderNeeds(s), ['1 stuck task(s) to decide'], 'told once, under Stuck');
  assert.doesNotMatch(brief(s, 'commander'), /## Reports waiting/);
  // Taken as it is, the chain can go on.
  call(s, 'verify_task', { taskId: 't1', accepted: true, howChecked: 'fine' });
  assert.equal(call(s, 'verify_task', { taskId: 't2', accepted: true, howChecked: 'overruled' }).status, 'verified');
});

test('reviewRounds from before still sets how many tries there are, and rounds counted before still count', () => {
  const s = room({ reviewRounds: 4 });
  add(s);
  for (let i = 0; i < 3; i += 1) assert.equal(fail(s).status, 'rejected');
  assert.equal(fail(s).status, 'stuck');
  assert.match(lines()[0].text, /試咗四次/);
  const old = room();
  add(old);
  old.update('tasks', (all) => { all[0].rounds = 2; });
  assert.equal(fail(old).status, 'stuck');
});

test('a check that left the plan clears the count, and does not start stopped work', () => {
  const s = room();
  const plan = (text) => call(s, 'set_plan', { goalId: 'g1', milestones: [{ title: 'A', win: 'w', checks: [text], due: '2099-12-31' }] });
  add(s, { checkId: 'g1.m1.c1' });
  fail(s); fail(s);
  plan('c1');
  assert.equal(task(s).fails, 2, 'the same check');
  plan('c2');
  assert.equal(task(s).fails, undefined);
  const b = room();
  call(b, 'create_task', { goalId: 'g1', title: 'x', assignTo: 'maker', doneCheck: 'x', checkId: 'g1.m1.c1' });
  for (let i = 0; i < 3; i += 1) fail(b);
  call(b, 'set_plan', { goalId: 'g1', milestones: [{ title: 'A', win: 'w', checks: ['new'], due: '2099-12-31' }] });
  assert.equal(task(b).status, 'stuck');
});

test('a reason that looks like a password is not sent', () => {
  const s = room();
  add(s);
  for (let i = 0; i < 3; i += 1) fail(s, 'login failed with password: hunter2abc');
  assert.equal(lines().length, 1);
  assert.doesNotMatch(lines()[0].text, /hunter2/);
  assert.match(lines()[0].text, /【Shop】/);
  assert.match(waitingFor(s, { chats: [], project: 'Shop' }).waiting[0].text, /原因：（入面有似密碼嘅嘢，冇顯示）/);
});

test('the model: two fails move standard to strong, a pin stays, and Chinese words count as risky', () => {
  room();
  const pick = (t, more) => pickModel({ task: { title: 'Write the docs page', ...t }, ...more });
  assert.deepEqual([pick({}).tier, pick({ fails: 1 }).tier], ['standard', 'standard']);
  assert.equal(pick({ fails: 2 }).tier, 'strong');
  assert.equal(pick({ fails: 2 }).movedUp, true);
  assert.equal(pick({ fails: 2, model: 'cheap' }).tier, 'strong');
  assert.equal(pick({ fails: 9 }).tier, 'strong', 'never the top one');
  assert.deepEqual(pick({ fails: 2 }, { pinned: 'sonnet' }), { model: 'sonnet', tier: 'pinned' });
  for (const title of ['付款頁', '整收費表', '退款流程', '改密碼', '換金鑰', '睇權限', '保安檢查', '刪除舊檔']) assert.equal(pickModel({ task: { title } }).tier, 'strong', title);
  assert.equal(pickModel({ task: { title: '付款頁' } }).movedUp, undefined);
  assert.equal(pickModel({ task: { title: '首頁標題' } }).tier, 'standard');
});

const ended = async (s) => { for (let i = 0; i < 500 && s.read('runs').some((r) => runStatus(r) === 'running'); i += 1) await new Promise((r) => { setTimeout(r, 20); }); };

test('a worker gets the stronger model at the third try, and the usage log says what each try gave', async () => {
  const s = room({ autoStartWorkers: true });
  fs.mkdirSync(path.join(process.env.WAR_ROOM_HOME, 'brain'), { recursive: true });
  // The worker's own steps: what it does runs with its name set.
  const work = (accepted) => {
    process.env.WAR_ROOM_AGENT = 'maker';
    try { call(s, 'get_task_packet', { agent: 'maker' }); call(s, 'report_done', { agent: 'maker', taskId: 't1', summary: 'v', evidence: 'e' }); } finally { delete process.env.WAR_ROOM_AGENT; }
    return call(s, 'verify_task', { taskId: 't1', accepted, howChecked: 'looked' });
  };
  // Open work standing before it in the list does not decide the model.
  add(s, { title: 'Make the page' });
  await ended(s);
  add(s, { title: 'Second' });
  await ended(s);
  for (const accepted of [false, false, true]) { work(accepted); await ended(s); }
  const results = usage().filter((x) => x.result);
  assert.deepEqual(results.map((x) => [x.project, x.task, x.result, x.tries, x.tier, x.movedUp]), [
    ['Shop', 't1', 'rejected', 1, 'standard', false],
    ['Shop', 't1', 'rejected', 2, 'standard', false],
    ['Shop', 't1', 'verified', 3, 'strong', true],
  ]);
  assert.match(results[2].model, /opus/);
});

test('a chat somebody opened is told to look for the cause first; a background worker is not', () => {
  const s = room();
  add(s);
  fail(s);
  assert.doesNotMatch(call(s, 'get_task_packet', { agent: 'maker' }).text, /Two tries failed/);
  fail(s);
  assert.match(call(s, 'get_task_packet', { agent: 'maker' }).text, /Two tries failed\. First start a helper with the Agent tool on model opus/);
  process.env.WAR_ROOM_AGENT = 'maker';
  try { assert.doesNotMatch(call(s, 'get_task_packet', { agent: 'maker' }).text, /Two tries failed/); } finally { delete process.env.WAR_ROOM_AGENT; }
});

test('a chat that was sent on too often is told once', () => {
  const s = room({ carryOnMax: 1 });
  add(s, { title: '加搜尋' });
  call(s, 'get_task_packet', { agent: 'maker' });
  s.update('chats', (all) => { all.c1 = { id: 'c1', name: 'maker', title: '🛠 Builder' }; });
  const c = { id: 'c1', name: 'maker', title: '🛠 Builder' };
  assert.match(carryOn(s, c), /carry-on 1 of 1/);
  for (let i = 0; i < 3; i += 1) assert.equal(carryOn(s, c), null);
  assert.deepEqual(lines().map((x) => [x.text, x.needs]), [['⏸ 【Shop】🛠 Builder 做極都未完：「加搜尋」。\n想佢再做，喺個 chat 講「繼續」。', true]]);
});

test('Telegram sends these words as they are, at night too', async (t) => {
  room();
  const sent = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { sent.push({ method: req.url.split('/').pop(), ...JSON.parse(body || '{}') }); res.end(JSON.stringify({ ok: true, result: req.url.endsWith('getUpdates') ? [] : {} })); });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  const at = new Date(2026, 11, 26, 1).getTime();
  const bot = telegramBot({ overview: () => [{ dir: '/p', name: 'Shop', approvals: [], asks: [], project: { working: [], groups: { late: [] } } }], decide: () => {}, say: () => '', idle: () => Infinity, clock: () => at });
  await bot.once({ wait: 0 });
  tell('🛑 停低咗', { project: 'Shop', needs: true, at });
  tell('做完一樣', { project: 'Shop', at });
  await bot.once({ wait: 0 });
  assert.deepEqual(sent.filter((x) => x.method === 'sendMessage').map((x) => [x.text, x.disable_notification]), [['🛑 停低咗', true]]);
});

test('the same thing is told once', () => {
  room();
  assert.equal(tell('a', { key: 'k' }), true);
  assert.equal(tell('a', { key: 'k' }), false);
  assert.equal(tell('a', { key: 'other' }), true);
  assert.equal(lines().length, 2);
});

test('the secretary uses the small model the founder set', async (t) => {
  room();
  fs.mkdirSync(path.join(process.env.WAR_ROOM_HOME, 'brain'), { recursive: true });
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'brain', 'models.json'), JSON.stringify({ small: 'claude-tiny' }));
  let model;
  const fake = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { model = JSON.parse(b).model; res.end(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] })); }); });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_API_BASE = `http://127.0.0.1:${fake.address().port}`;
  assert.equal(await runApi('hi', 'not-a-key'), 'ok');
  assert.equal(model, 'claude-tiny');
});
