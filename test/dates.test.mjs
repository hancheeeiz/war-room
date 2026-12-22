// Reminders the founder just says, and what is due or stuck in the morning.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-dates');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_NO_PUSH = '1';
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { keepLoose, looseThoughts, placeLoose, registerProject } = await import('../server/brain.mjs');
const { goalNews, setNight } = await import('../server/night.mjs');
const { readShared } = await import('../server/shared.mjs');
const { addReminder, comingReminders, readAt, tellAt, whenOf } = await import('../server/reminders.mjs');
const { changeMemory, dropReminder, failing, overview, remembered, reminders, say, startHub, thread } = await import('../server/hub.mjs');
const { morning, remind } = await import('../server/rounds.mjs');
const { readThread } = await import('../server/talk.mjs');
const { useRunner } = await import('../server/secretary.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');
const { PAGE } = await import('../server/hubpage.mjs');

let n = 0;
function fresh() {
  n += 1;
  process.env.WAR_ROOM_HOME = path.join(base, `home${n}`);
  process.env.WAR_ROOM_APP_DIR = path.join(base, `app${n}`);
  fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'config.json'), JSON.stringify({ phoneHub: true }));
}
function room(name) {
  const dir = path.join(base, String(n), name);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false }));
  registerProject(store);
  return { dir, store };
}
const MIN = 60e3;
const at = (month, day, h = 0, m = 0, year = 2026) => new Date(year, month - 1, day, h, m).getTime();
const lines = () => goalNews().filter((x) => x.kind === 'line').map((x) => x.text);
const day = (k) => { const d = new Date(Date.now() + k * 86400e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// The clock stands at this moment (Tuesday 22 December 2026, 14:05).
function clock(t, ms = at(12, 22, 14, 5)) {
  const real = Date.now;
  Date.now = () => ms;
  t.after(() => { Date.now = real; useRunner(null); });
}
async function tell(text, parts) {
  const prompts = [];
  useRunner(async (prompt) => { prompts.push(prompt); return JSON.stringify({ reply: '好。', parts }); });
  const top = readThread().at(-1)?.id || 0;
  say(text);
  while (!readThread().some((e) => e.id > top && e.from === 'it')) await new Promise((r) => { setTimeout(r, 5); });
  return { said: readThread().at(-1).text, prompt: prompts[0] };
}

test('a reminder is kept in the founder\'s words, and the answer shows how it was read', async (t) => {
  fresh();
  room('Shop');
  clock(t);
  const { said, prompt } = await tell('星期五提我交稅', [{ kind: 'remind', project: null, words: '星期五提我交稅', at: '2026-12-25 09:00' }]);
  assert.match(prompt, /^而家係 2026-12-22（星期二）14:05。/);
  assert.match(said, /⏰ 12月25日（五）09:00 提你：「星期五提我交稅」$/);
  assert.deepEqual(comingReminders().map((r) => [r.at, r.words, r.project]), [['2026-12-25 09:00', '星期五提我交稅', undefined]]);
  // The next question knows of it, and the same said again is one reminder.
  const again = await tell('星期五提我交稅', [{ kind: 'remind', words: '星期五提我交稅', at: '2026-12-25 09:00' }]);
  assert.match(again.prompt, /會提佢[^\n]*\n- 12月25日（五）09:00：星期五提我交稅/);
  assert.equal(comingReminders().length, 1);
});

test('a mixed message: one reminder and one job, each in its own words', async (t) => {
  fresh();
  const { store } = room('Shop');
  clock(t);
  const { said } = await tell('聽晚九點提我打俾阿媽，Shop 加個搜尋', [
    { kind: 'remind', project: null, words: '聽晚九點提我打俾阿媽', at: '2026-12-23 21:00' },
    { kind: 'do', project: 'Shop', words: 'Shop 加個搜尋' },
  ]);
  assert.deepEqual(comingReminders().map((r) => [r.at, r.words]), [['2026-12-23 21:00', '聽晚九點提我打俾阿媽']]);
  assert.deepEqual(store.read('messages').map((m) => m.words), ['Shop 加個搜尋']);
  assert.match(said, /⏰ 12月23日（三）21:00[\s\S]*📤 【Shop】/);
});

test('work that takes in the reminder behind it gives that part up', async (t) => {
  fresh();
  const { store } = room('Shop');
  clock(t);
  await tell('加個搜尋，星期五提我交稅', [{ kind: 'do', project: 'Shop', words: '加個搜尋，星期五提我交稅' }, { kind: 'remind', words: '星期五提我交稅', at: '2026-12-25 09:00' }]);
  assert.deepEqual(store.read('messages').map((m) => m.words), ['加個搜尋，']);
  assert.equal(comingReminders()[0].words, '星期五提我交稅');
});

test('with the phone page off nothing would tell it: the answer says so', async (t) => {
  fresh();
  room('Shop');
  clock(t);
  const words = '星期五提我交稅';
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'config.json'), '{}');
  assert.match((await tell(words, [{ kind: 'remind', words, at: '2026-12-25 09:00' }])).said, /提你：「星期五提我交稅」\n⚠️ 手機頁未開，到時提唔到你。喺 Terminal 打 war-room phone --on 就得。$/);
  assert.equal(comingReminders().length, 1, 'kept for when it is on');
});

