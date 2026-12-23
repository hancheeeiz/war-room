import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-telegram');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { requestApproval } = await import('../server/tools.mjs');
const { overview, decide } = await import('../server/hub.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');
const { founderYesReason } = await import('../server/guard.mjs');
// A chat that waits for the founder's answer, as overview() lists it.
const asking = (who, text) => ({ kind: 'chat', key: who, id: who, dir: '/p', who, text, suggested: '', atMs: Date.now(), count: 1 });
const freshState = () => fs.rmSync(path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json'), { force: true });

test('Telegram: asks arrive with buttons, only the founder is heard, money cannot be approved there', async (t) => {
  const dir = path.join(base, 'Shop');
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: 'Shop' });
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'projects.json'), JSON.stringify([{ dir, port: 4818 }]));
  const sent = [];
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const b = JSON.parse(body || '{}');
      sent.push({ method, ...b });
      const result = method === 'getUpdates' ? updates.splice(0) : {};
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));

  const push = requestApproval(store, { agent: 'Builder', action: 'git push: git push origin main', command: 'git push origin main' });
  const pay = requestApproval(store, { agent: 'Builder', action: 'money: stripe refunds create', command: 'stripe refunds create' });
  const said = [];
  const evening = new Date(2026, 0, 5, 21, 0).getTime(); // after the brief hours, whatever time the tests run
  const bot = telegramBot({ overview, decide, say: (room, text) => { said.push([room.name, text]); return 'ok'; }, clock: () => evening });
  await bot.once({ wait: 0 });
  const asks = sent.filter((s) => s.method === 'sendMessage');
  assert.equal(asks.length, 2);
  assert.ok(!asks.some((s) => s.text.includes('origin main')), 'the command itself never leaves');
  const buttons = (word) => asks.find((s) => s.text.includes(word)).reply_markup.inline_keyboard[0];
  assert.equal(buttons('GitHub').length, 2);
  assert.equal(buttons('掂到錢').length, 1, 'money has no approve button');

  const press = (from, data, id = 1) => ({ update_id: id, callback_query: { id: 'q', from: { id: from }, data, message: { message_id: 1, chat: { id: from }, text: 'x' } } });
  const yesPush = buttons('GitHub')[0].callback_data;
  const forgedPay = buttons('掂到錢')[0].callback_data.replace(/^n:/, 'y:');
  updates = [press(99, yesPush, 1), press(7, forgedPay, 2), { update_id: 3, message: { from: { id: 99 }, chat: { id: 99 }, text: 'hello' } }];
  await bot.once({ wait: 0 });
  const status = (id) => store.read('approvals').find((a) => a.id === id).status;
  assert.equal(status(push.id), 'pending', 'a stranger cannot approve');
  assert.equal(status(pay.id), 'pending', 'a forged yes on money is refused');
  assert.equal(said.length, 0, 'a stranger is not heard');

  updates = [press(7, yesPush, 4), { update_id: 5, message: { from: { id: 7 }, chat: { id: 7 }, text: '幫我睇下個掣' } }];
  await bot.once({ wait: 0 });
  assert.equal(status(push.id), 'approved');
  assert.deepEqual(said, [['Shop', '幫我睇下個掣']]);
  assert.equal(sent.filter((s) => s.method === 'sendMessage' && s.reply_markup).length, 2, 'each ask is sent once');
});

