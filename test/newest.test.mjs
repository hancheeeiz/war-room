import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.join(here, '.scratch-newest');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
delete process.env.WAR_ROOM_AGENT;
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store, sameTopic, sign } = await import('../server/store.mjs');
const { registerProject, rememberEverywhere, sharedMemory } = await import('../server/brain.mjs');
const { corrects, memoryFor, memoryNote, rulesInForce } = await import('../server/memory.mjs');
const { goalFromPrompt } = await import('../server/carryon.mjs');
const { brief, callTool, resolveApproval } = await import('../server/tools.mjs');
const { seeChat } = await import('../server/chats.mjs');
const { overview, sayTo, thread } = await import('../server/hub.mjs');
const { goalNews } = await import('../server/night.mjs');
const { useRunner } = await import('../server/secretary.mjs');

// Each test starts with an empty user folder and projects of its own.
let n = 0;
const fresh = () => { n += 1; process.env.WAR_ROOM_HOME = path.join(base, `home${n}`); fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true }); };
const room = (name, folder = name) => {
  const store = new Store(path.join(base, String(n), folder, '.warroom'));
  store.init({ project: name });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false }));
  registerProject(store);
  return store;
};
const put = (store, ...items) => store.update('memory', (all) => { for (const m of items) all.push({ id: `m${all.length + 1}`, kind: 'decision', source: 'founder in chat', date: '2026-12-01 10:00', tags: [], status: 'active', ...m }); });
const signed = (m) => ({ kind: 'rule', ...m, sig: sign(`rule|${m.id}|rule|${m.text}`) });
const tool = (store, name, args) => { const r = callTool(store, name, { agent: 'commander', ...args }); let json; try { json = JSON.parse(r.text); } catch {} return { ...r, json }; };
const item = (store, id) => store.read('memory').find((m) => m.id === id);
const CHAT = { id: '11111111-2222-4333-8444-555555555555' };
const talkIn = (store) => seeChat(store, { session_id: CHAT.id, cwd: path.dirname(store.root), prompt: 'hi' }, 'prompt');
const about = (store, text) => memoryFor(store, CHAT, text).map((m) => m.id);

test('a decision comes up with the message it is about, once; small talk brings nothing', () => {
  fresh();
  const s = room('Shop');
  talkIn(s);
  put(s, { text: 'Always use Stripe as the payment provider.', tags: ['payments', '付款'] }, { text: 'The home page headline is short.', kind: 'pref' },
    { text: '首頁標題用大字', kind: 'pref' }, { text: 'Payments were slow in run 7.', kind: 'problem' }, { text: 'The payment test took 7 seconds.', kind: 'fact', source: 'builder' });
  for (const t of ['ok thanks', '好呀', '好，繼續啦唔該', 'yes please go on and fix it', 'what do you think?', '你覺得點？', '做得好！跟住做下一樣', '2026-12-01', '']) assert.deepEqual(about(s, t), [], t);
  assert.deepEqual(about(s, 'Now build the payments screen'), ['m1'], 'not the problem, and not the fact a chat wrote');
  assert.deepEqual(about(s, 'Is the payments screen ready?'), []);
  assert.deepEqual(about(s, '幫我改下首頁標題'), ['m3']);
  // A new session of the chat, or one whose context was summed up, is told again.
  seeChat(s, { session_id: CHAT.id, cwd: path.dirname(s.root), source: 'resume' }, 'start');
  assert.deepEqual(about(s, '付款嗰版點呀'), []);
  seeChat(s, { session_id: CHAT.id, cwd: path.dirname(s.root), source: 'compact' }, 'start');
  assert.deepEqual(about(s, '付款嗰版點呀'), ['m1']);
});

test('at most three, from other places too, and quick with 600 items', () => {
  fresh();
  const s = room('Shop');
  talkIn(s);
  put(s, { text: 'Refunds are paid within two days.', date: '2026-01-02 09:00', tags: ['refund', '退款'] });
  put(s, ...Array.from({ length: 599 }, (_, i) => ({ text: `The checkout page keeps version ${i} of the layout with a wide column and a photo` })));
  rememberEverywhere({ kind: 'pref', text: 'A refund never needs a form.', source: 'founder in chat' });
  assert.deepEqual(about(s, 'how should a refund work?').sort(), ['b1', 'm1']);
  // The best of three: the machine may be busy with something else.
  const took = Math.min(...[1, 2, 3].map(() => { const at = performance.now(); about(s, 'how should a refund work?'); return performance.now() - at; }));
  assert.ok(took < 100, `${took} ms`);
  assert.equal(about(s, 'the checkout layout needs a new column').length, 3);
  for (let i = 0; i < 40; i += 1) about(s, 'the checkout layout needs a new column and a photo');
  assert.ok(s.read('chats')[CHAT.id].shown.length <= 60);
});

