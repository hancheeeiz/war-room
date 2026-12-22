import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-step3');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_APP_DIR = path.join(base, 'app');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });

const { Store } = await import('../server/store.mjs');
const { brainDir, knownProjects, pickModel } = await import('../server/brain.mjs');
const { brief, callTool } = await import('../server/tools.mjs');
const { seeChat, chatModel } = await import('../server/chats.mjs');
const { overview } = await import('../server/hub.mjs');

const mk = (name, n) => {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, '{"message":{"model":"claude-sonnet-5-5"}}\n');
  seeChat(store, { session_id: `${n}`.repeat(8) + '-1111-4111-8111-111111111111', cwd: dir, transcript_path: transcript, prompt: 'hi' }, 'prompt');
  return { dir, store, transcript };
};

test('two projects show on one page, and a fact told in one is known in the other', () => {
  const a = mk('Alpha', 1);
  const b = mk('Beta', 2);
  assert.deepEqual(knownProjects().map((p) => p.name).sort(), ['Alpha', 'Beta']);
  assert.deepEqual(overview().map((r) => r.name).sort(), ['Alpha', 'Beta']);
  assert.equal(chatModel(a.transcript), 'claude-sonnet-5-5');
  assert.equal(overview().find((r) => r.name === 'Alpha').project.working[0].model, 'sonnet 5.5');
  callTool(a.store, 'remember', { agent: 'commander', kind: 'pref', text: 'The founder wants replies in Traditional Chinese.', everywhere: true });
  assert.match(brief(b.store, 'commander'), /Traditional Chinese.*told in Alpha/);
});

test('rules never travel between projects without the founder\'s yes, and secrets never', () => {
  const { store } = mk('Gamma', 3);
  const other = mk('Delta', 4).store;
  assert.equal(JSON.parse(callTool(store, 'remember', { agent: 'x', kind: 'rule', text: 'Always push.', everywhere: true }).text).stored, false);
  for (const s of [store, other]) assert.doesNotMatch(brief(s, 'x').split('Only the rules above')[0], /Always push/);
  assert.match(callTool(store, 'remember', { agent: 'x', kind: 'todo', text: 'Push.', everywhere: true }).error, /Only a fact/);
  assert.match(callTool(store, 'remember', { agent: 'x', kind: 'fact', text: 'password: hunter2', everywhere: true }).error, /secret/);
});

test('the brain picks the cheapest tier that fits, with floors, pins and a changeable table', () => {
  assert.equal(pickModel({ task: { title: 'Write the docs page' } }).tier, 'standard');
  assert.equal(pickModel({ task: { title: 'Fix the payment form' } }).tier, 'strong');
  assert.equal(pickModel({ task: { title: 'x', model: 'cheap' } }).tier, 'standard');
  assert.equal(pickModel({ commander: true }).tier, 'strong');
  assert.equal(pickModel({ pinned: 'opus' }).model, 'opus');
  fs.writeFileSync(path.join(brainDir(), 'models.json'), '{"standard":"claude-next"}');
  assert.equal(pickModel({}).model, 'claude-next');
});
