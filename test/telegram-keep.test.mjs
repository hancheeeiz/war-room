import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.join(here, '.scratch-telegram-keep');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store, now } = await import('../server/store.mjs');
const { overview, thread } = await import('../server/hub.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');
const { addGoalNews, goalNews, tell } = await import('../server/night.mjs');
const { publicWords } = await import('../server/carryon.mjs');
const { projectView } = await import('../server/projectview.mjs');

const on = (h, m = 0) => new Date(2026, 11, 22, h, m).getTime();
const asking = (who, text) => ({ kind: 'chat', key: who, id: who, dir: '/p', who, text, suggested: '', atMs: Date.now(), count: 1 });
const stateFile = path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json');

// A pretend Telegram whose connection can break: fail(text) says how a message goes wrong ('' when it does not).
async function phone(t, { deps = {}, from = on(12), ...cfg } = {}) {
  const p = { at: from, working: [], asks: [], next: null, said: {}, fail: () => '', got: [], tried: 0, updates: [] };
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const b = JSON.parse(body || '{}');
      if (method === 'sendMessage') {
        p.tried += 1;
        const how = p.fail(b.text);
        if (how === 'broken') return req.socket.destroy();
        if (how) return res.end(JSON.stringify({ ok: false, error_code: Number(how), description: 'no' }));
        p.got.push(b);
      }
      return res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? p.updates.splice(0) : {} }));
    });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: false, ...cfg }));
  fs.rmSync(stateFile, { force: true });
  const rooms = () => [{ dir: '/p', name: 'Forge', approvals: [], waiting: p.asks, project: { working: p.working, groups: { late: [] }, next: p.next, said: p.said } }];
  const bot = telegramBot({ overview: rooms, decide: () => {}, say: () => '', idle: () => Infinity, clock: () => p.at, ...deps });
  p.round = () => bot.once({ wait: 0 });
  p.texts = () => p.got.map((m) => m.text);
  await p.round(); // the first look only notes what is there
  return p;
}
const breakOnce = (p, word) => { let done = false; p.fail = (text) => { if (done || !text.includes(word)) return ''; done = true; return 'broken'; }; };

test('a question whose message broke off arrives once, on the next round', async (t) => {
  const p = await phone(t);
  breakOnce(p, 'Guardian');
  p.asks = [asking('Guardian', 'Which colour?')];
  await p.round();
  assert.equal(p.got.length, 0);
  await p.round();
  await p.round();
  assert.equal(p.texts().filter((x) => /Guardian 問/.test(x)).length, 1);
});

test('the morning brief and the night list survive a broken connection, and stand in the thread once', async (t) => {
  let calls = 0;
  const p = await phone(t, { briefHour: 8, from: on(6), deps: { advise: async () => { calls += 1; return '先做登入頁。'; } } });
  thread();
  p.at = on(7);
  addGoalNews({ kind: 'done', chat: 'x', title: 'NightJob', project: 'Forge', goal: '搜尋', words: '12 個測試過', at: p.at });
  await p.round();
  assert.equal(p.texts().filter((x) => /NightJob/.test(x)).length, 0, 'at night it waits');
  p.at = on(8, 5);
  p.fail = () => 'broken';
  await p.round();
  await p.round();
  p.fail = () => '';
  await p.round();
  await p.round();
  assert.equal(p.texts().filter((x) => /你瞓咗之後[\s\S]*NightJob 做完咗/.test(x)).length, 1);
  assert.equal(p.texts().filter((x) => /早晨[\s\S]*先做登入頁/.test(x)).length, 1);
  assert.equal(calls, 1, 'one paid call, however often it is sent again');
  thread();
  const news = thread().filter((e) => e.kind === 'news').map((e) => e.text);
  assert.equal(news.filter((x) => /NightJob 做完咗/.test(x)).length, 1);
  assert.ok(news.some((x) => /早晨/.test(x)));
});