test('a correction is noticed, an ordinary sentence is not', () => {
  for (const t of ['唔係咁，我要藍色', '我講過唔好用紫色', '呢樣講過好多次㗎啦', '唔好再加新掣', '下次記得問咗先', '以後都用繁體中文', 'I told you to keep it short', 'That is not what I asked for', 'please stop doing that', '唔係咁做㗎', '我一早講過啦']) assert.ok(corrects(t), t);
  for (const t of ['係唔係咁？', '幫我加個搜尋', '佢同我講過呢個方法', '唔係咁難嘅啫', '我講過未？', 'What did I ask you to build?', 'Tell me what is next', '唔好意思，再試一次', 'how do I stop the server']) assert.ok(!corrects(t), t);
});

const hook = (store, prompt, env = {}) => {
  const r = spawnSync(process.execPath, [path.join(here, '../bin/war-room.mjs'), 'hook-chat', 'prompt'], { input: JSON.stringify({ session_id: CHAT.id, cwd: path.dirname(store.root), prompt }), env: { ...process.env, WAR_ROOM_DIR: path.dirname(store.root), ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
};
test('the prompt hook says it in the chat, next to the messages, and can be switched off', () => {
  fresh();
  const s = room('Shop');
  put(s, { text: `Always use Stripe as the payment provider, ${'and never another one '.repeat(20)}`, tags: ['payments'] });
  assert.equal(hook(s, 'ok thanks'), '');
  const text = hook(s, 'I told you before: the payments page goes first');
  const [head, line, , fix] = text.split('\n');
  assert.equal(head, 'From memory, may matter here (the founder said it before):');
  assert.match(line, /^- \[m1\] 2026-12-01 Always use Stripe/);
  assert.equal(line.length, 200);
  assert.match(fix, /^The founder may be correcting you\. Fix it, then save .*remember: kind pref.*replaces/);
  assert.equal(hook(s, 'the payments page again'), '');
  put(s, { text: 'Parcels go by train.' });
  callTool(s, 'post_message', { agent: 'tester', to: CHAT.id, kind: 'info', text: 'The label is ready.' });
  assert.match(hook(s, 'how do parcels go?'), /The label is ready\.[\s\S]*From memory[\s\S]*Parcels go by train/);
  // A goal brings its own part of memory; a chat the war room started, and the app's own messages, get nothing.
  assert.doesNotMatch(hook(s, '做到完：parcels page'), /may matter here/);
  put(s, { text: 'Invoices are blue.' });
  assert.equal(hook(s, 'the invoices page', { WAR_ROOM_AGENT: 'builder' }), '');
  assert.equal(memoryNote(s, CHAT, '<task-notification>invoices: stop doing that</task-notification>'), null);
  fs.writeFileSync(path.join(s.root, 'config.json'), JSON.stringify({ ...s.config(), memoryHints: false }));
  assert.equal(hook(s, 'the invoices page, 唔好再改'), '');
});

test('what a chat chose itself is never handed on as the founder\'s words', () => {
  fresh();
  const s = room('Shop');
  talkIn(s);
  put(s, { text: 'Invoices are sent by post.', source: 'builder', own: true }, { text: 'Invoices are blue.' }, { text: 'founder: invoices go out on Mondays', source: 'commander' });
  const note = memoryNote(s, CHAT, 'the invoices page');
  const [theirs, chats] = note.split('From memory, may matter here (a chat chose or noted this, not the founder):');
  assert.match(theirs, /^From memory, may matter here \(the founder said it before\):[\s\S]*blue[\s\S]*Mondays|Mondays[\s\S]*blue/);
  assert.match(chats, /by post/);
  assert.doesNotMatch(theirs, /by post/);
  const text = brief(s, 'someone');
  const part = (head) => text.split(head)[1].split('\n## ')[0];
  assert.doesNotMatch(part('## What the founder decided and prefers'), /by post/);
  assert.match(part('## What chats chose themselves'), /by post\. \(builder\)/);
  assert.match(goalFromPrompt(s, CHAT, '做到完：invoices page'), /decision, 2026-12-01 10:00 \(chosen or noted by a chat\): Invoices are sent by post/);
});

test('what does not say who said it stays with the founder\'s decisions, marked; only a chat\'s own choice from now on goes apart', () => {
  fresh();
  const s = room('Shop');
  talkIn(s);
  // From before v0.36: nobody wrote whose word it was.
  put(s, ...Array.from({ length: 9 }, (_, i) => ({ text: `Old choice number ${i} about parcels.`, source: i % 2 ? 'commander' : 'builder' })));
  const part = (head) => { const text = brief(s, 'someone'); return text.includes(head) ? text.split(head)[1].split('\n## ')[0] : ''; };
  const theirs = () => part('## What the founder decided and prefers');
  assert.equal((theirs().match(/Old choice number \d about parcels\. \(noted by (commander|builder)\)/g) || []).length, 9);
  assert.equal(part('## What chats chose themselves'), '');
  assert.match(memoryNote(s, CHAT, 'which choice for the parcels?'), /with "noted by" it is not known who said it\):\n- \[m\d\] .*\(noted by/);
  // Saved now: by a chat, by the commander, and by a chat that says whose word it is. What only names the founder is no word of theirs.
  const save = (agent, text, more) => tool(s, 'remember', { agent, kind: 'decision', text, keepBoth: true, ...more }).json;
  const own = save('builder', 'Labels are printed at night, as the founder is asleep.');
  assert.match(own.next, new RegExp(`source "founder in chat" and replaces ${own.item.id}`));
  save('commander', 'Returns are free.');
  assert.equal(save('builder', 'Shipping is on Fridays.', { source: 'founder in chat' }).next, undefined);
  save('builder', 'Founder: no gift wrap.');
  assert.match(part('## What chats chose themselves'), /at night/);
  assert.doesNotMatch(theirs(), /at night/);
  assert.match(theirs(), /Returns are free\. \(noted by commander\)/);
  assert.match(theirs(), /Shipping is on Fridays\.\n/);
  assert.match(theirs(), /no gift wrap\.\n/);
  // It was the founder's after all: the same item, no change to tell them of.
  const before = goalNews().length;
  const again = save('builder', 'Labels are printed at night, as the founder is asleep.', { source: 'founder in chat', replaces: own.item.id, tags: ['labels'] });
  assert.deepEqual([again.item.id, again.item.source, again.item.own, again.item.tags, again.next], [own.item.id, 'founder in chat', undefined, ['labels'], undefined]);
  assert.equal(s.read('memory').filter((m) => /at night/.test(m.text)).length, 1);
  assert.equal(goalNews().length, before);
  assert.match(theirs(), /at night/);
  assert.equal(save('builder', 'Labels are printed at night, as the founder is asleep.', { source: 'my plan', replaces: own.item.id }).item.source, 'founder in chat', 'and stays theirs');
});

test('only what settles a question keeps it from the founder', () => {
  fresh();
  const s = room('Shop');
  const question = 'Should the export button use the violet colour?';
  put(s, { kind: 'problem', text: 'The export button violet colour looks wrong' }, { kind: 'todo', text: 'Try the violet colour for the export button' }, { kind: 'idea', text: 'export button in violet colour' });
  assert.equal(tool(s, 'ask_founder', { question, suggested: 'yes' }).json.queued, true);
  put(s, { text: 'The export button is violet, the colour of the logo' });
  assert.equal(tool(s, 'ask_founder', { question, suggested: 'yes' }).json.queued, false);
});

test('a contradiction in Chinese is seen, and the newest word wins without asking', () => {
  assert.equal(sameTopic('要用藍色唔好用紅色', '要用紅色唔好用藍色'), true);
  assert.equal(sameTopic('夜晚唔好自動上線', '首頁標題要大啲'), false);
  assert.equal(sameTopic('唔好用紫色', '唔好收錢'), false);
  fresh();
  const s = room('Shop');
  put(s, { kind: 'pref', text: '要用藍色唔好用紅色' });
  const again = { kind: 'pref', text: '要用紅色唔好用藍色', source: 'founder in chat' };
  const { json } = tool(s, 'remember', again);
  assert.equal(json.stored, false);
  assert.match(json.next, /^If the founder just said this, call again with replaces.*Ask them only if you cannot tell\.$/);
  assert.deepEqual(json.conflicts.map((m) => m.id), ['m1']);
  assert.equal(tool(s, 'remember', { ...again, replaces: 'm1' }).json.stored, true);
  assert.deepEqual([item(s, 'm1').status, item(s, 'm2').replaces], ['replaced', 'm1']);
});

test('what all projects share is compared too, from a project and for all of them', () => {
  fresh();
  const s = room('Shop');
  tool(s, 'remember', { kind: 'pref', text: '所有版面都要用深色背景', everywhere: true });
  const light = { kind: 'pref', text: '所有版面都要用淺色背景' };
  const { json: general } = tool(s, 'remember', light);
  assert.deepEqual(general.conflicts.map((m) => [m.id, m.from]), [['b1', 'all projects']]);
  // One project's wish is not to change what holds for all of them.
  assert.match(general.next, /b1 holds for ALL their projects\. When this is only about this project, call again with keepBoth: true.*Only when they changed it for all projects: replaces with everywhere: true/);
  assert.doesNotMatch(general.next, /call again with replaces/);
  assert.match(general.askFounder, /\[b1\] \(for all projects\).*only for this project, or for all/);
  put(s, { id: 'm1', kind: 'pref', text: '所有版面都要用深色背景' });
  assert.match(tool(s, 'remember', light).json.next, /call again with replaces, or.*b1 holds for ALL/);
  s.update('memory', (all) => { all.length = 0; });
  assert.equal(tool(s, 'remember', { ...light, everywhere: true }).json.stored, false);
  assert.equal(sharedMemory().length, 1);
  assert.equal(tool(s, 'remember', { ...light, everywhere: true, replaces: 'b1' }).json.stored, true);
  assert.deepEqual(sharedMemory().map((m) => m.text), [light.text]);
});

test('a new rule takes the place of the old one on the founder\'s yes, and only then', () => {
  fresh();
  const s = room('Shop');
  put(s, signed({ id: 'm1', text: 'Ship on Fridays.' }), { text: 'Buttons are green.', kind: 'pref', status: 'replaced' });
  const inForce = () => rulesInForce(s).map((m) => m.text);
  const propose = (text) => tool(s, 'remember', { kind: 'rule', text, replaces: 'm1' }).json.pendingFounder;
  const no = propose('Ship on Mondays.');
  assert.deepEqual(inForce(), ['Ship on Fridays.']);
  assert.equal(overview()[0].approvals[0].title, '（取代：「Ship on Fridays.」）Ship on Mondays.');
  resolveApproval(s, { id: no, yes: false });
  assert.deepEqual(inForce(), ['Ship on Fridays.']);
  resolveApproval(s, { id: propose('Ship on Tuesdays.'), yes: true });
  assert.deepEqual(inForce(), ['Ship on Tuesdays.']);
  assert.equal(item(s, 'm1').replacedBy, item(s, 'm4').id);
  // What is not there, or no longer holds, is said at once.
  assert.match(tool(s, 'remember', { kind: 'rule', text: 'x', replaces: 'm9' }).error, /No memory item m9/);
  assert.match(tool(s, 'remember', { kind: 'rule', text: 'x', replaces: 'm2' }).error, /not in force/);
});

test('a chat cannot retire a rule by itself', () => {
  fresh();
  const s = room('Shop');
  put(s, signed({ id: 'm1', text: 'Never ship on Fridays.' }));
  for (const kind of ['pref', 'fact', 'todo']) assert.match(tool(s, 'remember', { kind, text: 'Fridays are fine.', replaces: 'm1' }).error, /m1 is a rule\. Only a new rule/);
  // Nor by hiding it in a request that speaks of something else.
  const { json } = tool(s, 'request_approval', { action: '改個標題', why: '細字', type: 'rule', memoryId: 'm1', replaces: 'm1' });
  resolveApproval(s, { id: json.approval.id, yes: true });
  assert.equal(rulesInForce(s).length, 1);
});

test('war-room confirm-rules says and does the same', () => {
  fresh();
  const s = room('Shop');
  put(s, signed({ id: 'm1', text: 'Ship on Fridays.' }));
  tool(s, 'remember', { kind: 'rule', text: 'Ship on Mondays.', replaces: 'm1' });
  const run = (...args) => spawnSync(process.execPath, [path.join(here, '../bin/war-room.mjs'), 'confirm-rules', ...args], { env: { ...process.env, WAR_ROOM_DIR: path.dirname(s.root) }, encoding: 'utf8' }).stdout;
  assert.match(run(), /m2 \[rule\] Ship on Mondays\.\n\s+takes the place of m1: Ship on Fridays\./);
  run('--yes');
  assert.deepEqual(rulesInForce(s).map((m) => m.id), ['m2']);
});

// ── From the phone ───────────────────────────────────
const until = async (ok) => { for (let i = 0; i < 500 && !ok(); i += 1) await new Promise((r) => { setTimeout(r, 20); }); };
const say = async (name, words, parts) => {
  let seen = '';
  useRunner(async (p) => { seen = p; return JSON.stringify({ reply: '明白。', parts }); });
  const top = thread().at(-1)?.id || 0;
  sayTo(overview().find((r) => r.name === name), words);
  await until(() => thread().some((e) => e.id > top && e.kind === 'reply'));
  return { seen, line: thread().at(-1).text };
};

test('they change their mind from the phone: the old item goes out of force, and they read which', async () => {
  fresh();
  const s = room('Shop');
  put(s, { kind: 'decision', text: 'The logo is violet.' }, signed({ id: 'm2', text: 'Never use a violet logo.' }), { text: 'Old one.', status: 'replaced' }, { kind: 'idea', text: 'A flying logo.' });
  const words = 'Shop 個 logo 改做藍色';
  const change = (replaces, more) => say('Shop', words, [{ kind: 'remember', project: 'Shop', words, replaces, ...more }]);
  const { seen, line } = await change('m1');
  assert.match(seen, /- \[m1\] \[decision\] 2026-12-01 The logo is violet/);
  assert.match(seen, /- \[rule\] 2026-12-01 Never use/, 'a rule shows no number');
  assert.match(line, /🧠 【Shop】記住咗：「Shop 個 logo 改做藍色」（取代：「The logo is violet\.」）/);
  assert.equal(item(s, 'm1').status, 'replaced');
  assert.equal(item(s, 'm5').replaces, 'm1');
  assert.deepEqual(thread().findLast((e) => e.kind === 'reply').undo, [[path.dirname(s.root), 'm1']]);
  assert.deepEqual(goalNews(), [], 'they said it themselves: not told as news');
  // A number that was made up, a rule, something out of force, an idea, a shared one: stored, and nothing is retired.
  for (const id of ['m99', 'm2', 'm3', 'm4', 'b1', 'x', 7]) {
    const { line: said } = await change(id);
    assert.match(said, /記住咗/);
    assert.doesNotMatch(said, /取代/, String(id));
  }
  assert.deepEqual(['m2', 'm4'].map((id) => item(s, id).status), ['active', 'active']);
});

test('the same for what all projects share', async () => {
  fresh();
  const s = room('Shop');
  put(s, { text: 'Keep me.' });
  rememberEverywhere({ kind: 'pref', text: 'Long answers.', source: 'founder in chat' });
  const words = '我而家鍾意短答案';
  const { seen, line } = await say('Shop', words, [{ kind: 'remember', project: '*', words, replaces: 'b1' }]);
  assert.match(seen, /- \[b1\] Long answers/);
  assert.match(line, /記住咗（所有項目）：「我而家鍾意短答案」（取代：「Long answers\.」）/);
  assert.deepEqual(sharedMemory().map((m) => m.text), [words]);
  const { line: said } = await say('Shop', '我鍾意簡單', [{ kind: 'remember', project: '*', words: '我鍾意簡單', replaces: 'm1' }]);
  assert.doesNotMatch(said, /取代/);
  assert.equal(item(s, 'm1').status, 'active');
});

test('with two folders, only the numbers of the folder it is stored in can be used', async () => {
  fresh();
  const lead = room('Shop', 'a/shop');
  const old = room('Shop', 'b/shop');
  put(lead, { text: 'Blue logo.' });
  put(old, { text: 'Parcels by train.' });
  const words = '啲包裹改用船運';
  const { seen } = await say('Shop', words, [{ kind: 'remember', project: 'Shop', words, replaces: 'm1' }]);
  const [mine, other] = [lead, old].sort((a, b) => b.read('memory').length - a.read('memory').length);
  assert.match(seen, new RegExp(`- \\[m1\\] \\[decision\\] \\S+ ${item(mine, 'm1').text}`));
  assert.match(seen, new RegExp(`- \\[decision\\] \\S+ ${item(other, 'm1').text}`));
  assert.equal(item(mine, 'm1').status, 'replaced');
  assert.equal(item(other, 'm1').status, 'active');
});
