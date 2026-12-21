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
  const bot = telegramBot({ overview, decide, say: (room, text) => { said.push([room.name, text]); return 'ok'; } });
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
  updates = [{ update_id: 12, callback_query: { id: 'q', from: { id: 7 }, data: 'clear:all', message: { message_id: 1, chat: { id: 7 }, text: 'x' } } }];
  await bot.once({ wait: 0 });
  assert.deepEqual(decided.sort(), [['/copy', 'a1', false], ['/main', 'a2', false]]);

  rooms = [room('/main', 'Forge'), room('/shop', 'Shop')];
  said.length = 0;
  updates = [msg(13, 'shop add a page'), msg(14, 'and a photo')];
  await bot.once({ wait: 0 });
  assert.deepEqual(said, [['/shop', 'add a page'], ['/shop', 'and a photo']]);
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
  const bot = telegramBot({ overview: () => [room], decide: () => {}, say: () => 'ok', addRule: (dirs, text) => saved.push([dirs, text]) });
  updates = [{ update_id: 20, message: { from: { id: 7 }, chat: { id: 7 }, text: '規矩：用中文答我' } }, { update_id: 21, message: { from: { id: 7 }, chat: { id: 7 }, text: '今日' } }];
  await bot.once({ wait: 0 });
  assert.deepEqual(saved, []);
  const button = sent.find((s) => s.reply_markup).reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(sent.some((s) => /冇嘢等你/.test(s.text || '')));
  updates = [{ update_id: 22, callback_query: { id: 'q', from: { id: 7 }, data: button, message: { message_id: 1, chat: { id: 7 }, text: 'x' } } }];
  await bot.once({ wait: 0 });
  assert.deepEqual(saved, [[['/main'], '用中文答我']]);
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
  useRunner(async (prompt) => { assert.match(prompt, /Shop/); assert.ok(!prompt.includes('git push origin main'), 'no commands go to the model'); return '{"reply":"冇人做緊。","forward":false}'; });
  assert.equal(say('邊個做緊嘢？'), '');
  await settle();
  assert.equal(thread().pop().text, '冇人做緊。');
  assert.equal(fromFounder().length, before, 'a question is not handed over');
  useRunner(async () => 'here: {"reply":"我交俾大佬。","forward":true}');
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
      res.end(JSON.stringify(req.headers['x-api-key'] === 'good' ? { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"reply":"好","forward":false}' }] } : { error: { message: 'bad key' } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => { fake.close(); fs.rmSync(keyFile(), { force: true }); });
  process.env.WAR_ROOM_API_BASE = `http://127.0.0.1:${fake.address().port}`;
  await assert.rejects(runApi('hi', 'nope'), /bad key/);
  fs.writeFileSync(keyFile(), 'good\n');
  assert.deepEqual(await ask({ projects: [], history: [], words: 'hi' }), { reply: '好', forward: false });
  assert.equal(seen.at(-1).url, '/v1/messages');
  assert.match(founderYesReason({ tool_name: 'Read', tool_input: { file_path: '/Users/me/.config/war-room/secretary-key' } }), /secret file/);
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'cat ~/.config/war-room/secretary-key' } }), /secret file/);
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'node bin/war-room.mjs secretary --off' } }), /approving, answering/);
});

test('a chat cannot set Telegram up or read its token', () => {
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'node ~/.claude/plugins/cache/war-room/war-room/0.25.0/bin/war-room.mjs telegram --off' } }), /approving, answering/);
  assert.match(founderYesReason({ tool_name: 'Read', tool_input: { file_path: '/Users/me/.config/war-room/telegram.json' } }), /secret file/);
});
