// A turn that broke off (a usage limit, an error), scheduled jobs that keep failing, and a choice box while away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'war-room.mjs');
const base = path.join(ROOT, 'test', '.scratch-broke');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_NO_PUSH = '1';
delete process.env.WAR_ROOM_AGENT;
delete process.env.CLAUDE_PROJECT_DIR;

const { Store } = await import('../server/store.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { againAt, atLimit, readBreak, resetTime, whenText } = await import('../server/broke.mjs');
const { appChats } = await import('../server/appchats.mjs');
const { jobStates } = await import('../server/jobs.mjs');
const { goalNews } = await import('../server/night.mjs');
const { broken, chase, jobs, round } = await import('../server/rounds.mjs');
const { chatReach, seeChat } = await import('../server/chats.mjs');
const { answerChat } = await import('../server/answers.mjs');
const { founderSays } = await import('../server/tools.mjs');
const { overview } = await import('../server/hub.mjs');
const { waitForYes } = await import('../server/wake.mjs');
const { founderAway, telegramFile } = await import('../server/telegram.mjs');

const MIN = 60e3;
const NOON = new Date(2026, 11, 22, 12, 0).getTime();
const at = (iso) => Date.parse(iso);
const LIMIT = 'You\'ve hit your weekly limit · resets 3pm';
const A = '11111111-2222-3333-4444-555555555555';
const B = '22222222-2222-3333-4444-555555555555';
let n = 0;
// Each test has a user folder of its own: what was told in one is not known in the next.
function fresh() {
  n += 1;
  process.env.WAR_ROOM_HOME = path.join(base, `home${n}`);
  process.env.WAR_ROOM_APP_DIR = path.join(base, `app${n}`);
  fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });
}
function room(project, chats = {}, extra = {}) {
  const dir = path.join(base, `p${n}-${project}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false, ...extra }));
  store.update('chats', (all) => { for (const [id, c] of Object.entries(chats)) all[id] = { id, state: 'idle', lastMs: Date.now(), ...c }; });
  registerProject(store);
  return { dir, store };
}
const goal = { text: 'Ship it', startedMs: 1, n: 0 };
const rec = (store, id = A) => store.read('chats')[id];
const breaks = (store, id, text, ms = Date.now()) => { seeChat(store, { session_id: id, last_assistant_message: text }, 'broke'); store.update('chats', (all) => { const { broke } = all[id]; Object.assign(broke, readBreak({ last_assistant_message: text }, ms)); }); };
const lines = () => goalNews().filter((x) => x.kind === 'line').map((x) => x.text);
const cli = (cwd, args, input, env = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd, input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env } });

test('when a limit is over: both ways it is written, in its own time zone, across midnight', () => {
  const noon = at('2026-12-22T12:00:00Z');
  const say = (text, ms = noon) => { const t = resetTime(text, ms); return t && new Date(t).toISOString().slice(0, 16); };
  assert.equal(say('You\'ve hit your limit · resets 3pm (Europe/London)'), '2026-12-22T15:00');
  assert.equal(say('resets 3:30pm (Europe/London)'), '2026-12-22T15:30');
  assert.equal(say('resets 12am (Europe/London)'), '2026-12-23T00:00', 'midnight is the next day');
  assert.equal(say('resets 12pm (Asia/Hong_Kong)'), '2026-12-23T04:00', 'noon there is over already');
  assert.equal(say('resets 2am (Europe/London)', at('2026-12-22T23:30:00Z')), '2026-12-23T02:00');
  assert.equal(say('resets 1am (Asia/Hong_Kong)', at('2026-12-31T16:30:00Z')), '2026-12-31T17:00', 'it is the 1st there');
  assert.equal(say('resets 12pm (Europe/London)', noon + 4 * MIN), '2026-12-22T12:00', 'just over is not tomorrow');
  assert.equal(say('resets Dec 24 at 3pm (Europe/London)'), '2026-12-24T15:00');
  assert.equal(say('resets Dec 24, 3pm (America/New_York)'), '2026-12-24T20:00');
  assert.equal(say('resets Jan 2 at 9am (Europe/London)'), '2027-01-02T09:00');
  assert.equal(say('resets Jan 2, 2027, 9am (Europe/London)'), '2027-01-02T09:00');
  assert.equal(say('resets Jul 4 at 9am (Europe/London)', at('2026-07-02T12:00:00Z')), '2026-07-04T08:00', 'summer time');
  for (const bad of ['resets soon', 'resets 3pm (Nowhere/Land)', 'resets Foo 4 at 3pm (UTC)', '', undefined]) assert.equal(say(bad), null, String(bad));
});

test('a limit is told apart from another error', () => {
  const kind = (text, more) => readBreak({ last_assistant_message: text, ...more }, NOON).kind;
  for (const text of [LIMIT, 'You\'ve reached your Fable limit.', 'You\'re out of usage credits · resets 3pm', 'You\'ve hit your monthly spend limit']) assert.equal(kind(text), 'limit', text);
  for (const text of ['API Error: 529 Overloaded', 'API Error: Request rejected (429)', 'The file is over the size limit', undefined]) assert.equal(kind(text, { error: 'rate_limit' }), 'other', text);
  assert.deepEqual(readBreak({ last_assistant_message: 5 }, NOON), { at: NOON, kind: 'other', resetAt: null });
});

test('when it is tried again: after the reset, else after 30, 60 and 120 minutes, five times, not when it lasts over a day', () => {
  const other = (k) => againAt({ broke: { at: NOON, kind: 'other', resetAt: null }, breaks: { n: k } });
  assert.deepEqual([0, 1, 2, 3, 4].map((k) => (other(k) - NOON) / MIN), [30, 60, 120, 120, 120]);
  assert.equal(other(5), null);
  const limit = (hours) => againAt({ broke: { at: NOON, kind: 'limit', resetAt: NOON + hours * 60 * MIN } });
  assert.equal(limit(3), NOON + 182 * MIN);
  assert.equal(limit(25), null);
  assert.equal(againAt({}), null);
  assert.equal(whenText(NOON + 3 * 60 * MIN, NOON), '今日 15:00');
  assert.equal(whenText(NOON + 24 * 60 * MIN, NOON), '聽日 12:00');
  assert.equal(whenText(NOON + 48 * 60 * MIN, NOON), '12月24日 12:00');
});

test('hook-chat broke: kept on the chat until it works again; bad input is silent', () => {
  fresh();
  const { dir, store } = room('Hook', { [A]: { title: 'Cook', state: 'working' } });
  const hook = (event, more = {}) => { const r = cli(dir, ['hook-chat', event], { session_id: A, cwd: dir, ...more }); assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']); };
  const fail = { hook_event_name: 'StopFailure', error: 'rate_limit', last_assistant_message: LIMIT };
  hook('broke', fail);
  assert.equal(rec(store).state, 'idle');
  assert.equal(rec(store).broke.kind, 'limit');
  assert.ok(rec(store).broke.resetAt > Date.now() - 11 * MIN);
  for (const event of ['prompt', 'stop']) {
    hook(event, { prompt: 'go on' });
    assert.equal(rec(store).broke, undefined, event);
    hook('broke', fail);
  }
  seeChat(store, { session_id: A, tool_name: 'Read', tool_input: { file_path: 'x' } }, 'tool');
  assert.equal(rec(store).broke, undefined, 'a tool too');
  for (const input of ['', '{', '[]', 'null']) { const r = cli(dir, ['hook-chat', 'broke'], input); assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']); }
  // How often it was called back is counted until a turn ends well or the founder writes; our own words are not theirs.
  const counted = (event, prompt) => { store.update('chats', (all) => { all[A].breaks = { n: 3 }; }); seeChat(store, { session_id: A, prompt }, event); return rec(store).breaks?.n; };
  assert.deepEqual([counted('prompt', 'War room: your last turn broke off'), counted('prompt', '<task-notification>x'), counted('tool'), counted('broke')], [3, 3, 3, 3]);
  assert.deepEqual([counted('prompt', 'try again'), counted('stop')], [undefined, undefined]);
});

test('two chats on one limit, in two projects: one line; a chat with nothing left undone is not named', () => {
  fresh();
  const one = room('One', { [A]: { title: 'Cook', goal }, [B]: { title: 'Idle' } });
  const two = room('Two', { [B]: { title: 'Paint', name: 'painter' } });
  two.store.update('tasks', (l) => { l.push({ id: 't1', title: 'Wall', agent: 'painter', status: 'claimed' }); });
  breaks(one.store, A, LIMIT, NOON - 2 * MIN);
  round(NOON);
  assert.deepEqual(lines(), [], 'the others may still be running into it');
  breaks(one.store, B, LIMIT, NOON - MIN);
  breaks(two.store, B, LIMIT, NOON - MIN);
  round(new Date(2026, 11, 22, 3, 0).getTime());
  assert.deepEqual(lines(), [], 'not at night');
  round(NOON + 2 * MIN);
  assert.deepEqual(lines(), ['⛽️ 用量到頂，今日 15:00 先恢復。停咗：【One】Cook、【Two】Paint。\n恢復之後，喺嗰個 chat 講「繼續」就得。']);
  assert.deepEqual(goalNews().filter((x) => x.kind === 'silent').map((x) => x.chat), [A, B], 'so neither is told as finished');
  assert.equal(goalNews()[0].needs, false);
  round(NOON + 3 * MIN);
  // The same limit once more: they know.
  breaks(one.store, A, LIMIT, NOON + 10 * MIN);
  round(NOON + 20 * MIN);
  assert.equal(lines().length, 1);
  assert.equal(overview().find((r) => r.name === 'One').project.broke[A], 'told');
  assert.equal(overview().find((r) => r.name === 'One').project.broke[B], 'limit');
  assert.ok(!lines().some((l) => /自己|自動/.test(l)), 'never that it goes on by itself');
});

test('found only after the reset, or with no time given: it says so', () => {
  fresh();
  const { store } = room('Late', { [A]: { title: 'Cook', goal }, [B]: { title: 'Paint', goal } });
  breaks(store, A, 'You\'ve hit your weekly limit · resets 9am', new Date(2026, 11, 22, 4, 0).getTime());
  breaks(store, B, 'You\'ve reached your Fable limit.', NOON - 5 * MIN);
  broken(NOON);
  assert.deepEqual(lines(), ['⛽️ 用量之前到頂，而家應該恢復咗。停咗：【Late】Cook。\n喺嗰個 chat 講「繼續」就得。', '⛽️ 用量到頂，未知幾時恢復。停咗：【Late】Paint。\n恢復之後，喺嗰個 chat 講「繼續」就得。']);
});

test('another error: one line for the chat until it works again, only with work left undone', () => {
  fresh();
  const { store } = room('Err', { [A]: { title: 'Cook', goal }, [B]: { title: 'Paint' } });
  const err = 'API Error: 529 Overloaded';
  breaks(store, A, err, NOON - 5 * MIN);
  breaks(store, B, err, NOON - 5 * MIN);
  broken(NOON);
  assert.deepEqual(lines(), ['⚠️ 【Err】Cook 中途斷咗，未做完。\n覆「繼續」佢，或者喺電腦開返佢講。']);
  assert.equal(goalNews()[0].needs, true);
  seeChat(store, { session_id: A, tool_name: 'Read', tool_input: {} }, 'tool');
  breaks(store, A, err, NOON + 40 * MIN);
  broken(NOON + 50 * MIN);
  assert.equal(lines().length, 1, 'called back and broke again: known');
  seeChat(store, { session_id: A }, 'stop');
  breaks(store, A, err, NOON + 90 * MIN);
  broken(NOON + 100 * MIN);
  assert.equal(lines().length, 2);
  // Something sent from the phone counts, open or handed over in the very turn that broke.
  founderSays(store, '綠色', { to: B, answer: true });
  store.update('messages', (all) => { Object.assign(all.at(-1), { deliveredTo: [B] }); });
  broken(NOON + 100 * MIN);
  assert.match(lines()[2], /Paint 中途斷咗/);
  // One at rest, or whose work the founder stopped, has nothing left undone.
  store.update('chats', (all) => { all[A].goal = { ...goal, rest: 'founder' }; delete all[A].breaks; });
  breaks(store, A, err, NOON + 110 * MIN);
  broken(NOON + 120 * MIN);
  assert.equal(lines().length, 3);
});

test('not chased as well: it is known why nobody answers', () => {
  fresh();
  const { store } = room('Chase', { [A]: { title: 'Cook', goal } });
  const real = Date.now();
  founderSays(store, '綠色', { to: A, answer: true, asked: 'Which colour?' });
  breaks(store, A, 'API Error: 500', real - 60 * MIN);
  store.update('chats', (all) => { all[A].broke.told = true; all[A].lastMs = real - 60 * MIN; });
  store.update('messages', (all) => { const d = new Date(NOON - 60 * MIN); all.at(-1).date = `2026-12-22 ${String(d.getHours()).padStart(2, '0')}:00`; });
  chase(NOON);
  assert.deepEqual(lines(), []);
  store.update('chats', (all) => { delete all[A].broke; });
  chase(NOON);
  assert.equal(lines().length, 1);
});

test('an answer while the limit lasts: kept for later, and the founder reads when', () => {
  fresh();
  const { store } = room('Answer', { [A]: { title: 'Cook', goal } });
  const ms = Date.now();
  store.update('chats', (all) => { Object.assign(all[A], { broke: { at: ms, kind: 'limit', resetAt: ms + 60 * MIN }, waiter: 'x', waiterPid: process.pid, waiterMs: ms }); });
  assert.equal(chatReach(store, A), 'limit');
  assert.match(answerChat(store, A, '綠色'), /^⛽️ 留咗俾佢，但用量到頂，(今日|聽日) \d\d:\d\d 先恢復。到時佢冇郁，就開返「Cook」講句嘢。$/);
  assert.equal(atLimit(rec(store), ms + 61 * MIN), false);
});

test('called back after the reset, with what waited first; five times at most; not without unfinished work', async () => {
  fresh();
  const { store } = room('Wake', { [A]: { title: 'Cook', goal }, [B]: { title: 'Idle' } });
  let clock = NOON;
  const wait = (id = A) => waitForYes(store, { id, title: 'x' }, { words: true, pollMs: 5, settleMs: 5, clock: () => clock });
  const waits = async (p, rounds = 15) => {
    let done = false;
    p.then(() => { done = true; });
    for (let i = 0; i < rounds; i += 1) await new Promise((r) => { setTimeout(r, 5); });
    return !done;
  };
  breaks(store, A, LIMIT, NOON);
  founderSays(store, '綠色', { to: A, answer: true });
  let w = wait();
  clock = NOON + 179 * MIN;
  assert.ok(await waits(w));
  assert.ok(!store.read('messages')[0].deliveredTo?.length, 'not handed to a turn that cannot run');
  clock = NOON + 181 * MIN;
  assert.match(await w, /綠色/);
  // Nothing waits: only that it broke off. The founder's words did not reset the count, the war room's own do not either.
  breaks(store, A, LIMIT, NOON);
  clock = NOON + 181 * MIN;
  w = wait();
  assert.ok(await waits(w));
  clock = NOON + 182 * MIN;
  assert.match(await w, /^War room: your last turn broke off[\s\S]*Look at where you were and carry on/);
  assert.equal(rec(store).broke, undefined);
  for (let i = 1; i < 5; i += 1) {
    breaks(store, A, 'API Error: 500', NOON);
    clock = NOON + 24 * 60 * MIN;
    assert.match(await wait(), /broke off/);
    assert.equal(rec(store).breaks.n, i + 1);
  }
  breaks(store, A, 'API Error: 500', NOON);
  const sixth = wait();
  assert.ok(await waits(sixth), 'that was the fifth');
  store.update('chats', (all) => { delete all[A].goal; });
  assert.equal(await sixth, null);
  // A chat with nothing unfinished does not even listen for it.
  breaks(store, B, 'API Error: 500', NOON);
  assert.equal(await wait(B), null);
});

test('"carryOn": false: it is not called back', async () => {
  fresh();
  const { store } = room('Off', { [A]: { title: 'Cook', goal } }, { carryOn: false });
  breaks(store, A, 'API Error: 500', NOON);
  let ended = false;
  const w = waitForYes(store, { id: A }, { words: true, pollMs: 5, settleMs: 5, clock: () => NOON + 600 * MIN }).then((x) => { ended = true; return x; });
  for (let i = 0; i < 15; i += 1) await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(ended, false);
  store.update('chats', (all) => { delete all[A].goal; });
  assert.equal(await w, null);
});

test('hook-wake under StopFailure wakes the chat with exit code 2', async () => {
  fresh();
  const { dir, store } = room('Live', { [A]: { title: 'Cook', goal } });
  breaks(store, A, 'API Error: 500', Date.now() - 31 * MIN);
  const child = spawn(process.execPath, [CLI, 'hook-wake'], { cwd: dir, env: process.env });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.end(JSON.stringify({ session_id: A, cwd: dir, hook_event_name: 'StopFailure', error: 'server_error', last_assistant_message: 'API Error: 500. Try again?' }));
  const code = await new Promise((r) => { child.on('exit', r); });
  assert.equal(code, 2);
  assert.match(err, /your last turn broke off/);
});

// ── Scheduled jobs ──
let made = 0;
function run(job, more = {}) {
  made += 1;
  const folder = path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(folder, { recursive: true });
  const { status, needs, ...rest } = more;
  const t = NOON - 10 * 60 * MIN + made * MIN;
  const id = `44444444-2222-3333-4444-${String(made).padStart(12, '0')}`;
  fs.writeFileSync(path.join(folder, `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, recordKind: 'ccd', cliSessionId: id, title: `Job ${job}`, cwd: base, createdAt: t, lastActivityAt: t, lastAssistantUuid: 'u', postTurnSummaryFor: status ? 'u' : 'v', ...(status && { postTurnSummary: { status_category: status, needs_action: needs } }), scheduledTaskId: job, ...rest }));
}

