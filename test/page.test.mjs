// The phone page: one queue for everything that waits, answers from it, and words that survive an update.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('the queue: every kind, the oldest first, rules last, and what was put off after those', () => {
  const p = page();
  p.take([project('a', { approvals: [ask('p2', 200), ask('r1', undefined, 'rule'), ask('p5', 500)], waiting: [question('q4', 400), { kind: 'goal', key: 'g3', dir: '/a', id: 'g3', text: 'Mugs', atMs: 300, recommendation: 'improve', suggested: 'Better mugs', reason: 'cheap' }] }), project('b', { waiting: [question('q1', 100)] })]);
  assert.equal(order(p), 'q1,p2,g3,q4,p5,r1');
  assert.equal(p.head(), '有 6 件事等你。');
  assert.match(p.main(), /之後仲有 5 件/);
  p.run("later.push('q1/a');draw()");
  assert.equal(order(p), 'p2,g3,q4,p5,r1,q1');
  p.take([project('a', { waiting: Array.from({ length: 12 }, (_, i) => question(`q${i}`, i + 1)) })]);
  assert.match(p.main(), /仲有 3 件未列出。/);
  p.take([project('a')]);
  assert.equal(p.head(), '冇嘢等你。');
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
  p.take([project('a', { waiting: [question('q1', 1, { suggested: 'dark' }), question('q2', 2)] })]);
  const err = {};
  p.area = { value: '光', dataset: { w: 'q1/a' } };
  const card = { querySelector: (s) => (s === 'textarea' ? p.area : err), querySelectorAll: () => [] };
  const tap = (how) => p.on.click({ target: { closest: (s) => (s === 'button[data-do]' ? { dataset: { w: 'q1/a', do: how }, closest: () => card } : null) } });
  const until = async (f) => { while (!f()) await new Promise((r) => { setImmediate(r); }); };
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
