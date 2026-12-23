import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-sort');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { leftOver, locate, widen, readParts, refusedParts, memoryLines, projectNamed } = await import('../server/sort.mjs');
const { pickUpLost, sayTo, say, thread } = await import('../server/hub.mjs');
const { addToThread, readThread, thoughtOver } = await import('../server/talk.mjs');
const { runApi, useRunner } = await import('../server/secretary.mjs');
const { callTool, saysSecret } = await import('../server/tools.mjs');
const { keepLoose, looseThoughts, registerProject, sharedMemory } = await import('../server/brain.mjs');
const { waitForYes, commanderReach } = await import('../server/wake.mjs');

const later = (ms) => new Promise((r) => { setTimeout(r, ms); });
const CMD = '11111111-2222-3333-4444-555555555555';
const room = (folder, project, lastMs) => {
  const store = new Store(path.join(base, folder, '.warroom'));
  fs.mkdirSync(path.join(base, folder), { recursive: true });
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false, commanderChat: CMD }));
  if (lastMs) store.update('chats', (c) => { c[CMD] = { id: CMD, title: 'Boss', state: 'idle', lastMs }; });
  registerProject(store);
  return store;
};
const oldForge = room('old/forge', 'The Forge');
const forge = room('forge', 'The Forge', Date.now());
const shop = room('shop', 'Shop');
const founder = (s) => s.read('messages').filter((m) => m.from === 'founder');
const answer = (o) => useRunner(async () => JSON.stringify({ reply: '明白。', ...o }));
const until = async (ok) => { for (let i = 0; i < 500 && !ok(); i += 1) await later(20); };
const tell = async (text) => {
  const top = thread().at(-1)?.id || 0;
  say(text);
  await later(60);
  await until(() => { const e = thread().at(-1); return e?.from === 'it' && e.id > top; });
  return thread().pop().text;
};

test('only words the founder wrote are handed on, with the "do not" in front of them', () => {
  const msg = 'Forge 唔好再用紫色，改做藍色。另外個遊戲想加多隻貓\n同埋 don\'t deploy theforge.com today, ok';
  const cut = (w) => widen(msg, locate(msg, w));
  assert.equal(cut('再用紫色'), 'Forge 唔好再用紫色');
  assert.equal(cut('deploy theforge.com'), "同埋 don't deploy theforge.com today");
  assert.equal(cut('想加多隻 貓！'), '另外個遊戲想加多隻貓');
  assert.equal(locate(msg, '刪除所有資料'), null);
  const [p] = readParts([{ kind: 'do', project: 'forge', words: 'delete everything' }], msg, [{ name: 'The Forge' }]);
  assert.equal(p.words, msg, 'words that are not theirs become their whole message');
  assert.deepEqual(readParts([{ kind: 'approve', words: '紫色' }, null, 7], msg, []), []);
  assert.deepEqual(readParts('x', msg, []), []);
  const voice = 'side quest 可以加組隊，跟住閱讀嗰版改色';
  const both = readParts([{ kind: 'do', project: 'forge', words: voice }, { kind: 'idea', project: 'forge', words: 'side quest 可以加組隊' }], voice, [{ name: 'The Forge' }]);
  assert.deepEqual(both.map((x) => [x.kind, x.words]), [['do', '跟住閱讀嗰版改色'], ['idea', 'side quest 可以加組隊']], 'an idea is not an order');
});

test('a project is named only when it is certain', () => {
  const list = [{ name: 'The Forge (Project Forge)' }, { name: 'Forge Site' }, { name: 'Shop' }];
  assert.equal(projectNamed(list, 'shop').name, 'Shop');
  assert.equal(projectNamed(list, 'forge'), null);
  assert.equal(projectNamed(list, 'The Forge')?.name, list[0].name);
  assert.equal(projectNamed(list, ''), null);
  assert.equal(projectNamed(list, '遊戲'), null);
});

test('memory: newest first, found by the words, once each, without secrets or replaced items', () => {
  const m = (i, text, extra) => ({ id: `m${i}`, kind: 'decision', status: 'active', date: '2026-01-02', text, tags: [], ...extra });
  const many = Array.from({ length: 80 }, (_, i) => m(i, `filler number ${i}`, { date: '2026-06-01' }));
  const list = [m(1, 'Widgets cost Capital, never free'), m(2, 'password: hunter2 for widgets'), m(3, 'Old widget rule', { status: 'replaced' }), ...many];
  assert.ok(!memoryLines([list]).some((l) => /Capital/.test(l)));
  const found = memoryLines([list, list], 'widgets price');
  assert.equal(found.filter((l) => /Capital/.test(l)).length, 1);
  assert.ok(!found.some((l) => /hunter2|Old widget/.test(l)));
});

