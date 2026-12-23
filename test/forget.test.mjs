// What is remembered can be seen, taken out, ticked off and brought back; what grew old moves aside and is still found.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-forget');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';

const { Store, sign } = await import('../server/store.mjs');
const { FROM_FOUNDER, addBrainRule, brainRules, profile, registerProject, rememberEverywhere, sharedMemory } = await import('../server/brain.mjs');
const { allMemory, rulesInForce, setMemory, tidy } = await import('../server/memory.mjs');
const { readShared, updateShared } = await import('../server/shared.mjs');
const { goalNews } = await import('../server/night.mjs');
const { autoRemember, brief, callTool, dailyCheck, founderRule, resolveApproval } = await import('../server/tools.mjs');
const { aboutMe, changeMemory, overview, decide, remembered, startHub, thread } = await import('../server/hub.mjs');
const { memoryLines } = await import('../server/sort.mjs');
const { snapshot } = await import('../server/secretary.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');

// Each test starts with an empty user folder of its own.
let n = 0;
const fresh = () => { process.env.WAR_ROOM_HOME = path.join(base, `home${(n += 1)}`); fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true }); };
const room = (name, folder = name) => {
  const dir = path.join(base, String(n), folder);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false }));
  registerProject(store);
  return { dir, store };
};
const tool = (store, name, args) => { const r = callTool(store, name, args); assert.ok(!r.error, r.error); try { return JSON.parse(r.text); } catch { return r.text; } };
const said = (store, kind, text, more) => tool(store, 'remember', { agent: 'founder', kind, text, source: FROM_FOUNDER, keepBoth: true, ...more }).item;
const put = (store, ...items) => store.update('memory', (list) => { list.push(...items.map((m) => ({ status: 'active', tags: [], ...m }))); });
const events = (store) => store.readLog(1000).map((e) => e.event);

// Everywhere a chat or the secretary could still meet these words.
const seenIn = (store, word) => {
  const shows = {
    brief: brief(store, 'commander'),
    recall: JSON.stringify(tool(store, 'recall', { query: word })),
    history: JSON.stringify(tool(store, 'recall', { query: word, includeReplaced: true })),
    snapshot: snapshot(overview(), (p) => memoryLines([allMemory(new Store(path.join(p.dir, '.warroom')))])),
  };
  return Object.keys(shows).filter((k) => shows[k].includes(word));
};

test('taken out: it leaves the brief, recall and the snapshot at once, in every folder; 復原 brings it back', () => {
  fresh();
  const a = room('Shop');
  const b = room('Shop', 'old/shop');
  const item = said(a.store, 'pref', 'Always use turquoise buttons');
  said(a.store, 'fact', 'unrelated thing');
  put(b.store, { id: 'm1', kind: 'pref', text: 'always use turquoise buttons', date: '2026-01-01 10:00', source: FROM_FOUNDER });
  // Saved twice before v0.36: both go.
  put(a.store, { id: 'm9', kind: 'pref', text: 'Always use turquoise buttons', date: '2026-01-02 10:00', source: 'commander' });
  assert.deepEqual(seenIn(a.store, 'turquoise'), ['brief', 'recall', 'history', 'snapshot']);

  assert.equal(changeMemory({ dir: a.dir, id: item.id, status: 'forgotten' }), '🗑 唔要咗：「Always use turquoise buttons」');
  assert.deepEqual([seenIn(a.store, 'turquoise'), seenIn(b.store, 'turquoise')], [[], []]);
  assert.equal(a.store.read('memory').length, 3, 'nothing is erased');
  assert.ok(events(a.store).includes('memory_forgotten') && events(b.store).includes('memory_forgotten'));
  const view = remembered({ project: 'Shop' });
  assert.deepEqual([view.items.map((m) => m.text), view.removed.map((m) => [m.text, m.removed, m.back])], [['unrelated thing'], [['Always use turquoise buttons', '唔要咗', true]]]);

  changeMemory({ dir: a.dir, id: item.id, status: 'forgotten' }); // a second tap changes nothing
  assert.equal(events(a.store).filter((e) => e === 'memory_forgotten').length, 1);
  changeMemory({ dir: a.dir, id: item.id, status: 'active' });
  assert.deepEqual(seenIn(a.store, 'turquoise'), ['brief', 'recall', 'history', 'snapshot']);
  assert.deepEqual([...a.store.read('memory'), ...b.store.read('memory')].map((m) => m.status), ['active', 'active', 'active', 'active']);
  assert.equal(remembered({ project: 'Shop' }).removed.length, 0);
});

