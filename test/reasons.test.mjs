import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-reasons');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { requestApproval } = await import('../server/tools.mjs');
const { overview, decide } = await import('../server/hub.mjs');
const { askMessage, telegramBot, telegramFile } = await import('../server/telegram.mjs');
const { founderYesReason } = await import('../server/guard.mjs');
const { reasonsOf, shortWhat, shortWhatAll } = await import('../server/explain.mjs');

const put = (dir, name, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
const guardAsk = (command, dir = base) => ({ agent: 'Builder', action: `${founderYesReason({ tool_name: 'Bash', tool_input: { command }, cwd: dir })}: ${command}`, command });

test('every reason the guard can give has a short line in Chinese', () => {
  const src = fs.readFileSync(new URL('../server/guard.mjs', import.meta.url), 'utf8');
  const rules = src.slice(src.indexOf('const FOUNDER_YES'), src.indexOf('const RISKY_TOOL'));
  const code = src.slice(src.indexOf('export function founderYesReason'), src.indexOf('// ── The hook itself'));
  const reasons = [
    ...[...rules.matchAll(/\/[a-z]*, '((?:[^'\\]|\\.)*)'\],/g)].map((m) => m[1]),
    ...[...code.matchAll(/return '((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]),
    ...[...code.matchAll(/return `(\w[^`$]*)/g)].map((m) => m[1]),
  ].map((r) => r.replace(/\\'/g, "'"));
  for (const must of ['git push', 'an outside action (send, delete, publish or pay)', 'editing war-room approvals, memory or settings by hand', 'a script that could not be read (', 'deploy or publishing (script "']) assert.ok(reasons.includes(must), `the walk finds: ${must}`);
  for (const why of reasons) assert.match(shortWhat(why), /\p{Script=Han}/u, why);
});

test('a request names everything its command does, money and passwords first, also inside scripts', () => {
  const words = (command, dir) => shortWhatAll(reasonsOf(guardAsk(command, dir), dir || base));
  assert.equal(words('git push origin main && firebase deploy'), '上載 code 去 GitHub ＋ 上線。用戶即刻見到');
  assert.equal(words('git push origin main && stripe charges create'), '掂到錢 ＋ 上載 code 去 GitHub');
  assert.equal(words('git push origin main && cat .env.local'), '打開密碼檔 ＋ 上載 code 去 GitHub');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-reasons-')); // the guard does not open War Room's own files
  put(dir, 'package.json', JSON.stringify({ scripts: { ship: 'git push origin main && ./pay.sh', deploy: 'npm run bill && firebase deploy', bill: 'stripe charges create', quiet: 'node build.mjs' } }));
  put(dir, 'pay.sh', '# stripe refunds create\nfirebase deploy\nsecurity find-generic-password -s x\n');
  assert.equal(words('npm run ship', dir), '用你嘅登入或密碼 ＋ 上載 code 去 GitHub ＋ 上線。用戶即刻見到', 'a script in a script; its comments do not count');
  assert.equal(words('npm run deploy', dir), '掂到錢 ＋ 上線。用戶即刻見到', 'a script known by its name is opened too');
  assert.deepEqual(reasonsOf({ action: '砌個版', command: 'npm run quiet' }, dir), []);
});

test('a chat cannot hide what its command does, and words about money or passwords are noticed', () => {
  assert.deepEqual(reasonsOf({ action: '執下啲舊檔', why: '啲檔舊咗', command: 'git push origin main && rm -rf src' }, base), ['git push', 'deleting data']);
  for (const action of ['退款俾客人', 'Pay the invoice', '收 £20', 'Charge the card']) assert.match(reasonsOf({ action, why: 'x' }, base)[0], /^money/, action);
  for (const action of ['改個密碼', 'Make a new API key']) assert.match(reasonsOf({ action, why: 'x' }, base)[0], /^passwords or keys/, action);
  assert.match(reasonsOf({ action: '跟進個客', why: '佢要 refund' }, base)[0], /^money/, 'the why counts too');
  for (const action of ['寄封信俾客人', 'Read the payload']) assert.deepEqual(reasonsOf({ action, why: 'x' }, base), [], action);
  assert.deepEqual(reasonsOf({ type: 'rule', action: 'New rule for every chat: never pay' }, base), []);
  const card = askMessage({ name: 'X' }, { who: 'x', kind: 'approve', askedBy: 'chat', title: '試下 sk-abcdefghijklmnop1234' }, [], 'k');
  assert.ok(!card.text.includes('sk-abc'), 'a key in a chat\'s words does not leave');
});

test('Telegram: money or a password behind a push has no yes: not on the card, not from the list, not forged', async (t) => {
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
      sent.push({ method, ...JSON.parse(body || '{}') });
      res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? updates.splice(0) : {} }));
    });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: false }));

  const pay = requestApproval(store, guardAsk('git push origin main && stripe charges create'));
  const env = requestApproval(store, guardAsk('git push origin main && cat .env.local'));
  const own = requestApproval(store, { agent: 'Clerk', action: '退款俾客人', why: '佢寄錯貨' });
  const both = requestApproval(store, guardAsk('git push origin main && firebase deploy'));
  const wipe = requestApproval(store, guardAsk('git push origin main && rm -rf src'));
  const bot = telegramBot({ overview, decide, say: () => 'ok' });
  await bot.once({ wait: 0 });
  const cards = sent.filter((s) => s.method === 'sendMessage');
  assert.equal(cards.length, 5);
  assert.ok(!cards.some((s) => /origin main|stripe|\.env/.test(s.text)), 'commands never leave');
  const card = (word) => cards.find((s) => s.text.includes(word));
  for (const word of ['掂到錢 ＋ 上載', '打開密碼檔 ＋ 上載', '退款俾客人']) {
    assert.deepEqual(card(word).reply_markup.inline_keyboard.flat().map((b) => b.text), ['❌ 唔准'], word);
    assert.match(card(word).text, /返電腦批/);
  }
  assert.match(card('上線').text, /上載 code 去 GitHub ＋ 上線/);
  assert.equal(card('上線').reply_markup.inline_keyboard.flat().length, 2);
  assert.match(card('刪嘢').text, /睇唔到刪乜/, 'the delete behind the push is told as unseen');

  const press = (data, id) => ({ update_id: id, callback_query: { id: 'q', from: { id: 7 }, data, message: { message_id: 1, chat: { id: 7 }, text: 'x' } } });
  const status = (ap) => store.read('approvals').find((a) => a.id === ap.id).status;
  updates = ['掂到錢 ＋', '打開密碼檔', '退款俾客人'].map((word, i) => press(card(word).reply_markup.inline_keyboard[0][0].callback_data.replace(/^n:/, 'y:'), i + 1));
  await bot.once({ wait: 0 });
  assert.deepEqual([pay, env, own].map(status), ['pending', 'pending', 'pending'], 'a forged yes is refused');

  updates = [{ update_id: 10, message: { from: { id: 7 }, chat: { id: 7 }, text: '/list' } }];
  await bot.once({ wait: 0 });
  const every = sent.at(-1).reply_markup.inline_keyboard.flat().find((b) => /揀晒/.test(b.text)).callback_data;
  updates = [press(every, 11), press('ly', 12)];
  await bot.once({ wait: 0 });
  assert.deepEqual([pay, env, own, both, wipe].map(status), ['pending', 'pending', 'pending', 'approved', 'approved'], 'ticking all allows only what may be allowed here');

  const [room] = overview();
  assert.equal(room.approvals.find((a) => a.id === pay.id).title, '掂到錢 ＋ 上載 code 去 GitHub', 'the page says it too');
});

test('a new project sends its asks to the phone only when the phone page is on', () => {
  const made = (name) => new Store(path.join(base, name, '.warroom')).init({ project: name });
  const cfg = path.join(process.env.WAR_ROOM_HOME, 'config.json');
  assert.equal(made('Before').approveIn, undefined);
  fs.writeFileSync(cfg, JSON.stringify({ phoneHub: true }));
  assert.equal(made('After').approveIn, 'page');
  assert.equal(made('Before').approveIn, undefined, 'one that exists is left alone');
  fs.writeFileSync(cfg, JSON.stringify({ phoneHub: false }));
  assert.equal(made('Off').approveIn, undefined);
});
