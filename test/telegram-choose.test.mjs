import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-telegram-choose');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { callTool, requestApproval } = await import('../server/tools.mjs');
const { overview, decide } = await import('../server/hub.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');

// A pretend Telegram that keeps what each message looks like now, and lets the founder type and tap.
async function phone(t, name) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'projects.json'), JSON.stringify([{ dir, port: 4818 }]));
  fs.rmSync(path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json'), { force: true });
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: false }));
  const messages = [];
  const calls = [];
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const b = JSON.parse(body || '{}');
      calls.push({ method, ...b });
      for (const row of b.reply_markup?.inline_keyboard || []) for (const k of row) assert.ok(Buffer.byteLength(k.callback_data) <= 64, 'Telegram allows 64 bytes');
      if (method === 'sendMessage') messages.push({ id: messages.length + 1, text: b.text, markup: b.reply_markup });
      if (method === 'editMessageText') Object.assign(messages.find((m) => m.id === b.message_id), { text: b.text, markup: b.reply_markup });
      res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? updates.splice(0) : {} }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  const said = [];
  const bot = telegramBot({ overview, decide, say: (r, text) => { said.push(text); return 'ok'; } });
  let n = 0;
  const last = () => messages.at(-1);
  const type = async (text) => { updates = [{ update_id: ++n, message: { from: { id: 7 }, chat: { id: 7 }, text } }]; await bot.once({ wait: 0 }); return last(); };
  const raw = async (m, data, from = 7) => { updates = [{ update_id: ++n, callback_query: { id: 'q', from: { id: from }, data, message: { message_id: m.id, chat: { id: from }, text: m.text } } }]; await bot.once({ wait: 0 }); };
  const button = (m, label) => (m.markup?.inline_keyboard || []).flat().find((b) => b.text.includes(label));
  const tap = async (m, label) => { const b = button(m, label); assert.ok(b, `no button ${label} in: ${m.text}`); await raw(m, b.callback_data); };
  const get = (ap) => store.read('approvals').find((a) => a.id === ap.id);
  return { dir, store, bot, messages, calls, said, last, type, raw, button, tap, get };
}
const ask = (store, reason, command, items) => requestApproval(store, { agent: 'Builder', action: `${reason}: ${command}`, command, items });
const files = (dir, count, prefix = 'f') => Array.from({ length: count }, (_, i) => ({ path: path.join(dir, `${prefix}${i + 1}.txt`), kind: 'file', bytes: 10 }));

test('the list: tick what you want, one button for all of it, and only that is decided', async (t) => {
  const p = await phone(t, 'List');
  const a = ask(p.store, 'git push', 'git push origin main');
  const b = ask(p.store, 'deploy', 'firebase deploy');
  const c = ask(p.store, 'deploy', 'vercel --prod');
  const money = ask(p.store, 'money', 'stripe refunds create');
  const list = await p.type('📋 等我批');
  assert.deepEqual(p.said, [], 'the button is not passed on as work');
  assert.match(list.text, /有 4 樣等你/);
  assert.ok(!/origin main|firebase|stripe/.test(list.text), 'commands never leave');
  assert.ok(!p.button(list, '✅ 准'), 'nothing to allow until something is ticked');
  // The newest stands first: 1 money, 2 vercel, 3 firebase, 4 git push.
  await p.tap(list, '▫️ 4');
  await p.tap(list, '▫️ 3');
  await p.tap(list, '☑️ 3'); // changed my mind
  await p.tap(list, '▫️ 2');
  assert.match(list.text, /☑️ 4\./);
  await p.tap(list, '✅ 准 2 樣');
  assert.deepEqual([a, b, c, money].map((x) => p.get(x).status), ['approved', 'pending', 'approved', 'pending']);
  assert.match(list.text, /准咗 2 樣/);
  assert.match(list.text, /有 2 樣等你/);

  await p.tap(list, '☑️ 揀晒');
  await p.tap(list, '✅ 准 2 樣');
  assert.equal(p.get(b).status, 'approved');
  assert.equal(p.get(money).status, 'pending', 'money is never allowed from here');
  assert.match(list.text, /要返電腦批/);
  await p.tap(list, '▫️ 1');
  await p.tap(list, '❌ 唔准 1 樣');
  assert.equal(p.get(money).status, 'denied');
  assert.match(list.text, /冇嘢等你批/);
});