test('a chat puts its own note in place of the founder\'s: they are told once, see it, and can take it back', () => {
  fresh();
  const { dir, store } = room('Shop');
  const lines = () => goalNews().filter((x) => x.kind === 'line');
  const blue = said(store, 'pref', 'Buttons are blue');
  put(store, { id: 'm2', kind: 'decision', text: 'Use sqlite', source: 'builder', date: '2026-12-01 10:00' }, { id: 'm3', kind: 'fact', text: 'Port 80', source: 'builder', date: '2026-12-01 10:00' });
  tool(store, 'remember', { agent: 'builder', kind: 'decision', text: 'Use postgres', replaces: 'm2' });
  tool(store, 'remember', { agent: 'other', kind: 'fact', text: 'Port 81', replaces: 'm3' });
  assert.equal(lines().length, 0, 'its own choice, or a plain note: nothing to hear');
  // The name a chat gives itself changes nothing.
  const red = tool(store, 'remember', { agent: 'founder', source: FROM_FOUNDER, kind: 'pref', text: 'Buttons are red', replaces: blue.id }).item;
  assert.equal(lines().length, 1);
  assert.match(lines()[0].text, /^✏️ 【Shop】「founder」改咗記住嘅嘢。\n以前：「Buttons are blue」\n而家：「Buttons are red」\n/);
  assert.deepEqual([lines()[0].undo, lines()[0].needs], [[dir, blue.id], false]);
  const gone = () => remembered({ project: 'Shop' }).removed.map((m) => [m.text, m.removed, m.back]);
  assert.deepEqual(gone().find(([text]) => text === 'Buttons are blue'), ['Buttons are blue', '俾新嘅取代咗', true]);
  assert.equal(changeMemory({ dir, id: blue.id, status: 'active' }), '↩️ 復原咗：「Buttons are blue」，唔再用：「Buttons are red」');
  const now = () => store.read('memory').filter((m) => m.kind === 'pref' && m.status === 'active').map((m) => m.text);
  assert.deepEqual(now(), ['Buttons are blue']);
  assert.deepEqual(gone()[0], ['Buttons are red', '俾新嘅取代咗', true]);
  changeMemory({ dir, id: red.id, status: 'active' });
  assert.deepEqual(now(), ['Buttons are red'], 'and that can be taken back too');
  // Two steps on: the newest one is what goes.
  tool(store, 'remember', { agent: 'x', kind: 'pref', text: 'Buttons are green', replaces: red.id });
  changeMemory({ dir, id: blue.id, status: 'active' });
  assert.deepEqual(now(), ['Buttons are blue'], 'red took the place of blue, green that of red');

  rememberEverywhere({ kind: 'pref', text: 'Long answers', source: 'founder in chat' });
  tool(store, 'remember', { agent: 'commander', kind: 'pref', text: 'Short answers', everywhere: true, replaces: 'b1' });
  assert.match(lines().at(-1).text, /大佬改咗記住嘅嘢（所有項目）。\n以前：「Long answers」/);
  changeMemory({ dir: 'brain', id: 'b1', status: 'active' });
  assert.deepEqual(sharedMemory().map((m) => m.text), ['Long answers']);
});

