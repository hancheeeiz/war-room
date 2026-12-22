// Answering from Telegram: a button or a reply reaches whoever asked, and nobody else.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-telegram-answer');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { callTool } = await import('../server/tools.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { seeChat } = await import('../server/chats.mjs');
const { addGoalNews, tell } = await import('../server/night.mjs');
const { addToThread } = await import('../server/talk.mjs');
const { overview, decide, answer, goal, stopChat } = await import('../server/hub.mjs');
const { goalOnStop } = await import('../server/carryon.mjs');
const { card, telegramBot, telegramFile, waitMessage } = await import('../server/telegram.mjs');

const CMD = '11111111-2222-3333-4444-555555555555';
const A = '22222222-2222-3333-4444-555555555555';
const B = '33333333-2222-3333-4444-555555555555';
let made = 0;
function room(project) {
  const dir = path.join(base, `p${made += 1}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), commanderChat: CMD, autoCommander: false }));
  store.update('chats', (c) => { c[CMD] = { id: CMD, title: 'Boss', state: 'idle', lastMs: Date.now() }; });
  registerProject(store);
  return { dir, store };
}
const tool = (store, name, args) => { const r = callTool(store, name, args); assert.ok(!r.error, r.error); return JSON.parse(r.text); };
const inbox = (store) => store.read('messages').filter((m) => m.from === 'founder').map((m) => [m.to, m.text]);
// The app's own record of a chat that ended its turn on a question.
function appChat(id, title, needs, cwd) {
  const folder = path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, recordKind: 'ccd', cliSessionId: id, title, cwd, lastActivityAt: Date.now() - 1000, lastAssistantUuid: 'u', postTurnSummaryFor: 'u', postTurnSummary: { status_category: 'blocked', needs_action: needs } }));
}

// A pretend Telegram that numbers its messages and shows what each looks like now.
async function phone(t, deps = {}) {
  fs.rmSync(path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json'), { force: true });
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: false }));
  const p = { messages: [], toasts: [], said: [], n: 0, old: false };
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const b = JSON.parse(body || '{}');
      for (const k of (b.reply_markup?.inline_keyboard || []).flat()) assert.ok(Buffer.byteLength(k.callback_data) <= 64, 'Telegram allows 64 bytes');
      let result = {};
      if (method === 'getUpdates') result = updates.splice(0);
      if (method === 'sendMessage') { result = { message_id: 100 + p.messages.length }; p.messages.push({ id: result.message_id, text: b.text, markup: b.reply_markup }); }
      if (method.startsWith('editMessage')) Object.assign(p.messages.find((m) => m.id === b.message_id) || {}, { ...(b.text && { text: b.text }), markup: b.reply_markup });
      if (method === 'answerCallbackQuery') {
        if (p.old) return res.end(JSON.stringify({ ok: false, error_code: 400, description: 'query is too old' }));
        p.toasts.push(b.text);
      }
      return res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  const noon = new Date(2026, 11, 22, 12, 0).getTime();
  const bot = telegramBot({ overview, decide, answer, goal, say: (r, text, how) => { p.said.push([r.name, text, how]); return '收到'; }, clock: () => noon, ...deps });
  p.round = () => bot.once({ wait: 0 });
  p.send = async (msg, from = 7) => { updates = [{ update_id: p.n += 1, message: { from: { id: from }, chat: { id: from }, ...msg } }]; await p.round(); return p.last(); };
  p.write = (text, to, from) => p.send({ text, ...(to && { reply_to_message: { message_id: to.id, text: to.text } }) }, from);
  p.tap = async (m, label, from = 7) => {
    const b = (m.markup?.inline_keyboard || []).flat().find((x) => x.text.includes(label));
    assert.ok(b, `no button ${label} in: ${m.text}`);
    await p.press(m, b.callback_data, from);
  };
  p.press = async (m, data, from = 7) => { updates = [{ update_id: p.n += 1, callback_query: { id: 'q', from: { id: from }, data, message: { message_id: m.id, chat: { id: from }, text: m.text, reply_markup: m.markup } } }]; await p.round(); };
  p.last = () => p.messages.at(-1);
  p.find = (word) => p.messages.find((m) => m.text.includes(word));
  await p.round(); // the first look only counts what is there
  return p;
}

test('what took the place of the founder\'s words can be taken back with one button', async (t) => {
  const { dir, store } = room('Undo');
  const { changeMemory, thread } = await import('../server/hub.mjs');
  const { addToThread } = await import('../server/talk.mjs');
  const p = await phone(t, { changeMemory, news: thread });
  const said = (text) => tool(store, 'remember', { agent: 'x', kind: 'pref', text, source: 'founder in chat', keepBoth: true }).item.id;
  const inForce = () => store.read('memory').filter((m) => m.status === 'active').map((m) => m.text);
  const id = said('Buttons are blue');
  tool(store, 'remember', { agent: 'x', kind: 'pref', text: 'Buttons are red', replaces: id });
  await p.round();
  const line = p.find('改咗記住嘅嘢');
  await p.tap(line, '用返舊嗰樣');
  assert.deepEqual(inForce(), ['Buttons are blue']);
  assert.match(line.text, /以前：「Buttons are blue」[\s\S]*↩️ 復原咗/);
  assert.equal(line.markup, undefined);
  // The same under the secretary's answer.
  tool(store, 'remember', { agent: 'x', kind: 'pref', text: 'Buttons are green', replaces: id });
  addToThread({ from: 'it', kind: 'reply', project: 'Undo', text: '🧠 記住咗（取代：「Buttons are blue」）', undo: [[dir, id]] });
  await p.round();
  await p.tap(p.find('（取代：'), '用返舊嗰樣');
  assert.deepEqual(inForce(), ['Buttons are blue']);
  // Two in one answer: taking one back leaves the button of the other.
  const day = said('We open on Monday');
  tool(store, 'remember', { agent: 'founder', kind: 'pref', text: 'Buttons are black', replaces: id });
  tool(store, 'remember', { agent: 'founder', kind: 'pref', text: 'We open on Friday', replaces: day });
  addToThread({ from: 'it', kind: 'reply', project: 'Undo', text: 'two things', undo: [[dir, id], [dir, day]] });
  await p.round();
  await p.tap(p.find('two things'), '1 用返');
  assert.deepEqual(inForce(), ['Buttons are blue', 'We open on Friday']);
  await p.tap(p.find('two things'), '2 用返');
  assert.deepEqual(inForce(), ['Buttons are blue', 'We open on Monday']);
});

test('two chats asking the same thing: a reply reaches the one it is written to, and nobody else', async (t) => {
  const { dir, store } = room('Two');
  // The list of the app's chats is kept for some seconds.
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  t.after(() => { Date.now = real; });
  const p = await phone(t);
  appChat(A, 'Website', 'Which colour?', dir);
  appChat(B, 'Leaflet', 'Which colour?', dir);
  ahead += 6000;
  await p.round();
  const [a, b] = ['Website', 'Leaflet'].map((x) => p.find(x));
  assert.equal(a.text, '🙋 【Two】Website 問：\nWhich colour?');
  assert.deepEqual(a.markup.inline_keyboard.flat().map((k) => k.text), ['✍️ 自己答'], 'nothing was suggested');
  await p.write('hello', b, 99);
  assert.deepEqual(inbox(store), [], 'a stranger is not heard');
  await p.write('綠色', b);
  assert.deepEqual(inbox(store), [[B, '綠色']]);
  assert.match(b.text, /Leaflet 問[\s\S]*✓ 你答：綠色$/);
  assert.equal(b.markup, undefined);
  assert.match(p.last().text, /Leaflet/, 'and says whether it arrived');
  // Through the button: Telegram opens a reply to the message that asks for the answer.
  await p.tap(a, '自己答');
  const prompt = p.last();
  assert.equal(prompt.markup.force_reply, true);
  assert.match(prompt.text, /^打低你嘅答案：\n「Which colour\?」/);
  await p.write('今日', prompt);
  assert.deepEqual(inbox(store), [[B, '綠色'], [A, '今日']], 'also words that are a command elsewhere');
  assert.match(a.text, /✓ 你答：今日$/);
  assert.deepEqual(p.said, [], 'the project is not told as well');
  await p.write('多一句', prompt);
  assert.match(p.last().text, /已經處理咗.*冇交/);
  assert.equal(inbox(store).length, 2);
  await p.write('下一件事');
  await p.write('☀️ 今日', prompt);
  assert.match(p.last().text, /【Two】/, 'a key under the box stays a key');
  assert.deepEqual(p.said.map((x) => x[1]), ['下一件事'], 'plain words go where they went before');
});

test('the suggestion with one tap: stored as the decision, once', async (t) => {
  const { store } = room('Tap');
  const p = await phone(t);
  const ask = (question, suggested) => tool(store, 'ask_founder', { agent: 'designer', question, suggested });
  ask('Round corners?', 'yes, 8 px');
  await p.round();
  const m = p.find('Round corners');
  assert.match(m.text, /^🙋 【Tap】designer 問：\nRound corners\?\n建議：yes, 8 px$/);
  await p.tap(m, '照建議', 99);
  assert.ok(!store.read('memory').some((x) => x.kind === 'decision'));
  const before = { ...m };
  await p.tap(m, '照建議');
  assert.ok(store.read('memory').some((x) => x.kind === 'decision' && /8 px/.test(x.text)));
  assert.match(m.text, /✓ 你答：照建議\n\S/);
  const n = p.messages.length;
  await p.tap(before, '照建議');
  assert.equal(p.toasts.at(-1), '呢樣已經處理咗。');
  assert.match(m.text, /✓ 你答/, 'what it said stays');
  assert.equal(p.messages.length, n);
  p.old = true; // the Mac slept: Telegram no longer shows a toast for this press
  await p.tap(before, '照建議');
  assert.equal(p.last().text, '呢樣已經處理咗。');
  p.old = false;

  ask('Which mail service?', 'any');
  await p.round();
  const q = p.find('mail service');
  await p.write('個 token 係 abcd1234efgh5678', q);
  assert.match(p.last().text, /冇記低/);
  assert.ok(!JSON.stringify([store.read('memory'), store.read('messages')]).includes('abcd1234'));
  await p.write('x'.repeat(4001), q);
  assert.match(p.last().text, /太長/);
  await p.press(q, q.markup.inline_keyboard[0][0].callback_data.replace(':sug', ':keep'));
  assert.equal(p.last().text, '呢個掣用唔到。');
  assert.equal(store.read('memory').filter((x) => x.kind === 'question' && x.status === 'active').length, 1, 'it can still be answered');
});

test('a new goal: choose with a button or a word; other words go to its project', async (t) => {
  const { store } = room('Goals');
  const p = await phone(t);
  const idea = (title, strongerVersion) => {
    const g = tool(store, 'propose_goal', { agent: 'commander', title, founderWords: title, what: 'x', forWhom: 'x', byWhen: 'x', doneLooksLike: 'x', mustNever: 'x' });
    const id = (g.goal || g).id;
    tool(store, 'judge_goal', { agent: 'commander', goalId: id, fit: 'x', cost: 'x', risks: 'x', strongerVersion, learn: [], recommendation: 'later', reason: '出街先' });
    return id;
  };
  const status = (id) => store.read('goals').find((g) => g.id === id).status;
  const one = idea('Sell mugs', 'Sell mugs to order');
  await p.round();
  const m = p.find('Sell mugs');
  assert.equal(m.text, '🎯 【Goals】新目標：Sell mugs\n改良版：Sell mugs to order\n建議：遲啲，因為 出街先');
  assert.deepEqual(m.markup.inline_keyboard.flat().map((k) => k.text), ['照做', '做改良版', '遲啲', '唔做']);
  await p.write('可以，但係唔好賣杯', m);
  assert.deepEqual(p.said, [['Goals', '可以，但係唔好賣杯', { sure: true, named: true, re: '新目標：Sell mugs' }]], 'their own words only; what they are about goes beside them');
  assert.equal(status(one), 'judged');
  await p.tap(m, '遲啲');
  assert.equal(status(one), 'later');
  assert.match(m.text, /✓ 你揀咗：遲啲\n記低咗：遲啲先做。$/);
  const two = idea('Print posters', 'none');
  await p.round();
  const n = p.find('Print posters');
  assert.deepEqual(n.markup.inline_keyboard.flat().map((k) => k.text), ['照做', '遲啲', '唔做'], 'no better version, no button for it');
  await p.write('唔做', n);
  assert.equal(status(two), 'dropped');
});

test('a goal that used up its turns: a reply or 繼續 goes to that chat, ⏹ ends it, also from the status', async (t) => {
  const { dir, store } = room('Turns');
  const goal20 = (id, title, extra = {}) => store.update('chats', (c) => { c[id] = { id, title, state: 'idle', lastMs: Date.now(), goal: { text: `the ${title}`, n: 20, since: '2026-12-22 10:00' }, ...extra }; });
  const p = await phone(t, { stop: stopChat });
  const pause = async (id, title) => { goal20(id, title); goalOnStop(store, { id, title }, '做緊', null, new Date(2026, 11, 22, 12, 0).getTime()); await p.round(); return p.find(`${title} 做咗好多轉`); };
  const a = await pause(A, 'Site');
  assert.match(a.text, /覆「繼續」/);
  assert.deepEqual(a.markup.inline_keyboard.flat().map((k) => k.text), ['▶️ 繼續', '⏹ 停']);
  assert.equal(p.messages.filter((m) => /Site/.test(m.text)).length, 1, 'told once, not also as a question');
  await p.write('繼續，不過用藍色', a);
  assert.deepEqual(inbox(store), [[A, '繼續，不過用藍色']]);
  assert.deepEqual(p.said, [], 'not to the project');
  const b = await pause(B, 'Shop');
  await p.tap(b, '繼續');
  assert.deepEqual(inbox(store).at(-1), [B, '繼續']);
  assert.match(b.text, /✓ 你答：繼續/);

  store.update('chats', (c) => { delete c[A].goal; delete c[B].goal; });
  const c = await pause(A, 'Blog');
  await p.tap(c, '停');
  assert.match(c.text, /✓ 你叫佢停\n停咗/);
  assert.equal(store.read('chats')[A].goal, undefined);

  const C = '44444444-2222-3333-4444-555555555555'; // one the app does not list
  goal20(C, 'Forum', { state: 'working' });
  await p.write('👀 做緊乜');
  const s = p.last();
  const before = { ...s };
  await p.tap(s, '停「Forum」');
  assert.match(s.text, /^⏹ 「Forum」：叫咗佢停/);
  assert.equal(store.read('chats')[C].goal, undefined);
  assert.ok(!(s.markup.inline_keyboard.flat().some((k) => /停/.test(k.text))));
  await p.tap(before, '停「Forum」');
  assert.match(s.text, /已經停咗/);

  // An older message is about what the chat did then: its ⏹ does not end what it was given since.
  const D = '55555555-2222-3333-4444-555555555555';
  const old = { ...(await pause(D, 'Depot')) };
  goal20(D, 'Depot', { state: 'working' });
  await p.write('👀 做緊乜');
  const list = { ...p.last() };
  const fresh = { text: 'new work', n: 20, since: '2026-12-22 11:00', sinceMs: 5 };
  store.update('chats', (x) => { x[D].goal = fresh; });
  goalOnStop(store, { id: D, title: 'Depot' }, '做緊', null, new Date(2026, 11, 22, 12, 0).getTime()); // it pauses too, with a message of its own
  await p.round();
  store.update('chats', (x) => { x[D].goal = fresh; });
  await p.tap(old, '停');
  assert.match(p.last().text, /^佢而家做緊另一樣嘢，所以冇停到佢。想停就撳「👀 做緊乜」。$/);
  await p.tap(list, '停「Depot」');
  assert.deepEqual(store.read('chats')[D].goal, fresh);
  assert.match(stopChat({ dir, id: D }), /叫咗佢停/);
});

test('a goal that ended on "等你決定" can be answered at once, and is not asked a second time', async (t) => {
  const { dir, store } = room('Ended');
  store.update('chats', (c) => { c[A] = { id: A, title: 'Builder', state: 'idle', lastMs: Date.now() }; });
  let waiting = [];
  const at = new Date(2026, 11, 22, 12, 0).getTime();
  const p = await phone(t, { overview: () => [{ dir, name: 'Ended', approvals: [], waiting, project: { working: [], groups: {} } }] });
  addGoalNews({ kind: 'waiting', dir, chat: A, title: 'Builder', project: 'Ended', goal: 'shop', words: '幾時出街？', at });
  await p.round();
  const m = p.find('幾時出街');
  // The app lists the same chat a little later.
  waiting = [{ kind: 'chat', key: 'k'.repeat(16), id: A, dir, who: 'Builder', text: 'Release date?', atMs: at + 5000 }];
  await p.round();
  assert.equal(p.messages.filter((x) => /Builder/.test(x.text)).length, 1);
  await p.tap(m, '自己答');
  await p.write('星期五', p.last());
  assert.deepEqual(inbox(store), [[A, '星期五']]);
  assert.match(m.text, /要你決定[\s\S]*✓ 你答：星期五$/);
  waiting = [{ ...waiting[0], key: 'n'.repeat(16), text: 'Which day?', atMs: at + 3600e3 }];
  await p.round();
  assert.match(p.last().text, /Which day\?/, 'a new question is told');
});

test('what waited before is not sent one by one: it is counted, and found under its project', async (t) => {
  const { store } = room('Before');
  tool(store, 'ask_founder', { agent: 'designer', question: 'Dark or light?', suggested: 'dark' });
  store.update('goals', (g) => { g.push({ id: 'g1', title: 'G', status: 'active', milestones: [{ id: 'm1', title: '開店', due: '2030-01-02', checks: [{ id: 'c1', text: '整付款頁' }] }] }); });
  const p = await phone(t, { overview: () => overview().filter((r) => r.name === 'Before') });
  assert.deepEqual(p.messages.map((m) => m.text), ['🙋 有 1 樣之前問落、等緊你答或者揀。撳「☀️ 今日」，再撳個項目睇。']);
  await p.round();
  assert.equal(p.messages.length, 1);
  const today = await p.write('☀️ 今日');
  assert.equal(today.text, '【Before】G（估嘅）\n0%（0/1）\n下一步：整付款頁 · 1 樣等你');
  await p.tap(today, 'Before');
  assert.match(today.text, /之後：\n• 開店 0%（2030-01-02 到期）[\s\S]*1\. designer：Dark or light\?/);
  await p.tap(today, '🙋 1');
  assert.match(p.last().text, /Dark or light\?\n建議：dark/);
  await p.tap(p.last(), '照建議');
  assert.ok(store.read('memory').some((x) => x.kind === 'decision'));
  await p.tap(today, '🙋 1');
  assert.equal(p.toasts.at(-1), '呢樣已經處理咗。');
  await p.tap(today, '返回');
  assert.match(today.text, /冇嘢等你/);
});

test('the card of a project: with a goal, without one, and in two folders', () => {
  const r = (project, extra = {}) => ({ dir: '/a', name: 'X', approvals: [], waiting: [], ...extra, project: { working: [], groups: {}, ...project } });
  const goal_ = { pct: 41, done: 7, total: 17 };
  assert.equal(card({ name: 'X', rooms: [r({ goal: goal_, next: '寫封信', groups: { late: [{ title: '付款' }] } }, { approvals: [{}], waiting: [{}, {}] })] }), '【X】41%（7/17） · 落後：付款\n下一步：寫封信 · 3 樣等你');
  assert.equal(card({ name: 'X', rooms: [r({ working: [{}, {}] })] }), '【X】未有目標 · 2 個 chat 做緊\n冇嘢等你');
  assert.equal(card({ name: 'X', rooms: [r({}, { waiting: [{}] }), r({ goal: goal_ }, { approvals: [{}] })] }), '【X】41%（7/17）\n2 樣等你');
});

test('a question with a key in it is not shown, and cannot be agreed to unseen', () => {
  const m = waitMessage('X', { kind: 'question', key: 'k', who: 'a', text: 'Use it?', suggested: 'password: hunter2222' });
  assert.ok(!m.text.includes('hunter'));
  const g = waitMessage('X', { kind: 'goal', key: 'k', text: 'Sell', suggested: 'password: hunter2222', recommendation: 'improve' });
  assert.deepEqual(g.reply_markup.inline_keyboard.flat().map((b) => b.text), ['照做', '遲啲', '唔做']);
  assert.deepEqual(m.reply_markup.inline_keyboard.flat().map((b) => b.text), ['✍️ 自己答']);
});

test('a goal that was judged again is shown again, and the old message agrees to nothing', async (t) => {
  const { dir, store } = room('Again');
  const p = await phone(t);
  const id = ((g) => (g.goal || g).id)(tool(store, 'propose_goal', { agent: 'commander', title: 'Sell pens', founderWords: 'x', what: 'x', forWhom: 'x', byWhen: 'x', doneLooksLike: 'x', mustNever: 'x' }));
  const judge = (strongerVersion) => tool(store, 'judge_goal', { agent: 'commander', goalId: id, fit: 'x', cost: 'x', risks: 'x', strongerVersion, learn: [], recommendation: 'improve', reason: '好啲' });
  judge('Sell 10 pens');
  await p.round();
  const old = p.find('Sell 10 pens');
  const seen = overview().find((r) => r.name === 'Again').waiting[0];
  judge('Sell 5000 pens, paid by card');
  const now_ = () => store.read('goals').find((g) => g.id === id);
  // Between the look and the press, and on a page that still shows the old one.
  assert.throws(() => goal({ dir, id, choice: 'improve', mark: seen.mark }), /改咗/);
  await p.tap(old, '做改良版');
  assert.equal(now_().status, 'judged');
  assert.equal(now_().improved, undefined);
  assert.equal(p.toasts.at(-1), '呢樣已經處理咗，或者改咗。');
  const fresh = p.find('5000');
  assert.match(fresh.text, /改良版：Sell 5000 pens, paid by card/);
  await p.write('做改良版', old);
  assert.equal(now_().status, 'judged');
  assert.match(p.last().text, /改咗.*冇交/);
  await p.tap(fresh, '做改良版');
  assert.equal(now_().improved, 'Sell 5000 pens, paid by card');
});

test('an answer to "stopped after three tries" goes to that project, not to the one spoken of last', async (t) => {
  const rooms = ['Stuck', 'Other'].map((name) => ({ dir: `/${name}`, name, approvals: [], waiting: [], project: { working: [] } }));
  const p = await phone(t, { overview: () => rooms });
  await p.write('Other 改個標題');
  tell('🛑 【Stuck】「加搜尋」試咗三次都唔得，停低咗。\n原因：太慢', { project: 'Stuck', needs: true });
  await p.round();
  await p.write('試下第二個方法', p.find('試咗三次'));
  assert.deepEqual(p.said.map(([name, text]) => [name, text]), [['Other', 'Other 改個標題'], ['Stuck', '試下第二個方法']]);
  assert.deepEqual(p.said[1][2], { sure: true, named: true, re: '🛑 【Stuck】「加搜尋」試咗三次都唔得，停低咗。 原因：太慢' });
});

test('a task that failed too often: one message, and the answer to it settles it', async (t) => {
  const { store } = room('Fails');
  const p = await phone(t);
  store.update('team', (l) => { l.push({ name: 'maker', role: 'Maker' }); });
  store.update('goals', (l) => { l.push({ id: 'g1', title: 'Ship', status: 'active', milestones: [] }); });
  tool(store, 'create_task', { agent: 'commander', goalId: 'g1', title: '加搜尋', assignTo: 'maker', doneCheck: 'it works' });
  for (let i = 0; i < 3; i += 1) {
    callTool(store, 'get_task_packet', { agent: 'maker' });
    tool(store, 'report_done', { agent: 'maker', taskId: 't1', summary: 'x', evidence: 'e' });
    tool(store, 'verify_task', { agent: 'commander', taskId: 't1', accepted: false, howChecked: '太慢' });
  }
  await p.round();
  await p.round();
  assert.deepEqual(p.messages.filter((m) => m.text.includes('加搜尋')).map((m) => m.text), ['🛑 【Fails】「加搜尋」試咗三次都唔得，停低咗。\n原因：太慢\n想點做，直接覆我。']);
  const m = p.find('加搜尋');
  assert.deepEqual(m.markup.inline_keyboard.flat().map((k) => k.text), ['✍️ 自己答']);
  await p.write('試下第二個方法', m);
  assert.match(m.text, /✓ 你答：試下第二個方法$/);
  assert.deepEqual(p.said, [], 'not told to the project a second time');
  assert.match(inbox(store)[0][1], /stuck task t1/);
  assert.equal(store.read('tasks')[0].answered.text, '試下第二個方法');
  await p.write('再答', m);
  assert.match(p.last().text, /已經處理咗/);
});

test('a stuck task answered on the page before the message went out is not sent', async (t) => {
  let at = new Date(2026, 11, 22, 12, 0).getTime();
  let waiting = [{ kind: 'task', key: 'k1', dir: '/s', id: 't1', who: 'maker', text: '「頁」試咗三次', suggested: '', told: 'stuck:/s:t1:', atMs: at }];
  const p = await phone(t, { clock: () => at, idle: () => 0, overview: () => [{ dir: '/s', name: 'Sat', approvals: [], waiting, project: { working: [] } }] });
  waiting = [{ ...waiting[0], key: 'k2', told: 'stuck:/s:t2:' }];
  tell('🛑 【Sat】「頁」試咗三次', { project: 'Sat', needs: true, key: 'stuck:/s:t2:', at });
  await p.round();
  waiting = [];
  at += 20 * 60e3;
  await p.round();
  assert.deepEqual(p.messages.filter((m) => m.text.includes('Sat')), []);
});

test('a turn that broke off is not told as finished', async (t) => {
  let at = new Date(2026, 11, 22, 12, 0).getTime();
  const names = { [A]: 'Told', [B]: 'Limit', [CMD]: 'Other' };
  const working = Object.entries(names).map(([id, title]) => ({ id, title, doing: 'x' }));
  const project = { working, broke: {} };
  const answers = [];
  const p = await phone(t, { clock: () => at, answer: (x) => { answers.push(x); return '交咗。'; }, overview: () => [{ dir: '/b', name: 'Brk', approvals: [], waiting: [], project }] });
  at += 5 * 60e3;
  await p.round();
  working.length = 0;
  project.broke = { [A]: 'told', [B]: 'limit', [CMD]: 'other' };
  at += 60e3;
  await p.round();
  const seen = () => p.messages.map((m) => m.text).filter((x) => x.includes('【Brk】'));
  assert.deepEqual(seen(), ['⛽️ 【Brk】Limit 撞到用量上限，停咗。', '⚠️ 【Brk】Other 中途斷咗。']);
  // The line about it (rounds.mjs) has a button: the answer goes to that very chat.
  tell('⚠️ 【Brk】Told 中途斷咗，未做完。', { project: 'Brk', needs: true, chat: A, dir: '/b', at });
  await p.round();
  const m = p.last();
  await p.tap(m, '繼續');
  assert.deepEqual(answers, [{ dir: '/b', kind: 'chat', id: A, text: '繼續' }]);
  assert.match(m.text, /✓ 你答：繼續\n交咗。$/);
  // It works again before the message went out.
  delete project.broke[A];
  tell('⚠️ 【Brk】Told 中途斷咗，未做完。', { project: 'Brk', needs: true, chat: A, dir: '/b', at });
  const n = p.messages.length;
  await p.round();
  assert.equal(p.messages.length, n);
  // One that waits for others that do nothing (stalled in rounds.mjs) is not broken: that line does go out.
  tell('⏳ 【Brk】「Told」等緊其他 chat', { project: 'Brk', needs: true, chat: A, dir: '/b', key: 'stalled:x', at });
  await p.round();
  await p.tap(p.find('⏳ 【Brk】'), '繼續');
  assert.equal(answers.length, 2);
});

test('a reply to anything a project wrote goes to that project, and a command stays a command', async (t) => {
  let at = new Date(2026, 11, 22, 12, 0).getTime();
  const working = [{ id: A, title: 'Builder', doing: 'x' }];
  const rooms = ['Blog', 'Shop'].map((name) => ({ dir: `/${name}`, name, approvals: [], waiting: [], project: { working: name === 'Shop' ? working : [] } }));
  const thread = [{ id: 1, kind: 'reply', project: 'Blog', text: 'old' }];
  const p = await phone(t, { clock: () => at, overview: () => rooms, news: () => thread });
  const heardBy = async (m, text) => { p.said.length = 0; await p.write(text, m); return p.said.map(([name, words, how]) => [name, words, how.re]); };
  await p.write('blog 寫篇文');
  thread.push({ id: 2, kind: 'reply', project: 'Shop', text: '做完咗：付款頁' });
  addGoalNews({ kind: 'done', dir: '/Shop', chat: B, title: 'Pay', project: 'Shop', goal: '付款', at });
  tell('💡 【Shop】有個新做法。\n睇下', { project: 'Shop', at });
  at += 5 * 60e3;
  await p.round();
  working.length = 0;
  rooms[1].project.said = { [A]: `登入得返。${'試過晒。'.repeat(150)}如果你想，我可以順手將舊嘅登入掣拎走。` };
  at += 60e3;
  await p.round();
  // All of what it said goes along; of a long one the start and the end, where "take that one away" gets its meaning.
  const [[, , long]] = await heardBy(p.find('✅'), '好，拎走佢');
  assert.match(long, /^✅ 【Shop】Builder 停咗 佢話：登入得返。.* … .*我可以順手將舊嘅登入掣拎走。$/);
  assert.ok(long.length <= 600);
  for (const [word, re] of [['做完咗：付款頁', '【Shop】做完咗：付款頁'], ['🎉', '🎉 【Shop】Pay 做完咗 目標：付款'], ['💡', '💡 【Shop】有個新做法。 睇下']]) assert.deepEqual(await heardBy(p.find(word), '改大隻字'), [['Shop', '改大隻字', re]], word);
  // One from before this was written down, or too long ago: its first words say whose it is. Not when it is about several.
  assert.deepEqual(await heardBy({ id: 5, text: '✅ 【Shop】Old 停咗\n佢話：好' }, '再改'), [['Shop', '再改', '✅ 【Shop】Old 停咗 佢話：好']]);
  assert.deepEqual((await heardBy({ id: 5, text: '【Shop】1 個\n\n【Blog】2 個' }, 'blog 再改')).map(([n]) => n), ['Blog']);
  const m = p.find('🎉');
  assert.deepEqual(await heardBy(m, '規矩：用中文'), []);
  assert.deepEqual(p.last().markup.inline_keyboard[0].map((b) => b.text), ['淨係 Shop', '所有項目']);
  for (const word of ['今日', '清', '記憶 付款', '出門', '狀態']) assert.deepEqual(await heardBy(m, word), [], word);
});

test('how a 做到完 ended is told, also when Telegram looks before the app has closed the turn', async (t) => {
  const { dir, store } = room('Late');
  const A = '66666666-2222-3333-4444-555555555555'; // in no other room of this file
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  t.after(() => { Date.now = real; });
  let at = new Date(2026, 11, 22, 12, 0).getTime();
  const open = (yes) => fs.writeFileSync(path.join(process.env.WAR_ROOM_APP_DIR, 'claude-code-sessions', 'a', 'b', `local_${A}.json`), JSON.stringify({ sessionId: `local_${A}`, recordKind: 'ccd', cliSessionId: A, title: 'Builder', cwd: dir, lastActivityAt: Date.now(), lastAssistantUuid: 'u', postTurnSummaryFor: yes ? 't' : 'u', postTurnSummary: { status_category: 'completed' } }));
  const chat = (event) => seeChat(store, { session_id: A, cwd: dir, prompt: '做到完：付款頁' }, event);
  const p = await phone(t, { clock: () => at });
  const pass = async (ms) => { ahead += ms; at += ms; await p.round(); };
  chat('prompt');
  open(true);
  await pass(6000);
  await pass(5 * 60e3);
  chat('stop');
  addGoalNews({ kind: 'done', dir, chat: A, title: 'Builder', project: 'Late', goal: '付款頁', at });
  open(true);
  await pass(6000);
  open(true);
  await pass(6000);
  open(false);
  for (let i = 0; i < 4; i += 1) await pass(30e3);
  const about = p.messages.filter((m) => /Builder/.test(m.text)).map((m) => m.text);
  assert.deepEqual(about, ['🎉 【Late】Builder 做完咗\n目標：付款頁'], 'once, and not as stopped too');
});

test('a question that was answered elsewhere and is asked again is told again; one that still waits is not', async (t) => {
  let at = new Date(2026, 11, 22, 12, 0).getTime();
  const working = [];
  let waiting = [];
  const p = await phone(t, { clock: () => at, overview: () => [{ dir: '/q', name: 'Quiz', approvals: [], waiting, project: { working } }] });
  const asks = () => [{ kind: 'chat', key: 'k'.repeat(16), id: A, dir: '/q', who: 'Builder', text: '出街未？', atMs: at }];
  const told = () => p.messages.filter((m) => /Builder/.test(m.text)).map((m) => m.text);
  const works = async (mins) => { waiting = []; working.push({ id: A, title: 'Builder', doing: 'x' }); await p.round(); at += mins * 60e3; await p.round(); working.length = 0; };
  waiting = asks();
  await p.round();
  assert.equal(told().length, 1);
  // It is not in the list for a moment, and still the same question.
  const same = waiting;
  waiting = [];
  at += 20 * 60e3;
  await p.round();
  waiting = same;
  await p.round();
  assert.equal(told().length, 1);
  // Answered on the page; it worked and asks once more.
  await works(3);
  waiting = asks();
  at += 60e3;
  await p.round();
  assert.deepEqual(told(), Array(2).fill('🙋 【Quiz】Builder 問：\n出街未？'), 'and not as stopped');
  // At once again: not a third time within ten minutes, and not forgotten either.
  await works(3);
  waiting = asks();
  at += 60e3;
  await p.round();
  assert.equal(told().length, 2);
  at += 10 * 60e3;
  await p.round();
  await p.round();
  assert.deepEqual(told(), Array(3).fill('🙋 【Quiz】Builder 問：\n出街未？'));
});

test('a chat that gave up is told once, not also as stopped', async (t) => {
  let at = new Date(2026, 11, 22, 12, 0).getTime();
  const working = [{ id: A, title: 'Builder', doing: 'x' }];
  const p = await phone(t, { clock: () => at, overview: () => [{ dir: '/g', name: 'Give', approvals: [], waiting: [], project: { working } }] });
  at += 5 * 60e3;
  await p.round();
  working.length = 0;
  tell('⏸ 【Give】Builder 做極都未完：「加搜尋」。', { project: 'Give', needs: true, chat: A, at });
  at += 60e3;
  await p.round();
  at += 60e3;
  await p.round();
  assert.deepEqual(p.messages.map((m) => m.text).filter((x) => x.includes('Builder')), ['⏸ 【Give】Builder 做極都未完：「加搜尋」。']);
});

// Saving in every folder, and naming one that fails, is in rules.test.mjs.
test('a rule: one project or all, the button says which, and the message shows what came of it', async (t) => {
  fs.rmSync(path.join(process.env.WAR_ROOM_HOME, 'brain', 'thread.json'), { force: true });
  const saved = [];
  const rooms = ['X', 'Y'].map((name) => ({ dir: `/${name}`, name, approvals: [], project: { working: [] } }));
  const p = await phone(t, { overview: () => rooms, addRule: (rule) => { if (rule.text === '壞') throw new Error('⚠️ 未記到'); saved.push(rule); return `✅ ${rule.scope}`; } });
  const labels = (m) => m.markup.inline_keyboard.flat().map((b) => b.text);
  const m = await p.write('規矩：用中文');
  assert.deepEqual(labels(m), ['淨係 X', '所有項目', '❌ 唔使']);
  await p.tap(m, '淨係 X');
  assert.match(m.text, /規矩：用中文[\s\S]*✅ one$/);
  assert.equal(m.markup, undefined);
  // Spoken of last on the page, not here.
  addToThread({ from: 'me', kind: 'say', project: 'Y', text: 'x' });
  await p.tap(await p.write('規矩：唔好用紅色'), '所有項目');
  await p.tap(await p.write('規矩：唔好用綠色'), '淨係 Y');
  await p.tap(await p.write('規矩：X：唔好用紫色'), '淨係 X');
  assert.deepEqual(saved, [{ text: '用中文', scope: 'one', project: 'X' }, { text: '唔好用紅色', scope: 'all', project: 'Y' }, { text: '唔好用綠色', scope: 'one', project: 'Y' }, { text: '唔好用紫色', scope: 'one', project: 'X' }]);
  const bad = await p.write('規矩：壞');
  await p.tap(bad, '所有項目');
  assert.match(bad.text, /⚠️ 未記到$/);
  await p.tap(await p.write('規矩：唔要'), '唔使');
  assert.match((await p.write(`規矩：${'字'.repeat(501)}`)).text, /太長/);
  assert.match((await p.write('規矩：密碼係 hunter22')).text, /冇記低/);
  assert.equal(saved.length, 4);
});

test('what a project is: shown on its view, and written only by a reply to the bot\'s own question', async (t) => {
  const { store } = room('Mugs');
  const { describe } = await import('../server/hub.mjs');
  const { writtenCard } = await import('../server/brain.mjs');
  store.update('goals', (g) => { g.push({ id: 'g1', title: '開網店', status: 'active' }); });
  const p = await phone(t, { overview: () => overview().filter((r) => r.name === 'Mugs'), describe });
  await p.write('Mugs 係賣碗嘅');
  assert.equal(writtenCard('Mugs'), null, 'said by itself it is just words to the project');
  assert.equal(p.said.length, 1);
  const list = await p.write('☀️ 今日');
  assert.match(list.text, /【Mugs】開網店（估嘅）\n/);
  await p.tap(list, 'Mugs');
  await p.tap(list, '✏️');
  const ask = p.last();
  assert.match(ask.text, /【Mugs】係乜嘢項目？[\s\S]*開網店/);
  assert.equal(ask.markup.force_reply, true);
  assert.match((await p.write('密碼係 hunter22', ask)).text, /冇記低/);
  assert.equal(writtenCard('Mugs'), null);
  assert.equal((await p.write('Mugs 係賣杯嘅網店', ask)).text, '✓ 記低咗，【Mugs】：賣杯嘅網店');
  assert.deepEqual(writtenCard('Mugs'), { what: '賣杯嘅網店', by: 'founder' });
  assert.equal(p.said.length, 1, 'the reply went to no chat');
  assert.match((await p.write('☀️ 今日')).text, /【Mugs】賣杯嘅網店\n/);
});

test('the button of a rule sent before the update still saves it, for that project', async (t) => {
  const saved = [];
  const p = await phone(t, { overview: () => [{ dir: '/b', dirs: ['/b', '/c'], name: 'X', approvals: [], project: { working: [] } }], addRule: (rule) => { saved.push(rule); return '✅'; } });
  const file = path.join(process.env.WAR_ROOM_HOME, 'telegram-state.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), rules: { abc: { text: '用中文', dirs: ['/b', '/c'] } } }));
  await p.press({ id: 1, text: 'x' }, 'rule:abc');
  assert.deepEqual(saved, [{ text: '用中文', scope: 'one', project: 'X' }]);
});

test('words under a picture are heard; what cannot be looked at is said to be so, once', async (t) => {
  room('Media');
  const p = await phone(t);
  await p.send({ voice: { file_id: 'v' } });
  assert.equal(p.last().text, '聽唔到錄音。用鍵盤個咪講就得。');
  await p.send({ photo: [{}], caption: '呢度壞咗', media_group_id: 'g' });
  assert.deepEqual(p.said.map((x) => x[1]), ['呢度壞咗']);
  assert.match(p.last().text, /附件我睇唔到/);
  const n = p.messages.length;
  await p.send({ photo: [{}], media_group_id: 'g' });
  assert.equal(p.messages.length, n, 'the rest of the same album');
  await p.send({ sticker: {} });
  assert.match(p.last().text, /睇唔到/);
  await p.send({ pinned_message: {} });
  assert.equal(p.messages.length, n + 1, 'Telegram\'s own notes are not answered');
});