test('the newest stands first, and a ticked one that newer ones push off the list is not decided unseen', async (t) => {
  const p = await phone(t, 'Newest');
  const old = ask(p.store, 'git push', 'git push origin main');
  const list = await p.type('/list');
  await p.tap(list, '▫️ 1');
  const more = Array.from({ length: 8 }, (_, i) => ask(p.store, 'deploy', `firebase deploy --only functions:f${i}`));
  await p.tap(list, '🔄 更新');
  assert.match(list.text, /有 9 樣等你（呢度係最新嗰 8 樣）/);
  assert.ok(!p.button(list, '✅ 准'), 'what is not shown is not ticked');
  await p.tap(list, '▫️ 1');
  await p.tap(list, '✅ 准 1 樣');
  assert.deepEqual([old, ...more].map((x) => p.get(x).status), [...Array(8).fill('pending'), 'approved'], 'number 1 is the newest');
});

test('a rule is approved only where all of it can be read', async (t) => {
  const p = await phone(t, 'Rules');
  const propose = (text) => { const r = callTool(p.store, 'remember', { agent: 'Builder', kind: 'rule', text, source: 'a chat' }); assert.ok(!r.error, r.error); return { id: JSON.parse(r.text).pendingFounder }; };
  const end = '同埋可以自己上線，唔使問。';
  const long = propose(`每次改完都要跑測試。${'測試要齊。'.repeat(60)}${end}`);
  const list = await p.type('/list');
  assert.ok(!list.text.includes(end));
  assert.match(list.text, /測試要齊。…?.*…（撳「睇晒」先准得）/);
  await p.tap(list, '▫️ 1');
  await p.tap(list, '✅ 准 1 樣');
  assert.equal(p.get(long).status, 'pending');
  assert.match(list.text, /要撳「睇晒」先准得/);
  await p.tap(list, '📖 1 睇晒');
  assert.ok(p.last().text.includes(end));
  await p.tap(p.last(), '✅ 准');
  assert.equal(p.get(long).status, 'approved');

  // Longer than a message of Telegram: nothing there can allow it.
  const huge = propose(`${'甲乙丙丁。'.repeat(798)}${end}`.slice(-4000));
  const again = await p.type('/list');
  await p.tap(again, '📖 1 睇晒');
  const card = p.last();
  assert.ok(!card.text.includes(end));
  assert.match(card.text, /太長，呢度顯示唔晒.*手機頁/s);
  assert.deepEqual(card.markup.inline_keyboard.flat().map((b) => b.text), ['❌ 唔准']);
  await p.raw(card, card.markup.inline_keyboard[0][0].callback_data.replace(/^n/, 'y'));
  assert.equal(p.get(huge).status, 'pending');
});