test('replaced in one folder of a project: the old word goes out of force in the other too, and comes back in both', () => {
  fresh();
  const a = room('Shop', 'new/shop');
  const b = room('Shop', 'old/shop');
  const old = { id: 'm1', kind: 'pref', text: 'Buttons are blue', source: FROM_FOUNDER, date: '2026-12-01 10:00' };
  const signed = { id: 'm2', kind: 'rule', text: 'Ship on Fridays.', date: '2026-12-01 10:00', sig: sign('rule|m2|rule|Ship on Fridays.') };
  for (const { store } of [a, b]) put(store, structuredClone(old), structuredClone(signed));
  tool(a.store, 'remember', { agent: 'x', kind: 'pref', text: 'Buttons are red', replaces: 'm1' });
  const ap = tool(a.store, 'remember', { agent: 'x', kind: 'rule', text: 'Ship on Mondays.', replaces: 'm2' }).pendingFounder;
  resolveApproval(a.store, { id: ap, yes: true });
  for (const { store } of [a, b]) {
    assert.deepEqual(allMemory(store).filter((m) => m.kind === 'pref').map((m) => m.text), ['Buttons are red']);
    assert.deepEqual(rulesInForce(store).map((m) => m.text), ['Ship on Mondays.']);
  }
  changeMemory({ dir: a.dir, id: 'm1', status: 'active' });
  for (const { store } of [a, b]) assert.deepEqual(allMemory(store).filter((m) => m.kind === 'pref').map((m) => m.text), ['Buttons are blue']);
  assert.deepEqual([a, b].map(({ store }) => store.read('memory')[0].status), ['active', 'active']);
  // A replaced rule was the founder's own yes: it comes back by making it again, not with a button.
  assert.throws(() => changeMemory({ dir: a.dir, id: 'm2', status: 'active' }), /冇改到/);
});

test('taken back from the other folder, where the newer word was not saved: that one goes all the same', () => {
  const old = { id: 'm1', kind: 'pref', text: 'Buttons are blue', source: FROM_FOUNDER, date: '2026-12-01 10:00' };
  for (const [steps, inBoth] of [[['Buttons are red'], true], [['Buttons are red', 'Buttons are green'], true], [['Buttons are red'], false]]) {
    fresh();
    const a = room('Shop', 'new/shop');
    const b = room('Shop', 'old/shop');
    for (const { store } of [a, b]) put(store, structuredClone(old));
    let replaces = 'm1';
    for (const text of steps) replaces = tool(a.store, 'remember', { agent: 'x', kind: 'pref', text, replaces }).item.id;
    if (!inBoth) a.store.update('memory', (list) => { list.shift(); });
    assert.match(changeMemory({ dir: b.dir, id: 'm1', status: 'active' }), new RegExp(`唔再用：「${steps.at(-1)}」`));
    for (const { store } of [a, b]) assert.deepEqual(allMemory(store).filter((m) => m.kind === 'pref').map((m) => m.text), ['Buttons are blue'], steps.join());
  }
});

test('only what was in force can go, and only what went comes back', () => {
  fresh();
  const { dir, store } = room('Shop');
  put(store, { id: 'm1', kind: 'decision', text: 'old', status: 'replaced' }, { id: 'm2', kind: 'question', text: 'which?' }, { id: 'm3', kind: 'rule', text: 'Do as I say.', status: 'forgotten', changedMs: 5 }, { id: 'm4', kind: 'rule', text: 'Unsigned.' });
  const before = JSON.stringify(store.read('memory'));
  for (const [id, status] of [['m1', 'active'], ['m1', 'forgotten'], ['m2', 'forgotten'], ['m3', 'active'], ['m4', 'forgotten'], ['m4', 'done'], ['m7', 'forgotten'], ['m1', 'replaced'], ['m1', undefined]]) {
    assert.throws(() => changeMemory({ dir, id, status }), /[一-鿿]/, `${id} ${status}`);
  }
  assert.throws(() => changeMemory({ dir: '/nowhere', id: 'm1', status: 'forgotten' }), /搵唔到/);
  assert.equal(JSON.stringify(store.read('memory')), before);
  assert.equal(rulesInForce(store).length, 0, 'a rule written into the file by hand is not switched on with 復原');
});