test('what waits without a project stands in the list for all projects, and can be taken out and brought back', () => {
  fresh();
  const { id } = keepLoose({ kind: 'idea', text: '整隻貓貓遊戲' });
  const list = () => remembered({ project: '' });
  assert.deepEqual(list().items.map((m) => [m.dir, m.id, m.kind, m.text, m.who]), [['brain', id, '未分項目', '整隻貓貓遊戲', '你講']]);
  assert.equal(changeMemory({ dir: 'brain', id, status: 'forgotten' }), '🗑 唔要咗：「整隻貓貓遊戲」');
  assert.deepEqual([looseThoughts(), list().items, list().removed.map((m) => [m.id, m.removed, m.back])], [[], [], [[id, '唔要咗', true]]]);
  assert.throws(() => changeMemory({ dir: 'brain', id, status: 'done' }), /先可以剔/);
  changeMemory({ dir: 'brain', id, status: 'active' });
  assert.deepEqual([looseThoughts().length, list().items.length, list().removed.length], [1, 1, 0]);
  placeLoose(id, 'Shop');
  assert.throws(() => changeMemory({ dir: 'brain', id, status: 'forgotten' }), /搵唔到/);
});

test('a past, far or nonsense date sets nothing: kept as an idea, and it says so', async (t) => {
  fresh();
  const { store } = room('Shop');
  clock(t);
  const now = Date.now();
  for (const bad of ['2026-12-22 14:05', '2026-12-21 09:00', '2029-01-01 09:00', '2027-02-31 09:00', '2026-12-25 24:00', '2026-12-25 09:60', '2026-12-25', 'Friday', '', undefined, null, 7, {}]) assert.equal(readAt(bad, now), null, String(bad));
  assert.equal(readAt('2026-12-25 9:00', now), at(12, 25, 9));
  assert.equal(readAt('2028-02-29 09:00', now), at(2, 29, 9, 0, 2028));

  const { said } = await tell('尋日提我交稅', [{ kind: 'remind', words: '尋日提我交稅', at: '2026-12-21 09:00' }]);
  assert.match(said, /時間睇唔明，所以未有提醒，收起咗：「尋日提我交稅」。講多次「幾月幾號」就得。/);
  assert.deepEqual(looseThoughts().map((x) => [x.kind, x.text]), [['idea', '尋日提我交稅']]);
  await tell('Shop: 遲啲提我執貨', [{ kind: 'remind', project: 'Shop', words: '遲啲提我執貨', at: '' }]);
  assert.deepEqual(store.read('memory').map((m) => [m.kind, m.text]), [['idea', '遲啲提我執貨']]);
  assert.deepEqual(comingReminders(), []);
});

