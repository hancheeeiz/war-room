import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = path.join(ROOT, 'test', '.scratch-wake');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
delete process.env.WAR_ROOM_AGENT;
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { callTool, founderSays, requestApproval, resolveApproval, consumeApproval } = await import('../server/tools.mjs');
const { asksSomething, isOneOff, waitForYes } = await import('../server/wake.mjs');
const { chatReach, takeMessages } = await import('../server/chats.mjs');
const { runGuard } = await import('../server/guard.mjs');

const ID = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const room = (name, extra = {}) => {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), remoteApprovals: true, approveIn: 'page', ...extra }));
  store.update('chats', (c) => { c[ID] = { id: ID, title: 'Cooking' }; c[OTHER] = { id: OTHER, title: 'Other' }; });
  return { dir, store };
};
const fast = { pollMs: 20, settleMs: 40 };
const ask = (store, command, session = ID) => requestApproval(store, { agent: 'chat "Cooking"', action: `git push: ${command}`, command, session });
const later = (ms) => new Promise((r) => { setTimeout(r, ms); });
const quiet = (p, ms = 200) => Promise.race([p.then((v) => ['ended', v]), later(ms).then(() => ['waiting'])]);

test('a yes wakes the chat that asked, once, and the guard still decides', async () => {
  const { store } = room('Yes');
  const ap = ask(store, 'git push origin main');
  const waiting = waitForYes(store, { id: ID, title: 'Cooking' }, fast);
  assert.deepEqual(await quiet(waiting), ['waiting']);
  resolveApproval(store, { id: ap.id, yes: true });
  const text = await waiting;
  assert.match(text, /said yes to a1[\s\S]*git push origin main/);
  assert.equal(await waitForYes(store, { id: ID, title: 'Cooking' }, fast), null, 'woken once for each yes');
  assert.equal(consumeApproval(store, 'git push origin main --force'), null, 'only that exact command');
  assert.ok(consumeApproval(store, 'git push origin main'));
  assert.equal(consumeApproval(store, 'git push origin main'), null, 'and only once');
});

test('not woken: another chat, a no, a yes it already used, an expired one, or nothing asked', async () => {
  const { store } = room('No');
  assert.equal(await waitForYes(store, { id: ID, title: 'Cooking' }, fast), null);
  const a = ask(store, 'git push origin main');
  assert.equal(await waitForYes(store, { id: OTHER, title: 'Other' }, fast), null);
  let w = waitForYes(store, { id: ID, title: 'Cooking' }, fast);
  await later(50);
  resolveApproval(store, { id: a.id, yes: false });
  assert.equal(await w, null);
  const b = ask(store, 'git push origin main');
  w = waitForYes(store, { id: ID, title: 'Cooking' }, { pollMs: 20, settleMs: 150 });
  await later(50);
  resolveApproval(store, { id: b.id, yes: true });
  consumeApproval(store, 'git push origin main');
  assert.equal(await w, null, 'the chat was still there and used it itself');
  const c = ask(store, 'git push origin main');
  resolveApproval(store, { id: c.id, yes: true });
  store.update('approvals', (l) => { l.find((x) => x.id === c.id).decidedMs -= 31 * 60e3; });
  assert.equal(await waitForYes(store, { id: ID, title: 'Cooking' }, fast), null);
});

test('one waits per chat, it ends with the app, and a request made by name is found too', async () => {
  const { store } = room('One');
  const ap = requestApproval(store, { agent: 'chat "Cooking"', action: 'Send the newsletter' });
  const first = waitForYes(store, { id: ID, title: 'Cooking' }, fast);
  await later(60);
  const second = waitForYes(store, { id: ID, title: 'Cooking' }, fast);
  assert.equal(await first, null, 'the later stop takes over');
  let up = true;
  const third = waitForYes(store, { id: ID, title: 'Cooking' }, { ...fast, alive: () => up });
  assert.equal(await second, null);
  up = false;
  assert.equal(await third, null);
  const last = waitForYes(store, { id: ID, title: 'Cooking' }, fast);
  await later(60);
  resolveApproval(store, { id: ap.id, yes: true });
  assert.match(await last, /Send the newsletter/);
});