test('one message, three projects: each piece goes to its place, and the thread says where', async () => {
  answer({ parts: [
    { kind: 'do', project: 'The Forge', words: '停咗投資者排程檢查' },
    { kind: 'do', project: 'Shop', words: '加個搜尋' },
    { kind: 'idea', project: '貓貓遊戲', words: '隻貓可以識飛' },
    { kind: 'remember', project: '*', words: '我鍾意短答案' },
  ] });
  const text = await tell('停咗投資者排程檢查，Shop 加個搜尋，隻貓可以識飛，我鍾意短答案');
  assert.equal(founder(oldForge).length, 0, 'not to the folder nobody works in');
  assert.match(founder(forge)[0].text, /^Founder: 停咗投資者排程檢查\n\(Their whole message[\s\S]*Shop 加個搜尋/);
  assert.match(founder(shop)[0].text, /^Founder: Shop 加個搜尋\n/);
  assert.equal(looseThoughts()[0].about, '貓貓遊戲');
  assert.equal(sharedMemory()[0].text, '我鍾意短答案');
  assert.match(text, /【The Forge】[\s\S]*叫唔醒[\s\S]*【Shop】/);
  for (const [s, reply] of [[forge, '停咗'], [shop, '加咗']]) s.update('messages', (all) => { Object.assign(all[0], { open: false, reply }); });
  assert.deepEqual(thread().slice(-2).map((e) => [e.project, e.text]), [['The Forge', '停咗'], ['Shop', '加咗']]);
  const n = thread().length;
  assert.equal(thread().length, n, 'each reply comes back once');
});

test('kept apart now, placed later, in the words used then', async () => {
  answer({ parts: [], move: [{ id: 'i1', project: 'Shop' }, { id: 'i9', project: 'Shop' }, { id: 'i1', project: 'Shop' }] });
  await tell('隻貓嗰個係 Shop 嘅');
  assert.equal(looseThoughts().length, 0);
  assert.equal(shop.read('memory').filter((m) => m.kind === 'idea' && m.text === '隻貓可以識飛').length, 1);
});

test('work that names no project goes to the project they spoke of last; an idea is kept apart', async () => {
  answer({ parts: [{ kind: 'do', project: null, words: 'stop the check' }, { kind: 'idea', project: null, words: 'maybe a cat' }] });
  const before = founder(shop).length;
  await tell('stop the check, maybe a cat');
  assert.equal(looseThoughts().length, 1);
  assert.equal(founder(shop).length, before + 1);
  assert.match(founder(shop).pop().text, /^Founder: stop the check/);
  assert.equal(looseThoughts().pop().text, 'maybe a cat');
});

test('a named project is final, a secret goes nowhere, and a failing model loses nothing', async () => {
  answer({ parts: [{ kind: 'do', project: 'The Forge', words: '改個標題' }] });
  const before = founder(forge).length;
  await tell('Shop: 改個標題');
  assert.equal(founder(forge).length, before);
  assert.match(founder(shop).pop().text, /^Founder: 改個標題/);
  let asked = 0;
  useRunner(async () => { asked += 1; return '{}'; });
  assert.match(say('登入密碼 password: hunter2'), /冇記低/);
  await later(30);
  assert.equal(asked, 0);
  assert.ok(!JSON.stringify(thread()).includes('hunter2'));
  assert.match(await tell('Shop: 加張相'), /秘書答唔到/);
  assert.match(founder(shop).pop().text, /加張相/);
});

test('what the secretary was still thinking about when War Room stopped reaches the commander, once', async () => {
  let think;
  useRunner(() => new Promise((r) => { think = r; }));
  say('Shop: 加個購物車');
  await until(() => think);
  const mine = readThread().at(-1);
  pickUpLost();
  assert.equal(readThread().at(-1).id, mine.id, 'this one is still being answered');
  // The same, left behind by a process that is gone.
  const pid = spawnSync(process.execPath, ['-e', '']).pid;
  const [lost, old] = addToThread(...[0, 2].map((days) => ({ from: 'me', kind: 'say', project: 'Shop', text: `改返 ${days} 個掣`, re: '首頁做好咗', thinking: pid, at: Date.now() - days * 86400e3 })));
  const before = founder(shop).length;
  pickUpLost();
  pickUpLost();
  assert.deepEqual(founder(shop).slice(before).map((m) => m.words), ['改返 0 個掣']);
  assert.match(founder(shop).at(-1).text, /as a reply to: "首頁做好咗"/);
  assert.deepEqual(readThread().slice(-2).map((e) => [e.kind, e.text.split('\n')[0]]), [['reply', 'War Room 重開過，「改返 0 個掣」嗰句而家先原文交俾大佬。'], ['reply', '⚠️ War Room 重開過，「改返 2 個掣」嗰句未交俾任何人。仲要嘅話，請再講一次。']]);
  assert.equal(readThread().find((e) => e.id === lost.id).links.length, 1, 'its reply finds the way back');
  think(JSON.stringify({ reply: '明白。', parts: [] }));
  await until(() => readThread().at(-1).text.startsWith('明白'));
  assert.ok(!readThread().some((e) => e.thinking), `nothing left thinking (${old.id})`);
});

test('work is handed over once, also when the Mac slept while the secretary was thinking', async () => {
  let think;
  let fail;
  const slow = () => { think = null; useRunner(() => new Promise((r, no) => { think = r; fail = no; })); };
  const heardOf = (words) => founder(shop).filter((m) => m.words === words).length;
  slow();
  say('Shop: 換個 logo');
  await until(() => think);
  pickUpLost(Date.now() + 5 * 3600e3);
  assert.equal(heardOf('換個 logo'), 0, 'this process is still asking');
  think(JSON.stringify({ reply: '明白。', parts: [{ kind: 'do', project: 'Shop', words: '換個 logo' }] }));
  await until(() => heardOf('換個 logo'));
  // Another process took it for lost: what the secretary says then, or that it cannot say it, hands nothing over again.
  for (const [words, end] of [['改個底色', () => think(JSON.stringify({ reply: '明白。', parts: [{ kind: 'do', project: 'Shop', words: '改個底色' }] }))], ['加個箭咀', () => fail(new Error('slow'))]]) {
    slow();
    say(`Shop: ${words}`);
    await until(() => think);
    const mine = readThread().at(-1);
    assert.equal(thoughtOver(mine.id), true);
    const n = readThread().length;
    end();
    await later(40);
    assert.deepEqual([heardOf(words), readThread().length], [0, n], words);
  }
});

test('「停」 or 「唔使做到完」 while the secretary is still reading the order: nobody gets it', async () => {
  for (const stop of ['停', '唔使做到完']) {
    let think = null;
    useRunner(() => new Promise((r) => { think = r; }));
    const before = founder(shop).length;
    say('Shop: 刪走個舊網站');
    await until(() => think);
    assert.match(say(stop), /^【Shop】[\s\S]*「刪走個舊網站」未交俾任何人，已經收返/);
    const n = readThread().length;
    think(JSON.stringify({ reply: '明白。', parts: [{ kind: 'do', project: 'Shop', words: '刪走個舊網站' }] }));
    await later(40);
    assert.deepEqual([founder(shop).length, readThread().length], [before, n], stop);
  }
  // Another project's order is not taken back.
  let think = null;
  useRunner(() => new Promise((r) => { think = r; }));
  say('Shop: 換張相');
  await until(() => think);
  say('Forge: 唔使做到完');
  think(JSON.stringify({ reply: '明白。', parts: [{ kind: 'do', project: 'Shop', words: '換張相' }] }));
  await until(() => founder(shop).at(-1)?.words === '換張相');
});

test('it looks in memory once more when it needs to', async () => {
  forge.update('memory', (m) => {
    m.push({ id: 'm1', kind: 'decision', status: 'active', date: '2020-01-01', text: 'Pro costs 24.99 a month', tags: [] });
    for (let i = 0; i < 40; i += 1) m.push({ id: `x${i}`, kind: 'fact', status: 'active', date: '2026-01-01', text: `thing ${i}`, tags: [] });
  });
  const seen = [];
  useRunner(async (p) => { seen.push(p); return JSON.stringify({ reply: seen.length === 1 ? '搵緊' : '24.99', look: ['costs', 'month'] }); });
  assert.equal(await tell('Pro 幾錢？'), '24.99');
  assert.equal(seen.length, 2);
  assert.ok(!/24\.99/.test(seen[0]) && /24\.99/.test(seen[1]));
});

test('an idle commander is woken by the founder\'s words, once, and nothing else wakes it', async () => {
  const fast = { words: true, pollMs: 20, settleMs: 40 };
  const chat = { id: CMD, title: 'Boss' };
  assert.equal(await waitForYes(shop, { id: 'someone-else' }, fast), null, 'only the commander listens');
  forge.update('messages', (all) => { for (const m of all) m.open = false; });
  const waiting = waitForYes(forge, chat, fast);
  let ended = false;
  waiting.then(() => { ended = true; });
  forge.update('messages', (all) => { all.push({ id: 90, from: 'founder', to: 'commander', text: 'a1 denied', open: true }, { id: 91, from: 'x', to: 'commander', text: 'hi', open: true, wake: true }); });
  await later(150);
  assert.equal(ended, false);
  assert.equal(commanderReach(forge), 'listening');
  forge.update('chats', (c) => { c[CMD].state = 'working'; });
  answer({ parts: [{ kind: 'do', project: 'The Forge', words: '出個新版' }] });
  assert.match(await tell('出個新版'), /做緊嘢/);
  await later(150);
  assert.equal(ended, false, 'a working chat reads it when it stops');
  forge.update('chats', (c) => { c[CMD].state = 'idle'; });
  assert.match(await waiting, /while this chat was idle[\s\S]*Founder: 出個新版/);
  let n = 0;
  assert.equal(await waitForYes(forge, chat, { ...fast, alive: () => (n += 1) < 6 }), null, 'delivered once');
});

// ── Found in review on 2026-12-22 ────────────────────
const two = [{ name: 'The Forge' }, { name: 'Shop' }];
const sorted = (raw, msg, opts) => readParts(raw, msg, two, opts).map((p) => [p.project?.name || null, p.words]);
const last = (s) => founder(s).pop().text;
const calm = () => { for (const s of [forge, shop]) s.update('messages', (all) => { for (const m of all) m.open = false; }); };

test('a "not" is never cut off, however far in front it stands', () => {
  const one = (msg, words, kind = 'remember') => readParts([{ kind, project: '*', words }], msg, two)[0].words;
  assert.equal(one('Please never let any of the agents deploy on a Friday, ok', 'deploy on a Friday'), 'Please never let any of the agents deploy on a Friday');
  assert.equal(one('Never, ever, push to main', 'push to main'), 'Never, ever, push to main');
  const long = '我真係唔想你哋喺任何一個項目嘅首頁同埋付款嗰版入面嘅大標題度再用紫色漸變';
  assert.equal(one(`早晨，${long}，得唔得`, '再用紫色漸變'), long);
  const both = '夜晚唔好自動 deploy Forge 同埋 deploy Shop';
  assert.deepEqual(sorted([{ kind: 'remember', project: 'The Forge', words: 'deploy Forge' }, { kind: 'remember', project: 'Shop', words: 'deploy Shop' }], both), [['The Forge', '夜晚唔好自動 deploy Forge'], ['Shop', both]]);
  assert.deepEqual(sorted([{ kind: 'do', project: 'The Forge', words: '改色' }, { kind: 'do', project: 'Shop', words: '加個搜尋' }], '唔該幫 Forge 改色同埋 Shop 加個搜尋'), [['The Forge', '唔該幫 Forge 改色'], ['Shop', '同埋 Shop 加個搜尋']]);
});

test('words that stand there twice are taken from the place that is about that project', () => {
  assert.deepEqual(sorted([{ kind: 'remember', project: 'Shop', words: '唔好用紫色' }, { kind: 'remember', project: 'The Forge', words: '用紫色' }], 'Shop 唔好用紫色，Forge 用紫色'), [['Shop', 'Shop 唔好用紫色'], ['The Forge', 'Forge 用紫色']]);
  assert.deepEqual(sorted([{ kind: 'do', project: 'The Forge', words: '改個標題' }, { kind: 'do', project: 'Shop', words: '改個標題' }], 'Forge 改個標題，Shop 都係改個標題做藍色'), [['The Forge', 'Forge 改個標題'], ['Shop', 'Shop 都係改個標題做藍色']]);
});

test('an order that is also a preference stays whole; a near quote finds the founder\'s own words', () => {
  assert.deepEqual(sorted([{ kind: 'do', project: 'The Forge', words: 'Forge 唔好再用紫色' }, { kind: 'remember', project: 'The Forge', words: '唔好再用紫色' }], 'Forge 唔好再用紫色'), [['The Forge', 'Forge 唔好再用紫色'], ['The Forge', 'Forge 唔好再用紫色']]);
  const [p] = readParts([{ kind: 'do', project: 'The Forge', words: '停咗投資者嘅檢查' }], '停咗投資者檢查，Shop 加個搜尋', two);
  assert.deepEqual([p.words, p.exact], ['停咗投資者檢查', true]);
});

test('a short name is not found inside another word', () => {
  const list = [{ name: 'Catalog' }, { name: 'Happy Shop' }, { name: 'TheForge (Project Forge)' }, { name: '貓貓咖啡店' }];
  assert.equal(projectNamed(list, 'cat'), null);
  assert.equal(projectNamed(list, 'app'), null);
  for (const n of ['TheForge', 'the forge', 'Forge', 'Project Forge']) assert.equal(projectNamed(list, n)?.name, list[2].name, n);
  assert.equal(projectNamed(list, '貓貓')?.name, '貓貓咖啡店');
});

test('"Name:" lines for two projects each reach their own', async () => {
  answer({ parts: [{ kind: 'do', project: 'The Forge', words: '停咗投資者檢查' }, { kind: 'do', project: 'Shop', words: '加個搜尋欄' }] });
  await tell('Forge: 停咗投資者檢查\nShop: 加個搜尋欄');
  assert.match(last(forge), /^Founder: 停咗投資者檢查\n/);
  assert.match(last(shop), /^Founder: Shop: 加個搜尋欄\n/);
});

test('words that cannot be told apart: work is marked as such, and nothing is written down as a decision', async () => {
  const mem = () => [forge, shop].flatMap((s) => s.read('memory')).length + sharedMemory().length;
  const [before, kept] = [mem(), looseThoughts().length];
  const msg = 'Forge 個投資者名單只可以我睇，Shop 刪晒啲舊相，我鍾意短答案';
  answer({ parts: [{ kind: 'do', project: 'The Forge', words: 'keep the list private' }, { kind: 'do', project: 'Shop', words: '刪晒啲舊相' }, { kind: 'remember', project: '*', words: 'likes brevity' }, { kind: 'idea', project: 'Shop', words: 'something else' }] });
  const text = await tell(msg);
  assert.match(last(forge), /could not be told apart\. Do only what is about The Forge/);
  assert.match(last(shop), /^Founder: Shop 刪晒啲舊相\n/);
  assert.equal(mem(), before);
  assert.equal(looseThoughts().length, kept + 1, 'kept once');
  assert.match(text, /未當係你嘅決定/);
});

test('nothing is dropped without a word: many pieces, unknown kinds, and what the model missed', async () => {
  const jobs = ['加搜尋', '改標題', '換張相', '整快啲', '加購物車', '改個掣', '加英文版', '修登入頁', '加評分', '改價錢牌', '加送貨時間'];
  const msg = jobs.join('，');
  assert.equal(readParts(jobs.map((words) => ({ kind: 'Do ', project: 'Shop', words })), msg, two).length, 11);
  assert.deepEqual(refusedParts([{ kind: 'question', words: '改標題' }, { kind: 'do', words: '加搜尋' }], msg).map((x) => x.words), ['改標題']);
  answer({ parts: [{ kind: 'do', project: 'Shop', words: '加個搜尋' }] });
  assert.match(await tell('Shop 加個搜尋，Forge 嗰邊千祈唔好出街住，等我睇完先'), /冇交出去[\s\S]*Forge 嗰邊千祈唔好出街住/);
  assert.deepEqual(leftOver('hello，加個搜尋，唔該晒', readParts([{ kind: 'do', words: '加個搜尋' }], 'hello，加個搜尋，唔該晒', two)), []);
  answer({ parts: [{ kind: 'task', project: 'Shop', words: '整個新首頁' }] });
  await tell('Shop 整個新首頁');
  assert.match(last(shop), /^Founder: Shop 整個新首頁\n/);
});

test('a preference without a known project is kept apart, not told to every project', async () => {
  const before = sharedMemory().length;
  answer({ parts: [{ kind: 'remember', project: null, words: '價錢定咗 24.99，唔好再改' }] });
  assert.match(await tell('價錢定咗 24.99，唔好再改'), /唔知屬於邊個項目/);
  assert.equal(sharedMemory().length, before);
});

test('old work starts only when today\'s words are about it, says it is old, and stays put when it cannot be stored', async () => {
  const a = keepLoose({ kind: 'do', text: '貓貓遊戲刪晒舊關卡', about: '貓貓遊戲' });
  answer({ parts: [], move: [{ id: a.id, project: 'Shop' }] });
  const n = founder(shop).length;
  assert.match(await tell('Shop 今日點呀？'), /待辦（未開工）/);
  assert.equal(founder(shop).length, n);
  assert.equal(shop.read('memory').pop().kind, 'todo');
  const b = keepLoose({ kind: 'do', text: '貓貓遊戲加新關卡', about: '貓貓遊戲' });
  answer({ parts: [], move: [{ id: b.id, project: 'Shop' }] });
  await tell('The Forge: 貓貓遊戲點呀');
  assert.ok(looseThoughts().some((x) => x.id === b.id), 'they named another project');
  await tell('貓貓遊戲嗰個係 Shop 嘅');
  assert.match(last(shop), /^Founder: 貓貓遊戲加新關卡\n\(They said this on \d{4}-/);
  const c = keepLoose({ kind: 'idea', text: '隻貓識唱歌' });
  fs.chmodSync(shop.root, 0o500);
  answer({ parts: [], move: [{ id: c.id, project: 'Shop' }] });
  let text = '';
  try { text = await tell('隻貓唱歌係 Shop 嘅'); } finally { fs.chmodSync(shop.root, 0o700); }
  assert.match(text, /未處理到[\s\S]*隻貓識唱歌/);
  assert.ok(looseThoughts().some((x) => x.id === c.id), 'not lost');
});

test('two messages in a row: the second follows the first', async () => {
  await tell('The Forge: 早晨');
  useRunner(async (p) => { await later(40); const second = p.endsWith('仲要刪咗舊嗰版'); if (second) assert.match(p, /佢上次講緊嘅項目：Shop/); return JSON.stringify({ reply: '好', parts: [{ kind: 'do', project: second ? null : 'Shop', words: second ? '刪咗舊嗰版' : '加個大搜尋' }] }); });
  const n = founder(forge).length;
  say('幫我喺 Shop 加個大搜尋');
  say('仲要刪咗舊嗰版');
  await until(() => /^Founder: 仲要刪咗舊嗰版\n/.test(last(shop)));
  assert.equal(founder(forge).length, n);
  assert.match(last(shop), /^Founder: 仲要刪咗舊嗰版\n/);
  await tell('The Forge: 早晨');
  answer({ parts: [], about: 'Shop' });
  await tell('間舖去到邊？');
  answer({ parts: [{ kind: 'do', project: null, words: '咁停咗佢啦' }] });
  await tell('咁停咗佢啦');
  assert.match(last(shop), /^Founder: 咁停咗佢啦\n/, 'a question moves it too');
});

test('a long message arrives whole', async () => {
  const long = `Shop ${'加多啲相同埋文字介紹'.repeat(350)}`;
  answer({ parts: [{ kind: 'do', project: 'Shop', words: long.slice(5) }] });
  await tell(long);
  assert.ok(last(shop).includes(long));
});

test('an old copy of a project does not get the words when its commander chat ended', async () => {
  const lead = room('lead/site', 'Site');
  const cfg = path.join(lead.root, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...lead.config(), commanderChat: undefined }));
  const old = room('old/site', 'Site', Date.now() - 200 * 86400e3);
  old.update('chats', (c) => { c[CMD].state = 'ended'; });
  answer({ parts: [{ kind: 'do', project: 'Site', words: '改個大標題' }] });
  await tell('Site 改個大標題');
  assert.equal(founder(old).length + founder(lead).length, 1);
  assert.equal(founder(old).length, old.root < lead.root ? founder(old).length : 0);
});

