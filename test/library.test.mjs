// One app for every project: its shelf and its tools are read, approved and opened there, not on a page of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-library');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { callTool } = await import('../server/tools.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { startHub } = await import('../server/hub.mjs');
const { PAGE } = await import('../server/hubpage.mjs');
const { register } = await import('../server/engine.mjs');

function room(project, folder = project) {
  const dir = path.join(base, folder);
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project });
  registerProject(store);
  return { dir, store };
}
const call = (store, name, args) => { const r = callTool(store, name, { agent: 'commander', ...args }); assert.ok(!r.error, r.error); };
const shelve = (r, file, text, category) => { fs.writeFileSync(path.join(r.dir, file), text); call(r.store, 'shelve', { path: file, category }); };
async function app(t) {
  const srv = await startHub({ port: 0, token: 'k', host: '127.0.0.1' });
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const at = `http://127.0.0.1:${srv.address().port}`;
  const read = async (r) => ({ status: r.status, ...await r.json() });
  return {
    get: async (p, q = {}) => read(await fetch(`${at}${p}?${new URLSearchParams({ t: 'k', ...q })}`)),
    post: async (p, body, headers = {}) => read(await fetch(`${at}${p}?t=k`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })),
    raw: (p) => fetch(`${at}${p}`),
  };
}
const freePort = () => new Promise((resolve) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

test('the shelf: listed once for a project in two folders, read in the app, marked read', async (t) => {
  const one = room('World', 'world');
  const two = room('World', 'world-copy');
  shelve(one, 'docs/a.md', '# Law\n\nSeeds **grow**. <script>alert(1)</script>', '法則');
  shelve(two, 'docs/a.md', '# Law', '法則');
  shelve(two, 'docs/b.md', '# Lesson', '學習課');
  const other = room('Shop');
  shelve(other, 'docs/c.md', '# Prices', 'x');
  const { get, post, raw } = await app(t);
  const lib = await get('/api/library', { project: 'World' });
  assert.deepEqual(lib.shelf.map((b) => b.title).sort(), ['Law', 'Lesson']);
  assert.equal(lib.here, true);
  const law = lib.shelf.find((b) => b.title === 'Law');
  const open = await get('/api/book', { dir: one.dir, id: 'b1' });
  assert.match(open.html, /<strong>grow<\/strong>/);
  assert.doesNotMatch(open.html, /<script>/, 'nothing in a file runs in the app');
  assert.equal((await post('/api/book', { dir: law.dir, id: law.id, read: true })).read, true);
  assert.equal((await get('/api/library', { project: 'World' })).shelf.find((b) => b.title === 'Law').read, true);
  assert.equal((await post('/api/book', { dir: law.dir, id: law.id, read: false })).read, false);
  // Not a project of War Room, not on the shelf, gone, outside the project, or without the key.
  assert.equal((await get('/api/book', { dir: base, id: 'b1' })).status, 400);
  assert.equal((await get('/api/book', { dir: one.dir, id: 'b9' })).status, 400);
  assert.equal((await get('/api/library', { project: 'Gone' })).status, 400);
  fs.writeFileSync(path.join(base, 'secret.md'), '# Secret');
  one.store.update('shelf', (s) => { s.push({ id: 'b7', path: '../secret.md', title: 'x' }); });
  const outside = await get('/api/book', { dir: one.dir, id: 'b7' });
  assert.equal(outside.status, 400);
  assert.doesNotMatch(JSON.stringify(outside), /Secret/);
  assert.equal((await raw(`/api/library?project=World`)).status, 403);
});

test('a tool runs nothing before the yes, is started from the app, and a changed one needs a new yes', async (t) => {
  const r = room('Lab');
  const port = await freePort();
  fs.writeFileSync(path.join(r.dir, 'serve.mjs'), `import http from 'node:http';import fs from 'node:fs';fs.writeFileSync('pid', String(process.pid));http.createServer((q,s)=>s.end('ok')).listen(${port},'127.0.0.1');setTimeout(()=>process.exit(),30000);`);
  t.after(() => { try { process.kill(Number(fs.readFileSync(path.join(r.dir, 'pid'), 'utf8'))); } catch {} });
  const lessons = { name: 'lessons', title: '學習課', purpose: 'Lessons', url: `http://127.0.0.1:${port}/`, start: 'node serve.mjs', waiting: 'echo ran > ran.txt; echo "Lesson 4: why?"' };
  call(r.store, 'add_feature', lessons);
  const { get, post } = await app(t);
  const tools = async () => (await get('/api/library', { project: 'Lab' })).tools;
  const act = (how, more = {}) => post('/api/tool', { dir: r.dir, name: 'lessons', how, ...more });
  let [tool] = await tools();
  assert.deepEqual([tool.active, tool.up, tool.waiting, tool.runs], [false, false, [], [lessons.start, lessons.waiting]]);
  assert.ok(!fs.existsSync(path.join(r.dir, 'ran.txt')));
  assert.equal((await act('start')).status, 400);
  assert.ok(!fs.existsSync(path.join(r.dir, 'pid')));

  // The tap is for what was on screen.
  call(r.store, 'add_feature', { ...lessons, start: 'node serve.mjs ' + 'again' });
  assert.equal((await act('on', { mark: tool.mark })).status, 400);
  assert.equal((await act('on')).status, 400);
  assert.equal((await tools())[0].active, false);
  assert.equal((await post('/api/tool', { dir: r.dir, name: 'lessons', how: 'on', mark: (await tools())[0].mark }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await act('on', { mark: (await tools())[0].mark })).status, 200);
  [tool] = await tools();
  assert.deepEqual([tool.active, tool.up, tool.waiting], [true, false, ['Lesson 4: why?']]);
  assert.equal((await act('start')).up, true);
  assert.equal((await tools())[0].up, true);
  assert.equal((await act('off')).status, 200);
  assert.deepEqual((({ active, off, up }) => [active, off, up])((await tools())[0]), [false, true, false]);
  assert.equal((await act('start')).status, 400);
});

// The page's own script on just enough of a page to run.
function page(replies) {
  const nodes = {};
  const node = (id) => (nodes[id] ||= { id, value: '', innerHTML: '', textContent: '', addEventListener() {}, classList: { toggle() {} } });
  const p = { sent: [], on: {}, node };
  const document = { getElementById: node, body: { scrollHeight: 0, classList: { toggle() {} } }, activeElement: null, querySelectorAll: () => [], addEventListener: (n, fn) => { p.on[n] = fn; } };
  const context = vm.createContext({
    document, window: { scrollTo() {}, scrollY: 0 }, location: { search: '?t=k' }, URLSearchParams, Date, JSON, String, Number, Math, Set, console, encodeURIComponent, setTimeout() {}, setInterval() {}, alert() {},
    fetch: async (url, o) => { p.sent.push([url, o?.body && JSON.parse(o.body)]); const key = Object.keys(replies).find((k) => url.startsWith(k)); return { ok: true, status: 200, json: async () => (key ? replies[key] : p.data) }; },
  });
  p.run = (code) => vm.runInContext(code, context);
  p.data = { at: new Date().toISOString(), rooms: [], talk: [] };
  p.run(PAGE.match(/<script>([\s\S]*)<\/script>/)[1]);
  p.take = (rooms) => { p.data = { at: new Date().toISOString(), rooms, talk: [] }; context.next = p.data; p.run('take(next)'); };
  return p;
}
const settle = () => new Promise((r) => { setTimeout(r, 10); });
const project = (name) => ({ dir: `/${name}`, name, approvals: [], waiting: [], missed: [], asks: [], project: { goal: null, groups: { working: [], late: [], next: [], done: [] }, working: [], other: [], activity: { working: 0, today: 0, total: 0 } } });
const tool = (x = {}) => ({ dir: '/World', name: 'lessons', title: '學習課', purpose: '', active: true, off: false, mark: 'm', runs: ['npm run learn'], url: 'http://localhost:4820/', canStart: true, up: true, waiting: [], ...x });

test('on screen: a project shows its shelf and tools; a document being read is not swept away by an update', async () => {
  const replies = { '/api/library': { here: true, study: [{ title: 'Learn', read: 1, total: 30 }], tools: [tool()], shelf: [{ dir: '/World', id: 'b1', title: 'Law <1>', category: '法則', read: false }] }, '/api/book': { id: 'b1', title: 'Law <1>', category: '法則', read: false, html: '<p>Seeds</p>' } };
  const p = page(replies);
  p.take([project('World'), project('Shop')]);
  p.run("tab='projects';open='World';draw()");
  await settle();
  const lib = () => p.node('lib').innerHTML;
  assert.match(lib(), /儲物室 · 1/);
  assert.match(lib(), /讀咗 1 \/ 30/);
  assert.match(lib(), /href="http:\/\/localhost:4820\/"[^>]*>打開/);
  p.run("lib.cats['法則']=true;libDraw()");
  assert.match(lib(), /Law &lt;1&gt;/);
  await p.run("openBook({dataset:{dir:'/World',book:'b1'}})");
  assert.match(p.node('main').innerHTML, /<p>Seeds<\/p>/);
  p.take([project('World'), project('Shop'), project('New')]);
  assert.match(p.node('main').innerHTML, /<p>Seeds<\/p>/);
  p.run('closeBook()');
  assert.doesNotMatch(p.node('main').innerHTML, /<p>Seeds<\/p>/);

  // Another project does not show this one's things, and a phone is not given a link that cannot open there.
  p.run("open='Shop';draw()");
  assert.equal(p.run('lib.view'), null);
  p.run(`lib.view=${JSON.stringify({ here: false, tools: [tool()], shelf: [] })};libDraw()`);
  assert.doesNotMatch(lib(), /href=/);
  assert.match(lib(), /要喺 Mac 度開/);
  p.run(`lib.view=${JSON.stringify({ here: true, tools: [tool({ active: false, up: false })], shelf: [] })};libDraw()`);
  assert.match(lib(), /npm run learn/, 'what it runs can be read before the yes');
  assert.match(lib(), />批准</);
  assert.doesNotMatch(lib(), /href=/);
  // What War Room suggests: a feature with one tap, a skill (written by others) with two.
  replies['/api/idea'] = { ok: true, line: '交咗' };
  p.run(`lib.view=${JSON.stringify({ here: true, tools: [], shelf: [], ideas: [{ kind: 'feature', dir: '/World', id: 'i1', title: 'Quiz <b>', why: 'helps' }, { kind: 'skill', dir: '/World', id: 'k1', title: 'quiz-maker', why: 'quiz', status: 'suggested', source: 'anthropics/skills', url: 'https://skills.sh/x', stars: 900, known: true }] })};libDraw()`);
  assert.match(lib(), /Quiz &lt;b&gt;/);
  assert.match(lib(), /第三方寫嘅/);
  const button = (kind, id) => `{dataset:{idea:'yes',kind:'${kind}',id:'${id}',dir:'/World'},textContent:'x',classList:{add(){},remove(){}},closest:()=>({querySelector:()=>({})})}`;
  const asked = () => p.sent.filter(([u]) => u.startsWith('/api/idea')).map(([, b]) => b.id);
  await p.run(`ideaButton(${button('feature', 'i1')})`);
  assert.deepEqual(asked(), ['i1']);
  await p.run(`globalThis.k=${button('skill', 'k1')};ideaButton(k)`);
  assert.deepEqual(asked(), ['i1']);
  await p.run('ideaButton(k)');
  assert.deepEqual(asked(), ['i1', 'k1']);
});

test('a new war-room page keeps off the ports the projects use for their own pages', () => {
  const world = room('Ports');
  fs.mkdirSync(path.join(world.dir, '.claude'));
  fs.writeFileSync(path.join(world.dir, '.claude', 'launch.json'), JSON.stringify({ configurations: [{ name: 'sim', port: 4821 }] }));
  call(world.store, 'add_feature', { name: 'lessons', title: 'Lessons', url: 'http://localhost:4820/' });
  assert.deepEqual(['First', 'Second'].map((n) => register(room(n).dir).port), [4818, 4822]); // 4819 is the phone page
  fs.writeFileSync(path.join(world.dir, '.claude', 'launch.json'), 'not json');
  assert.equal(register(room('Third').dir).port, 4821, 'a file it cannot read stops nothing');
});