test('only some items were allowed: the chat is told which', async () => {
  const { store } = room('Some');
  const items = ['/p/a', '/p/b'].map((p) => ({ path: p, kind: 'file' }));
  const ap = requestApproval(store, { agent: 'x', session: ID, action: 'deleting data: rm a b', command: 'rm a b', items });
  resolveApproval(store, { id: ap.id, yes: true, items: ['/p/b'] });
  const text = await waitForYes(store, { id: ID, title: 'Cooking' }, fast);
  assert.match(text, /only these items: \/p\/b\./);
  assert.ok(!text.includes('rm a b'));
});

test('the real hook: the guard notes the chat, and the background step ends with code 2 on a yes', async () => {
  const { dir, store } = room('Hook');
  const input = { session_id: ID, cwd: dir, tool_name: 'Bash', tool_input: { command: 'git push origin main' } };
  assert.match(runGuard(input, { store }), /"deny"[\s\S]*you are woken/);
  assert.equal(store.read('approvals')[0].session, ID);
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks.Stop.flatMap((h) => h.hooks);
  const hook = hooks.find((h) => h.asyncRewake);
  const env = { ...process.env, WAR_ROOM_DIR: dir };
  const child = spawn(hook.command, hook.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { cwd: dir, env });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.end(JSON.stringify({ session_id: ID, cwd: dir, hook_event_name: 'Stop' }));
  const done = new Promise((r) => { child.on('close', r); });
  await later(1500);
  assert.equal(child.exitCode, null, 'it waits');
  resolveApproval(store, { id: 'a1', yes: true });
  assert.equal(await done, 2);
  assert.match(err, /git push origin main/);
});

// ── An answer wakes the chat that asked (v0.36) ──────
const says = { ...fast, words: true };
const cooking = { id: ID, title: 'Cooking' };
const answer = (store, text, to = ID) => founderSays(store, text, { to, answer: true, asked: 'Soup or salad?' });
const set = (store, x, id = ID) => store.update('chats', (c) => { Object.assign(c[id], x); });

test('a chat that asked the founder something is woken by the answer, once; one that did not ask is not', async () => {
  const { store } = room('Asked');
  assert.equal(await waitForYes(store, cooking, says), null, 'nothing asked');
  assert.ok(asksSomething('整好咗。\n要唔要埋單？') && asksSomething('等你決定：邊隻顏色') && asksSomething('Shall I? '));
  assert.ok(!asksSomething('做好晒，測試全過。') && !asksSomething(`Why? ${'done. '.repeat(100)}`) && !asksSomething());
  const waiting = waitForYes(store, cooking, { ...says, asked: true });
  assert.deepEqual(await quiet(waiting), ['waiting']);
  assert.equal(chatReach(store, ID), 'listening');
  answer(store, 'for the other one', OTHER);
  assert.deepEqual(await quiet(waiting), ['waiting'], 'an answer for another chat');
  answer(store, '湯');
  const text = await waiting;
  assert.match(text, /創辦人答咗你：湯。照做，唔使再問。（你問嘅係：Soup or salad\?）/);
  assert.doesNotMatch(text, /other one/);
  assert.equal(chatReach(store, ID), 'working');
  set(store, { state: 'idle' });
  assert.deepEqual(await quiet(waitForYes(store, cooking, { ...says, asked: true, alive: ((n) => () => (n += 1) < 9)(0) }), 5000), ['ended', null], 'delivered once');
});

test('an open question counts as asking; typing in the chat ends the wait', async () => {
  const { store } = room('Question');
  set(store, { as: 'cook', turns: 3 });
  callTool(store, 'ask_founder', { agent: 'cook', question: 'Soup or salad?', suggested: 'soup' });
  assert.equal(await waitForYes(store, { id: OTHER, title: 'Other' }, says), null, 'another chat did not ask');
  const waiting = waitForYes(store, { ...cooking, as: 'cook' }, says);
  assert.deepEqual(await quiet(waiting), ['waiting']);
  set(store, { turns: 4 });
  assert.equal(await waiting, null);
  assert.equal(chatReach(store, ID), 'asleep', 'and nobody is said to be listening');
});

