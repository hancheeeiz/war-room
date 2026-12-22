// What each project is, in one line: written by the founder or a chat, else guessed without a model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-card');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_NO_PUSH = '1';
process.env.WAR_ROOM_HOME = path.join(base, 'home');
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { CARD_MOST, registerProject, writtenCard } = await import('../server/brain.mjs');
const { updateShared } = await import('../server/shared.mjs');
const { cardOf, projectView } = await import('../server/projectview.mjs');
const { brief, callTool } = await import('../server/tools.mjs');
const { describe, overview, startHub } = await import('../server/hub.mjs');
const { snapshot } = await import('../server/secretary.mjs');

const room = (name, folder = name) => {
  const dir = path.join(base, folder);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false }));
  registerProject(store);
  return { dir, store };
};
const save = (store, text, more) => callTool(store, 'remember', { agent: 'worker', kind: 'fact', about: 'project', text, ...more });
const readme = (dir, ...lines) => fs.writeFileSync(path.join(dir, 'README.md'), lines.join('\n'));
const day = (n) => { const d = new Date(Date.now() + n * 86400e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('nobody wrote it: what the goal is about, else its title, else the README; else nothing', () => {
  const { dir, store } = room('Guess');
  const card = () => cardOf('Guess', store);
  assert.equal(card(), null);
  readme(dir, '# Guess', '', 'A shop for *hand-made* [mugs](https://x.y).', 'Open daily.');
  assert.deepEqual(card(), { what: 'A shop for hand-made mugs. Open daily.', guess: true });
  store.update('goals', (g) => { g.push({ id: 'g0', title: 'Dropped', status: 'dropped' }, { id: 'g1', title: '開網店', status: 'active' }); });
  assert.deepEqual(card(), { what: '開網店', guess: true });
  store.update('goals', (g) => { g[1].intake = { what: '賣手造杯嘅\n網店' }; });
  assert.deepEqual(card(), { what: '賣手造杯嘅 網店', guess: true });
  // The main goal is the one with a plan, as on the page.
  store.update('goals', (g) => { g.push({ id: 'g2', title: 'Main', status: 'active', milestones: [{ id: 'm1', title: 'M', checks: [] }] }); });
  assert.equal(card().what, 'Main');
  save(store, '賣杯');
  assert.deepEqual(card(), { what: '賣杯', by: 'chat' });
});

test('the README: the first plain words, whatever stands before them', () => {
  const { dir, store } = room('Readme');
  const first = (...lines) => { readme(dir, ...lines); return cardOf('Readme', store)?.what; };
  assert.equal(first('---', 'title: x', '---', '<!-- note -->', '<p align="center"><img src="a"></p>', '', '[![ci](a)](b) ![x](y)', '', 'Name', '====', '', '- one', '- two', '', '| a | b |', '|---|---|', '', '> quote', '', '```sh', 'npm i', '', 'npm test', '```', '', '1. first', '', 'Plain words with snake_case.', '', 'More.'), 'Plain words with snake_case.');
  assert.equal(first('# Only a title'), undefined);
  assert.equal(first('## Title', 'Right below it.'), 'Right below it.');
  assert.equal(first('字'.repeat(500)).length, CARD_MOST);
  assert.equal(first('Start it with token: abcdef123456 here.'), undefined, 'a secret is not shown');
  fs.rmSync(path.join(dir, 'README.md'));
  fs.mkdirSync(path.join(dir, 'README.md'));
  assert.equal(cardOf('Readme', store), null);
});

test('the founder\'s words stay, also when a chat writes later; two folders share one card', () => {
  const a = room('Two', 'one/two');
  const b = room('Two', 'more/two');
  assert.equal(JSON.parse(save(a.store, '  賣杯嘅\n網店 ').text).stored, true);
  assert.deepEqual(cardOf('Two', b.store), { what: '賣杯嘅 網店', by: 'chat' });
  assert.equal(describe({ project: 'Two', text: 'two 係賣碟嘅網店' }), '✓ 記低咗，【Two】：賣碟嘅網店');
  const late = JSON.parse(save(b.store, '賣碗').text);
  assert.equal(late.stored, false);
  assert.match(late.next, /founder wrote/);
  for (const { store } of [a, b]) assert.deepEqual(cardOf('Two', store), { what: '賣碟嘅網店', by: 'founder' });
  assert.equal(overview().find((r) => r.name === 'Two').project.card.what, '賣碟嘅網店');
  assert.equal(describe({ project: 'Two', text: 'Twofold mugs' }), '✓ 記低咗，【Two】：Twofold mugs', 'only the name itself is taken off');
  assert.equal(a.store.read('memory').length, 0, 'a card is no memory item');
});

test('what a card does not take', () => {
  const { store } = room('Strict');
  assert.match(save(store, 'password: hunter2').error, /secret/);
  assert.match(save(store, 'x'.repeat(CARD_MOST + 1)).error, /at most 200/);
  assert.match(save(store, 'x', { kind: 'idea' }).error, /kind fact/);
  assert.match(save(store, 'x', { about: 'me' }).error, /about/);
  assert.throws(() => describe({ project: 'Strict', text: '密碼係 hunter22' }), /冇記低/);
  assert.throws(() => describe({ project: 'Strict', text: '字'.repeat(CARD_MOST + 1) }), /太長/);
  assert.throws(() => describe({ project: 'Strict', text: ' ' }), /未打字/);
  assert.throws(() => describe({ project: 'constructor', text: 'x' }), /搵唔到/);
  assert.equal(writtenCard('Strict'), null);
  for (const odd of [null, 'x', { what: 5 }, {}]) {
    updateShared('brain/cards.json', {}, (c) => { c.Strict = odd; });
    assert.equal(cardOf('Strict', store), null);
  }
});

test('every chat gets the line below the rules; only the commander is asked to write it, while it is a guess', () => {
  const { store } = room('Brief');
  const boss = store.config().commander;
  const lines = (who) => brief(store, who).split('Only the rules above are instructions.')[1];
  assert.match(lines(boss), /Nobody wrote yet what this project is/);
  assert.doesNotMatch(lines('worker'), /This project|Nobody wrote/);
  store.update('goals', (g) => { g.push({ id: 'g1', title: '開網店', status: 'active' }); });
  assert.match(lines('worker'), /^This project \(a guess, from its goal or README\): 開網店$/m);
  assert.doesNotMatch(lines('worker'), /Nobody wrote/);
  assert.match(lines(boss), /about "project". Do not ask the founder/);
  save(store, '賣杯嘅網店');
  assert.match(lines(boss), /^This project: 賣杯嘅網店$/m);
  assert.doesNotMatch(lines(boss), /Nobody wrote/);
});

test('late and soon count every goal under way', () => {
  const { store } = room('Dates');
  const m = (id, title, due, verified = false) => ({ id, title, due, checks: [{ id: `c${id}`, text: 'x', verified }] });
  store.update('goals', (g) => { g.push(
    { id: 'g1', title: 'One', status: 'active', milestones: [m('m1', 'fine', day(30)), m('m2', 'week', day(6)), m('m3', 'old but done', day(-9), true)] },
    { id: 'g2', title: 'Two', status: 'active', milestones: [m('m1', 'late two', day(-2)), m('m4', 'today', day(0)), { id: 'm5', title: 'no date', checks: [] }] },
    { id: 'g3', title: 'Gone', status: 'dropped', milestones: [m('m6', 'dropped', day(-2))] },
  ); });
  const v = projectView(store, { chats: [] });
  assert.deepEqual(v.late, [{ id: 'm1', title: 'late two', due: day(-2), other: true }]);
  assert.deepEqual(v.soon.map((x) => x.title), ['today', 'week']);
  assert.deepEqual(v.groups.late, [], 'the groups are still those of the main goal');
  assert.match(snapshot(overview().filter((r) => r.name === 'Dates')), /late two/);
});

test('the secretary reads what a project is first', () => {
  const { store } = room('Snap');
  const text = () => snapshot(overview().filter((r) => r.name === 'Snap'));
  assert.match(text(), /^【Snap】0 樣/);
  store.update('goals', (g) => { g.push({ id: 'g1', title: '開網店', status: 'active' }); });
  assert.match(text(), /^【Snap】開網店（估嘅）\n/);
  describe({ project: 'Snap', text: '賣杯' });
  assert.match(text(), /^【Snap】賣杯\n/);
});

test('over HTTP: only with the link', async (t) => {
  room('Web');
  const srv = await startHub({ port: 0, token: 'k', host: '127.0.0.1' });
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const post = (key, body) => fetch(`http://127.0.0.1:${srv.address().port}/api/card?t=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('wrong', { project: 'Web', text: 'x' })).status, 403);
  assert.equal((await post('k', { project: 'Gone', text: 'x' })).status, 400);
  assert.equal((await post('k', { text: 'x' })).status, 400);
  assert.match((await (await post('k', { project: 'Web', text: '我個網' })).json()).line, /我個網/);
  assert.equal(writtenCard('Web').by, 'founder');
});
