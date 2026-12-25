// War Room is updated, and what each project grew keeps working. FROZEN is a project as version 0.38 wrote it, with
// signatures made then. Never edit it to make a change pass: people's projects hold exactly this. Read the old form too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-update');
fs.rmSync(base, { recursive: true, force: true });
process.on('exit', () => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
process.env.WAR_ROOM_HOME = path.join(base, 'home');
process.env.WAR_ROOM_NO_PUSH = '1';
fs.mkdirSync(process.env.WAR_ROOM_HOME, { recursive: true });
fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'secret'), '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');

const { Store } = await import('../server/store.mjs');
const { callTool, brief } = await import('../server/tools.mjs');
const { addonInForce } = await import('../server/addons.mjs');
const { ruleInForce } = await import('../server/memory.mjs');
const { book, library, choose } = await import('../server/library.mjs');
const { overview } = await import('../server/hub.mjs');
const { registerProject } = await import('../server/brain.mjs');
const { goalNews } = await import('../server/night.mjs');
const { afterUpdate, brokenTools } = await import('../server/updates.mjs');
const { helpDue } = await import('../server/ideas.mjs');
const { tradeWords } = await import('../server/skills.mjs');

const FROZEN = {
  config: { project: 'Old', commander: 'commander', staleHours: 2, dailyEventBudget: 300, remoteApprovals: true, created: '2026-11-06 10:02', autoStartWorkers: false },
  addons: [{ created: '2026-12-01 09:00', name: 'lessons', title: '學習課', purpose: 'Lessons', url: 'http://localhost:4820/', start: 'npm run learn', waiting: 'echo "Lesson 4"', sig: '7f75fc197eb5ec6877d454e84a68e8169448a7d54bbc958740a7f95e8ca1030b', approvedAt: '2026-12-01 09:05' }],
  memory: [{ id: 'm1', kind: 'rule', text: 'Never use blue.', date: '2026-12-01 09:00', source: 'founder in chat', tags: [], status: 'active', confirmedBy: 'founder', sig: 'f368e4aa854b82832f0ac2a52afa093b0629f2e13f0654921caee2d905a959f2' }],
  shelf: [{ id: 'b1', path: 'docs/a.md', title: 'Law', category: '法則', goalId: 'g1', topic: 'seeds', readAt: '2026-12-02 10:00' }],
  goals: [{ id: 'g1', title: 'Learn', founderWords: 'x', intake: {}, status: 'active', created: '2026-12-01 09:00', milestones: [], daily: {}, verdict: { learn: ['seeds'], recommendation: 'keep' } }],
};
function project(name, { learn = true } = {}) {
  const dir = path.join(base, name);
  fs.mkdirSync(path.join(dir, '.warroom'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'a.md'), '# Law\n\nSeeds grow.');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: learn ? { learn: 'node x.mjs' } : {} }));
  // Only the files it had then: what later versions added is not there.
  for (const [f, v] of Object.entries(FROZEN)) fs.writeFileSync(path.join(dir, '.warroom', `${f}.json`), JSON.stringify(f === 'config' ? { ...v, project: name } : v));
  const store = new Store(path.join(dir, '.warroom'));
  registerProject(store);
  return { dir, store };
}

test('a project from version 0.38: its approved tool, rule, shelf and reading marks still hold', async () => {
  const { dir, store } = project('Old');
  assert.equal(addonInForce(store.read('addons')[0]), true);
  assert.equal(ruleInForce(store.read('memory')[0]), true);
  assert.match(book(store, 'b1').html, /Seeds grow/);
  const lib = await library([{ dir, store }]);
  assert.deepEqual([lib.shelf[0].read, lib.study[0].read, lib.tools[0].active, lib.tools[0].waiting, lib.ideas], [true, 1, true, ['Lesson 4'], []]);
  assert.match(brief(store, 'commander'), /Never use blue/);
});

