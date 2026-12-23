import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.join(here, '.scratch-step2');
fs.rmSync(base, { recursive: true, force: true });
fs.mkdirSync(base, { recursive: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { seeChat, describeTool, goesOn, groupAsks, chatList } = await import('../server/chats.mjs');
const { projectView } = await import('../server/projectview.mjs');
const { startHub } = await import('../server/hub.mjs');

const mk = (name) => {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  return { dir, store };
};
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';

test('a chat says what it is doing, in plain words and without secrets', () => {
  assert.equal(describeTool('Edit', { file_path: '/a/b/login.ts' }), 'Editing login.ts');
  assert.equal(describeTool('Read', { file_path: '/a/b/notes.md' }), 'Reading notes.md');
  assert.match(describeTool('Bash', { command: 'curl x' }), /^Running: curl/);
  assert.ok(!describeTool('Bash', { command: 'echo abcdefghijklmnopqrstuvwxyz0123456789' }).includes('abcdefghijklmnopqrstuvwxyz'));
  assert.equal(describeTool('Grep', { pattern: 'secret' }), 'Searching the code');
  // Of a command only the program: a password stands anywhere in the rest.
  assert.equal(describeTool('Bash', { command: 'mysql -u root -pSunny2026 shop' }), 'Running: mysql');
  assert.equal(describeTool('Bash', { command: '/usr/bin/curl -u me:Sunny2026 https://x.y' }), 'Running: curl');
  assert.equal(describeTool('Bash', { command: 'PGPASSWORD="a Sunny2026 b" psql shop' }), 'Running a command');
  assert.equal(describeTool('Bash', { command: 'mysql shop', description: 'Look at the orders' }), 'Running: Look at the orders');
  assert.equal(describeTool('Bash', { command: 'mysql shop', description: 'Log in with password: Sunny2026' }), 'Running a command');
});

test('a password the founder typed in a chat is not shown as what that chat is doing', () => {
  const { dir, store } = mk('Hidden');
  const shown = () => JSON.stringify([store.read('chats')[ID1], projectView(store)]);
  seeChat(store, { session_id: ID1, cwd: dir, prompt: '個後台密碼係 Sunny2026! 幫我登入睇下' }, 'prompt');
  assert.ok(!shown().includes('Sunny'));
  assert.match(store.read('chats')[ID1].doing, /冇顯示/);
  // Cut in the middle of it, it would no longer look like one.
  seeChat(store, { session_id: ID1, cwd: dir, prompt: `${'幫我睇下個後台，'.repeat(10)}密碼係 Sunny2026!` }, 'prompt');
  assert.ok(!shown().includes('Sun'));
  seeChat(store, { session_id: ID1, cwd: dir }, 'stop');
  assert.ok(!shown().includes('Sun'));
  // Written down by an older version.
  store.update('chats', (l) => { Object.assign(l[ID1], { state: 'working', doing: '個後台密碼係 Sunny2026! 幫我登入', title: 'password: Sunny2026' }); });
  assert.ok(!JSON.stringify(projectView(store)).includes('Sunny'));
});

test('the hooks keep each chat\'s doing line fresh and finish it when the turn ends', () => {
  const { dir, store } = mk('Doing');
  seeChat(store, { session_id: ID1, cwd: dir, prompt: 'Fix the login page please' }, 'prompt');
  let c = store.read('chats')[ID1];
  assert.equal(c.state, 'working');
  assert.match(c.doing, /Fix the login page/);
  // A different tool soon after is still written (the line changes); the same line is not rewritten within a minute.
  store.update('chats', (l) => { l[ID1].lastMs = Date.now() - 6000; });
  seeChat(store, { session_id: ID1, cwd: dir, tool_name: 'Edit', tool_input: { file_path: '/x/login.ts' } }, 'tool');
  assert.equal(store.read('chats')[ID1].doing, 'Editing login.ts');
  const t = store.read('chats')[ID1].lastMs;
  seeChat(store, { session_id: ID1, cwd: dir, tool_name: 'Edit', tool_input: { file_path: '/x/login.ts' } }, 'tool');
  assert.equal(store.read('chats')[ID1].lastMs, t);
  seeChat(store, { session_id: ID1, cwd: dir }, 'stop');
  c = store.read('chats')[ID1];
  assert.equal(c.state, 'idle');
  assert.match(c.doing, /^Finished: Fix the login page/);
});

test('what wakes a chat is not shown as what it is doing', () => {
  const { dir, store } = mk('Woken');
  const see = (event, extra = {}) => { seeChat(store, { session_id: ID1, cwd: dir, ...extra }, event); return store.read('chats')[ID1].doing; };
  see('prompt', { prompt: 'Fix the login page' });
  see('stop');
  // A command of its own ended: it is still on the same thing.
  assert.equal(see('prompt', { prompt: '<task-notification> npm test ended </task-notification>' }), 'Fix the login page');
  see('stop');
  const woken = see('prompt', { prompt: '<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\nStop hook blocking error: War room: the founder wrote this to you' });
  assert.equal(woken, '收到 War Room 叫，開始做');
  goesOn(store, ID1);
  assert.equal(store.read('chats')[ID1].doing, woken);
  store.update('chats', (l) => { l[ID1].lastMs = Date.now() - 6000; });
  see('tool', { tool_name: 'Edit', tool_input: { file_path: '/x/shop.ts' } });
  assert.equal(see('stop'), 'Editing shop.ts', 'nor the work before it as what it finished');
});

test('the same question asked many times is one row with a count', () => {
  const g = groupAsks([
    { title: '9:00 check run 14', needs: 'Approve the deploy of 14', lastMs: 1 },
    { title: '9:00 check run 15', needs: 'Approve the deploy of 15', lastMs: 2 },
    { title: 'Side quest', needs: 'Which icon set?', lastMs: 3 },
  ]);
  assert.equal(g.length, 2);
  assert.equal(g.find((x) => x.count === 2).title, '9:00 check run 15');
});

test('a project shows its percent, groups milestones, and puts a working chat under its milestone', () => {
  const { dir, store } = mk('Proj');
  store.update('goals', (l) => {
    l.push({ id: 'g1', title: 'Launch', status: 'active', milestones: [
      { id: 'm1', title: 'Sign-in', checks: [{ id: 'c1', text: 'a', verified: true }, { id: 'c2', text: 'b', verified: false }] },
      { id: 'm2', title: 'Payments', checks: [{ id: 'c3', text: 'c', verified: false }] },
      { id: 'm3', title: 'Done thing', checks: [{ id: 'c4', text: 'd', verified: true }] },
    ] });
  });
  store.update('tasks', (l) => { l.push({ id: 't1', goalId: 'g1', checkId: 'c2', title: 'x', agent: 'Builder', status: 'claimed' }); });
  seeChat(store, { session_id: ID1, cwd: dir, prompt: 'build sign-in' }, 'prompt');
  store.update('chats', (l) => { l[ID1].name = 'Builder'; });
  seeChat(store, { session_id: ID2, cwd: dir, prompt: 'something unrelated' }, 'prompt');
  const v = projectView(store);
  assert.equal(v.goal.pct, 50);
  assert.deepEqual(v.groups.working.map((m) => m.title), ['Sign-in']);
  assert.equal(v.groups.working[0].chats.length, 1);
  assert.deepEqual(v.groups.next.map((m) => m.title), ['Payments']);
  assert.deepEqual(v.groups.done.map((m) => m.title), ['Done thing']);
  assert.equal(v.other.length, 1, 'a working chat with no milestone still shows');
  assert.equal(v.activity.working, 2);
});

test('the phone page pushes a change at once, without being asked again', async (t) => {
  const { dir, store } = mk('Live');
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'projects.json'), JSON.stringify([{ dir, port: 4818 }]));
  const token = 'live-token-live-token-live-token';
  const srv = await startHub({ port: 0, token, host: '127.0.0.1' });
  const port = srv.address().port;
  let req;
  t.after(() => { req?.destroy(); srv.close(); });
  const live = (g) => g.rooms.find((r) => r.name === 'Live').project;
  const got = [];
  req = http.get(`http://127.0.0.1:${port}/api/events?t=${token}`, (res) => {
    assert.match(res.headers['content-type'], /event-stream/);
    res.setEncoding('utf8');
    res.on('data', (d) => { for (const m of d.matchAll(/^data: (.*)$/gm)) got.push(JSON.parse(m[1])); });
  });
  const until = async (f, ms = 9000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  assert.ok(await until(() => got.length >= 1), 'first state arrives on connect');
  assert.equal(live(got[0]).activity.working, 0);
  seeChat(store, { session_id: ID1, cwd: dir, prompt: 'start something' }, 'prompt');
  assert.ok(await until(() => got.some((g) => live(g).activity.working === 1)), 'the change is pushed');
  assert.match(live(got.at(-1)).working[0].doing, /start something/);
  const bad = await new Promise((r) => http.get(`http://127.0.0.1:${port}/api/events?t=wrong`, (res) => r(res.statusCode)));
  assert.equal(bad, 403);
});

test('an idle chat is not marked as waiting for you', () => {
  const { dir, store } = mk('Idle');
  seeChat(store, { session_id: ID1, cwd: dir, prompt: 'hi' }, 'prompt');
  seeChat(store, { session_id: ID1, cwd: dir }, 'stop');
  const c = chatList(store).find((x) => x.id === ID1);
  assert.equal(c.now, 'idle');
});