test('Telegram: no name to type, same-named folders are one project, and old asks clear with one button', async (t) => {
  const room = (dir, name, approvals = []) => ({ dir, name, approvals, project: { working: [] } });
  let rooms = [room('/copy', 'Forge', [{ id: 'a1' }]), room('/main', 'Forge', [{ id: 'a2' }])];
  const sent = [];
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      sent.push({ method, ...JSON.parse(body || '{}') });
      res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? updates.splice(0) : {} }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  const said = [];
  const decided = [];
  const bot = telegramBot({ overview: () => [...rooms], decide: (d) => decided.push([d.dir, d.id, d.yes]), say: (r, text) => { said.push([r.dir, text]); return 'ok'; }, main: () => ['/main'] });
  const msg = (id, text) => ({ update_id: id, message: { from: { id: 7 }, chat: { id: 7 }, text } });
  updates = [msg(10, 'fix the button'), msg(11, 'remove the old a waiting things')];
  await bot.once({ wait: 0 });
  assert.deepEqual(said, [['/main', 'fix the button']]);
  assert.deepEqual(decided, [], 'asking to clear does not clear by itself');
  const press = (id, data) => ({ update_id: id, callback_query: { id: 'q', from: { id: 7 }, data, message: { message_id: 1, chat: { id: 7 }, text: 'x' } } });
  const button = () => sent.filter((s) => s.reply_markup?.inline_keyboard).at(-1).reply_markup.inline_keyboard[0][0];
  const old = button();
  assert.match(old.text, /清走 2 個/);
  // One more came in after the button was drawn: nothing is turned down that they were not told of.
  rooms[1].approvals.push({ id: 'a3' });
  updates = [press(12, old.callback_data), press(12, 'clear:all')];
  await bot.once({ wait: 0 });
  assert.deepEqual(decided, []);
  assert.match(button().text, /清走 3 個/);
  rooms[1].approvals.pop();
  updates = [press(12, old.callback_data)];
  await bot.once({ wait: 0 });
  assert.deepEqual(decided.sort(), [['/copy', 'a1', false], ['/main', 'a2', false]]);

  rooms = [room('/main', 'Forge'), room('/shop', 'Shop')];
  said.length = 0;
  updates = [msg(13, 'shop add a page'), msg(14, 'and a photo')];
  await bot.once({ wait: 0 });
  assert.deepEqual(said, [['/shop', 'shop add a page'], ['/shop', 'and a photo']]);

  // An order about something old is an order, not this.
  const orders = ['清走首頁啲舊相', '幫我清理舊資料庫嘅測試客人', 'delete the old logo from the homepage', 'remove the waiting room page', '清走啲舊嘢', '唔該清走首頁啲舊相啦', 'please clear everything', '清走等候名單', '清走未批嘅訂單'];
  said.length = 0;
  updates = orders.map((x, i) => msg(20 + i, x));
  await bot.once({ wait: 0 });
  assert.deepEqual(said.map(([, x]) => x), orders);
  said.length = 0;
  sent.length = 0;
  const clears = ['清', '清舊', '清空', '/clear', 'clear', '清走請求', '清走等緊嘅', '清走啲舊請求', '清晒等緊我批嘅嘢', 'clear all pending approvals', '清走啲請求啦', '清走未批嘅請求', '清走等批嘅請求', '清走等我批', '唔該清走晒啲等我批嘅嘢', 'please clear pending requests', 'clear everything waiting', 'Clear what is waiting'];
  updates = clears.map((x, i) => msg(40 + i, x));
  await bot.once({ wait: 0 });
  assert.deepEqual(said, []);
  assert.equal(sent.filter((s) => s.text === '冇嘢等緊。').length, clears.length);
});

test('Telegram: a rule is saved only after the button, and the founder can ask for today', async (t) => {
  const sent = [];
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      sent.push({ method, ...JSON.parse(body || '{}') });
      res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? updates.splice(0) : {} }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  const saved = [];
  const room = { dir: '/main', name: 'Forge', approvals: [], project: { working: [] } };
  const bot = telegramBot({ overview: () => [room], decide: () => {}, say: () => 'ok', addRule: (rule) => { saved.push(rule); return '✅'; } });
  updates = [{ update_id: 20, message: { from: { id: 7 }, chat: { id: 7 }, text: '規矩：用中文答我' } }, { update_id: 21, message: { from: { id: 7 }, chat: { id: 7 }, text: '今日' } }];
  await bot.once({ wait: 0 });
  assert.deepEqual(saved, []);
  const button = sent.find((s) => s.reply_markup).reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(sent.some((s) => /冇嘢等你/.test(s.text || '')));
  updates = [{ update_id: 22, callback_query: { id: 'q', from: { id: 7 }, data: button, message: { message_id: 1, chat: { id: 7 }, text: 'x' } } }];
  await bot.once({ wait: 0 });
  assert.deepEqual(saved, [{ text: '用中文答我', scope: 'one', project: 'Forge' }]);
});

