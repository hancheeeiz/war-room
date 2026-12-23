// "Done" is checked by a second pair of eyes: what counts as tested, as checked, and how it ends when it is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-secondcheck');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { founderSays } = await import('../server/tools.mjs');
const { goalFromPrompt, goalOnStop, isCheck, workSince } = await import('../server/carryon.mjs');
const { takeMessages } = await import('../server/chats.mjs');
const { goalNews } = await import('../server/night.mjs');

const ID = '11111111-2222-3333-4444-555555555555';
const me = { id: ID, title: 'Builder' };
const NOON = new Date(2026, 11, 22, 12, 0).getTime();
const DONE = '目標完成：搜尋用得';
let rooms = 0;
// A chat on a goal, and its record as Claude Code writes it.
function room({ goal = '加個搜尋', ...cfg } = {}) {
  const project = `P${rooms += 1}`;
  const dir = path.join(base, project);
  const record = path.join(dir, 'record.jsonl');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(record, '');
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), ...cfg }));
  store.update('chats', (c) => { c[ID] = { id: ID, title: 'Builder', state: 'working', lastMs: Date.now() }; });
  goalFromPrompt(store, me, `做到完：${goal}`);
  const use = (name, input = {}, at = Date.now() + 1000) => fs.appendFileSync(record, `${JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { content: [{ type: 'tool_use', name, input }] } })}\n`);
  const state = () => store.read('chats')[ID].goal;
  return {
    store, use, state,
    edit: (file = '/x/a.js', at) => use('Edit', { file_path: file }, at),
    bash: (command) => use('Bash', { command }),
    helper: (prompt = 'Goal: search. Say PASS or list what fails.') => use('Agent', { prompt }),
    look: () => workSince({ transcript_path: record }, state()),
    stop: (said = DONE) => goalOnStop(store, me, said, workSince({ transcript_path: record }, state()), NOON),
    told: () => goalNews().filter((x) => x.project === project).map((x) => x.words),
  };
}

test('what counts as trying it out', () => {
  for (const yes of ['npm test', 'cd /x && npm run typecheck', 'CI=1 pnpm vitest run', 'timeout 60 node a.mjs', 'npx tsc --noEmit | tail -5', 'git status; python3 -m pytest', 'curl -s localhost:3000', './run.sh', 'make', 'xcodebuild -scheme App build', 'bash -lc "npm test"', 'cat > a.txt <<EOF\nhello\nEOF\nnpm test', 'bun run e2e']) assert.equal(isCheck(yes), true, yes);
  for (const no of ['ls', 'ls test', 'cat build/out.txt', 'git commit -m "fix the build; npm test"', 'grep -rn test src | head', 'npm install vitest', 'rm -rf build', 'mkdir -p test/build', 'cat > run.sh <<\'EOF\'\nnpm test\nEOF', 'echo "run npm test"', 'grep -c "npm test" notes', 'node --version', 'sed -n 1,5p test/a.test.mjs', 'test -f a.js', 'if [ -d build ]; then ls test; fi', '', undefined]) assert.equal(isCheck(no), false, String(no));
});

test('read from the record: only what came after the last change counts', () => {
  const { edit, bash, helper, use, look } = room();
  assert.deepEqual(look(), { edited: false, tested: true, checked: false, helped: false });
  edit('/x/old.js', Date.now() - 86400e3);
  assert.equal(look().edited, false, 'changed before the goal began');
  bash('npm test');
  helper();
  edit();
  assert.deepEqual(look(), { edited: true, tested: false, checked: false, helped: false });
  bash('ls');
  assert.equal(look().tested, false);
  use('mcp__Claude_Browser__computer', { action: 'screenshot' });
  assert.equal(look().tested, true);
  use('Task', { prompt: 'find the css file' });
  assert.deepEqual(look(), { edited: true, tested: true, checked: false, helped: true });
  helper();
  edit('/x/README.md');
  assert.equal(look().checked, true, 'a note after it does not count as a change');
});

test('a change from before the goal is not held against it', () => {
  const { edit, stop, told } = room();
  edit('/x/old.js', Date.now() - 86400e3);
  assert.match(stop(), /Check that once now/, 'not: nothing has tested them');
  assert.equal(stop(), null);
  assert.deepEqual(told(), ['搜尋用得']);
});

test('the chat hears of the helper with the goal, so its first "done" can count', () => {
  const note = (cfg) => { const { store } = room(cfg); return goalFromPrompt(store, me, '做到完：加個搜尋'); };
  assert.match(note(), /before you say it is done: one fresh helper with the Agent tool[\s\S]*PASS[\s\S]*目標完成/);
  assert.doesNotMatch(note({ secondCheck: false }), /Agent tool/);
  assert.ok(note().length < 9000);
});