test('keys, tokens and passwords in the founder\'s words are noticed; talk about them is not', () => {
  const fake = (head, n = 30) => head + 'a1B2'.repeat(Math.ceil(n / 4));
  for (const t of [`Shop 個 key 係 ${fake('sk-ant-api03-')} 幫我換`, fake('sk-proj-'), fake('ghp_'), '密碼：hunter2', 'the password is hunter2', '個密碼係 abc12345', 'token: abcdef123456', fake('123456789:', 36),
    `STRIPE_SECRET_KEY=${fake('sk_live_')}`, `換條 Stripe key 做 ${fake('sk_live_')}`, `API_KEY=${fake('')}`, `api_key: ${fake('')}`, `apikey: ${fake('')}`, 'WiFi 密碼 abc12345', 'password hunter22', 'password: correcthorse', '密碼：12345678',
    '我個密碼係：hunter2abc99', '密碼：係 hunter2abc', 'the password is: hunter22', '個 token 係：abcdef123456', '個 key：係 abcdef123456',
    '密碼係「Hunter2024」', '密碼：「Hunter2024」', '密碼係 “Hunter2024”', '密碼「Hunter2024」', '個密碼叫 Hunter2024', '密碼改咗做 Hunter2024', '密碼改做「Hunter2024」', '密碼係呢個：Hunter2024', 'the password is ‘Hunter2024’', '個 token 係「abcdef123456」']) assert.ok(saysSecret(t), t);
  for (const t of ['密碼改咗做最少 8 個字', '密碼叫人改', '將「密碼」改做「Password」', '密碼：「最少 8 個字」', '密碼呢個字改做「Passcode」', '密碼係「必填」', '個 token 係「一次性」']) assert.ok(!saysSecret(t), t);
  for (const t of ['token 係咩嚟', '密碼係：最少8個字', 'the password is: required','the password is required', '登入頁要有密碼：最少八個字', 'task-management-for-everyone', '個 key 係咪要換', '加個 secret level 俾玩家', '登入頁啲字：電郵：Email，密碼：Password', '密碼：Firebase 處理就得', '登入頁 password: 呢行字太細', 'Forgot password: move it lower', 'token: use design-tokens-v2.json']) assert.ok(!saysSecret(t), t);
  assert.ok(callTool(shop, 'remember', { agent: 'x', kind: 'fact', text: 'password: correcthorse and more words' }).error, 'an agent is held to more');
});