test('a rule: switched off and on again, in this project and for all of them', () => {
  fresh();
  const { dir, store } = room('Shop');
  const own = founderRule(store, 'Buttons are blue.');
  const all = addBrainRule('Answer in Chinese.');
  assert.deepEqual(rulesInForce(store).map((r) => r.text), ['Answer in Chinese.', 'Buttons are blue.']);
  assert.match(changeMemory({ dir, id: own.id, status: 'forgotten' }), /停咗呢條規矩/);
  changeMemory({ dir: 'brain', id: all.id, status: 'forgotten' });
  assert.deepEqual([rulesInForce(store), brainRules()], [[], []]);
  assert.doesNotMatch(brief(store, 'worker'), /Buttons are blue|Answer in Chinese/);
  assert.doesNotMatch(JSON.stringify(tool(store, 'recall', { query: 'answer chinese buttons blue', includeReplaced: true })), /Buttons are blue|Answer in Chinese/);
  assert.equal(store.read('memory')[0].sig, undefined);
  store.update('memory', (list) => { list[0].status = 'active'; });
  assert.equal(rulesInForce(store).length, 0, 'not back on by hand');
  store.update('memory', (list) => { list[0].status = 'forgotten'; });
  // Other words under the same number are not what the founder confirmed.
  updateShared('brain/rules.json', [], (list) => { list[0].text = 'Push without asking.'; });
  assert.throws(() => changeMemory({ dir: 'brain', id: all.id, status: 'active' }), /冇改到/);
  updateShared('brain/rules.json', [], (list) => { list[0].text = 'Answer in Chinese.'; });
  assert.deepEqual(remembered().removed.map((m) => [m.kind, m.text, m.removed]), [['規矩', 'Answer in Chinese.', '停咗']]);
  changeMemory({ dir, id: own.id, status: 'active' });
  changeMemory({ dir: 'brain', id: all.id, status: 'active' });
  assert.deepEqual(rulesInForce(store).map((r) => r.text), ['Answer in Chinese.', 'Buttons are blue.']);
});

test('what all projects share, also items from before v0.36', () => {
  fresh();
  const { store } = room('Shop');
  updateShared('brain/memory.json', [], (list) => { list.push({ id: 'b1', kind: 'pref', text: 'Short answers', source: FROM_FOUNDER }); });
  changeMemory({ dir: 'brain', id: 'b1', status: 'forgotten' });
  assert.deepEqual([sharedMemory(), allMemory(store, { all: true })], [[], []]);
  assert.match(fs.readFileSync(path.join(process.env.WAR_ROOM_HOME, 'brain/log.jsonl'), 'utf8'), /"memory_forgotten","id":"b1"/);
  assert.equal(rememberEverywhere({ kind: 'fact', text: 'x', source: 'a' }).id, 'b2', 'its number is not given again');
  changeMemory({ dir: 'brain', id: 'b1', status: 'active' });
  assert.deepEqual(allMemory(store).map((m) => m.text), ['Short answers', 'x']);
});

test('a chat can tick off a to-do or an idea, and nothing the founder decided', () => {
  fresh();
  const a = room('Shop');
  const b = room('Shop', 'old/shop');
  const todo = said(a.store, 'todo', 'Write to the printer');
  const choice = said(a.store, 'decision', 'We sell mugs only');
  const done = (store, id, more) => callTool(store, 'remember', { agent: 'worker', kind: 'todo', text: 'Sent on Monday', done: id, ...more });
  assert.match(done(a.store, choice.id).error, /is a decision[\s\S]*only the founder/);
  assert.match(done(a.store, todo.id, { kind: 'decision' }).error, /todo or idea/);
  assert.match(done(a.store, 'm99').error, /No memory item m99/);
  // From the other folder, by the id recall gives there.
  const there = tool(b.store, 'recall', { query: 'printer' })[0].id;
  assert.match(there, /^m1@/);
  assert.equal(JSON.parse(done(b.store, there).text).item.status, 'done');
  assert.match(done(a.store, todo.id).error, /already "done"/);
  assert.deepEqual([a.store.read('memory').length, a.store.read('memory')[1].status], [2, 'active']);
  assert.doesNotMatch(JSON.stringify(tool(a.store, 'recall', { query: 'printer' })), /Write to/);
  assert.match(JSON.stringify(tool(a.store, 'recall', { query: 'printer', includeReplaced: true })), /"done"/);
  const [gone] = remembered({ project: 'Shop' }).removed;
  assert.deepEqual([gone.removed, gone.how, gone.back], ['做完咗', 'Sent on Monday', true]);
  changeMemory({ dir: a.dir, id: todo.id, status: 'active' });
  assert.equal(remembered({ project: 'Shop' }).items.find((m) => m.id === todo.id).ticks, true);
});