test('a job that fails twice is told once, and once when it goes well again', (t) => {
  fresh();
  // The list of the app's chats is kept for some seconds.
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  t.after(() => { Date.now = real; });
  const look = (ms = NOON) => { ahead += 6000; jobs(ms); return lines(); };
  const bad = { error: 'API Error:\n500 Internal', errorAt: NOON };
  run('mail', { status: 'completed' });
  run('mail', bad);
  assert.equal(appChats().find((c) => c.error).job, 'mail');
  assert.deepEqual(look(), [], 'once can happen');
  run('mail', { error: LIMIT, errorAt: NOON });
  run('mail', {});
  assert.deepEqual(look(), [], 'a usage limit is not its fault, and one still going says nothing');
  run('mail', bad);
  assert.deepEqual(look(new Date(2026, 11, 22, 3, 0).getTime()), [], 'not at night');
  assert.deepEqual(look(), ['🔁 定時工作「Job mail」連續兩次失敗：API Error: 500 Internal\n喺 Claude app 開返最近嗰次睇下。']);
  for (let i = 0; i < 10; i += 1) { run('mail', bad); look(); }
  assert.equal(lines().length, 1);
  run('mail', { status: 'completed' });
  look();
  assert.deepEqual(look().slice(1), ['🔁 定時工作「Job mail」又做得返。']);
  // Another one that stops to ask, each time.
  run('news', { status: 'blocked', needs: 'Which site?' });
  run('news', { status: 'blocked', needs: 'Which site?' });
  assert.match(look()[2], /「Job news」連續兩次失敗：停低咗等人答：Which site\?/);
  run('old', bad);
  run('old', bad);
  assert.equal(look(NOON + 3 * 24 * 60 * MIN).length, 3, 'nothing from days ago');
});