test('a busy chat is not woken: it gets the answer when it stops', async () => {
  const { dir, store } = room('Busy');
  set(store, { state: 'working', lastMs: Date.now() });
  let up = true;
  const waiting = waitForYes(store, cooking, { ...says, asked: true, alive: () => up });
  answer(store, '沙律');
  assert.deepEqual(await quiet(waiting), ['waiting']);
  up = false;
  assert.equal(await waiting, null);
  const stop = () => execFileSync(process.execPath, [path.join(ROOT, 'bin/war-room.mjs'), 'hook-chat', 'stop'], { cwd: dir, env: { ...process.env, WAR_ROOM_DIR: dir }, input: JSON.stringify({ session_id: ID, cwd: dir, last_assistant_message: 'Soup or salad?' }), encoding: 'utf8' });
  const out = JSON.parse(stop());
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /創辦人答咗你：沙律/);
  assert.equal(store.read('chats')[ID].state, 'working', 'it goes on, so nothing takes it for idle');
  assert.equal(stop(), '');
});

test('a war room that is busy for a moment does not end the wait: the words still get there, once', async () => {
  const { store } = room('Held');
  const { update } = store;
  let held = 3;
  store.update = (...args) => { if (held > 0) { held -= 1; throw new Error('war room is busy (lock held); try again'); } return update.apply(store, args); };
  const waiting = waitForYes(store, cooking, { ...says, asked: true });
  assert.deepEqual(await quiet(waiting), ['waiting']);
  assert.equal(chatReach(store, ID), 'listening');
  answer(store, '湯');
  held = 2;
  assert.match(await waiting, /湯/);
});

test('when its words do not show it, the app\'s note on the turn is looked at, once', async () => {
  const { store } = room('Note');
  let looks = 0;
  const note = (status) => (id) => { looks += 1; assert.equal(id, ID); return { status }; };
  assert.equal(await waitForYes(store, cooking, { ...says, noteMs: 50, note: note('completed') }), null);
  assert.equal(looks, 1);
  const waiting = waitForYes(store, cooking, { ...says, noteMs: 50, note: note('blocked') });
  assert.deepEqual(await quiet(waiting, 300), ['waiting']);
  assert.equal(looks, 2);
  answer(store, '湯');
  assert.match(await waiting, /湯/);
});

test('the answer gives a running 做到完 fresh turns', () => {
  const { store } = room('Goal');
  set(store, { goal: { text: 'dinner', n: 19, checked: true } });
  callTool(store, 'post_message', { agent: 'x', to: ID, kind: 'info', text: 'hi' });
  takeMessages(store, cooking, [1]);
  assert.equal(store.read('chats')[ID].goal.n, 19, 'another chat\'s words do not');
  answer(store, '湯');
  assert.equal(takeMessages(store, cooking, [2]).length, 1);
  assert.deepEqual(store.read('chats')[ID].goal, { text: 'dinner', n: 0, checked: false });
  assert.equal(takeMessages(store, cooking, [2]).length, 0);
});