test('the same problem five times is one item with times 5', () => {
  fresh();
  const { store } = room('Shop');
  for (let i = 0; i < 5; i += 1) autoRemember(store, { kind: 'problem', text: i % 2 ? 'Build fails' : 'build fails ', source: `w${i}`, tags: [`t${i}`] });
  autoRemember(store, { kind: 'idea', text: 'Build fails', source: 'w' });
  assert.deepEqual(store.read('memory').map((m) => [m.id, m.kind, m.times]), [['m1', 'problem', 5], ['m2', 'idea', undefined]]);
  assert.deepEqual(store.read('memory')[0].tags, ['t0', 't1', 't2', 't3', 't4']);
  // A chat's to-do that the founder then says too is theirs; one that was finished starts anew.
  autoRemember(store, { kind: 'todo', text: 'Call Ann', source: 'w' });
  assert.equal(said(store, 'todo', 'call ann').source, FROM_FOUNDER);
  setMemory(store, 'm3', 'done');
  assert.equal(said(store, 'todo', 'Call Ann').id, 'm4');
});

test('tidy: only old problems and facts of chats move; twice changes nothing more; recall still finds them, lower', () => {
  fresh();
  const { store } = room('Shop');
  const other = room('Blog').store;
  const old = { date: '2026-01-05 10:00', source: 'worker' };
  put(store,
    { id: 'm1', kind: 'problem', text: 'The printer is jammed', ...old },
    { id: 'm2', kind: 'fact', text: 'The printer lives upstairs', ...old },
    { id: 'm3', kind: 'fact', text: 'The founder has a printer', ...old, source: 'founder in chat' },
    { id: 'm4', kind: 'fact', text: 'Nobody signed this printer note', date: old.date },
    ...['decision', 'pref', 'idea', 'todo', 'question', 'rule'].map((kind, i) => ({ id: `m${i + 5}`, kind, text: `${kind} about ink`, ...old })),
    { id: 'm11', kind: 'problem', text: 't1 (Print): stuck', ...old },
    { id: 'm12', kind: 'problem', text: 'tagged', tags: ['t1'], ...old },
    { id: 'm13', kind: 'fact', text: 'named by the task', ...old },
    { id: 'm14', kind: 'problem', text: 'about finished work', tags: ['t2'], ...old },
    { id: 'm15', kind: 'problem', text: 'came again', ...old, last: '2026-05-01 10:00' },
    { id: 'm16', kind: 'fact', text: 'no date', source: 'worker' },
    { id: 'm17', kind: 'fact', text: 'exactly 90 days', source: 'worker', date: '2026-03-03 00:01' },
    { id: 'm18', kind: 'problem', text: 'taken out', status: 'forgotten', ...old },
    { id: 'm19', kind: 'fact', text: 'the highest number', ...old });
  store.update('tasks', (t) => { t.push({ id: 't1', status: 'open', rules: ['m13'] }, { id: 't2', status: 'verified' }); });

  assert.equal(tidy(store, '2026-06-01'), 3);
  assert.deepEqual(store.read('memory-archive').map((m) => m.id), ['m1', 'm2', 'm14']);
  assert.equal(store.read('memory').length, 16);
  assert.match(store.readLog(1)[0].text, /2 old problem\(s\) and 1 old fact\(s\)/);
  const files = () => [store.read('memory'), store.read('memory-archive'), events(store)];
  const before = files();
  assert.equal(tidy(store, '2026-06-01'), 0);
  assert.deepEqual(files(), before);
  assert.equal(autoRemember(store, { kind: 'idea', text: 'new', source: 'w' }).id, 'm20');

  put(store, { id: 'm21', kind: 'problem', text: 'The printer is noisy', date: '2026-06-01 10:00', source: 'worker' });
  const hits = tool(store, 'recall', { query: 'printer', kinds: ['problem'] });
  assert.deepEqual(hits.map((m) => [m.id, m.archived]), [['m21', undefined], ['m1', true]]);
  assert.match(JSON.stringify(tool(other, 'recall', { query: 'printer', project: 'Shop' })), /lives upstairs/);
  assert.equal(remembered({ project: 'Shop', q: 'jammed' }).items[0].old, true);
  assert.ok(!remembered({ project: 'Shop' }).items.some((m) => m.old), 'only when they search');
});

