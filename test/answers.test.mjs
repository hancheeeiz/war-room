// An answer goes to the chat that asked, and says truthfully whether it arrived.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = path.join(ROOT, 'test', '.scratch-answers');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
delete process.env.WAR_ROOM_AGENT;
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });
// A fake claude that only notes who was started: no test here may reach a real one.
const bin = path.join(base, 'bin');
const started = path.join(base, 'started.txt');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$WAR_ROOM_AGENT" >> "${started}"\n`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const { Store } = await import('../server/store.mjs');
const { callTool, founderSays } = await import('../server/tools.mjs');
const { seeChat, takeMessages, undelivered, deliveryText } = await import('../server/chats.mjs');
const { answerChat, answerQuestion, decideGoal, waitingFor } = await import('../server/answers.mjs');
const { snapshot } = await import('../server/secretary.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { overview, startHub } = await import('../server/hub.mjs');

const CMD = '11111111-2222-3333-4444-555555555555';
const B = '22222222-2222-3333-4444-555555555555';
const APP = '33333333-2222-3333-4444-555555555555';
let n = 0;
function room(extra = {}, project = `P${n += 1}`) {
  const dir = path.join(base, `p${n += 1}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), commanderChat: CMD, ...extra }));
  store.update('chats', (c) => { c[CMD] = { id: CMD, title: 'Boss', state: 'idle', lastMs: Date.now() }; c[B] = { id: B, title: 'Website', state: 'idle', lastMs: Date.now() }; });
  registerProject(store);
  return { dir, store };
}
const tool = (store, name, args) => { const r = callTool(store, name, args); assert.ok(!r.error, r.error); return JSON.parse(r.text); };
const uses = (store, id, agent) => seeChat(store, { session_id: id, tool_name: 'mcp__plugin_war-room_war-room__ask_founder', tool_input: { agent } }, 'tool');
const asks = (store, id, agent, question = 'Blue or green?') => { uses(store, id, agent); seeChat(store, { session_id: id }, 'stop'); return tool(store, 'ask_founder', { agent, question, suggested: 'blue' }).item.id; };
const inbox = (store, id) => undelivered(store, store.read('chats')[id], { founderOnly: true });
const listens = (store, id) => store.update('chats', (c) => { Object.assign(c[id], { state: 'idle', waiterPid: process.pid, waiterMs: Date.now() }); });
// The app's own record of a chat that ended its turn blocked on the founder.
function appChat(id, { title, needs, cwd, at = Date.now() - 1000 }) {
  const folder = path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, recordKind: 'ccd', cliSessionId: id, title, cwd, lastActivityAt: at, lastAssistantUuid: 'u', postTurnSummaryFor: 'u', postTurnSummary: { status_category: 'blocked', needs_action: needs } }));
}

test('each server file loads on its own', () => {
  for (const f of ['answers', 'chats', 'relay', 'wake', 'tools', 'hub', 'agents', 'secretary', 'engine', 'carryon', 'appchats', 'rounds', 'projectview', 'memory', 'guard', 'telegram', 'sort', 'night', 'news', 'shared', 'brain', 'talk', 'broke', 'jobs']) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'server', `${f}.mjs`)], { encoding: 'utf8', env: process.env });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test('a chat is known by the name it calls itself, also while it is busy', () => {
  const { store } = room();
  seeChat(store, { session_id: B, tool_name: 'Read', tool_input: { file_path: 'a' } }, 'tool');
  uses(store, B, 'website');
  assert.equal(store.read('chats')[B].as, 'website', 'not held back by the write limit');
  seeChat(store, { session_id: B, tool_name: 'mcp__other__x', tool_input: { agent: 'zed' } }, 'tool');
  assert.equal(store.read('chats')[B].as, 'website');
  uses(store, B, 'commander');
  tool(store, 'post_message', { agent: 'x', to: 'commander', kind: 'info', text: 'hi' });
  assert.equal(undelivered(store, store.read('chats')[B]).length, 0, 'calling itself commander does not open the commander\'s inbox');
});

test('an answer to a question reaches the chat that asked, not the commander, once', () => {
  const { store } = room();
  const q = asks(store, B, 'website');
  assert.equal(answerQuestion(store, q, '綠色。'), '⚠️ 佢瞓咗。開返「Website」講句嘢，佢就會收到。');
  assert.equal(inbox(store, CMD).length, 0);
  const got = takeMessages(store, { id: B }, inbox(store, B).map((m) => m.id));
  assert.match(deliveryText(got), /創辦人答咗你：綠色。照做，唔使再問。（你問嘅係：Blue or green\?）/);
  assert.match(deliveryText(got), /not a yes to a command/);
  assert.equal(inbox(store, B).length, 0);
  assert.equal(store.read('messages').at(-1).open, false, 'nothing left for the chat to close');
  assert.ok(store.read('memory').some((m) => m.kind === 'decision' && /綠色/.test(m.text)));
  assert.throws(() => answerQuestion(store, q, '藍色'), /^Error: 呢條已經答咗。$/);
  assert.equal(inbox(store, B).length, 0);
});

test('what the founder reads says what really happens', () => {
  const { store } = room();
  const answered = (chat) => {
    store.update('memory', (m) => { m.length = 0; });
    const id = asks(store, B, 'website');
    store.update('chats', (c) => { Object.assign(c[B], chat); });
    return answerQuestion(store, id, 'the first one');
  };
  assert.match(answered({}), /瞓咗/);
  assert.match(answered({ state: 'ended', waiterPid: process.pid, waiterMs: Date.now() }), /瞓咗/);
  assert.equal(answered({ waiterPid: process.pid, waiterMs: Date.now() }), '交咗，佢即刻做。');
  assert.equal(answered({ state: 'working', lastMs: Date.now() }), '佢做緊嘢，做完手頭嗰樣就睇。');
  assert.match(answered({ state: 'working', lastMs: Date.now() - 3600e3, waiterPid: 0 }), /可能停咗/);
});

test('a question of the commander, of a background member, and of nobody that can be found', async () => {
  const { store } = room();
  listens(store, CMD);
  assert.equal(answerQuestion(store, asks(store, CMD, 'commander'), 'green'), '交咗，佢即刻做。');
  assert.match(inbox(store, CMD)[0].text, /^Founder answered m1: green\n\(You asked: Blue or green\?\)$/);
  const other = tool(store, 'ask_founder', { agent: 'ghost', question: 'Shall we print posters?', suggested: 'no' }).item.id;
  answerQuestion(store, other, 'yes');
  assert.match(inbox(store, CMD)[1].text, /ghost asked: Shall we print posters\?/);
  tool(store, 'hire', { agent: 'commander', name: 'designer', role: 'Designer' });
  const third = tool(store, 'ask_founder', { agent: 'designer', question: 'Rounded corners everywhere?', suggested: 'yes' }).item.id;
  assert.equal(answerQuestion(store, third, 'yes'), '交咗，佢即刻做。');
  assert.equal(store.read('runs').at(-1).name, 'designer');
  assert.ok(store.read('messages').some((m) => m.to === 'designer' && /Rounded corners/.test(m.text)));
  assert.equal(inbox(store, CMD).length, 2, 'the commander is not told as well');
});

test('nothing secret, empty or endless is taken', () => {
  const { store } = room();
  const q = asks(store, B, 'website');
  for (const [text, why] of [['個 token 係 abcd1234efgh5678', /冇記低/], ['  ', /未打字/], ['x'.repeat(4001), /太長/]]) {
    assert.throws(() => answerQuestion(store, q, text), why);
    assert.throws(() => answerChat(store, B, text), why);
  }
  assert.equal(store.read('memory').find((m) => m.id === q).status, 'active', 'it can still be answered');
  assert.equal(store.read('messages').length, 0);
});

test('each choice on a goal sets it and tells the commander', () => {
  const { store } = room();
  const idea = (title) => {
    const g = tool(store, 'propose_goal', { agent: 'commander', title, founderWords: title, what: 'x', forWhom: 'x', byWhen: 'x', doneLooksLike: 'x', mustNever: 'x' });
    const id = (g.goal || g).id;
    tool(store, 'judge_goal', { agent: 'commander', goalId: id, fit: 'x', cost: 'x', risks: 'x', strongerVersion: 'Bigger one', learn: [], recommendation: 'later', reason: 'after launch' });
    return id;
  };
  const want = { keep: ['approved', /即刻做/], improve: ['approved', /即刻做/], later: ['later', /遲啲/], drop: ['dropped', /唔做/] };
  for (const [choice, [status, line]] of Object.entries(want)) {
    const id = idea(`Goal to ${choice}`);
    const w = waitingFor(store, { chats: [], project: 'P' }).waiting;
    assert.deepEqual(w.map((x) => [x.kind, x.id, x.recommendation, x.suggested, x.reason]), [['goal', id, 'later', 'Bigger one', 'after launch']]);
    listens(store, CMD);
    assert.match(decideGoal(store, id, choice), line);
    assert.equal(store.read('goals').find((g) => g.id === id).status, status);
    const told = inbox(store, CMD).at(-1);
    assert.ok(told.wake && told.text.includes(`"${choice}" for goal ${id}`));
    if (choice === 'keep') assert.throws(() => decideGoal(store, id, 'keep'), /已經揀咗/);
  }
  assert.throws(() => decideGoal(store, 'g1', 'yes'), /唔識/);
  assert.throws(() => decideGoal(store, 'g99', 'keep'), /搵唔到/);
});

test('a chat that stopped to ask is listed until it is answered, and again when it asks anew', () => {
  const { dir, store } = room({}, 'Listed');
  const list = () => overview().find((r) => r.name === 'Listed');
  appChat(APP, { title: 'Mail run 14', needs: 'Send the 3 drafts?', cwd: dir });
  // The page's list of the app's chats is kept for some seconds.
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  try {
    ahead += 6000;
    const w = list().waiting;
    assert.deepEqual(w.map((x) => [x.kind, x.id, x.who, x.text, x.dir]), [['chat', APP, 'Mail run 14', 'Send the 3 drafts?', dir]]);
    assert.match(answerChat(store, APP, 'yes, send them'), /Mail run 14/);
    assert.equal(list().waiting.length, 0);
    assert.equal(list().asks.length, 0, 'nor told again on Telegram');
    assert.match(deliveryText(takeMessages(store, { id: APP }, inbox(store, APP).map((m) => m.id))), /yes, send them/);
    assert.equal(list().waiting.length, 0);
    ahead += 20000;
    appChat(APP, { title: 'Mail run 15', needs: 'Send the 4 drafts?', cwd: dir, at: Date.now() });
    assert.equal(list().waiting[0].key, w[0].key, 'the same question of the next run keeps its key');
    ahead += 20000;
    appChat(APP, { title: 'Mail run 15', needs: 'Which address?', cwd: dir, at: Date.now() });
    assert.notEqual(list().waiting[0].key, w[0].key);
  } finally { Date.now = real; }
  assert.throws(() => answerChat(store, '99999999-2222-3333-4444-555555555555', 'hi'), /搵唔到/);
});

test('the secretary knows what waits', () => {
  const { store } = room({}, 'Snap');
  asks(store, B, 'website', 'Blue or green banner?');
  const text = snapshot(overview().filter((r) => r.name === 'Snap'));
  assert.match(text, /Website 問創辦人（m1）：Blue or green banner\?（建議：blue）/);
});

test('a project in two folders: one question, answered in both', () => {
  const a = room({}, 'Twice');
  const b = room({}, 'Twice');
  for (const r of [a, b]) asks(r.store, B, 'website');
  const w = overview().find((r) => r.name === 'Twice').waiting;
  assert.equal(w.length, 1);
  return withHub(async (post) => {
    assert.equal((await post('/api/answer', { dir: w[0].dir, kind: 'question', id: w[0].id, text: 'green' })).status, 200);
    assert.equal(overview().find((r) => r.name === 'Twice').waiting.length, 0);
    assert.equal([a, b].filter((r) => r.store.read('messages').length).length, 1, 'the chat is told once');
  });
});

async function withHub(fn) {
  const token = 'x'.repeat(32);
  const srv = await startHub({ port: 0, token, host: '127.0.0.1' });
  const url = `http://127.0.0.1:${srv.address().port}`;
  try { await fn((p, body, headers = {}) => fetch(`${url}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-war-room-token': token, ...headers }, body: JSON.stringify(body) })); } finally { srv.close(); }
}

test('over HTTP: the same checks as the rest of the page', async () => {
  const { dir, store } = room();
  const q = asks(store, B, 'website');
  const body = { dir, kind: 'question', id: q, text: 'green' };
  await withHub(async (post) => {
    for (const p of ['/api/answer', '/api/goal']) {
      assert.equal((await post(p, body, { 'x-war-room-token': 'wrong' })).status, 403);
      assert.equal((await post(p, body, { origin: 'http://evil.example' })).status, 403);
      assert.equal((await post(p, body, { 'content-type': 'text/plain' })).status, 415);
      assert.equal((await post(p, { ...body, dir: '/nowhere' })).status, 400);
    }
    assert.equal((await post('/api/answer', { ...body, kind: 'approval' })).status, 400);
    const ok = await post('/api/answer', body);
    assert.equal(ok.status, 200);
    assert.match((await ok.json()).line, /Website/);
    const again = await post('/api/answer', body);
    assert.equal(again.status, 400);
    assert.equal((await again.json()).error, '呢條已經答咗。');
  });
});

test('two chats of the same name keep their own record, goal and place; a new session of one takes all of it along', () => {
  const transcript = path.join(base, 'same.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'custom-title', customTitle: 'Boss' })}\n`);
  const NEW = '55555555-2222-3333-4444-555555555555';
  const goal = { text: 'the shop', n: 2, since: '2026-12-22 10:00' };
  const comes = (store, extra) => { seeChat(store, { session_id: NEW, transcript_path: transcript, ...extra }, extra?.source ? 'start' : 'prompt'); const c = store.read('chats'); return [c[CMD]?.goal?.text, c[NEW].goal?.text, store.config().commanderChat]; };
  const withGoal = (extra) => { const { store } = room(); store.update('chats', (c) => { Object.assign(c[CMD], { goal, ...extra }); }); return store; };
  const file = (id) => path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b', `local_${id}.json`);
  const apart = ['the shop', undefined, CMD];
  const same = [undefined, 'the shop', NEW];
  assert.deepEqual(comes(withGoal({ waiterPid: process.pid, waiterMs: Date.now() })), apart, 'one that listens is there');
  assert.deepEqual(comes(withGoal({ waiterPid: process.pid, waiterMs: Date.now(), state: 'ended' })), same, 'its session ended');
  assert.deepEqual(comes(withGoal({ waiterPid: process.pid, waiterMs: Date.now() }), { source: 'clear' }), [undefined, undefined, NEW], 'after /clear the place, not what they typed there');
  assert.deepEqual(comes(withGoal({ goal: { ...goal, phone: true } }), { source: 'clear' }), same, 'but what they gave from the phone');
  const both = withGoal({ goal: { ...goal, text: 'the shop\n另外：a footer', msgIds: [1] } });
  founderSays(both, 'Founder: a footer', { goal: true, words: 'a footer' });
  assert.deepEqual(comes(both, { source: 'clear' }), [undefined, 'a footer', NEW], 'of both, that part');
  // The chat hears that it still holds, and only then.
  for (const phone of [true, false]) {
    const { dir, store } = room();
    store.update('chats', (c) => { c[CMD].goal = { ...goal, ...(phone && { phone }) }; });
    const start = () => spawnSync(process.execPath, [path.join(ROOT, 'bin/war-room.mjs'), 'hook-session-start'], { cwd: dir, input: JSON.stringify({ session_id: NEW, cwd: dir, transcript_path: transcript, source: 'clear' }), encoding: 'utf8', env: { ...process.env, WAR_ROOM_DIR: dir } }).stdout;
    assert.equal(/still holds here: \\"the shop\\"[\s\S]*唔使做到完/.test(start()), phone);
    assert.doesNotMatch(start(), /still holds here/, 'once');
  }
  assert.deepEqual(comes(withGoal({ state: 'ended', lastMs: Date.now() - 21 * 86400e3 })), [undefined, undefined, NEW], 'closed weeks ago');
  assert.deepEqual(comes(withGoal()), same, 'nothing seen of it');
  try {
    appChat(CMD, { title: 'Boss', needs: 'x' });
    assert.deepEqual(comes(withGoal({ state: 'working' })), apart, 'the app has it, and it is at work');
    appChat(NEW, { title: 'Boss', needs: 'x' });
    assert.deepEqual(comes(withGoal()), apart, 'the app has both');
    // The app gave the same chat a new session.
    fs.renameSync(file(CMD), `${file(CMD)}.old`);
    assert.deepEqual(comes(withGoal({ state: 'working' })), same);
  } finally { for (const f of [file(CMD), `${file(CMD)}.old`, file(NEW)]) fs.rmSync(f, { force: true }); }
});

test('「停」 to a chat that asked something and is on a 做到完: it ends, and the question no longer waits', () => {
  const { dir, store } = room();
  const file = path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b', `local_${B}.json`);
  const asked = () => overview().find((r) => r.dir === dir).waiting.map((w) => w.text);
  try {
    appChat(B, { title: 'Website', needs: 'Go live?', cwd: dir, at: Date.now() + 6000 });
    store.update('chats', (c) => { c[B].goal = { text: 'the shop', n: 2, since: '2026-12-22 10:00', rest: 'founder' }; c[B].lastMs = Date.now() - 5000; });
    const real = Date.now;
    Date.now = () => real() + 7000; // the list of the app's chats is kept for some seconds
    try {
      assert.deepEqual(asked(), ['Go live?']);
      answerChat(store, B, '停');
      assert.deepEqual(asked(), []);
      assert.equal(store.read('chats')[B].goal, undefined);
      assert.equal(inbox(store, B).length, 0);
    } finally { Date.now = real; }
  } finally { fs.rmSync(file, { force: true }); }
});

test('a chat that comes back as a new session still gets its answer', () => {
  const { store } = room();
  const q = asks(store, B, 'website');
  answerQuestion(store, q, 'green');
  const id = '44444444-2222-3333-4444-555555555555';
  const transcript = path.join(base, 'again.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'custom-title', customTitle: 'Website' })}\n`);
  seeChat(store, { session_id: id, transcript_path: transcript }, 'prompt');
  assert.equal(store.read('chats')[id].as, 'website');
  assert.equal(inbox(store, id).length, 1);
});
