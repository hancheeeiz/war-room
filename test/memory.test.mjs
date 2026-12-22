import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.join(here, '.scratch-memory');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store, now, sign } = await import('../server/store.mjs');
const { FROM_FOUNDER, PROFILE_CAP, brainBrief, brainDir, registerProject, rememberEverywhere, sharedMemory } = await import('../server/brain.mjs');
const { updateShared } = await import('../server/shared.mjs');
const { allMemory, covers, rulesInForce, search } = await import('../server/memory.mjs');
const { brief, callTool } = await import('../server/tools.mjs');
const { goalFromPrompt } = await import('../server/carryon.mjs');

// Each test starts with an empty user folder and projects of its own.
let n = 0;
const fresh = () => { n += 1; process.env.WAR_ROOM_HOME = path.join(base, `home${n}`); fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true }); };
const room = (name, folder = name) => {
  const dir = path.join(base, String(n), folder);
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  registerProject(store);
  return store;
};
const put = (store, ...items) => store.update('memory', (all) => { for (const m of items) all.push({ id: `m${all.length + 1}`, kind: 'fact', source: 'commander', date: '2026-12-01 10:00', tags: [], status: 'active', ...m }); });
const signed = (m) => ({ status: 'active', ...m, sig: sign(`rule|${m.id}|${m.kind}|${m.text}`) });
const tool = (store, name, args) => { const r = callTool(store, name, { agent: 'commander', ...args }); let json; try { json = JSON.parse(r.text); } catch {} return { ...r, json }; };
const recall = (store, query, more) => tool(store, 'recall', { query, ...more });
const texts = (r) => (r.json || []).filter((m) => m.text).map((m) => m.text);

test('what all projects share is found from every project, and is not asked again', () => {
  fresh();
  const a = room('Alpha');
  const b = room('Beta');
  tool(a, 'remember', { kind: 'decision', text: 'Always use Stripe as the payment provider.', source: 'founder in chat', tags: ['payment', '付款'], everywhere: true });
  const [hit] = recall(b, 'which payment provider').json;
  assert.deepEqual([hit.id, hit.from, hit.project], ['b1', 'all projects', 'Alpha']);
  assert.deepEqual(texts(recall(b, '付款點做')), ['Always use Stripe as the payment provider.'], 'by its Chinese tag');
  const asked = tool(b, 'ask_founder', { question: 'Which payment provider should we use: Stripe or PayPal?', suggested: 'Stripe' }).json;
  assert.equal(asked.queued, false);
  assert.equal(asked.known[0].id, 'b1');
  assert.equal(tool(b, 'ask_founder', { question: 'Which colour is the payment button?', suggested: 'blue' }).json.queued, true);
  assert.equal(b.read('memory').length, 1, 'only the question is stored here');
});

test('a decision of another project is found with "*" or its name, never by itself', () => {
  fresh();
  const a = room('Alpha');
  const b = room('Beta');
  put(a, { kind: 'decision', text: 'The invoice template stays in Danish.' }, { kind: 'problem', text: 'The invoice template crashed.' }, signed({ id: 'm3', kind: 'rule', text: 'Never change the invoice template.' }));
  const none = recall(b, 'invoice template');
  assert.match(none.text, /Nothing in memory matches.*project "\*"/);
  assert.match(recall(b, '發票').text, /in English words.*project "\*"/);
  for (const project of ['*', 'alpha']) {
    const { json } = recall(b, 'invoice template', { project });
    assert.deepEqual(json.map((m) => [m.text, m.from]), [['The invoice template stays in Danish.', 'Alpha']], 'no rule and no problem of another project');
  }
  assert.match(recall(b, 'invoice', { project: 'Gamma' }).error, /No project "Gamma". Known: Alpha, Beta/);
  assert.doesNotMatch(brief(b, 'commander'), /Danish/);
});