test('Talk: words reach the commander, and its reply comes back once, to the thread and to Telegram', async (t) => {
  const { say, thread, startHub } = await import('../server/hub.mjs');
  const dir = path.join(base, 'Shop');
  const store = new Store(path.join(dir, '.warroom'));
  const cfg = path.join(dir, '.warroom', 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), autoCommander: false }));
  assert.match(say('加個登入掣'), /收到/);
  const msg = store.read('messages').filter((m) => m.from === 'founder').pop();
  assert.equal(msg.to, 'commander');
  const sent = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { sent.push({ method: req.url.split('/').pop(), ...JSON.parse(body || '{}') }); res.end(JSON.stringify({ ok: true, result: req.url.endsWith('getUpdates') ? [] : {} })); });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  const bot = telegramBot({ overview: () => [], decide: () => {}, say: () => '', news: thread });
  await bot.once({ wait: 0 });
  store.update('messages', (all) => { Object.assign(all.find((m) => m.id === msg.id), { open: false, reply: '加咗喇' }); });
  await bot.once({ wait: 0 });
  await bot.once({ wait: 0 });
  assert.equal(thread().filter((e) => e.kind === 'reply').length, 1);
  assert.equal(sent.filter((s) => s.method === 'sendMessage' && /加咗喇/.test(s.text)).length, 1);
  // The thread went back to an older copy of itself: old replies stay quiet, new ones still arrive.
  const { addToThread } = await import('../server/talk.mjs');
  const stateFile = path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), told: 999 }));
  await bot.once({ wait: 0 });
  addToThread({ from: 'it', kind: 'reply', project: 'Shop', text: '執好咗喇' });
  await bot.once({ wait: 0 });
  assert.deepEqual(sent.filter((s) => /加咗喇|執好咗喇/.test(s.text || '')).map((s) => s.text), ['【Shop】加咗喇', '【Shop】執好咗喇']);

  const server = await startHub({ port: 0, token: 'k', host: '127.0.0.1' });
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/say`;
  const post = (query, headers, body) => fetch(url + query, { method: 'POST', headers, body });
  const json = { 'content-type': 'application/json' };
  assert.equal((await post('?t=wrong', json, '{"text":"x"}')).status, 403);
  assert.equal((await post('?t=k', { ...json, origin: 'http://evil.example' }, '{"text":"x"}')).status, 403);
  assert.equal((await post('?t=k', json, '{"text":"  "}')).status, 400);
  assert.equal((await post('?t=k', json, '{"text":"再加一頁"}')).status, 200);
});

test('Secretary: answers at once, hands work over in the founder\'s own words only, and says when a delete is unseen', async () => {
  const { say, thread } = await import('../server/hub.mjs');
  const { useRunner } = await import('../server/secretary.mjs');
  const { askMessage } = await import('../server/telegram.mjs');
  const store = new Store(path.join(base, 'Shop', '.warroom'));
  const fromFounder = () => store.read('messages').filter((m) => m.from === 'founder');
  const settle = () => new Promise((r) => setTimeout(r, 50));
  const before = fromFounder().length;
  useRunner(async (prompt) => { assert.match(prompt, /Shop/); assert.ok(!prompt.includes('git push origin main'), 'no commands go to the model'); return '{"reply":"冇人做緊。","parts":[]}'; });
  assert.equal(say('邊個做緊嘢？'), '');
  await settle();
  assert.equal(thread().pop().text, '冇人做緊。');
  assert.equal(fromFounder().length, before, 'a question is not handed over');
  useRunner(async () => 'here: {"reply":"明白。","parts":[{"kind":"do","project":"Shop","words":"加個搜尋"}]}');
  say('加個搜尋');
  await settle();
  assert.equal(fromFounder().length, before + 1);
  assert.match(fromFounder().pop().text, /^Founder: 加個搜尋/);
  useRunner(async () => { throw new Error('model down'); });
  say('修個掣');
  await settle();
  assert.match(thread().pop().text, /秘書答唔到/);
  assert.equal(fromFounder().length, before + 2, 'nothing is lost when the model fails');
  useRunner(null);
  const text = askMessage({ name: 'Shop' }, { who: 'x', kind: 'approve' }, 'deleting data', 'k').text;
  assert.match(text, /睇唔到刪乜/);
});

test('Secretary: with an API key it asks the Claude API, and chats cannot read or change the key', async (t) => {
  const { runApi, keyFile, ask } = await import('../server/secretary.mjs');
  const seen = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ url: req.url, key: req.headers['x-api-key'], body: JSON.parse(body) });
      res.writeHead(req.headers['x-api-key'] === 'good' ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.headers['x-api-key'] === 'good' ? { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"reply":"好"}' }] } : { error: { message: 'bad key' } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => { fake.close(); fs.rmSync(keyFile(), { force: true }); });
  process.env.WAR_ROOM_API_BASE = `http://127.0.0.1:${fake.address().port}`;
  await assert.rejects(runApi('hi', 'nope'), /bad key/);
  fs.writeFileSync(keyFile(), 'good\n');
  assert.deepEqual(await ask({ projects: [], history: [], words: 'hi' }), { reply: '好', parts: [], move: [], look: [], about: '' });
  assert.equal(seen.at(-1).url, '/v1/messages');
  assert.match(founderYesReason({ tool_name: 'Read', tool_input: { file_path: '/Users/me/.config/war-room/secretary-key' } }), /secret file/);
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'cat ~/.config/war-room/secretary-key' } }), /secret file/);
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'node bin/war-room.mjs secretary --off' } }), /approving, answering/);
});

