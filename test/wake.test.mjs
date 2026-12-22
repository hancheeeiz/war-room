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
const { callTool, requestApproval, resolveApproval, consumeApproval } = await import('../server/tools.mjs');
const { waitForYes } = await import('../server/wake.mjs');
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
