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

test('a chat cannot set Telegram up or read its token', () => {
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'node ~/.claude/plugins/cache/war-room/war-room/0.25.0/bin/war-room.mjs telegram --off' } }), /approving, answering/);
  assert.match(founderYesReason({ tool_name: 'Read', tool_input: { file_path: '/Users/me/.config/war-room/telegram.json' } }), /secret file/);
});