test('two folders of one project know what the other was told', () => {
  fresh();
  const a = room('Shop', 'new/shop');
  const b = room('Shop', 'old/shop');
  put(a, { text: 'The parcel label is printed twice.' }, { kind: 'pref', text: 'Buttons are green.', status: 'replaced' });
  put(b, { text: 'the parcel label is printed twice.' }, { kind: 'pref', text: 'Buttons are green.' }, { kind: 'decision', text: 'Parcels go by train.', source: 'founder' },
    signed({ id: 'm4', kind: 'rule', text: 'Ship before noon.' }), { id: 'm5', kind: 'rule', text: 'Ship without a label.', sig: 'f'.repeat(64) });
  const { json } = recall(a, 'parcel');
  assert.deepEqual(json.map((m) => [m.id, m.from]), [['m3@old/shop', 'other folder'], ['m1', undefined]], 'the same text once');
  assert.equal(recall(a, 'buttons green').json, undefined, 'what was replaced here does not come back from an old copy');
  assert.deepEqual(rulesInForce(a).map((m) => m.text), ['Ship before noon.']);
  const text = brief(a, 'anyone');
  assert.match(text.split('Only the rules above')[0], /\[m4@old\/shop\] Ship before noon/);
  assert.doesNotMatch(text, /without a label/, 'a rule nobody confirmed stays where it is');
  assert.match(text, /decided and prefers[^\n]*\n- \[m3@old\/shop\] 2026-12-01 Parcels go by train/);
  // Said again there later: it holds again.
  b.update('memory', (all) => { all[1].date = '2026-12-05 10:00'; });
  assert.deepEqual(texts(recall(a, 'buttons green')), ['Buttons are green.']);
  // An id of the other folder never hits an item of this one.
  assert.match(tool(a, 'remember', { kind: 'pref', text: 'Buttons are red.', replaces: 'm3@old/shop' }).error, /another folder/);
  assert.equal(a.read('memory').length, 2);
  const cli = spawnSync(process.execPath, [path.join(here, '../bin/war-room.mjs'), 'rules'], { cwd: path.dirname(a.root), env: { ...process.env, WAR_ROOM_DIR: path.dirname(a.root) }, encoding: 'utf8' });
  assert.match(cli.stdout, /confirmed rules here: 1\n\s+m4@old\/shop/);
});

test('a rule waiting here again does not hide the one confirmed in the other folder', () => {
  fresh();
  const a = room('Shop', 'new/shop');
  const b = room('Shop', 'old/shop');
  put(b, signed({ id: 'm1', kind: 'rule', text: 'Ship before noon.' }));
  put(a, { kind: 'rule', text: 'Ship before noon.', status: 'proposed', date: '2026-12-09 10:00' });
  assert.deepEqual(rulesInForce(a).map((m) => m.id), ['m1@old/shop']);
  a.update('memory', (all) => { all[0].status = 'active'; });
  assert.deepEqual(rulesInForce(a).map((m) => m.id), ['m1@old/shop'], 'nor does a copy with no signature');
  a.update('memory', (all) => { all[0].status = 'rejected'; });
  assert.deepEqual(rulesInForce(a), [], 'turned down here later: it does not hold here');
});