test('after an update: a working tool is left alone, a broken one goes to the commander and is told once, unnamed', () => {
  const good = project('Good');
  const bad = project('Bad', { learn: false });
  const moved = project('Moved');
  moved.store.update('addons', (a) => { a[0].sig = 'f'.repeat(64); });
  const off = project('Off', { learn: false });
  off.store.update('addons', (a) => { a[0].off = true; });
  const run = (version) => afterUpdate([good, bad, moved, off].map((x) => x.store), { version });
  const told = (x) => x.store.read('messages').filter((m) => m.from === 'war-room');
  run('9.0.0');
  assert.deepEqual([good, bad, moved, off].map((x) => told(x).length), [0, 1, 1, 0]);
  assert.match(told(bad)[0].text, /lessons \(package\.json has no script "learn"\)/);
  assert.match(told(moved)[0].text, /only the founder can approve it again/);
  assert.deepEqual(brokenTools(moved.store).map((b) => b.yes), [true]);
  const news = goalNews().filter((n) => /^🔧/.test(n.text));
  assert.deepEqual(news.map((n) => [n.project, n.needs]), [['Bad', false], ['Moved', true]]);
  assert.ok(news.every((n) => !/學習課|lessons/.test(n.text)));
  run('9.0.0');
  assert.equal(told(bad).length, 1);
  run('9.1.0');
  assert.equal(told(bad).length, 2, 'the next update looks again');
  assert.equal(addonInForce(moved.store.read('addons')[0]), false, 'and approves nothing itself');
});

test('it suggests by itself, builds only after a yes, and does not propose again what was turned down', async () => {
  const { dir, store } = project('Ideas');
  const suggest = (a) => callTool(store, 'suggest_feature', { agent: 'commander', goalId: 'g1', ...a });
  assert.match(brief(store, 'commander'), /What would help the founder get there\?/);
  assert.ok(callTool(store, 'suggest_feature', { agent: 'frontend', goalId: 'g1', title: 'x', why: 'y' }).error);
  assert.ok(!suggest({ title: '每日五分鐘小測', why: '幫你記得學過嘅嘢' }).error);
  assert.doesNotMatch(brief(store, 'commander'), /What would help the founder get there\?/, 'looked at: not again now');
  assert.equal(helpDue(store, Date.now() + 15 * 86400e3).length, 1, 'but again later: needs change');
  assert.ok(!suggest({ title: '種子生長模擬器', why: '睇到法則點郁' }).error);
  assert.ok(!suggest({ title: '讀書進度表', why: '知道仲爭幾多' }).error);
  assert.match(suggest({ title: '錄音日記', why: 'z' }).error, /already wait/);
  assert.equal(overview().find((r) => r.name === 'Ideas').ideas, 3);
  const said = () => store.read('messages').filter((m) => m.from === 'founder');
  assert.equal(said().length, 0);
  choose(store, { kind: 'feature', id: 'i2', yes: false });
  assert.equal(said().length, 0);
  assert.match(suggest({ title: '種子生長模擬器', why: 'again' }).error, /said no/);
  assert.ok(choose(store, { kind: 'feature', id: 'i1', yes: true }).line);
  assert.match(said()[0].text, /said yes to your idea i1[\s\S]*add_feature/);
  assert.throws(() => choose(store, { kind: 'feature', id: 'i1', yes: true }), /已經揀咗/);
  assert.deepEqual((await library([{ dir, store }])).ideas.map((i) => i.id), ['i3']);
  // A found skill waits in the same place; a no installs nothing.
  store.update('skills', (s) => { s.push({ id: 'k1', source: 'anthropics/skills', skill: 'quiz-maker', need: 'quiz', stars: 900, status: 'suggested' }); });
  assert.deepEqual((await library([{ dir, store }])).ideas.map((i) => i.title), ['讀書進度表', 'quiz-maker']);
  choose(store, { kind: 'skill', id: 'k1', yes: false });
  assert.equal(store.read('skills')[0].status, 'declined');
});

test('what a search by itself sends out holds no name of the project', () => {
  assert.equal(tradeWords('Design the quiz page for the Zorvath temple'), 'design quiz');
  assert.equal(tradeWords('種子法則 Zorvath'), '');
});
