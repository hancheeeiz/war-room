// One card per feature: what it follows and what the founder decided. And what was never put in memory is still found.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = (n) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), n)));
process.env.WAR_ROOM_HOME = tmp('cards-home-');
process.env.CLAUDE_CONFIG_DIR = tmp('cards-claude-');
const { Store } = await import('../server/store.mjs');
const { callTool, claimNext } = await import('../server/tools.mjs');
const { memoryNote } = await import('../server/memory.mjs');
const { featuresIn, features } = await import('../server/cards.mjs');

function room() {
  const dir = tmp('cards-');
  fs.mkdirSync(path.join(dir, '.warroom'));
  fs.writeFileSync(path.join(dir, '.warroom', 'config.json'), JSON.stringify({ project: path.basename(dir), commander: 'boss' }));
  return { dir, store: new Store(path.join(dir, '.warroom')) };
}
const call = async (store, name, args) => { const r = await callTool(store, name, args); try { return JSON.parse(r.text); } catch { return r.text ?? r; } };
const keep = (store, a) => call(store, 'remember', { agent: 'boss', source: 'founder in chat', ...a });
const ID = '33333333-3333-4333-8333-333333333333';
const chatIn = (store) => { store.update('chats', (c) => { c[ID] = { id: ID }; }); return { id: ID }; };
// An earlier chat of this folder, as Claude Code keeps it.
function oldChat(dir, rows) {
  const folder = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', dir.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(folder, { recursive: true });
  fs.appendFileSync(path.join(folder, 'old.jsonl'), rows.map((r) => `${JSON.stringify({ cwd: dir, type: 'user', timestamp: '2026-11-23T06:59:00Z', ...r })}\n`).join(''));
}
const human = (text) => ({ origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text }] } });

test('a card comes up when the founder speaks of the feature, by any of its names, once until it changes', async () => {
  const { store } = room();
  const chat = chatIn(store);
  await keep(store, { kind: 'reference', text: 'Dokoka: hidden place, only arrow and distance', feature: 'Arrow', alsoCalled: ['箭嘴', 'narrow system'] });
  await keep(store, { kind: 'decision', text: 'Visited special places get a symbol on the map', feature: 'arrow' });
  await call(store, 'remember', { agent: 'boss', kind: 'problem', text: 'Arrow crashed on build 12', feature: 'Arrow' });
  assert.equal(features(store).length, 1);
  const note = memoryNote(store, chat, 'narrow system 嗰度加多啲嘢');
  assert.match(note, /Card of "Arrow"/);
  assert.match(note, /FOLLOWS .*Dokoka/);
  assert.match(note, /symbol on the map/);
  assert.doesNotMatch(note, /crashed/, 'problems are not key points');
  assert.equal(note.split('Dokoka').length, 2, 'said once');
  assert.equal(memoryNote(store, chat, '箭嘴要快啲'), null, 'not shown twice');
  await keep(store, { kind: 'decision', text: 'Timed markets count as special places too', feature: 'Arrow', keepBoth: true });
  assert.match(memoryNote(store, chat, '箭嘴要快啲'), /Timed markets/);
  assert.equal(featuresIn(store, 'the narrowest path').length, 0);
});

test('the real case: they ask about "the app I used as a reference" and name neither the app nor the feature', async () => {
  const { store } = room();
  const chat = chatIn(store);
  await keep(store, { kind: 'reference', text: 'Dokoka: hidden place, only arrow and distance', feature: 'Arrow' });
  const note = memoryNote(store, chat, '咁我以前用嚟 reference 嗰個 app 係點樣做嘅咧？');
  assert.match(note, /Arrow: \[m1\] Dokoka/);
  assert.match(note, /Never guess/);
});

