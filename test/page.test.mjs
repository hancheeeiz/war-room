// The phone page: one queue for everything that waits, answers from it, and words that survive an update.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-page');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { callTool } = await import('../server/tools.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { say, startHub, thread } = await import('../server/hub.mjs');
const { PAGE } = await import('../server/hubpage.mjs');

function room(project) {
  const dir = path.join(base, project);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false }));
  registerProject(store);
  return { dir, store };
}
const tool = (store, name, args) => { const r = callTool(store, name, args); assert.ok(!r.error, r.error); return JSON.parse(r.text); };
const heard = (store) => store.read('messages').filter((m) => m.from === 'founder').map((m) => m.text);

test('over HTTP: an answer and a choice change the project, words for a project go there, too much is refused whole', async (t) => {
  const shop = room('Shop');
  const blog = room('Blog');
  const srv = await startHub({ port: 0, token: 'k', host: '127.0.0.1' });
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const post = async (p, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}?t=k`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };

  tool(shop.store, 'ask_founder', { agent: 'designer', question: 'Dark or light?', suggested: 'dark' });
  const asked = await post('/api/answer', { dir: shop.dir, kind: 'question', id: 'm1', text: 'light' });
  assert.equal(asked.status, 200);
  assert.ok(asked.line);
  assert.ok(shop.store.read('memory').some((m) => m.kind === 'decision' && /light/.test(m.text)));
  shop.store.update('goals', (g) => { g.push({ id: 'g1', title: 'Mugs', status: 'judged', verdict: { recommendation: 'later' } }); });
  assert.deepEqual(await post('/api/goal', { dir: shop.dir, id: 'g1', choice: 'later' }), { status: 200, ok: true, line: '記低咗：遲啲先做。' });
  assert.equal(shop.store.read('goals')[0].status, 'later');

  say('Shop: 加個掣');
  const before = heard(shop.store).length;
  assert.equal((await post('/api/say', { text: '寫篇新文', project: 'Blog' })).status, 200);
  assert.match(heard(blog.store).at(-1), /寫篇新文/);
  assert.equal(heard(shop.store).length, before, 'although Shop was spoken of last');
  const lines = thread().length;
  const unknown = await post('/api/say', { text: 'x', project: 'Gone' });
  assert.deepEqual([unknown.status, unknown.error], [400, '搵唔到呢個項目，未交出去。']);
  const long = await post('/api/say', { text: '字'.repeat(4001) });
  assert.deepEqual([long.status, long.error], [400, '太長（最多 4000 字），請分開講。']);
  assert.equal(thread().length, lines, 'nothing of it is passed on');
  assert.equal((await post('/api/say', { text: '字'.repeat(4000) })).status, 200);
});

test('nobody without the key can bring the page down', async (t) => {
  const token = 'k'.repeat(32);
  const srv = await startHub({ port: 0, token, host: '127.0.0.1' });
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const { port } = srv.address();
  // As many characters as the key, in more bytes; and an address that is none.
  const get = (path_, headers = {}) => new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: path_, headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject); });
  assert.equal(await get(`/?t=${encodeURIComponent('杯'.repeat(32))}`), 403);
  assert.equal(await get('/', { 'x-war-room-token': 'é'.repeat(32) }), 403);
  assert.equal(await get('//'), 400);
  assert.equal(await get(`/?t=${token}`), 200);
});

// The page's own script, on just enough of a page to run.
function page({ reply = () => ({}) } = {}) {
  const nodes = {};
  const node = (id) => (nodes[id] ||= { id, value: '', innerHTML: '', textContent: '', addEventListener() {}, classList: { toggle() {} } });
  const p = { area: null, sent: [], on: {}, node };
  const document = {
    getElementById: node, body: { scrollHeight: 0, classList: { toggle() {} } }, activeElement: null,
    querySelectorAll: (s) => (s === '#main textarea' && p.area ? [p.area] : []),
    addEventListener: (name, fn) => { p.on[name] = fn; },
  };
  const context = vm.createContext({
    document, window: { scrollTo() {} }, location: { search: '?t=k' }, URLSearchParams, Date, JSON, String, Number, Math, console, encodeURIComponent,
    setTimeout: (fn, ms) => { p.later = [...(p.later || []), { fn, ms }]; }, setInterval() {}, alert: (x) => { p.alert = x; },
    fetch: async (url, options) => { p.sent.push([url, options?.body && JSON.parse(options.body)]); const r = reply(url); if (!r) throw new TypeError('Failed to fetch'); return { ok: !r.error, status: r.error ? 400 : 200, json: async () => (url.startsWith('/api/overview') ? p.data : r) }; },
  });
  p.data = { at: new Date().toISOString(), rooms: [], talk: [] };
  p.document = document;
  p.run = (code) => vm.runInContext(code, context);
  // The names a browser keeps for itself: a script that declares one of them at its top level does not run at all.
  p.run("for(const k of ['top','window','document','location'])Object.defineProperty(globalThis,k,{value:globalThis[k],configurable:false})");
  p.run(PAGE.match(/<script>([\s\S]*)<\/script>/)[1]);
  p.take = (rooms, talk = []) => { p.data = { at: new Date().toISOString(), rooms, talk }; context.next = p.data; p.run('take(next)'); };
  p.main = () => node('main').innerHTML;
  p.head = () => node('head').textContent;
  return p;
}
const project = (name, extra = {}) => ({ dir: `/${name}`, name, approvals: [], waiting: [], missed: [], asks: [], project: { goal: null, groups: { working: [], late: [], next: [], done: [] }, working: [], other: [], activity: { working: 0, today: 0, total: 0 } }, ...extra });
const ask = (id, askedMs, kind = 'approve') => ({ id, dir: '/a', who: 'w', title: `do ${id}`, kind, askedMs, risks: [] });
const question = (key, atMs, extra = {}) => ({ kind: 'question', key, dir: '/a', id: key, who: 'Website', text: `what ${key}?`, suggested: '', atMs, ...extra });
const order = (p) => p.run('queue().map(x=>x.a?x.a.id:x.w.key).join()');

test('the queue: every kind, the newest first, rules last, and what was put off after those', () => {
  const p = page();
  p.take([project('a', { approvals: [ask('p2', 200), ask('r1', undefined, 'rule'), ask('p5', 500)], waiting: [question('q4', 400), { kind: 'goal', key: 'g3', dir: '/a', id: 'g3', text: 'Mugs', atMs: 300, recommendation: 'improve', suggested: 'Better mugs', reason: 'cheap' }] }), project('b', { waiting: [question('q1', 100)] })]);
  assert.equal(order(p), 'p5,q4,g3,p2,q1,r1');
  assert.equal(p.head(), '有 6 件事等你。');
  assert.match(p.main(), /之後仲有 5 件/);
  p.run("later.push('p5/a');draw()");
  assert.equal(order(p), 'q4,g3,p2,q1,r1,p5');
  p.take([project('a', { waiting: Array.from({ length: 12 }, (_, i) => question(`q${i}`, i + 1)) })]);
  assert.match(p.main(), /仲有 3 件未列出。/);
  p.take([project('a')]);
  assert.equal(p.head(), '冇嘢等你。');
});

test('what the founder has begun stays in front of what came in since, unless they put it off', () => {
  const p = page();
  const rm = { ...ask('rm', 1, 'delete'), items: [{ path: '/a/x', kind: 'file' }, { path: '/a/y', kind: 'file' }] };
  p.take([project('a', { approvals: [rm, ask('new', 9)] })]);
  assert.equal(order(p), 'new,rm');
  p.run("ticks['rm@/a']={1:true}");
  assert.equal(order(p), 'rm,new');
  p.run("ticks['rm@/a']={1:false}");
  assert.equal(order(p), 'new,rm');
  p.run("ticks['rm@/a']={1:true};later.push('rm/a')");
  assert.equal(order(p), 'new,rm');
});

test('a card that a newer one just replaced does not take the tap meant for it', async () => {
  const p = page({ reply: () => ({ ok: true }) });
  const decided = () => p.sent.filter(([url]) => url.startsWith('/api/decide')).map((x) => x[1].id);
  const no = (id) => { const b = { dataset: { i: id, d: '/a', y: '0' }, textContent: '拒絕', classList: { contains: () => false } }; return p.on.click({ target: { closest: (s) => (s === 'button[data-i]' || s === '.card.next button' ? b : null) } }); };
  p.take([project('a', { approvals: [ask('old', 1)] })]);
  p.take([project('a', { approvals: [ask('old', 1), ask('new', 2)] })]);
  assert.equal(order(p), 'new,old');
  await no('new');
  assert.deepEqual(decided(), [], 'the finger was on its way to the old card');
  p.run('turned-=1000');
  await no('new');
  assert.deepEqual(decided(), ['new']);

  // The Talk tab shows only what asks for a yes: a question in front of it is not on that screen.
  p.run("tab='talk';draw()");
  const asked = question('q9', 9);
  p.take([project('a', { approvals: [ask('t1', 3)], waiting: [asked] })]);
  p.run('turned=0');
  p.take([project('a', { approvals: [ask('t1', 3), ask('t2', 4)], waiting: [asked] })]);
  assert.match(p.main(), /do t2/);
  await no('t2');
  assert.deepEqual(decided(), ['new']);
  p.run('turned=0');
  p.take([project('a', { approvals: [ask('t2', 4)], waiting: [asked, question('q10', 10)] })]);
  await no('t2');
  assert.deepEqual(decided(), ['new', 't2'], 'the same card is still there');
});

test('the Mac cannot be reached: it says so in Chinese, that this is old, and goes away when it is back', async () => {
  let up = false;
  const p = page({ reply: () => (up ? {} : null) });
  await p.run('load()');
  assert.equal(p.head(), '未連到');
  assert.match(p.node('lost').textContent, /^連唔到部 Mac：.*自己更新。$/);
  assert.doesNotMatch(p.node('lost').textContent, /舊資料/, 'nothing old is on screen yet');
  up = true;
  p.data.rooms = [project('a', { approvals: [ask('p1', 1)] })];
  await p.run('load()');
  assert.equal(p.node('lost').hidden, true);
  assert.equal(p.head(), '有 1 件事等你。');
  up = false;
  await p.run('load()');
  assert.equal(p.head(), '有 1 件事等你。');
  assert.equal(p.node('lost').hidden, false);
  assert.match(p.node('lost').textContent, /舊資料，而家撳唔到掣/);
  assert.match(PAGE, /\.lost #main \.b[^}]*pointer-events:none/);
});

test('what may be deleted is described in Chinese', () => {
  const p = page();
  p.take([project('a', { approvals: [{ ...ask('rm', 1, 'delete'), items: [{ path: '/a/old', kind: 'folder', size: '最少 40.1 MB' }, { path: '/a/n.md', kind: 'file', size: '2 KB' }, { path: '/a/x*', kind: 'pattern' }] }] })]);
  assert.deepEqual([...p.main().matchAll(/<div class="s">([^<]*)</g)].map((m) => m[1]), ['資料夾 · 最少 40.1 MB', '檔案 · 2 KB', '符合嘅全部']);
});

test('a card per kind, with everything from outside escaped', () => {
  const p = page();
  p.take([project('<i>', { waiting: [question('q1', 1, { who: '<b>', text: '<img src=x>', suggested: '"yes" & <no>' })] })]);
  for (const raw of ['<img', '<no>', '<i>', '"yes"', '<b> 問']) assert.ok(!p.main().includes(raw), raw);
  assert.match(p.main(), /&lt;img src=x&gt;[\s\S]*建議[\s\S]*data-do="sug"[\s\S]*<textarea[\s\S]*data-do="send"/);
  p.take([project('a', { waiting: [question('q2', 1)] })]);
  assert.ok(!p.main().includes('data-do="sug"'), 'no suggestion, no button for it');
  p.take([project('a', { waiting: [{ kind: 'goal', key: 'g', dir: '/a', id: 'g', text: 'Mugs', atMs: 3, recommendation: 'later', reason: 'busy', suggested: '' }] })]);
  assert.match(p.main(), /Mugs[\s\S]*建議：<b>遲啲先做<\/b>，因為 busy/);
  assert.deepEqual([...p.main().matchAll(/data-do="(\w+)"/g)].map((m) => m[1]), ['keep', 'later', 'drop']);
});

test('a task that failed too often: one thing in the queue, with a box to answer in', async () => {
  const p = page();
  p.take([project('a', { waiting: [{ kind: 'task', key: 't', dir: '/a', id: 't1', who: 'maker', text: '「頁」試咗三次都唔得', suggested: '', atMs: 1 }] })]);
  assert.equal(p.head(), '有 1 件事等你。');
  assert.match(p.main(), /tag t-task">卡住<[\s\S]*試咗三次[\s\S]*maker[\s\S]*<textarea[\s\S]*data-do="send"/);
  assert.ok(!/maker 問|data-do="sug"/.test(p.main()));
});

test('half an answer is not lost to an update, and the newest is drawn afterwards', () => {
  const p = page();
  p.take([project('a', { waiting: [question('q1', 1)] })]);
  p.area = { value: '', dataset: { w: 'q1/a' } };
  p.document.activeElement = p.area; // the founder has tapped the box
  p.take([project('a', { waiting: [question('q1', 1), question('q2', 2)] })]);
  assert.equal(p.head(), '有 1 件事等你。', 'not while it has the keyboard');
  p.area.value = '一半';
  p.on.input({ target: { closest: () => p.area } });
  p.document.activeElement = null;
  p.on.focusout();
  p.later.at(-1).fn();
  assert.equal(p.head(), '有 1 件事等你。', 'nor while it holds words');
  p.run('draw()'); // another tab and back
  assert.match(p.main(), /<textarea[^>]*>一半<\/textarea>/);
  p.area.value = '';
  p.on.focusout();
  p.later.at(-1).fn();
  p.take(p.data.rooms);
  assert.equal(p.head(), '有 2 件事等你。');
});

test('sending an answer: what was on screen goes, the line it gets back is shown, a refusal keeps the words', async () => {
  let out = { error: '入面好似有密碼' };
  const p = page({ reply: () => out });
  p.take([project('a', { waiting: [question('q1', 2, { suggested: 'dark' }), question('q2', 1)] })]);
  const err = {};
  p.area = { value: '光', dataset: { w: 'q1/a' } };
  const card = { querySelector: (s) => (s === 'textarea' ? p.area : err), querySelectorAll: () => [] };
  const tap = (how) => p.on.click({ target: { closest: (s) => (s === 'button[data-do]' ? { dataset: { w: 'q1/a', do: how }, closest: () => card } : null) } });
  // Not for ever: a page that never answers must fail this test, not keep the whole run alive.
  const until = async (f) => { const end = Date.now() + 10e3; while (!f()) { assert.ok(Date.now() < end, 'the page never got there'); await new Promise((r) => { setImmediate(r); }); } };
  await tap('send');
  await until(() => err.textContent);
  assert.equal(err.textContent, '入面好似有密碼');
  assert.equal(p.area.value, '光');
  out = null;
  err.textContent = '';
  await tap('send');
  await until(() => err.textContent);
  assert.match(err.textContent, /^傳唔到/);
  out = { line: '⚠️ 佢瞓咗。開返「Website」講句嘢，佢就會收到。' };
  // Something newer came in meanwhile, but what they agree to is what they read.
  p.take([project('a', { waiting: [question('q2', 2)] })]);
  await tap('sug');
  await until(() => /瞓咗/.test(p.main()));
  assert.deepEqual(p.sent.filter(([u]) => u.startsWith('/api/answer')).at(-1)[1], { dir: '/a', kind: 'question', id: 'q1', text: 'dark' });
  assert.match(p.main(), /知道/, 'it asks something of them, so it stays until they have read it');
  p.area = null;
  p.on.click({ target: { closest: (s) => (s === 'button[data-ok]' ? {} : null) } });
  assert.match(p.main(), /what q2\?/);
});

test('Talk opens at the newest line, the other tabs at the top', () => {
  const p = page();
  p.take([project('a')], [{ id: 1, from: 'me', at: 1, text: 'old' }, { id: 2, from: 'it', at: 2, text: 'new' }]);
  p.run('var went=[];window.scrollTo=(x,y)=>went.push(y);document.body.scrollHeight=900');
  const go = (name) => { p.on.click({ target: { closest: (s) => (s === 'button[data-tab]' ? { dataset: { tab: name } } : null) } }); return p.run('went.splice(0).pop()'); };
  assert.deepEqual([go('talk'), go('projects'), go('talk')], [900, 0, 900], 'also the second time, with nothing new');
});

test('a chat on a 做到完 has ⏹ in its row, and says what came of it', async () => {
  let out = { error: '唔得' };
  const p = page({ reply: () => out });
  const on = { id: 'c1', title: '<Site>', stop: '/a', agoMs: 1 };
  const working = [on, { id: 'c2', title: 'Other', agoMs: 1 }];
  const groups = { working: [], late: [], next: [], done: [] };
  p.take([project('a', { project: { goal: null, groups, working, other: working, activity: { working: 2, today: 2, total: 2 } } })]);
  assert.equal(p.main().match(/data-stop="\/a" data-c="c1"/g).length, 1);
  p.run("tab='projects';open='a';draw()");
  assert.equal(p.main().match(/data-stop=/g).length, 1);
  const button = { dataset: { stop: '/a', c: 'c1' } };
  await p.run('stop')(button);
  assert.deepEqual([p.alert, button.disabled], ['唔得', false]);
  out = { line: '叫咗佢停。' };
  await p.run('stop')(button);
  assert.match(button.outerHTML, /叫咗佢停。/);
  assert.deepEqual(p.sent.filter(([u]) => u.startsWith('/api/stop')).at(-1)[1], { dir: '/a', id: 'c1' });
});

test('規矩：… is not sent as work: it is saved for one project or for all, with a button', async () => {
  let out = { error: '唔得' };
  const p = page({ reply: () => out });
  const [words, bar, send] = ['words', 'rule', 'send'].map((id) => p.node(id));
  const talk = [{ id: 1, at: 1, from: 'me', kind: 'say', project: 'Blog', text: 'x' }, { id: 2, at: 2, from: 'me', kind: 'rule', project: 'War Room', text: '規矩：y' }];
  p.take([project('Shop'), project('Blog')], talk);
  p.run("tab='talk';draw()");
  assert.equal(bar.hidden, true);
  words.value = '規矩：用<b>中文';
  p.run('ruleBar()');
  assert.deepEqual([bar.hidden, send.hidden], [false, true]);
  assert.match(bar.innerHTML, /data-room="Blog">淨係 Blog<[\s\S]*所有項目/, 'the project they spoke of last');
  await p.run('send()');
  assert.equal(p.sent.filter(([u]) => u.startsWith('/api/say')).length, 0, 'Enter does not send it as work');
  const tap = (dataset) => p.on.click({ target: { closest: (s) => (s === 'button[data-rule]' ? { dataset } : null) } });
  const until = async (f) => { while (!f()) await new Promise((r) => { setImmediate(r); }); };
  tap({ rule: 'all' });
  await until(() => p.alert);
  assert.equal(p.alert, '唔得');
  assert.equal(words.value, '規矩：用<b>中文', 'refused: the words stay');
  out = { ok: true };
  tap({ rule: 'one', room: 'Blog' });
  await until(() => !words.value);
  assert.deepEqual(p.sent.filter(([u]) => u.startsWith('/api/rule')).map(([, b]) => b), [{ text: '用<b>中文', scope: 'all' }, { text: '用<b>中文', scope: 'one', project: 'Blog' }]);
  assert.deepEqual([bar.hidden, send.hidden], [true, false]);
  // In a project's own box it is that project.
  p.run("tab='projects';open='Shop';draw()");
  words.value = '規矩: z';
  p.run('ruleBar()');
  assert.match(bar.innerHTML, /淨係 Shop/);
  words.value = '個規矩：點改？';
  p.run('ruleBar()');
  assert.equal(send.hidden, false);
});

test('what a project is stands under its name, and the founder can write it there', async () => {
  let out = { error: '太長' };
  const p = page({ reply: () => out });
  const shop = (card, more) => { const r = project('Shop'); return { ...r, project: { ...r.project, card, ...more } }; };
  const tap = (how, card) => p.on.click({ target: { closest: (s) => (s === 'button[data-card]' ? { dataset: { card: how }, closest: () => card } : null) } });
  const until = async (f) => { while (!f()) await new Promise((r) => { setImmediate(r); }); };
  p.take([shop({ what: '<b>杯', guess: true }, { late: [{ id: 'm1', title: 'Two', due: '2026-01-02', other: true }] }), project('Old')]);
  assert.match(p.head(), /^1 個里程碑落後/, 'a late date of any goal counts');
  p.run("tab='projects';draw()");
  assert.match(p.main(), /<b>Shop<\/b><div class="proj">&lt;b&gt;杯 <span class="n">（估嘅）/);
  p.run("open='Shop';draw()");
  assert.match(p.main(), /&lt;b&gt;杯[\s\S]*其他目標落後 · 1[\s\S]*Two/);
  tap('edit');
  assert.match(p.main(), /<textarea rows="3" data-w="card:Shop">&lt;b&gt;杯<\/textarea>/);
  const err = { textContent: '' };
  const box = { querySelector: (s) => (s === 'textarea' ? { value: ' 賣杯 ' } : err) };
  tap('save', box);
  await until(() => err.textContent);
  assert.equal(err.textContent, '太長');
  assert.match(p.main(), /textarea/);
  out = { ok: true };
  p.data.rooms[0].project.card = { what: '賣杯', by: 'founder' };
  tap('save', box);
  await until(() => !p.main().includes('textarea'));
  assert.deepEqual(p.sent.filter(([u]) => u.startsWith('/api/card')).map(([, b]) => b), [{ project: 'Shop', text: '賣杯' }, { project: 'Shop', text: '賣杯' }]);
  assert.match(p.main(), />賣杯</);
  tap('edit');
  p.run("tab='today';open=null;draw();tab='projects';open='Shop';draw()");
  assert.doesNotMatch(p.main(), /textarea/, 'left and came back: closed');
  // A guess that only repeats the goal right below is not said twice.
  p.take([shop({ what: 'G', guess: true }, { goal: { title: 'G', pct: 0, done: 0, total: 0 } })]);
  assert.match(p.main(), /未有介紹/);
});

test('記住咗啲乜: closed until opened, searched without losing the keyboard, and each item can go and come back', async () => {
  let view = { items: [], more: 0, removed: [] };
  let refuse = false;
  const p = page({ reply: (url) => (url.startsWith('/api/memory?t=k') && !refuse ? view : refuse ? { error: '搵唔到呢樣嘢。' } : { ok: true }) });
  const until = async (f) => { while (!f()) await new Promise((r) => { setImmediate(r); }); };
  const list = p.node('memlist');
  const read = () => p.sent.filter(([u, b]) => u.startsWith('/api/memory') && !b).map(([u]) => decodeURIComponent(u));
  const tap = (dataset) => { const b = { dataset }; p.on.click({ target: { closest: (s) => (s === 'button[data-mem]' ? b : null) } }); return b; };
  p.take([project('Shop')]);
  p.run("tab='projects';open='Shop';draw()");
  assert.match(p.main(), /▸ 記住咗啲乜/);
  assert.doesNotMatch(p.main(), /memlist|關於我/);
  assert.equal(read().length, 0, 'nothing is read before it is opened');
  const item = (id, more) => ({ dir: '/Shop', id, project: 'Shop', kind: '待辦', text: `<b>${id}`, who: '你講', date: '2026-12-01', times: 1, ...more });
  view = { items: [item('m1', { ticks: true }), item('m2', { kind: '問題', who: 'w', times: 5, old: true })], more: 3, removed: [item('m3', { removed: '唔要咗', back: true }), item('m4', { removed: '已經唔用', back: false })] };
  tap({ mem: 'toggle' });
  await until(() => /仲有 3 樣/.test(list.innerHTML));
  assert.deepEqual(read(), ['/api/memory?t=k&project=Shop']);
  assert.ok(!list.innerHTML.includes('<b>m1'));
  assert.deepEqual([...list.innerHTML.matchAll(/data-mem="(\w+)" data-dir="\/Shop" data-id="(\w+)"/g)].map((m) => m.slice(1).join()), ['done,m1', 'forgotten,m1', 'forgotten,m2', 'active,m3']);
  assert.match(list.innerHTML, /問題 · w · 2026-12-01 · 出現咗 5 次 · 舊嘢/);

  tap({ mem: 'forgotten', dir: '/Shop', id: 'm1' });
  view = { ...view, more: 0, items: [] };
  await until(() => /未記住任何嘢/.test(list.innerHTML));
  assert.deepEqual(p.sent.find(([, b]) => b)[1], { dir: '/Shop', id: 'm1', status: 'forgotten' });
  refuse = true;
  const b = tap({ mem: 'active', dir: '/Shop', id: 'm3' });
  await until(() => /搵唔到呢樣嘢/.test(list.innerHTML));
  assert.equal(b.disabled, false);
  refuse = false;

  // Typing in the search box: an update does not take it away, and only the last words are looked up.
  const box = { dataset: { find: '1' }, value: '付' };
  const type = () => p.on.input({ target: { closest: (s) => (s === 'input[data-find]' ? box : null) } });
  p.document.activeElement = box;
  type();
  box.value = '付款';
  type();
  p.take([project('Shop'), project('New')]);
  p.document.activeElement = null;
  for (const { fn } of p.later.slice(-2)) fn();
  assert.deepEqual(read().slice(-1), ['/api/memory?t=k&project=Shop&q=付款']);
  assert.ok(!read().some((u) => u.endsWith('q=付')));
  p.run('draw()');
  assert.match(p.main(), /data-find="1"[^>]*value="付款"/);
  p.run("tab='today';draw();tab='projects';draw()");
  assert.doesNotMatch(p.main(), /memlist/, 'left and came back: closed');
});

test('關於我 stands above the projects, is written there, and a refusal keeps the words', async () => {
  let out = { error: '太長' };
  const p = page({ reply: (url) => (url.startsWith('/api/memory') ? { items: [], more: 0, removed: [], about: '我<b>' } : out) });
  const until = async (f) => { while (!f()) await new Promise((r) => { setImmediate(r); }); };
  const tap = (how, card) => p.on.click({ target: { closest: (s) => (s === 'button[data-mem]' ? { dataset: { mem: how }, closest: () => card } : null) } });
  p.take([project('Shop')]);
  p.run("tab='projects';draw()");
  assert.doesNotMatch(p.main(), /data-mem="write"/, 'not before the text is here, or it would be overwritten unseen');
  await until(() => p.node('about').innerHTML);
  assert.match(p.node('about').innerHTML, /我&lt;b&gt;[\s\S]*data-mem="write"/);
  tap('write');
  assert.match(p.main(), /關於我[\s\S]*<textarea rows="8" data-w="about">我&lt;b&gt;<\/textarea>[\s\S]*每個做到邊/);
  const err = {};
  const card = { querySelector: (s) => (s === 'textarea' ? { value: ' 我係阿明 ' } : err) };
  tap('save', card);
  await until(() => err.textContent);
  assert.equal(err.textContent, '太長');
  assert.match(p.main(), /textarea/);
  out = { ok: true };
  tap('save', card);
  await until(() => !p.main().includes('textarea'));
  assert.deepEqual(p.sent.filter(([u]) => u.startsWith('/api/profile')).at(-1)[1], { text: '我係阿明' });
  assert.match(p.main(), /我係阿明/);
});

test('a project has its own box: its name goes with the words, and half a line is not carried to another', async () => {
  let ok = false;
  const p = page({ reply: () => (ok ? { ok: true } : { error: '唔得' }) });
  const words = p.node('words');
  p.take([project('Shop'), project('Blog')]);
  assert.equal(p.node('say').hidden, true);
  p.run("tab='projects';open='Blog';draw()");
  assert.equal(p.node('say').hidden, false);
  assert.equal(words.placeholder, '講俾 Blog 聽');
  words.value = '寫篇文';
  p.take([project('New'), project('Shop'), project('Blog')]);
  assert.equal(p.head(), 'Blog', 'also when the list changes');
  p.run("tab='talk';draw()");
  assert.equal(words.value, '');
  p.run("tab='projects';open='Blog';draw()");
  assert.equal(words.value, '寫篇文');
  await p.run('send()');
  assert.equal(p.alert, '唔得');
  assert.equal(words.value, '寫篇文', 'refused: the words stay');
  ok = true;
  await p.run('send()');
  assert.deepEqual(p.sent.filter(([u]) => u.startsWith('/api/say')).at(-1)[1], { text: '寫篇文', project: 'Blog' });
  assert.equal(p.run('tab'), 'talk');
  assert.equal(words.value, '');
  words.value = '字'.repeat(4001);
  const n = p.sent.length;
  await p.run('send()');
  assert.match(p.alert, /太長/);
  assert.equal(p.sent.length, n);
  assert.equal(words.value.length, 4001);
});