test('jobs apart: each has its own runs, and chats of the founder are not jobs', () => {
  const c = (job, createdMs, more) => ({ job, createdMs, lastMs: createdMs, title: 'x', appId: `${job}${createdMs}`, ...more });
  const states = jobStates([c('a', 1, { error: 'x' }), c('b', 2, { error: 'x' }), c('a', 3, { status: 'review_ready' }), c('b', 4, { status: 'blocked' }), c(null, 5, { error: 'x' }), c('c', 6, {})]);
  assert.deepEqual(states.map((j) => [j.id, j.state]), [['a', 'good'], ['b', 'failing'], ['c', null]]);
});

// ── A box with choices ──
test('hook-question: away it is told to end its turn with the question; at the laptop, or on anything odd, silent', () => {
  fresh();
  const { dir } = room('Box', { [A]: { title: 'Cook' } });
  const input = { session_id: A, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [] } };
  const ask = (idle, given = input, env = {}, cwd = dir) => { const r = cli(cwd, ['hook-question'], given, { WAR_ROOM_IDLE_SECONDS: String(idle), ...env }); assert.deepEqual([r.status, r.stderr], [0, '']); return r.stdout; };
  assert.equal(ask(9999), '', 'no Telegram: nothing would reach them');
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  const said = JSON.parse(ask(9999)).hookSpecificOutput;
  assert.equal(said.hookEventName, 'PreToolUse');
  assert.equal(said.permissionDecision, 'deny');
  assert.equal(said.permissionDecisionReason, 'The founder is not at the Mac. Finish everything that does not need the answer. Then end your turn with the question, the options and your suggestion on a line that starts with 等你決定：');
  assert.equal(ask(5), '');
  for (const bad of ['', '{', 'null', '[]', { ...input, tool_name: 'Bash' }]) assert.equal(ask(9999, bad), '');
  assert.equal(ask(9999, { ...input, session_id: B, cwd: base }, {}, base), '', 'no war room there');
  assert.equal(ask(9999, input, { WAR_ROOM_AGENT: 'maker' }), '');
  const mode = (m) => fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json'), JSON.stringify({ mode: m }));
  mode('laptop');
  assert.equal(ask(9999), '');
  mode('away');
  assert.match(ask(5), /deny/);
  mode('auto');
  assert.equal(founderAway({ idle: () => Infinity }), false, 'not known is not away');
});