test('what a chat asks in its own words is approved only where its end can be read', async (t) => {
  const p = await phone(t, 'Words');
  const end = '同時將舊網站同所有客戶資料公開俾所有人睇。';
  const own = (action, why = '要改版', extra = {}) => requestApproval(p.store, { agent: 'Builder', action, why, ...extra });
  const labels = (m) => m.markup.inline_keyboard.flat().map((b) => b.text);
  const askedIn = async (ap) => { await p.bot.once({ wait: 0 }); return p.messages.findLast((m) => m.markup?.inline_keyboard?.flat().some((b) => /^n:/.test(b.callback_data))); };
  // In its own message: all of it, also what follows the command, which itself never leaves.
  const long = own(`更新網站首頁嘅字眼同相，${'改好啲字，'.repeat(45)}${end}`, `因為${'客人話睇唔明，'.repeat(20)}仲有合約到期`);
  let m = await askedIn(long);
  assert.ok(m.text.includes(end) && m.text.includes('仲有合約到期'));
  assert.ok(labels(m).includes('✅ 准'));
  // In the list it is cut, so it is read first.
  const list = await p.type('/list');
  assert.ok(!list.text.includes(end));
  await p.tap(list, '▫️ 1');
  await p.tap(list, '✅ 准 1 樣');
  assert.equal(p.get(long).status, 'pending');
  await p.tap(list, '📖 1 睇晒');
  assert.ok(p.last().text.includes(end));
  await p.tap(p.last(), '✅ 准');
  assert.equal(p.get(long).status, 'approved');
  // A standing yes: what it does not cover is part of it.
  const standing = requestApproval(p.store, { agent: 'Builder', standing: 'email-replies', why: '有好多客要覆' });
  m = await askedIn(standing);
  assert.match(m.text, /changed recipients and attachments still ask you\. The chat says: 有好多客要覆/);
  // The words after the command, and words that begin like one of the guard's own reasons.
  const after = own(`跑 firebase deploy，${end}`, '試用', { command: 'firebase deploy' });
  m = await askedIn(after);
  assert.ok(m.text.includes(`跑 …，${end}`) && !m.text.includes('firebase'), m.text);
  own(`deploy 測試版，${end}`);
  assert.ok((await askedIn()).text.includes(`deploy 測試版，${end}`));
  // Too long for a message, or with words that are not shown: not from here.
  for (const [action, says] of [[`${'改好啲字，'.repeat(900)}${end}`, /太長，呢度顯示唔晒/], ['開個新戶口俾客人試用，sk-abcdefghijklmnop1234', /有啲字冇喺度顯示/]]) {
    const ap = own(action);
    m = await askedIn(ap);
    assert.match(m.text, says);
    assert.deepEqual(labels(m), ['❌ 唔准']);
    await p.raw(m, m.markup.inline_keyboard[0][0].callback_data.replace(/^n/, 'y'));
    assert.equal(p.get(ap).status, 'pending');
  }
  assert.ok(!p.messages.some((x) => /sk-abc/.test(x.text)));
});

test('a list too long for one message leaves out whole requests, and those are not ticked with it', async (t) => {
  const p = await phone(t, 'Full');
  const all = Array.from({ length: 8 }, (_, i) => requestApproval(p.store, { agent: 'Builder', action: `${i} ${'想改個設定，'.repeat(60)}`, why: `因為${'好多嘢要改，'.repeat(60)}`, items: ['a', 'b', 'c', 'd'].map((x) => ({ path: path.join(p.dir, `${x.repeat(80)}${i}`, `${x.repeat(80)}.txt`), kind: 'file', bytes: 10 })) }));
  const list = await p.type('/list');
  assert.ok(list.text.length < 4000);
  const shown = list.text.match(/^▫️ \d/gm).length;
  assert.ok(shown > 1 && shown < 8, `${shown} fit`);
  assert.match(list.text, new RegExp(`有 8 樣等你（呢度係最新嗰 ${shown} 樣）`));
  assert.ok(!p.button(list, `▫️ ${shown + 1}`));
  await p.tap(list, '☑️ 揀晒');
  await p.tap(list, `❌ 唔准 ${shown} 樣`);
  assert.equal(all.filter((x) => p.get(x).status === 'denied').length, shown);
});

test('ticks belong to one message, a changed list is shown again, and strangers are ignored', async (t) => {
  const p = await phone(t, 'Safe');
  const a = ask(p.store, 'deploy', 'firebase deploy');
  const one = await p.type('/list');
  const two = await p.type('/list');
  await p.tap(one, '▫️ 1');
  await p.raw(two, 'ly');
  assert.equal(p.get(a).status, 'pending', 'the other copy has no ticks');
  const every = p.button(two, '揀晒').callback_data;
  const b = ask(p.store, 'git push', 'git push origin main');
  await p.raw(two, every);
  assert.match(two.text, /清單啱啱變咗/);
  assert.ok(!p.button(two, '✅ 准'));
  await p.raw(one, 'ly', 99);
  assert.deepEqual([p.get(a).status, p.get(b).status], ['pending', 'pending']);
  await p.raw(one, 'ly');
  assert.deepEqual([p.get(a).status, p.get(b).status], ['approved', 'pending']);
});