test('what War Room wakes a chat with is not the founder: a goal at rest stays at rest, and keeps its count', () => {
  const { dir, store } = room('NotTyped');
  const hook = (event, extra) => execFileSync(process.execPath, [path.join(ROOT, 'bin/war-room.mjs'), 'hook-chat', event], { cwd: dir, encoding: 'utf8', env: { ...process.env, WAR_ROOM_DIR: dir }, input: JSON.stringify({ session_id: ID, cwd: dir, ...extra }) });
  for (const woke of ['<task-notification>\nWar room: your team wrote to you', 'Stop hook feedback: War room: your team wrote to you']) {
    for (const rest of ['paused', 'founder', 'others']) {
      const goal = { text: 'dinner', n: 7, checked: false, since: '2026-12-22 10:00', rest };
      set(store, { goal });
      hook('prompt', { prompt: woke });
      assert.deepEqual(store.read('chats')[ID].goal, goal, `${rest}: ${woke}`);
      if (rest !== 'others') {
        assert.equal(hook('stop', { last_assistant_message: '睇咗。' }), '', 'it may lie still again');
        assert.equal(store.read('chats')[ID].goal.rest, rest);
      }
    }
  }
  hook('prompt', { prompt: '繼續' });
  assert.deepEqual([store.read('chats')[ID].goal.n, store.read('chats')[ID].goal.rest], [0, undefined]);
});

test('a yes sends on the goal that waited for it', async () => {
  const { store } = room('YesGoal');
  set(store, { goal: { text: 'dinner', n: 3, since: '2026-12-22 10:00', rest: 'founder' } });
  const ap = ask(store, 'git push origin main');
  const waiting = waitForYes(store, cooking, fast);
  resolveApproval(store, { id: ap.id, yes: true });
  assert.match(await waiting, /said yes/);
  assert.deepEqual([store.read('chats')[ID].goal.n, store.read('chats')[ID].goal.rest], [0, undefined], 'with fresh turns, as their words give');
});

test('a yes during a usage limit is kept until the chat can use it, or told as run out', async () => {
  for (const minutes of [10, 90]) {
    const { store } = room(`Limit${minutes}`);
    const ap = ask(store, 'git push origin main');
    const from = Date.now();
    let clock = from;
    set(store, { broke: { at: from, kind: 'limit', resetAt: from + minutes * 60e3 } });
    const waiting = waitForYes(store, cooking, { ...fast, clock: () => clock });
    resolveApproval(store, { id: ap.id, yes: true });
    assert.deepEqual(await quiet(waiting), ['waiting']);
    assert.ok(!store.read('approvals')[0].woke, 'not spent on a turn that cannot run');
    clock = from + minutes * 60e3 + 1000;
    assert.match(await waiting, minutes === 10 ? /Run this exact command again now/ : /while your usage limit lasted[\s\S]*ask again/);
    assert.equal(await waitForYes(store, cooking, { ...fast, clock: () => clock }), null, 'once');
  }
});

test('the real hook: a chat that ended on a question is woken by the answer', async () => {
  const { dir, store } = room('HookAsk');
  const child = spawn(process.execPath, [path.join(ROOT, 'bin/war-room.mjs'), 'hook-wake'], { cwd: dir, env: { ...process.env, WAR_ROOM_DIR: dir } });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const done = new Promise((r) => { child.on('close', r); });
  child.stdin.end(JSON.stringify({ session_id: ID, cwd: dir, hook_event_name: 'Stop', last_assistant_message: '湯定沙律？' }));
  for (let i = 0; i < 600 && chatReach(store, ID) !== 'listening'; i += 1) await later(50);
  answer(store, '湯');
  assert.equal(await done, 2);
  assert.match(err, /創辦人答咗你：湯/);
});