test('told once, at the minute; one in the night comes in the morning; one missed comes late and says so', (t) => {
  fresh();
  clock(t);
  addReminder({ ms: at(12, 25, 9), words: '交稅', project: 'Shop' });
  addReminder({ ms: at(12, 26, 3), words: '睇月蝕' });
  addReminder({ ms: at(12, 27, 15), words: '買奶' });
  remind(at(12, 25, 9) - 1);
  assert.deepEqual(lines(), []);
  remind(at(12, 25, 9));
  remind(at(12, 25, 9, 1));
  assert.deepEqual(lines(), ['⏰ 你 12月22日叫我提你：「交稅」'], 'their words may be "tomorrow": seen from which day');
  assert.deepEqual((({ needs, onTime, project }) => [needs, onTime, project])(goalNews()[0]), [true, true, 'Shop']);
  assert.equal(tellAt(at(12, 26, 3)), at(12, 26, 8));
  remind(at(12, 26, 3));
  remind(at(12, 26, 7, 59));
  assert.equal(lines().length, 1);
  remind(at(12, 26, 8));
  assert.equal(lines()[1], '⏰ 你 12月22日叫我提你：「睇月蝕」', 'not late: it waited for the morning');
  // The Mac slept from before until two in the night after.
  remind(at(12, 28, 2));
  assert.equal(lines().length, 2);
  remind(at(12, 28, 8, 30));
  assert.equal(lines()[2], '⏰ 你 12月22日叫我提你：「買奶」\n（遲咗，本來係 12月27日（日）15:00）');
  remind(at(12, 29, 12));
  assert.equal(lines().length, 3);
  assert.deepEqual(comingReminders(), []);
});

test('唔使: it is gone and is never told; a number is not given twice', (t) => {
  fresh();
  clock(t);
  const a = addReminder({ ms: at(12, 25, 9), words: '交稅' });
  assert.equal(dropReminder({ id: a.id }), '✓ 唔提你喇：「交稅」');
  assert.throws(() => dropReminder({ id: a.id }), /搵唔到/);
  remind(at(12, 25, 9));
  assert.deepEqual(lines(), []);
  for (let i = 0; i < 80; i += 1) dropReminder({ id: addReminder({ ms: at(12, 25, 9), words: `x${i}` }).id });
  assert.equal(readShared('brain/reminders.json', []).length, 51, 'old ones are let go');
  assert.equal(addReminder({ ms: at(12, 25, 9), words: 'last' }).id, 't82');
});

test('the clock goes forward and back in London: once each time', (t) => {
  fresh();
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/London';
  t.after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });
  setNight('off');
  clock(t, at(1, 5, 12));
  // 01:30 does not exist on 29 March, and comes twice on 25 October.
  for (const [text, words] of [['2026-03-29 01:30', 'spring'], ['2026-10-25 01:30', 'autumn']]) {
    const ms = readAt(text);
    addReminder({ ms, words });
    for (let m = ms - 3 * 60 * MIN; m < ms + 3 * 60 * MIN; m += MIN) remind(m);
    assert.deepEqual(lines().filter((x) => x.includes(words)), [`⏰ 你 1月5日叫我提你：「${words}」`]);
  }
  assert.equal(whenOf(readAt('2026-10-25 09:00')), '10月25日（日）09:00');
  assert.equal(new Date(readAt('2026-10-25 09:00')).getUTCHours(), 9, 'nine on the wall clock of that day');
});