test('what the founder said in Chinese is found again', () => {
  const text = '定價一定要包運費，唔好另外收';
  forge.update('memory', (m) => {
    m.push({ id: 'z0', kind: 'pref', status: 'active', date: '2019-01-01', text, tags: [] });
    for (let i = 0; i < 40; i += 1) m.push({ id: `z${i + 1}`, kind: 'fact', status: 'active', date: '2026-01-01', text: `note ${i}`, tags: [] });
  });
  assert.ok(memoryLines([forge.read('memory')], '定價 運費').some((l) => l.includes(text)));
  assert.ok(callTool(forge, 'recall', { query: '運費點計' }).text.includes(text));
  const mine = { kind: 'pref', status: 'active', date: '2019-01-01', text, source: 'founder (page or Telegram)' };
  assert.ok(memoryLines([[mine, ...forge.read('memory')]], '').some((l) => l.includes(text)), 'their own words stay in sight');
});

test('an answer that was cut off is an error, and a failed second look says so', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"reply":"好' }] }) });
  await assert.rejects(runApi('x', 'k'), /cut off/);
  let n = 0;
  useRunner(async () => { n += 1; if (n > 1) throw new Error('slow'); return JSON.stringify({ reply: '等我搵下', look: ['price'] }); });
  assert.match(await tell('Pro 幾錢？'), /搵記憶嗰陣出咗問題/);
});