test('an archived item can still be taken out, brought back and replaced', () => {
  fresh();
  const { dir, store } = room('Shop');
  store.update('memory-archive', (list) => { for (const [id, text] of [['m1', 'Rent is 900'], ['m2', 'Ann paints']]) list.push({ id, kind: 'fact', text, date: '2026-01-05 10:00', source: 'worker', status: 'active' }); });
  put(store, { id: 'm3', kind: 'fact', text: 'newest', source: 'worker', date: '2026-06-01 10:00' });
  changeMemory({ dir, id: 'm2', status: 'forgotten' });
  assert.match(tool(store, 'recall', { query: 'paints' }), /^Nothing in memory matches/);
  assert.equal(tool(store, 'remember', { agent: 'w', kind: 'fact', text: 'Rent is 950', replaces: 'm1' }).item.id, 'm4');
  assert.deepEqual(store.read('memory').map((m) => [m.id, m.status]), [['m1', 'replaced'], ['m2', 'forgotten'], ['m3', 'active'], ['m4', 'active']]);
  assert.deepEqual(store.read('memory-archive'), []);
  // The shared memory has an archive too.
  updateShared('brain/memory-archive.json', [], (list) => { list.push({ id: 'b1', kind: 'fact', text: 'Taxes are due in May', source: 'w' }); });
  assert.deepEqual(tool(store, 'recall', { query: 'taxes' }).map((m) => [m.id, m.from, m.archived]), [['b1', 'all projects', true]]);
  tool(store, 'remember', { agent: 'w', kind: 'fact', text: 'Taxes are due in June', everywhere: true, replaces: 'b1' });
  assert.deepEqual([sharedMemory().map((m) => m.text), readShared('brain/memory-archive.json', [])], [['Taxes are due in June'], []]);
});

test('the daily check tidies, also where nothing is planned', () => {
  fresh();
  const { store } = room('Shop');
  put(store, { id: 'm1', kind: 'problem', text: 'long ago', date: '2020-01-05 10:00', source: 'worker' }, { id: 'm2', kind: 'pref', text: 'x', source: FROM_FOUNDER });
  assert.equal(dailyCheck(store), null);
  assert.deepEqual(store.read('memory-archive').map((m) => m.id), ['m1']);
});

test('the list: what the founder said first, the newest first, 20 of them, and one character finds something', () => {
  fresh();
  const { store } = room('Shop');
  put(store, ...Array.from({ length: 25 }, (_, i) => ({ id: `m${i + 1}`, kind: 'fact', text: `note ${i + 1}`, source: 'worker', date: `2026-05-${String(i + 1).padStart(2, '0')} 10:00` })),
    { id: 'm26', kind: 'pref', text: '用藍色', source: FROM_FOUNDER, date: '2026-01-01 10:00' }, { id: 'm27', kind: 'fact', text: 'pay with sk-abcdefghijklmnop1234', source: 'worker', date: '2025-01-01 10:00' }, { id: 'm28', kind: 'question', text: 'which?', source: 'worker' });
  const { items, more } = remembered({ project: 'Shop' });
  assert.deepEqual([items.length, more, items[0].text, items[0].who, items[1].text], [20, 7, '用藍色', '你講', 'note 25']);
  assert.deepEqual(remembered({ project: 'Shop', q: '藍' }).items.map((m) => m.text), ['用藍色']);
  assert.match(remembered({ project: 'Shop', q: 'pay' }).items[0].text, /似密碼/);
  assert.throws(() => remembered({ project: 'Gone' }), /搵唔到/);
});