test('only a line that begins with the words ends it, and "nothing for you to decide" is not a wait', () => {
  const after = (said) => { const r = room(); r.stop(said); return [r.state()?.rest, r.state()?.checked]; };
  for (const said of ['目標完成：得', '**目標完成：** 得', '**目標完成**：得', '✅ 目標完成: 得', '- 目標完成：得', '做好晒。\n\n> 目標完成：得', '目標完成：得\n等你決定：冇', '目標完成：得\n等你決定：要唔要上線？']) assert.deepEqual(after(said), [undefined, true], said);
  for (const said of ['仲未到目標完成：差個測試', '我會喺尾寫「目標完成：」', '「目標完成：」呢行遲啲先寫', '等我做完再寫目標完成：', '等你決定：冇', '等你決定：無嘢。', '等你決定：冇，全部自己揀咗','**等你決定：** none', '唔會叫等你決定：自己揀咗']) assert.deepEqual(after(said), [undefined, false], said);
  for (const said of ['等你決定：用邊隻色？', '**等你決定：**\n用邊隻色？', '🙋 等你決定：無線定有線？'])assert.equal(after(said)[0], 'founder', said);
});

test('changed files: a helper has to try it, then it is done; one run is enough', () => {
  const { store, edit, bash, helper, stop, state, told } = room();
  edit();
  bash('npm test');
  const ask = stop();
  assert.match(ask, /somebody who did not make it[\s\S]*Agent tool \(model: sonnet\)[\s\S]*not edit[\s\S]*not your reasoning[\s\S]*PASS[\s\S]*word for word/);
  assert.equal(state().asks, 1);
  helper('Try the search and tell me what fails.');
  assert.equal(stop('目標完成：PASS，試過三樣都啱'), null);
  assert.equal(store.read('chats')[ID].goal, undefined);
  assert.deepEqual(told(), ['PASS，試過三樣都啱']);
});

test('a helper asked for a PASS before the chat said done is not asked for again', () => {
  const { edit, bash, helper, stop, told } = room();
  edit();
  bash('npm test');
  helper();
  assert.equal(stop(), null);
  assert.deepEqual(told(), ['搜尋用得']);
  // Any other helper is not a check until one was asked for.
  const other = room();
  other.edit();
  other.bash('npm test');
  other.helper('find the css file');
  assert.match(other.stop(), /Agent tool/);
});

test('a helper that ran before the last change does not count; after two refusals it ends, and says so', () => {
  const { edit, bash, helper, stop, told } = room();
  edit();
  bash('npm test');
  assert.ok(stop());
  helper();
  edit();
  bash('npm test');
  assert.match(stop(), /No helper has looked at it since your last change/);
  assert.equal(stop(), null, 'never trapped');
  assert.deepEqual(told(), ['搜尋用得\n（最後改動之後，未經第二個 chat 檢查）']);
});

test('not tested: sent back for both at once, and the founder reads what is missing', () => {
  const { store, edit, bash, stop } = room();
  store.update('messages', (all) => { all.push({ id: 1, from: 'founder', to: 'commander', open: true, text: 'x', words: 'x' }); });
  store.update('chats', (c) => { c[ID].goal.msgIds = [1]; });
  edit();
  bash('ls');
  assert.match(stop(), /nothing has tested them[\s\S]*When they pass: Start one fresh helper/);
  assert.match(stop(), /nothing has tested them/);
  assert.equal(stop(), null);
  assert.equal(store.read('messages')[0].reply, '做完咗：搜尋用得\n（最後改動之後，未見有測試，亦未經第二個 chat 檢查）');
});

test('done at the very last turn is told as done, with what is missing, not as "not finished"', () => {
  const { edit, bash, stop, told } = room({ goalTurns: 1 });
  edit();
  bash('npm test');
  assert.ok(stop('寫緊'));
  assert.equal(stop(), null);
  assert.match(told()[0], /未經第二個 chat 檢查/);
});

test('no files changed, or only notes: one look back at itself, no helper', () => {
  for (const file of [null, '/x/plan.md', '/x/notes.txt']) {
    const { edit, stop, told } = room();
    if (file) edit(file);
    const ask = stop();
    assert.match(ask, /Check that once now/);
    assert.doesNotMatch(ask, /Agent tool/);
    assert.equal(stop(), null);
    assert.deepEqual(told(), ['搜尋用得']);
  }
});

test('"secondCheck": false: it checks itself once, and still has to test', () => {
  const { edit, bash, stop, told } = room({ secondCheck: false });
  edit();
  for (let i = 0; i < 4; i += 1) {
    const ask = stop();
    assert.match(ask, /nothing has tested them/);
    assert.doesNotMatch(ask, /Agent tool/);
  }
  bash('npm test');
  assert.equal(stop(), null);
  assert.deepEqual(told(), ['搜尋用得']);
});

test('work on money, passwords or deleting gets the stronger helper; the founder\'s next words start the count again', () => {
  const { store, edit, bash, stop, state } = room({ goal: '整好個付款頁' });
  edit();
  bash('npm test');
  assert.match(stop(), /model: opus/);
  assert.equal(state().asks, 1);
  goalFromPrompt(store, me, '仲要有收據');
  assert.equal(state().asks, undefined);
  assert.ok(stop());
  const m = founderSays(store, '藍色', { to: ID, answer: true });
  takeMessages(store, me, [m.id]);
  assert.equal(state().asks, undefined);
});