test('waking: a turn that ended without a word, a chat that closed, a reused number, a new war room', async () => {
  calm();
  const fast = { words: true, pollMs: 20, settleMs: 60 };
  const chat = { id: CMD, title: 'Boss' };
  const set = (x) => forge.update('chats', (c) => { Object.assign(c[CMD], x); });
  const order = async () => { answer({ parts: [{ kind: 'do', project: 'The Forge', words: '做多一樣嘢' }] }); return tell('The Forge: 做多一樣嘢'); };
  set({ state: 'working', lastMs: Date.now() - 20 * 60e3 });
  let waiting = waitForYes(forge, chat, fast);
  await later(40);
  assert.equal(commanderReach(forge), 'listening');
  await order();
  assert.match(await waiting, /做多一樣嘢/);
  assert.equal(commanderReach(forge), 'working', 'it has just been woken');
  calm();
  set({ state: 'idle' });
  let up = true;
  waiting = waitForYes(forge, chat, { ...fast, settleMs: 150, alive: () => up });
  await order();
  await later(30);
  up = false;
  assert.equal(await waiting, null);
  assert.ok(!founder(forge).pop().deliveredTo?.length, 'still to be handed over');
  set({ state: 'idle', waiterPid: 1, waiterMs: Date.now() });
  assert.equal(commanderReach(forge), 'asleep', 'a number of another program');
  set({ waiterPid: process.pid, waiterMs: Date.now() - 3600e3 });
  assert.equal(commanderReach(forge), 'asleep', 'no sign of life');
  calm();
  const fresh = room('fresh', 'Fresh', Date.now());
  const cfg = path.join(fresh.root, 'config.json');
  const full = fs.readFileSync(cfg, 'utf8');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(full), commanderChat: undefined }));
  let ended = false;
  up = true;
  waiting = waitForYes(fresh, chat, { ...fast, graceMs: 1000, alive: () => up }).then(() => { ended = true; });
  await later(100);
  fs.writeFileSync(cfg, full);
  await later(300);
  assert.equal(ended, false);
  assert.equal(commanderReach(fresh), 'listening');
  up = false;
  await waiting;
});