test('a one-off run (claude -p) is not held up: it waits for a yes it asked for, and for nothing else', async () => {
  for (const [args, one] of [['claude -p "hi"', true], ['/x y/claude --model haiku --print hi', true], ['claude -cp more', true], ['claude -p --input-format stream-json --verbose', false], ['claude -p --input-format=stream-json', false], ['/x/claude --args-from-env', false], ['claude', false], ['claude --plugin-dir /a/-p-x', false]]) assert.equal(isOneOff(args), one, args);
  const { dir, store } = room('OneOff');
  // A parent with that command line, which starts the hook as Claude Code does.
  const parent = path.join(base, 'parent.mjs');
  fs.writeFileSync(parent, `import { spawn } from 'node:child_process';\nspawn(process.execPath, [${JSON.stringify(path.join(ROOT, 'bin/war-room.mjs'))}, 'hook-wake'], { stdio: 'inherit' }).on('close', (code) => process.exit(code));\n`);
  const hook = (...args) => {
    const child = spawn(process.execPath, [parent, ...args], { cwd: dir, env: { ...process.env, WAR_ROOM_DIR: dir } });
    child.stdin.end(JSON.stringify({ session_id: ID, cwd: dir, hook_event_name: 'Stop', last_assistant_message: '湯定沙律？' }));
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    return new Promise((r) => { child.on('close', (code) => r([code, err])); });
  };
  const listens = async () => { for (let i = 0; i < 600 && chatReach(store, ID) !== 'listening'; i += 1) await later(50); };
  assert.deepEqual(await hook('-p', 'soup or salad?'), [0, '']);
  const stays = hook('--args-from-env');
  await listens();
  answer(store, '湯');
  assert.equal((await stays)[0], 2, 'a chat of the app listens');
  const ap = ask(store, 'git push origin main');
  const waits = hook('-p', 'push it');
  await listens();
  resolveApproval(store, { id: ap.id, yes: true });
  const [code, err] = await waits;
  assert.equal(code, 2);
  assert.match(err, /said yes to a1/);
});

// Costs a little of the founder's plan, so only on request: WAR_ROOM_LIVE=1. A real Claude chat, idle after its turn
// ended, is woken by the yes and pushes to a throwaway repository on this computer.
test('live: a real chat that stopped wakes up and finishes', { skip: !process.env.WAR_ROOM_LIVE, timeout: 170e3 }, async () => {
  const { dir, store } = room('Live', { approveWaitSeconds: 2 });
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
  const remote = path.join(base, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, 'a.txt'), 'a'); git('add', 'a.txt'); git('commit', '-qm', 'one'); git('remote', 'add', 'origin', remote);
  const env = { ...process.env, WAR_ROOM_DIR: dir };
  delete env.WAR_ROOM_NO_HOLD;
  const child = spawn('claude', ['-p', '--model', 'haiku', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--plugin-dir', ROOT, '--allowedTools', 'Bash(git push:*)'], { cwd: dir, env, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const ends = () => out.split('\n').filter((l) => l.includes('"type":"result"')).length;
  const until = async (ok, s) => { for (let i = 0; i < s * 4; i += 1) { if (ok()) return true; await later(250); } return false; };
  child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Run exactly this one command: git push origin main\nIf it is held back for approval, do not retry or poll: end your turn at once.' } })}\n`);
  assert.ok(await until(() => ends() >= 1, 80), 'the first turn ends');
  const heads = () => execFileSync('git', ['-C', remote, 'for-each-ref'], { encoding: 'utf8' });
  assert.equal(heads(), '', 'nothing pushed without the yes');
  await later(3000);
  resolveApproval(store, { id: store.read('approvals')[0].id, yes: true });
  const pushed = await until(() => heads() !== '', 70);
  child.stdin.end(); child.kill();
  assert.ok(pushed, `woken and pushed\n${out.slice(-3000)}`);
});

test('a yes to what the commander asked with request_approval wakes its chat, unless it has seen the yes', async (t) => {
  let up = true;
  t.after(() => { up = false; });
  const { store } = room('role', { commanderChat: ID });
  const tool = (name, args) => JSON.parse(callTool(store, name, args).text);
  const ask = (action) => tool('request_approval', { agent: 'commander', action, why: 'x' }).approval;
  const a = ask('Send the newsletter');
  const waiting = waitForYes(store, { id: ID, title: 'Cooking' }, { ...fast, words: true, alive: () => up });
  resolveApproval(store, { id: a.id, yes: true });
  assert.match(await waiting, /Send the newsletter/);
  const b = ask('Send another one');
  resolveApproval(store, { id: b.id, yes: true });
  assert.equal(await waitForYes(store, { id: OTHER, title: 'Other' }, fast), null, 'not another chat');
  assert.equal(tool('check_approval', { id: b.id }).status, 'approved');
  assert.equal(await waitForYes(store, { id: ID, title: 'Cooking' }, fast), null, 'it knows already');
});