test('that a chat stopped makes no sound, a question does, and what no longer fits is counted', async (t) => {
  const p = await phone(t, { briefHour: 8, deps: { advise: async () => '' } });
  p.working = [{ id: 'c1', title: 'Quiet', doing: 'x' }];
  await p.round();
  p.at += 5 * 60e3;
  await p.round();
  p.working = [];
  p.asks = [asking('Loud', 'Which colour?')];
  p.at += 60e3;
  await p.round();
  const silent = (word) => p.got.find((m) => m.text.includes(word)).disable_notification;
  assert.deepEqual([silent('Quiet 停咗'), silent('Loud 問')], [true, false]);
  // More than the lists hold, by day (after six in the hour) and at night.
  for (let i = 1; i <= 50; i += 1) tell(`日頭 ${i}`, { project: 'Forge', at: p.at });
  await p.round();
  p.at = on(24, 30);
  for (let i = 1; i <= 43; i += 1) tell(`夜晚 ${i}`, { project: 'Forge', at: p.at });
  await p.round();
  p.at = on(32, 5);
  p.got.length = 0;
  await p.round();
  const [all] = [p.texts().join('\n')];
  assert.match(all, /你瞓咗之後：\n\n（仲有 3 樣更早嘅，冇留低。）\n\n夜晚 4\n/);
  assert.match(all, /未講嘅：\n\n（仲有 5 樣更早嘅，冇留低。）\n\n日頭 11\n/);
  p.at = on(56, 5);
  p.got.length = 0;
  await p.round();
  assert.ok(!/更早嘅/.test(p.texts().join('\n')));
});

test('a message Telegram refuses does not hold back the ones behind it, and a long one comes in parts', async (t) => {
  const p = await phone(t);
  p.fail = (text) => (text.includes('BAD') ? '400' : '');
  tell('BAD', { project: 'Forge' });
  tell(`${'一二三四五六七八九十\n'.repeat(600)}尾`, { project: 'Forge', needs: true });
  for (let i = 0; i < 5; i += 1) await p.round();
  assert.equal(p.texts().at(-1)?.endsWith('尾'), true, 'to its last word');
  assert.ok(p.got.length > 1 && p.got.every((m) => m.text.length <= 4000));
  const tried = p.tried;
  await p.round();
  assert.equal(p.tried, tried, 'and the bad one is given up');
  p.fail = () => '429';
  tell('later', { needs: true });
  for (let i = 0; i < 8; i += 1) await p.round();
  p.fail = () => '';
  await p.round();
  assert.equal(p.texts().at(-1), 'later', 'a limit is waited out');
});

test('words that could not be handled are said to be so; words that were handled are not asked for again', async (t) => {
  let broken = true;
  const heard = [];
  const p = await phone(t, { deps: { say: (r, text) => { if (broken) throw new Error('disk full'); heard.push(text); return '收到'; } } });
  const write = (id, text, from = 7) => { p.updates = [{ update_id: id, message: { from: { id: from }, chat: { id: from }, text } }]; };
  write(1, '加個掣');
  await p.round();
  assert.deepEqual(p.texts(), ['⚠️ 呢句未處理到，請再講一次。']);
  broken = false;
  breakOnce(p, '收到');
  write(2, '加個掣');
  await p.round();
  await p.round();
  assert.deepEqual(heard, ['加個掣']);
  assert.deepEqual(p.texts().slice(1), ['收到'], 'only the answer had to be sent again');
});

test('a chat that stopped is told with its own last words and the next step of the plan', async (t) => {
  const p = await phone(t);
  const work = async () => { p.working = [{ id: 'c1', title: 'Builder', doing: 'Editing page.js' }]; await p.round(); p.at += 200e3; await p.round(); p.working = []; p.at += 30e3; await p.round(); };
  p.said = { c1: '登入頁整好，12 個測試過。' };
  p.next = '整付款頁';
  await work();
  assert.equal(p.texts().at(-1), '✅ 【Forge】Builder 停咗\n佢話：登入頁整好，12 個測試過。\n項目下一步：整付款頁');
  p.said = {};
  p.next = null;
  await work();
  assert.equal(p.texts().at(-1), '✅ 【Forge】Builder 停咗\n最後做咗：Editing page.js');
});

test('after the Mac slept, a chat that was at work is not said to have stopped before it had time to go on', async (t) => {
  const p = await phone(t);
  const go = async (ms, working = []) => { p.working = working; p.at += ms; await p.round(); };
  const builder = [{ id: 'c1', title: 'Builder', doing: 'Editing page.js' }];
  await go(0, builder);
  await go(200e3, builder);
  await go(3 * 3600e3);
  await go(60e3);
  await go(60e3, builder); // it went on
  assert.ok(!p.texts().some((x) => x.includes('停咗')));
  await go(30e3);
  assert.equal(p.texts().filter((x) => x.includes('Builder 停咗')).length, 1, 'then it stopped as any other');
  // One that does not come back is said, ten minutes later.
  await go(0, builder);
  await go(200e3, builder);
  await go(3 * 3600e3);
  await go(9 * 60e3);
  assert.equal(p.texts().filter((x) => x.includes('Builder 停咗')).length, 1);
  await go(2 * 60e3);
  assert.equal(p.texts().filter((x) => x.includes('Builder 停咗')).length, 2);
});