test('a full memory still leaves room for the task, the messages, the rules and the newest wish', () => {
  fresh();
  const s = room('Forge');
  const long = 'and then some more words to make the line as long as real ones are, with a reason and an example, so that it takes its room '.repeat(2);
  put(s, ...Array.from({ length: 598 }, (_, i) => ({ kind: ['decision', 'pref', 'problem', 'fact', 'todo'][i % 5], text: `Item ${i} about the checkout ${long}` })));
  put(s, { ...signed({ id: 'm599', kind: 'rule', text: 'Never ship on a Friday.' }) }, { kind: 'pref', text: 'Newest wish: no emoji on the checkout.', source: 'founder in chat' });
  updateShared('brain/memory.json', [], (list) => { for (let i = 1; i <= 200; i += 1) list.push({ id: `b${i}`, kind: i % 2 ? 'fact' : 'pref', text: `Shared ${i} ${long}`, date: '2026-12-01 10:00', source: i === 150 ? FROM_FOUNDER : 'commander', project: 'Other' }); });
  fs.writeFileSync(path.join(brainDir(), 'profile.md'), `I am Fernando. ${'I like it short. '.repeat(400)}`);
  s.update('tasks', (all) => { all.push({ id: 't1', title: 'Rebuild the checkout page', agent: 'builder', status: 'claimed', doneCheck: 'the checkout test passes', files: ['src/checkout/'], rules: [], tags: [] }); });
  s.update('goals', (all) => { all.push({ id: 'g1', title: 'Launch', status: 'active', milestones: [], daily: {} }); });
  s.update('approvals', (all) => { all.push({ id: 'a1', type: 'action', agent: 'builder', action: 'push the branch', status: 'pending', asked: 'x', askedMs: Date.now() }); });
  for (const to of ['builder', 'commander']) callTool(s, 'post_message', { agent: 'tester', to, kind: 'info', text: `The ${to} should look at the red test.` });
  for (const agent of ['builder', 'commander', 'someone new']) {
    const text = brief(s, agent);
    assert.ok(text.length <= 9000, `${agent}: ${text.length}`);
    const above = text.split('Only the rules above')[0];
    assert.match(above, /Never ship on a Friday/);
    assert.match(above, /I am Fernando/);
    assert.match(above, /\[b200\] Shared 200/, 'the newest shared wish');
    assert.match(above, /more: recall/);
    assert.match(text, /decided and prefers[^\n]*\n- \[m600\] 2026-12-01 Newest wish/);
    assert.doesNotMatch(text, /undefined/);
    if (agent !== 'someone new') assert.match(text, new RegExp(`The ${agent} should look at the red test`));
    assert.match(text, /never ask the founder what memory already answers\.$/, 'the end is not cut off');
  }
  const builder = brief(s, 'builder');
  assert.match(builder, /t1 · Rebuild the checkout page/);
  assert.match(builder, /report_done with the evidence/);
  assert.match(brief(s, 'commander'), /## Approvals waiting on the founder\n- a1 builder: push the branch/);
});

test('a long list never pushes the sections behind it out of the brief', () => {
  fresh();
  const s = room('Forge');
  s.update('goals', (all) => { for (let i = 1; i <= 80; i += 1) all.push({ id: `g${i}`, title: `Goal ${i} ${'word '.repeat(30)}`, status: 'later', milestones: [], daily: {} }); });
  s.update('tasks', (all) => { all.push({ id: 't1', title: 'Checked work', agent: 'builder', status: 'reported' }); });
  const text = brief(s, 'commander');
  assert.ok(text.length <= 9000);
  assert.match(text, /## Goals\n- g1 [\s\S]*\n- … \d+ more: war_room_status/);
  assert.match(text, /## Reports waiting for you to verify\n- t1 by builder/);
  assert.ok(text.length > 8000, 'the room is used');
});

test('even a very long task and many rules keep the brief within its size', () => {
  fresh();
  const s = room('Forge');
  put(s, ...Array.from({ length: 60 }, (_, i) => signed({ id: `m${i + 1}`, kind: 'rule', text: `Rule ${i + 1}: ${'keep to it '.repeat(12)}` })));
  s.update('tasks', (all) => { for (const id of ['t1', 't2']) all.push({ id, title: `Task ${id}`, agent: 'builder', status: 'claimed', doneCheck: 'x '.repeat(1900), rejectNote: 'y '.repeat(1900), files: Array.from({ length: 50 }, (_, i) => `src/some/folder/file-${i}.mjs`) }); });
  callTool(s, 'post_message', { agent: 'tester', to: 'builder', kind: 'info', text: 'Look here.' });
  const text = brief(s, 'builder');
  assert.ok(text.length <= 9000, String(text.length));
  assert.match(text, /### t1[\s\S]*### t2[\s\S]*Look here\./);
  assert.match(text, /- … \d+ more: they apply too, read them with: war-room rules/);
  assert.ok(callTool(s, 'get_task_packet', { agent: 'builder' }).text.length > 7000, 'the packet itself is whole');
});

test('however full it is: the commander sees goals, today, team and reports, the newest wish and the newest rule', () => {
  fresh();
  const s = room('Forge');
  const long = 'and then some more words to make the line as long as real ones are, with a reason and an example '.repeat(2);
  const day = now().slice(0, 10);
  put(s, ...Array.from({ length: 200 }, (_, i) => ({ kind: 'pref', source: 'founder in chat', text: `Wish ${i + 1} ${long}` })));
  updateShared('brain/memory.json', [], (list) => { for (let i = 1; i <= 100; i += 1) list.push({ id: `b${i}`, kind: 'pref', text: `Shared ${i} ${long}`, date: '2026-12-01 10:00', source: 'commander' }); });
  fs.writeFileSync(path.join(brainDir(), 'profile.md'), 'I like it short. '.repeat(400));
  s.update('goals', (all) => { all.push({ id: 'g1', title: 'Launch', status: 'active', milestones: [{ id: 'g1.m1', title: 'Build', due: '2099-01-01', checks: [{ id: 'c', text: 'x' }] }], daily: { [day]: [{ text: 'finish the header' }] } }); });
  s.update('team', (all) => { all.push({ name: 'builder', role: 'Builder' }); });
  s.update('tasks', (all) => { all.push({ id: 't1', title: 'Checked work', agent: 'builder', status: 'reported' }); for (const id of ['t2', 't3']) all.push({ id, title: `Task ${id}`, agent: 'builder', status: 'claimed', doneCheck: 'x '.repeat(1900) }); });
  for (let i = 0; i < 5; i += 1) for (const to of ['builder', 'commander']) callTool(s, 'post_message', { agent: 'tester', to, kind: 'info', text: `Note ${i} ${long}` });
  for (const rules of [0, 15, 45]) {
    const have = s.read('memory').length;
    put(s, ...Array.from({ length: rules }, (_, i) => signed({ id: `m${have + i + 1}`, kind: 'rule', date: `2026-12-02 10:${10 + i}`, text: `Rule ${rules}-${i + 1}: ${'keep to it '.repeat(11)}` })));
    for (const agent of ['commander', 'builder']) {
      const text = brief(s, agent);
      assert.ok(text.length <= 9000);
      assert.doesNotMatch(text, /\(cut; call/, `${agent}, ${rules} rules`);
      assert.match(text, /decided and prefers[^\n]*\n- \[m200\]/);
      if (rules) assert.match(text, new RegExp(`Rule ${rules}-${rules}:`), 'the newest rule');
      if (agent === 'commander') assert.match(text, /## Goals\n- g1[\s\S]*## Today [^\n]*\n- \[ \] finish the header[\s\S]*## Your team[^\n]*\n- builder[\s\S]*## Reports waiting[^\n]*\n- t1/);
    }
  }
});

test('a long profile is whole when there is room for it', () => {
  fresh();
  const s = room('Forge');
  const about = `Start. ${'x'.repeat(3600)} End.`;
  fs.writeFileSync(path.join(brainDir(), 'profile.md'), about);
  rememberEverywhere({ kind: 'pref', text: 'Short answers.', source: FROM_FOUNDER });
  assert.ok(about.length < PROFILE_CAP);
  assert.ok(brainBrief().join('\n').length <= 2500);
  assert.match(brief(s, 'someone'), /Start\. x+ End\.[\s\S]*Short answers/);
});

test('what the founder said comes before what chats noted', () => {
  fresh();
  rememberEverywhere({ kind: 'fact', text: 'I live in London.', source: 'founder in chat' });
  for (let i = 0; i < 30; i += 1) rememberEverywhere({ kind: 'fact', text: `Noted ${i}.`, source: 'commander' });
  const lines = brainBrief().filter((l) => l.startsWith('- '));
  assert.match(lines[0], /London/);
  assert.match(lines[1], /Noted 29/);
});

test('search: an old decision of the founder is near the top of 600 items, fast', () => {
  fresh();
  const s = room('Forge');
  put(s, { kind: 'decision', text: 'Founder: refunds are paid within two days.', source: 'founder', date: '2026-01-02 09:00', tags: ['refund', '退款'] });
  put(s, ...Array.from({ length: 599 }, (_, i) => ({ kind: i % 2 ? 'problem' : 'fact', text: `The refunds page was paid attention to in run ${i}: two tests failed within the checkout, days ${i}`, date: `2026-12-${String(1 + (i % 20)).padStart(2, '0')} 10:00` })));
  const at = performance.now();
  for (const q of ['how fast are refunds paid', 'refunds within how many days', '退款要幾耐']) {
    const items = allMemory(s);
    const { hits, more } = search(items, q);
    assert.ok(hits.slice(0, 3).some((m) => m.id === 'm1'), q);
    assert.equal(hits.length + more, q.startsWith('退') ? 1 : 600);
  }
  assert.ok((performance.now() - at) / 3 < 100, `${(performance.now() - at) / 3} ms`);
  assert.equal(recall(s, 'refunds paid').json.at(-1), '還有 588 樣：加字或者 kinds');
  assert.equal(recall(s, 'refunds paid', { kinds: ['decision'] }).json.length, 1);
});

test('search: tags in Chinese, English words inside Chinese, short tags', () => {
  const items = [
    { id: '1', kind: 'pref', text: 'Shipping costs are shown before the last step.', tags: ['shipping', '運費'] },
    { id: '2', kind: 'fact', text: '客人用Stripe付款', tags: [] },
    { id: '3', kind: 'fact', text: 'Screens follow the brand book.', tags: ['UI'] },
    { id: '4', kind: 'fact', text: 'Budget for the year.', tags: ['錢', 7] },
  ];
  const found = (q) => search(items, q).hits.map((m) => m.id);
  assert.deepEqual(found('運費點計'), ['1']);
  assert.deepEqual(found('is Stripe on'), ['2']);
  assert.deepEqual(found('the ui rules'), ['3']);
  assert.deepEqual(found('quick build'), []);
  assert.deepEqual(found('幾多錢'), ['4']);
  assert.deepEqual(found(''), []);
  assert.equal(covers({ text: '付款方式而家係咁' }, '付款方式幾時轉？'), false, 'one word in common is no answer');
  assert.equal(covers({ text: '每個月交租嘅日子係月尾' }, '每個月交租嘅日子係邊日？'), true);
});

test('a preference stored for all projects keeps its tags', () => {
  fresh();
  const s = room('Alpha');
  tool(s, 'remember', { kind: 'pref', text: 'Answers are short.', tags: ['style'], everywhere: true });
  tool(s, 'remember', { kind: 'pref', text: 'Answers are short.', tags: ['style', '語氣'], everywhere: true });
  assert.deepEqual(sharedMemory().map((m) => m.tags), [['style', '語氣']]);
  assert.deepEqual(texts(recall(s, '語氣')), ['Answers are short.']);
  assert.match(tool(s, 'remember', { kind: 'pref', text: 'Answers are long.', replaces: 'b1' }).error, /everywhere: true/);
});

test('a task and a goal bring along what was said elsewhere', () => {
  fresh();
  const s = room('Shop', 'new/shop');
  const twin = room('Shop', 'old/shop');
  put(twin, { kind: 'decision', text: 'The newsletter goes out on Monday.' });
  rememberEverywhere({ kind: 'pref', text: 'A newsletter has one picture at most.', source: FROM_FOUNDER });
  const g = tool(s, 'propose_goal', { title: 'Start a newsletter', founderWords: 'a newsletter' }).json;
  assert.deepEqual(g.relatedMemory.map((m) => m.from).sort(), ['all projects', 'other folder']);
  s.update('tasks', (all) => { all.push({ id: 't1', title: 'Write the newsletter', agent: 'writer', status: 'open', doneCheck: 'sent to a test address', rules: ['m1@old/shop'], tags: [] }); });
  const packet = callTool(s, 'get_task_packet', { agent: 'writer' }).text;
  assert.match(packet, /relevant decision \[m1@old\/shop\]: The newsletter goes out on Monday/);
  assert.match(packet, /relevant pref \[b1\]: A newsletter has one picture/);
  assert.equal(packet.split('goes out on Monday').length, 2, 'once');
  // 做到完 hands the same things over.
  s.update('chats', (all) => { all.c1 = { id: 'c1' }; });
  const note = goalFromPrompt(s, { id: 'c1' }, '做到完：finish the newsletter');
  assert.match(note, /\[m1@old\/shop\] decision/);
  assert.match(note, /\[b1\] pref/);
});

test('a broken memory file of another folder does not stop a chat', () => {
  fresh();
  const a = room('Shop', 'new/shop');
  const b = room('Shop', 'old/shop');
  put(a, { kind: 'pref', text: 'Blue.' });
  for (const text of ['{"not":"a list"}', '[null, 5, {"id":"m1"}]', '[{"id":']) {
    fs.writeFileSync(path.join(b.root, 'memory.json'), text);
    assert.match(brief(a, 'x'), /Blue\./);
  }
});