test('Telegram: tells you when a chat has stopped or asks, quietly at night, and briefs once a day', async (t) => {
  const sent = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { sent.push({ method: req.url.split('/').pop(), ...JSON.parse(body || '{}') }); res.end(JSON.stringify({ ok: true, result: req.url.endsWith('getUpdates') ? [] : {} })); });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  freshState();
  let at = new Date(2026, 11, 22, 7, 0).getTime();
  let working = [{ id: 'c1', title: 'Builder', doing: 'Editing page.js', agoMs: 0 }];
  let asks = [];
  const overviewNow = () => [{ dir: '/p', name: 'Forge', approvals: [], waiting: asks, project: { working, groups: { late: [] } } }];
  const bot = telegramBot({ overview: overviewNow, decide: () => {}, say: () => '', advise: async () => '先做登入頁。', clock: () => at });
  const texts = () => sent.filter((s) => s.method === 'sendMessage').map((s) => s.text);
  await bot.once({ wait: 0 });
  assert.deepEqual(texts(), [], 'the first look only notes what is there');
  at += 200e3; await bot.once({ wait: 0 });
  working = []; at += 30e3; await bot.once({ wait: 0 });
  at += 30e3; await bot.once({ wait: 0 });
  assert.ok(!texts().some((x) => /Builder/.test(x)), 'at night a chat that stopped waits for the morning');
  asks = [asking('Guardian', 'Approve the test')];
  await bot.once({ wait: 0 });
  await bot.once({ wait: 0 });
  assert.equal(texts().filter((x) => /Guardian 問/.test(x)).length, 1, 'told once');
  assert.equal(sent.find((s) => /Guardian/.test(s.text || '')).disable_notification, true, 'silent before 8:00');
  assert.ok(!texts().some((x) => /早晨/.test(x)), 'no brief before the brief hour');
  at = new Date(2026, 11, 22, 9, 0).getTime(); await bot.once({ wait: 0 });
  await bot.once({ wait: 0 });
  assert.equal(texts().filter((x) => /早晨/.test(x)).length, 1, 'one brief a day');
  assert.equal(texts().filter((x) => /你瞓咗之後/.test(x) && /Builder 停咗/.test(x) && /Editing page\.js/.test(x)).length, 1, 'told in the morning, once');
  assert.ok(texts().some((x) => /先做登入頁/.test(x)));
});