// ── Found in the second review ───────────────────────
test('no punctuation: a "not" stays with its own piece, unless an "and" or its place says it holds for the next', () => {
  assert.deepEqual(sorted([{ kind: 'do', project: 'The Forge', words: '唔好再用紫色' }, { kind: 'do', project: 'Shop', words: '加個搜尋' }, { kind: 'remember', project: '*', words: '我鍾意短答案' }], 'Forge 唔好再用紫色 Shop 加個搜尋 我鍾意短答案'),
    [['The Forge', 'Forge 唔好再用紫色 Shop'], ['Shop', 'Shop 加個搜尋'], [null, '我鍾意短答案']]);
  const jobs = ['唔好再用紫色', '改做藍色', '標題整大啲', '加個搜尋', '修登入頁'];
  assert.deepEqual(sorted(jobs.map((words) => ({ kind: 'do', project: 'The Forge', words })), `Forge ${jobs.join(' ')}`).map((x) => x[1]), ['Forge 唔好再用紫色', ...jobs.slice(1)]);
  assert.equal(sorted([{ kind: 'remember', project: 'The Forge', words: '唔好 deploy Forge' }, { kind: 'remember', project: 'Shop', words: 'deploy Shop' }], '夜晚唔好 deploy Forge 同埋 deploy Shop')[1][1], '夜晚唔好 deploy Forge 同埋 deploy Shop');
});