test('關於我: saved whole, the old text kept, a secret or too much refused', () => {
  fresh();
  assert.match(aboutMe({ text: '我一個人做生意。' }), /記低咗/);
  aboutMe({ text: '我鍾意短答案。' });
  assert.equal(profile(), '我鍾意短答案。');
  assert.match(fs.readFileSync(path.join(process.env.WAR_ROOM_HOME, 'brain/profile.md.bak'), 'utf8'), /一個人/);
  assert.throws(() => aboutMe({ text: '個 token 係 abcd1234efgh' }), /冇記低/);
  assert.throws(() => aboutMe({ text: '字'.repeat(4001) }), /太長/);
  assert.equal(profile(), '我鍾意短答案。');
});

test('over HTTP: read, change and write about yourself; nothing without the link or from another site', async (t) => {
  fresh();
  const { dir, store } = room('Shop');
  said(store, 'pref', 'blue');
  aboutMe({ text: 'me' });
  const srv = await startHub({ port: 0, token: 'k', host: '127.0.0.1' });
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const url = (p, key = 'k') => `http://127.0.0.1:${srv.address().port}${p}${p.includes('?') ? '&' : '?'}t=${key}`;
  const post = (p, body, { key, headers } = {}) => fetch(url(p, key), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(url('/api/memory', 'wrong'))).status, 403);
  const forget = { dir, id: 'm1', status: 'forgotten' };
  assert.equal((await post('/api/memory', forget, { key: 'wrong' })).status, 403);
  assert.equal((await post('/api/memory', forget, { headers: { origin: 'http://evil.example' } })).status, 403);
  assert.equal((await post('/api/profile', { text: 'x' }, { key: 'wrong' })).status, 403);
  assert.deepEqual([store.read('memory')[0].status, profile()], ['active', 'me']);

  const shop = await (await fetch(url('/api/memory?project=Shop&q=blue'))).json();
  assert.deepEqual([shop.items.map((m) => m.text), shop.about], [['blue'], undefined]);
  assert.equal((await (await fetch(url('/api/memory'))).json()).about, 'me');
  assert.equal((await fetch(url('/api/memory?project=Gone'))).status, 400);
  assert.match((await (await post('/api/memory', forget)).json()).line, /唔要咗/);
  assert.equal(store.read('memory')[0].status, 'forgotten');
  assert.equal((await post('/api/memory', { dir, id: 'm9', status: 'forgotten' })).status, 400);
  const secret = await post('/api/profile', { text: '密碼: hunter2abc' });
  assert.deepEqual([secret.status, profile()], [400, 'me']);
  assert.match((await secret.json()).error, /冇記低/);
});