test('what needs the founder is never held back by the hourly limit; the rest is', async (t) => {
  const p = await phone(t);
  for (let i = 1; i <= 8; i += 1) tell(`line ${i}`, { project: 'Forge' });
  await p.round();
  assert.equal(p.got.length, 6);
  p.asks = [asking('Asker', 'Which one?')];
  tell('要你充值', { needs: true });
  await p.round();
  assert.deepEqual(p.texts().slice(6).sort(), ['要你充值', '🙋 【Forge】Asker 問：\nWhich one?'].sort());
  p.at = on(2) + 86400e3;
  tell('夜晚小事');
  tell('夜晚急事', { needs: true });
  await p.round();
  assert.equal(p.texts().at(-1), '夜晚急事');
  assert.equal(p.got.at(-1).disable_notification, true, 'without a sound');
  p.at = on(8, 1) + 86400e3;
  await p.round();
  assert.match(p.texts().at(-2), /你瞓咗之後[\s\S]*夜晚小事/);
  assert.match(p.texts().at(-1), /未講嘅[\s\S]*line 7[\s\S]*line 8/, 'nothing is lost');
});

test('the same thing is told once in 14 days, and never with a password in it', () => {
  const count = () => goalNews().filter((x) => x.key === 'k1').length;
  assert.equal(tell('一', { key: 'k1' }), true);
  assert.equal(tell('一', { key: 'k1' }), false);
  for (let i = 0; i < 120; i += 1) tell(`x${i}`);
  assert.equal(tell('一', { key: 'k1' }), false, 'also after many others');
  assert.equal(count(), 1);
  tell('password: hunter2222', { project: 'Forge' });
  assert.ok(!goalNews().at(-1).text.includes('hunter'));
  assert.match(goalNews().at(-1).text, /【Forge】/);
});

test('publicWords: the end of what was said, without lines that hold a key', () => {
  assert.equal(publicWords('做完。\nPassword: hunter2222\n測試過'), '做完。\n測試過');
  assert.equal(publicWords('用呢個：\nAPI key:\nabcd-very-plain\n搞掂'), '用呢個：\nAPI key:\n搞掂');
  assert.equal(publicWords('a\n-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----\nb'), 'a\nb');
  assert.equal(publicWords('token is sk-abcdefghijklmnop1234'), '');
  const long = publicWords(`${'頭'.repeat(400)}尾`);
  assert.equal(long.length, 300);
  assert.ok(long.startsWith('…') && long.endsWith('尾'));
  assert.equal(publicWords(undefined), '');
});

test('from the Stop hook to the overview: the last words, no key, and gone when it works again', () => {
  const dir = path.join(base, 'Hook');
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: 'Hook' });
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'projects.json'), JSON.stringify([{ dir, port: 4818 }]));
  const session_id = '11111111-1111-4111-8111-111111111111';
  const hook = (event, extra) => spawnSync(process.execPath, [path.join(here, '../bin/war-room.mjs'), 'hook-chat', event], { cwd: dir, env: { ...process.env, WAR_ROOM_DIR: dir }, input: JSON.stringify({ session_id, cwd: dir, ...extra }), encoding: 'utf8' });
  const said = () => overview().find((r) => r.name === 'Hook').project.said;
  hook('prompt', { prompt: '幫我整登入頁' });
  assert.equal(hook('stop', { last_assistant_message: '登入頁整好。\ntoken: sk-abcdefghijklmnop1234\n12 個測試過。', said: 'planted' }).status, 0);
  assert.deepEqual(said(), { [session_id]: '登入頁整好。\n12 個測試過。' });
  store.update('chats', (c) => { c[session_id].lastMs -= 3 * 3600e3; });
  assert.deepEqual(said(), {}, 'old words are not news');
  hook('prompt', { prompt: '再嚟' });
  assert.equal(store.read('chats')[session_id].said, undefined);
});

test('the next step: today\'s list first, then the first open check', () => {
  const store = new Store(path.join(base, 'Next', '.warroom'));
  store.init({ project: 'Next' });
  assert.equal(projectView(store, { chats: [] }).next, null);
  const checks = [{ id: 'c1', text: '第一樣', verified: true }, { id: 'c2', text: '第二樣' }];
  store.update('goals', (g) => { g.push({ id: 'g1', title: 'G', status: 'active', milestones: [{ id: 'm1', title: 'M', checks }] }); });
  assert.equal(projectView(store, { chats: [] }).next, '第二樣');
  store.update('goals', (g) => { g[0].daily = { [now().slice(0, 10)]: [{ text: '第一樣', checkId: 'c1' }, { text: '打俾客人', done: true }, { text: '寫封信' }] }; });
  assert.equal(projectView(store, { chats: [] }).next, '寫封信');
});