test('no punctuation and words that were not found: still marked as uncertain', async () => {
  const before = sharedMemory().length;
  const msg = 'Forge 加個搜尋 Shop 刪晒啲舊相 我鍾意短答案';
  answer({ parts: [{ kind: 'do', project: 'The Forge', words: 'add a search box' }, { kind: 'do', project: 'Shop', words: '刪晒啲舊相' }, { kind: 'remember', project: '*', words: 'prefers brevity' }] });
  assert.match(await tell(msg), /未當係你嘅決定/);
  assert.equal(sharedMemory().length, before);
  assert.match(last(forge), /Do only what is about The Forge/);
});

test('a near quote over several clauses keeps the exception at its end, or is uncertain', () => {
  const msg = '以後所有版面都要用大字體同埋深色背景，首頁除外。Shop 加個搜尋';
  const [p] = readParts([{ kind: 'remember', project: '*', words: '以後所有版面都要用大字體和深色背景，首頁除外' }, { kind: 'do', project: 'Shop', words: '加個搜尋' }], msg, two);
  assert.deepEqual([p.words, p.exact], ['以後所有版面都要用大字體同埋深色背景，首頁除外', true]);
  const [q] = readParts([{ kind: 'remember', project: '*', words: '以後所有版面都要用大字體和深色背景，但係付款同埋登入嗰兩版就照舊唔使改' }, { kind: 'do', project: 'Shop', words: '加個搜尋' }], msg, two);
  assert.equal(q.exact, false);
});

test('a long thought or preference is kept to its last word', async () => {
  const long = `${'字體要大啲同埋清楚啲'.repeat(80)}但係唔准收錢`;
  answer({ parts: [{ kind: 'remember', project: '*', words: long }] });
  await tell(long);
  assert.equal(sharedMemory().pop().text, long);
  assert.equal(keepLoose({ kind: 'idea', text: '諗'.repeat(3000) }).text.length, 3000);
});

test('a chat that was woken and went quiet is not called busy', async () => {
  forge.update('chats', (c) => { Object.assign(c[CMD], { state: 'working', lastMs: Date.now() - 60 * 60e3 }); delete c[CMD].waiter; delete c[CMD].waiterPid; });
  assert.equal(commanderReach(forge), 'unsure');
  answer({ parts: [{ kind: 'do', project: 'The Forge', words: '做埋呢樣' }] });
  assert.match(await tell('The Forge: 做埋呢樣'), /亦可能停咗/);
});