test('not in memory: recall finds it in the old notes and in what they typed, not in what others sent', async () => {
  const { dir, store } = room();
  fs.mkdirSync(path.join(dir, '.forge'));
  fs.writeFileSync(path.join(dir, '.forge', 'BRAIN.md'), '# Brain\n\n## Ideas\n- 2026-11-23 · Walking quest: inspired by the Japanese app Dokoka, hidden destination.\n- 2026-11-24 · Something about colours.\n');
  oldChat(dir, [
    human('how will the exploration go, also the japan app is dokoka'),
    human('the japan app password = hunter22 dokoka'),
    { message: { role: 'user', content: 'japan app Wrongapp from another chat' } },
    { origin: { kind: 'peer' }, message: { role: 'user', content: 'japan app Peerapp "kind":"human"' } },
  ]);
  const got = await call(store, 'recall', { query: 'japan app reference walking quest' });
  const old = got.find((x) => x.notInMemory);
  assert.match(old.oldNotes[0].text, /Dokoka/);
  assert.equal(old.oldNotes[0].where, path.join('.forge', 'BRAIN.md'));
  assert.deepEqual(old.founderTyped.map((x) => [x.date, /dokoka/.test(x.text)]), [['2026-11-23', true]]);
  assert.doesNotMatch(JSON.stringify(got), /Wrongapp|Peerapp|hunter22/);
  // What is typed later is seen as well, though the file was read before.
  oldChat(dir, [human('the japan app also has a daily shared place')]);
  assert.match(JSON.stringify(await call(store, 'recall', { query: 'japan app daily shared place' })), /daily shared place/);
  // Once it is on a card, the card answers and nothing else is looked through.
  await keep(store, { kind: 'reference', text: 'Dokoka', feature: 'Walking quest' });
  const now = await call(store, 'recall', { query: 'walking quest reference' });
  assert.match(now[0], /FOLLOWS .*Dokoka/);
  assert.ok(!now.some((x) => x.notInMemory));
});

test('another project with a like name is not looked through; the same folder before it was moved is', async () => {
  const { dir, store } = room();
  oldChat(`${dir}-website`, [human('zebra lamp of the website')]);
  oldChat(path.join('/nowhere/before', path.basename(dir)), [human('zebra lamp before the move')]);
  const text = JSON.stringify(await call(store, 'recall', { query: 'zebra lamp' }));
  assert.match(text, /before the move/);
  assert.doesNotMatch(text, /of the website/);
});

test('key points only, a reference needs its feature, and a newer word takes the place on the card', async () => {
  const { store } = room();
  const refused = async (a, why) => assert.match(JSON.stringify(await Promise.resolve().then(() => keep(store, a)).catch((e) => e.message)), why);
  await refused({ kind: 'decision', text: 'x'.repeat(301), feature: 'Arrow' }, /key points/);
  await refused({ kind: 'reference', text: 'Dokoka' }, /belongs to a feature/);
  await keep(store, { kind: 'reference', text: 'Randonautica', feature: 'Arrow' });
  await keep(store, { kind: 'reference', text: 'Dokoka', replaces: 'm1' });
  const card = (await call(store, 'recall', { query: 'arrow' }))[0];
  assert.match(card, /Dokoka/);
  assert.doesNotMatch(card, /Randonautica/);
});

test('a worker gets the card of the feature its task is about', async () => {
  const { store } = room();
  await keep(store, { kind: 'reference', text: 'Dokoka: hidden place', feature: 'Arrow' });
  store.update('tasks', (l) => { l.push({ id: 't1', agent: 'dev', title: 'Speed up the Arrow screen', doneCheck: 'it opens at once', status: 'open' }); });
  assert.match(claimNext(store, 'dev').text, /FOLLOWS .*Dokoka/);
});

test('a commander without cards is told once to make them, and what features follow stands in every brief', async () => {
  const { store } = room();
  for (let i = 0; i < 25; i += 1) store.update('memory', (l) => { l.push({ id: `m${i + 1}`, kind: 'fact', text: `Fact number ${i}`, date: '2026-12-01 10:00', source: 'boss', tags: [], status: 'active' }); });
  assert.match(await call(store, 'war_room_brief', { agent: 'boss' }), /No feature cards yet/);
  assert.doesNotMatch(await call(store, 'war_room_brief', { agent: 'dev' }), /No feature cards yet/);
  await keep(store, { kind: 'reference', text: 'Dokoka', feature: 'Arrow' });
  assert.doesNotMatch(await call(store, 'war_room_brief', { agent: 'boss' }), /No feature cards yet/);
  assert.match(await call(store, 'war_room_brief', { agent: 'dev' }), /What each feature follows[^\n]*\n- Arrow: \[m26\] Dokoka/);
});