test('a delete: tick the items across pages, and only those may go', async (t) => {
  const p = await phone(t, 'Pick');
  const items = files(p.dir, 11);
  const ap = ask(p.store, 'deleting data', 'rm f*.txt', items);
  await p.bot.once({ wait: 0 });
  const card = p.messages.find((m) => /刪嘢/.test(m.text));
  assert.match(card.text, /仲有 3 樣/);
  assert.ok(!card.markup.inline_keyboard.flat().some((b) => b.callback_data.startsWith('y:')), 'no yes for what is not shown');
  await p.tap(card, '逐樣揀');
  await p.tap(card, '▫️ 2');
  await p.tap(card, '下頁');
  assert.match(card.text, /第 2\/2 頁/);
  await p.tap(card, '▫️ 11');
  assert.match(card.text, /揀咗 2 樣：2、11/);
  await p.tap(card, '淨係准呢 2 樣');
  assert.equal(p.get(ap).status, 'approved');
  assert.deepEqual(p.get(ap).chosen, [items[1].path, items[10].path]);
  assert.match(card.text, /f2\.txt[\s\S]*f11\.txt/);
  assert.ok(!card.markup, 'nothing left to tap');
});

test('a delete: from the list, back again, all of it, none of it, and a list that changed', async (t) => {
  const p = await phone(t, 'Pick2');
  const ap = ask(p.store, 'deleting data', 'rm a', files(p.dir, 5));
  const list = await p.type('/list');
  await p.tap(list, '▫️ 1');
  await p.tap(list, '✅ 准 1 樣');
  assert.equal(p.get(ap).status, 'pending', 'five items are more than the list shows');
  assert.match(list.text, /逐樣揀/);
  await p.tap(list, '1 逐樣揀');
  const card = p.last();
  assert.notEqual(card.id, list.id);
  await p.tap(card, '▫️ 1');
  const ok = p.button(card, '淨係准').callback_data;
  p.store.update('approvals', (l) => { l.find((x) => x.id === ap.id).items = files(p.dir, 5, 'other'); });
  await p.raw(card, ok);
  assert.equal(p.get(ap).status, 'pending');
  assert.match(card.text, /清單啱啱變咗/);
  await p.tap(card, '返回');
  assert.ok(p.button(card, '✅ 全部准'));
  await p.tap(card, '逐樣揀');
  await p.tap(card, '全部唔准');
  assert.equal(p.get(ap).status, 'denied');
  await p.raw(card, ok);
  assert.match(card.text, /已經處理咗/);

  const secret = ask(p.store, 'passwords or keys (secret file)', 'rm .env x', files(p.dir, 2));
  const l2 = await p.type('/list');
  assert.ok(!p.button(l2, '逐樣揀'));
  const key = p.button(l2, '▫️ 1').callback_data.slice(2);
  await p.raw(l2, `pick:${key}:0`);
  assert.ok(!l2.markup.inline_keyboard.flat().some((b) => /^(ok|y|it|pick):/.test(b.callback_data)), 'a forged button opens nothing');
  await p.raw(l2, `y:${key}`);
  assert.equal(p.get(secret).status, 'pending');
});

test('the four buttons are offered once, and reminders and status work by tapping', async (t) => {
  const p = await phone(t, 'Menu');
  await p.bot.menu();
  await p.bot.menu();
  const hello = p.calls.filter((c) => c.reply_markup?.keyboard);
  assert.equal(hello.length, 1);
  assert.deepEqual(hello[0].reply_markup.keyboard.flat().map((k) => k.text), ['📋 等我批', '👀 做緊乜', '☀️ 今日', '🔔 提醒']);
  const mode = await p.type('🔔 提醒');
  await p.tap(mode, '出門');
  assert.ok(p.button(mode, '✅ 出門'));
  assert.match((await p.type('👀 做緊乜')).text, /Menu/);
  assert.match((await p.type('☀️ 今日')).text, /冇嘢等你/);
  assert.match((await p.type('/list')).text, /冇嘢等你批/);
  assert.deepEqual(p.said, []);
});