function plan(store) {
  const m = (id, title, due) => ({ id, title, due, checks: [{ id: `c${id}`, text: 'x', verified: false }] });
  store.update('goals', (g) => { g.push(
    { id: 'g1', title: 'One', status: 'active', milestones: [m('m1', '開舖', day(30))] },
    { id: 'g2', title: 'Two', status: 'active', milestones: [m('m2', '付款', day(3)), m('m3', '網頁', day(-2))] },
  ); });
  store.update('tasks', (all) => { all.push({ id: 't1', title: '加搜尋', agent: 'maker', status: 'stuck', fails: 3, lastFail: { why: '太慢', date: '2026-12-22 10:00' } }); });
}
function job(cwd) {
  const folder = path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(folder, { recursive: true });
  for (const k of [1, 2]) {
    const id = `44444444-2222-3333-4444-00000000000${k}`;
    fs.writeFileSync(path.join(folder, `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, recordKind: 'ccd', cliSessionId: id, title: '查郵件', cwd, createdAt: Date.now() - k * 1e6, lastActivityAt: Date.now() - k * 1e6, lastAssistantUuid: 'u', scheduledTaskId: 'mail', error: 'API Error', errorAt: Date.now() }));
  }
}

test('no Telegram: the morning brief stands in the thread once a day, without a model', () => {
  fresh();
  const { dir, store } = room('Shop');
  useRunner(() => { throw new Error('no model for this'); });
  plan(store);
  job(dir);
  const today = new Date();
  const hour = (h) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, 5).getTime();
  addReminder({ ms: hour(12) + 86400e3, words: '交稅' });
  addReminder({ ms: hour(12) + 9 * 86400e3, words: '遠嘅嘢' });
  const briefs = () => thread().filter((e) => /早晨/.test(e.text));
  morning(hour(7));
  assert.equal(briefs().length, 0, 'not at night');
  morning(hour(9));
  morning(hour(10));
  useRunner(null);
  assert.equal(briefs().length, 1);
  const [{ text }] = briefs();
  assert.match(text, /【Shop】[\s\S]*落後：網頁\n⏰ 3日後到期：付款\n/, 'dates of the second goal');
  assert.match(text, /⏰ 會提你：\n1\. .*：交稅/);
  assert.doesNotMatch(text, /遠嘅嘢|開舖到期/);
  assert.match(text, /🛑 卡住咗，等你話點做：\n• 【Shop】加搜尋/);
  assert.match(text, /🔁 定時工作連續失敗緊：「查郵件」/);
  assert.deepEqual(failing(), ['查郵件']);
  const { project, waiting } = overview()[0];
  assert.deepEqual([project.soon.map((m) => [m.title, m.days]), project.failing, waiting[0].title], [[['付款', 3]], ['查郵件'], '加搜尋']);
  morning(hour(9) + 86400e3);
  assert.equal(briefs().length, 2);
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'config.json'), JSON.stringify({ morningBrief: false }));
  morning(hour(9) + 2 * 86400e3);
  fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'config.json'), '{}');
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7 }));
  morning(hour(9) + 2 * 86400e3);
  assert.equal(briefs().length, 2, 'switched off, and Telegram has its own');
});

test('Telegram: a reminder comes on time also at the laptop; Today lists the week and can drop one', async (t) => {
  fresh();
  const { store } = room('Shop');
  plan(store);
  const got = [];
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      if (/^(send|edit)Message/.test(method)) got.push(JSON.parse(body));
      res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? updates.splice(0) : { message_id: 5 } }));
    });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: 8 }));
  let nowMs = at(12, 24, 20);
  const real = Date.now;
  Date.now = () => nowMs;
  t.after(() => { Date.now = real; });
  const bot = telegramBot({ overview, decide: () => {}, say: () => '', reminders, dropReminder, failing: () => ['查郵件'], idle: () => 0, clock: () => nowMs });
  const round = () => bot.once({ wait: 0 });
  await round();
  addReminder({ ms: at(12, 25, 15), words: '交稅' });
  addReminder({ ms: at(12, 26, 15), words: '買奶' });
  addReminder({ ms: at(1, 20, 15, 0, 2027), words: '遠嘅嘢' });

  nowMs = at(12, 25, 8, 5);
  await round();
  const brief = got.find((m) => /早晨/.test(m.text)).text;
  assert.match(brief, /1\. 12月25日（五）15:00：交稅\n2\. 12月26日（六）15:00：買奶[\s\S]*🛑[\s\S]*加搜尋\n🔁[^\n]*查郵件/);
  assert.doesNotMatch(brief, /遠嘅嘢/);

  nowMs = at(12, 25, 15);
  remind(nowMs);
  await round();
  assert.equal(got.at(-1).text, '⏰ 你 12月24日叫我提你：「交稅」', 'not held back for 15 minutes');

  const write = (u) => { updates = [{ update_id: got.length, ...u }]; };
  write({ message: { from: { id: 7 }, chat: { id: 7 }, text: '今日' } });
  await round();
  const button = got.at(-1).reply_markup.inline_keyboard.flat().find((b) => b.text === '唔使提 1');
  write({ callback_query: { id: 'q', from: { id: 7 }, data: button.callback_data, message: { message_id: 5, chat: { id: 7 }, text: 'x' } } });
  await round();
  assert.match(got.at(-1).text, /^✓ 唔提你喇：「買奶」\n\n【Shop】/);
  assert.doesNotMatch(got.at(-1).text, /會提你：/);
  assert.deepEqual(comingReminders().map((r) => r.words), ['遠嘅嘢']);
});

test('the page: what is coming can be dropped; a project shows its dates, what is stuck and which job fails', async (t) => {
  fresh();
  room('Shop');
  clock(t);
  addReminder({ ms: at(12, 25, 9), words: '<b>交稅' });
  const srv = await startHub({ port: 0, token: 'k', host: '127.0.0.1' });
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  const post = async (key, id) => { const r = await fetch(`${url}/api/reminder?t=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }); return [r.status, r.status === 403 ? '' : await r.json()]; };
  const data = await (await fetch(`${url}/api/overview?t=k`)).json();
  assert.deepEqual(data.reminders.map((r) => [r.id, r.when, r.words]), [['t1', '12月25日（五）09:00', '<b>交稅']]);

  const nodes = {};
  const node = (id) => (nodes[id] ||= { value: '', innerHTML: '', addEventListener() {}, classList: { toggle() {} } });
  const context = vm.createContext({ document: { getElementById: node, body: { classList: { toggle() {} } }, querySelectorAll: () => [], addEventListener() {} }, window: { scrollTo() {} }, location: { search: '?t=k' }, URLSearchParams, Date, setInterval() {}, setTimeout() {}, fetch: async () => { throw new Error('off'); }, next: data });
  vm.runInContext(PAGE.match(/<script>([\s\S]*)<\/script>/)[1], context);
  vm.runInContext('take(next)', context);
  assert.match(node('main').innerHTML, /之後會提你[\s\S]*&lt;b&gt;交稅[\s\S]*12月25日（五）09:00[\s\S]*data-rem="t1">唔使/);
  Object.assign(data.rooms[0].project, { soon: [{ title: '付款', days: 3 }, { title: '網頁', days: 0 }], failing: ['<i>job'] });
  data.rooms[0].waiting = [{ kind: 'task', key: 'k', dir: '/a', id: 't1', who: 'maker', title: '加搜尋', text: 'x' }];
  vm.runInContext("tab='projects';open='Shop';take(next)", context);
  assert.match(node('main').innerHTML, /要留意[\s\S]*3日後到期：付款[\s\S]*今日到期：網頁[\s\S]*卡住咗：加搜尋[\s\S]*&lt;i&gt;job/);

  assert.equal((await post('wrong', 't1'))[0], 403);
  assert.equal(comingReminders().length, 1);
  assert.equal((await post('k', 't1'))[0], 200);
  assert.deepEqual(comingReminders(), []);
  assert.equal((await post('k', 't1'))[0], 400);
});