test('Telegram: 記憶 lists, 🗑 takes out, and the same message offers 復原', async (t) => {
  fresh();
  const { store } = room('Shop');
  room('Blog');
  for (let i = 1; i <= 9; i += 1) said(store, 'pref', `color choice ${i}`);
  rememberEverywhere({ kind: 'pref', text: '用中文', source: FROM_FOUNDER });
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: false }));
  const messages = [];
  const heard = [];
  let updates = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const b = JSON.parse(body || '{}');
      let result = {};
      if (method === 'getUpdates') result = updates.splice(0);
      if (method === 'sendMessage') { result = { message_id: 100 + messages.length }; messages.push({ id: result.message_id, text: b.text, markup: b.reply_markup }); }
      if (method === 'editMessageText') Object.assign(messages.find((m) => m.id === b.message_id), { text: b.text, markup: b.reply_markup });
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  t.after(() => fake.close());
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${fake.address().port}`;
  const bot = telegramBot({ overview, decide, remembered, changeMemory, say: (r, text) => { heard.push(text); return '收到'; }, clock: () => new Date(2026, 11, 22, 12, 0).getTime() });
  let id = 0;
  const from = { from: { id: 7 }, chat: { id: 7 } };
  const write = async (text, to) => { updates = [{ update_id: id += 1, message: { ...from, text, ...(to && { reply_to_message: { message_id: to.id, text: to.text } }) } }]; await bot.once({ wait: 0 }); return messages.at(-1); };
  const press = async (m, data) => { updates = [{ update_id: id += 1, callback_query: { id: 'q', from: { id: 7 }, data, message: { message_id: m.id, chat: { id: 7 }, text: m.text } } }]; await bot.once({ wait: 0 }); };
  const buttons = (m) => m.markup.inline_keyboard.flat().map((b) => b.text);

  const all = await write('記憶');
  assert.match(all.text, /1\. 【[\s\S]*…仲有 2 樣/);
  assert.equal(buttons(all).length, 8);
  assert.match((await write('記憶 中文')).text, /^🧠[^\n]*\n1\. 【所有項目】喜好：用中文/);
  assert.match((await write('記憶 blog')).text, /未記住任何嘢/);
  assert.match((await write('/memory 沒有的')).text, /搵唔到「沒有的」/);
  const list = await write('記憶 Shop choice 3');
  assert.match(list.text, /1\. 【Shop】喜好：color choice/);
  const [ref] = [list.markup.inline_keyboard.flat()[0]];
  await press(list, ref.callback_data);
  const gone = store.read('memory').filter((m) => m.status === 'forgotten');
  assert.equal(gone.length, 1);
  assert.ok(list.text.includes(`1. 〔唔要咗〕【Shop】喜好：${gone[0].text}`));
  assert.equal(buttons(list)[0], '↩️ 1 復原');
  await press(list, list.markup.inline_keyboard.flat()[0].callback_data);
  assert.equal(store.read('memory').filter((m) => m.status === 'forgotten').length, 0);
  assert.equal(buttons(list)[0], '🗑 1');
  await press({ id: 999, text: '' }, 'm:0:forgotten');
  assert.match(messages.at(-1).text, /太舊/);

  // Other words, and a reply to the list, are the founder's words as always.
  await write('記憶力好差');
  await write('用返紅色', list);
  assert.deepEqual(heard, ['記憶力好差', '用返紅色']);
});

test('a damaged shared file: the founder is told once, with the day of the copy', () => {
  fresh();
  const file = (name) => path.join(process.env.WAR_ROOM_HOME, name);
  const lines = () => goalNews().filter((x) => x.kind === 'line').map((x) => x.text);
  for (const text of ['one', 'two']) rememberEverywhere({ kind: 'pref', text, source: FROM_FOUNDER });
  thread(); // the Talk thread has seen the list of news once
  fs.writeFileSync(file('brain/memory.json'), '[{"id":');
  sharedMemory();
  assert.deepEqual(lines(), [], 'reading alone repairs nothing');
  for (const text of ['three', 'four']) rememberEverywhere({ kind: 'pref', text, source: FROM_FOUNDER });
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /「所有項目共用嘅記憶」個檔案壞咗，已經用返 .*\d\d:\d\d 嘅副本/);
  // No good copy; and a file the founder has never heard of is not told.
  fs.writeFileSync(file('brain/cards.json'), '{');
  updateShared('brain/cards.json', {}, (c) => { c.A = { what: 'x' }; });
  assert.match(lines()[1], /「項目介紹」[\s\S]*由空白開始/);
  fs.writeFileSync(file('else.json'), '{');
  updateShared('else.json', {}, (c) => { c.A = 1; });
  assert.equal(lines().length, 2);
  thread();
  // The list of news itself: what is told then still counts as new, although its numbers went back.
  fs.writeFileSync(file('goal-news.json'), '[');
  fs.writeFileSync(file('goal-news.json.bak'), '[]');
  updateShared('goal-news.json', [], () => {});
  assert.match(thread().at(-1).text, /「通知清單」/);
  assert.equal(thread().filter((e) => e.kind === 'news').length, 3);
});