test('hooks.json: the guard is as it was, and what this needs is right wherever it stands', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.deepEqual(hooks.PreToolUse[0], { matcher: 'Bash|Read|Grep|Write|Edit|MultiEdit|NotebookEdit|SendMessage|mcp__.*', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/bin/guard.mjs"', timeout: 700 }] });
  const all = Object.values(hooks).flat().flatMap((e) => e.hooks.map((h) => ({ ...h, matcher: e.matcher, line: [h.command, ...(h.args || [])].join(' ') })));
  const of = (event, word) => (hooks[event] || []).flatMap((e) => e.hooks.map((h) => ({ ...h, matcher: e.matcher, line: [h.command, ...(h.args || [])].join(' ') }))).filter((h) => h.line.includes(word));
  // Not there yet: nothing to check.
  if (hooks.StopFailure) {
    assert.equal(of('StopFailure', 'hook-chat').length, 1);
    assert.match(of('StopFailure', 'hook-chat')[0].line, /hook-chat broke$/);
    const [wake] = of('StopFailure', 'hook-wake');
    const [stop] = of('Stop', 'hook-wake');
    assert.deepEqual(wake, stop, 'the same as under Stop');
  }
  const box = of('PreToolUse', 'hook-question');
  assert.equal(all.filter((h) => h.line.includes('hook-question')).length, box.length);
  for (const h of box) assert.equal(h.matcher, 'AskUserQuestion');
});