test('a chat the founder sits in waits for the phone and carries on by itself', async () => {
  const { spawn } = await import('node:child_process');
  const { resolveApproval } = await import('../server/tools.mjs');
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = path.join(base, 'Holder');
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: 'Holder' });
  fs.writeFileSync(path.join(dir, '.warroom', 'config.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(dir, '.warroom', 'config.json'), 'utf8')), remoteApprovals: true, approveIn: 'page', approveWaitSeconds: 20 }));
  const run = (command) => new Promise((resolve) => {
    const env = { ...process.env, WAR_ROOM_DIR: dir };
    delete env.WAR_ROOM_NO_HOLD;
    delete env.WAR_ROOM_AGENT;
    const child = spawn(process.execPath, [path.join(root, 'bin/guard.mjs')], { cwd: dir, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => resolve(JSON.parse(out).hookSpecificOutput));
    child.stdin.end(JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }));
  });
  const answer = async (yes) => {
    for (let i = 0; i < 40; i += 1) {
      const ap = store.read('approvals').find((x) => x.status === 'pending');
      if (ap) return resolveApproval(store, { id: ap.id, yes });
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  const [yes] = await Promise.all([run('git push origin release/hold-a'), answer(true)]);
  assert.equal(yes.permissionDecision, 'allow');
  assert.match(yes.permissionDecisionReason, /founder approved/);
  const [no] = await Promise.all([run('git push origin release/hold-b'), answer(false)]);
  assert.equal(no.permissionDecision, 'deny');
  assert.match(no.permissionDecisionReason, /said no/);
});

test('Telegram modes: away tells you at once with details; at the laptop only what has waited 15 minutes', async (t) => {
  const sent = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { sent.push({ method: req.url.split('/').pop(), ...JSON.parse(body || '{}') }); res.end(JSON.stringify({ ok: true, result: req.url.endsWith('getUpdates') ? updates.splice(0) : {} })); });
  });
  let updates = [];
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: false }));
  freshState();
  let at = new Date(2026, 11, 23, 12, 0).getTime();
  let asks = [];
  const bot = telegramBot({ overview: () => [{ dir: '/p', name: 'Forge', approvals: [], waiting: asks, project: { working: [], groups: { late: [] } } }], decide: () => {}, say: () => '', clock: () => at });
  const texts = () => sent.filter((s) => s.method === 'sendMessage').map((s) => s.text);
  const tell = async (text, id) => { updates = [{ update_id: id, message: { from: { id: 7 }, chat: { id: 7 }, text } }]; await bot.once({ wait: 0 }); };
  await tell('喺電腦前', 40);
  assert.ok(texts().some((x) => /15 分鐘/.test(x)));
  await bot.once({ wait: 0 });
  asks = [asking('Reviewer', 'Check the layout')];
  await bot.once({ wait: 0 });
  at += 5 * 60e3; await bot.once({ wait: 0 });
  assert.ok(!texts().some((x) => /Reviewer/.test(x)), 'nothing after 5 minutes at the laptop');
  at += 11 * 60e3; await bot.once({ wait: 0 });
  const late = texts().find((x) => /Reviewer/.test(x));
  assert.match(late, /已等 16 分鐘/);
  assert.match(late, /問（已等 16 分鐘）：\nCheck the layout$/);

  asks = [asking('Builder', 'Pick a colour')];
  await bot.once({ wait: 0 });
  asks = [];
  at += 20 * 60e3; await bot.once({ wait: 0 });
  assert.ok(!texts().some((x) => /Builder/.test(x)), 'answered before 15 minutes: never sent');

  await tell('出門', 41);
  asks = [asking('Shipper', 'Which branch?')];
  await bot.once({ wait: 0 });
  assert.match(texts().find((x) => /Shipper/.test(x)), /Shipper 問：\nWhich branch\?/, 'away: at once');
});

test('night: chats keep going, only what needs the founder is sent and silently, and the morning gets the rest at once', async (t) => {
  const { addGoalNews, isNight, setNight } = await import('../server/night.mjs');
  const { goalOnStop } = await import('../server/carryon.mjs');
  const sent = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { sent.push({ method: req.url.split('/').pop(), ...JSON.parse(body || '{}') }); res.end(JSON.stringify({ ok: true, result: req.url.endsWith('getUpdates') ? [] : {} })); });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  freshState();
  const on = (h, m = 0) => new Date(2026, 11, 26, h, m).getTime();
  assert.ok(isNight(on(1)) && !isNight(on(8)) && !isNight(on(23)));
  let at = on(1);
  const bot = telegramBot({ overview: () => [{ dir: '/p', name: 'Forge', approvals: [], asks: [], project: { working: [], groups: { late: [] } } }], decide: () => {}, say: () => '', idle: () => Infinity, clock: () => at });
  const msgs = () => sent.filter((s) => s.method === 'sendMessage');
  await bot.once({ wait: 0 });

  // Through the real stop rule, so the words the founder sees are the chat's own.
  fs.mkdirSync(path.join(base, 'Night'), { recursive: true });
  const store = new Store(path.join(base, 'Night', '.warroom'));
  store.init({ project: 'Forge' });
  const chat = (id, title, goal) => { store.update('chats', (c) => { c[id] = { id, title, goal: { text: goal, n: 25, checked: true } }; }); return { id, title }; };
  const builder = chat('n1', 'NightBuilder', '加搜尋');
  assert.match(goalOnStop(store, builder, '做緊', false, at), /asleep.*26 of 60/s, 'past 20 at night it goes on');
  store.update('chats', (c) => { c.n1.goal.checked = true; });
  assert.equal(goalOnStop(store, builder, '目標完成：搜尋用得，12 個測試過', false, at), null);
  assert.equal(goalOnStop(store, chat('n2', 'NightAsker', '出新版'), '等你決定：幾時出街？', false, at), null);
  assert.equal(goalOnStop(store, chat('n3', 'NightKey', 'z'), '目標完成：token: abc123', false, at), null);
  await bot.once({ wait: 0 });
  assert.equal(msgs().length, 1, 'at night only the one that needs the founder');
  assert.match(msgs()[0].text, /NightAsker 要你決定.*幾時出街/s);
  assert.equal(msgs()[0].disable_notification, true);
  at = on(2); await bot.once({ wait: 0 });
  assert.equal(msgs().length, 1);

  at = on(8, 1);
  await bot.once({ wait: 0 }); await bot.once({ wait: 0 });
  const morning = msgs().filter((m) => /你瞓咗之後/.test(m.text));
  assert.equal(morning.length, 1);
  assert.match(morning[0].text, /NightBuilder 做完咗.*加搜尋.*12 個測試過/s);
  assert.match(morning[0].text, /NightAsker/);
  assert.ok(!sent.some((m) => /abc123/.test(m.text || '')), 'what looks like a key stays here');
  assert.ok(!morning[0].disable_notification, 'the morning one makes a sound');

  at = on(9);
  addGoalNews({ kind: 'done', chat: 'd1', title: 'DayDone', project: 'Forge', goal: 'y', words: 'ok', at });
  assert.equal(goalOnStop(store, chat('n4', 'DayTimer', 'x'), '做緊', false, at), null, 'by day it stops at 20');
  await bot.once({ wait: 0 });
  assert.ok(msgs().some((m) => /DayDone 做完咗/.test(m.text)), 'by day it is told at once');
  assert.ok(msgs().some((m) => /DayTimer 做咗好多轉/.test(m.text)));
  setNight('23-7');
  assert.ok(isNight(on(23, 30)) && !isNight(on(7, 30)));
  setNight('off');
  assert.ok(!isNight(on(3)));
  setNight('0-8');
  assert.throws(() => setNight('late'));
});

test('a chat cannot set Telegram up or read its token', () => {
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'node ~/.claude/plugins/cache/war-room/war-room/0.25.0/bin/war-room.mjs telegram --off' } }), /approving, answering/);
  assert.match(founderYesReason({ tool_name: 'Read', tool_input: { file_path: '/Users/me/.config/war-room/telegram.json' } }), /secret file/);
});
