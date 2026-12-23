// Step 1 of docs/ONE_BRAIN_PLAN.md: one ask once, a warning before a request dies, deletes the founder ticks item by
// item, a copy kept before deleting, and the phone page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.WAR_ROOM_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-s1home-'));
process.env.WAR_ROOM_NO_PUSH = '1';
fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'config.json'), JSON.stringify({ push: { ntfy: 'war-room-test-topic' } }));
const { Store } = await import('../server/store.mjs');
const { consumeApproval, expireApprovals, requestApproval, resolveApproval } = await import('../server/tools.mjs');
const { runGuard, itemsOf, founderYesReason } = await import('../server/guard.mjs');
const { snapshots, restoreSnapshot, coveredBy } = await import('../server/deletes.mjs');
const { overview, decide, groupAsks, startHub } = await import('../server/hub.mjs');

// Not under the system temp folder: the guard treats everything there as rebuildable.
const BASE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-step1');
fs.mkdirSync(BASE, { recursive: true });
process.on('exit', () => fs.rmSync(BASE, { recursive: true, force: true }));
const project = () => {
  const dir = fs.mkdtempSync(path.join(BASE, 'p-'));
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: 'Demo' });
  const cfg = path.join(store.root, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...store.config(), approveIn: 'page', undoableDeletes: false }));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.txt'), 'keep me');
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'b.md'), 'old notes');
  fs.mkdirSync(path.join(dir, 'out'));
  return { dir, store };
};
const guard = (store, dir, command) => {
  const out = runGuard({ tool_name: 'Bash', tool_input: { command }, cwd: dir }, { store });
  return out ? JSON.parse(out).hookSpecificOutput : null;
};
const register = (dir) => fs.writeFileSync(path.join(process.env.WAR_ROOM_HOME, 'projects.json'), JSON.stringify([{ dir, port: 4900 }]));

test('the same ask twice is one request with a count', () => {
  const { store } = project();
  const a = requestApproval(store, { agent: 'w', action: 'git push: git push', command: 'git push' });
  const b = requestApproval(store, { agent: 'w', action: 'git push: git push', command: 'git push' });
  assert.equal(a.id, b.id);
  assert.equal(store.read('approvals').length, 1);
  assert.equal(store.read('approvals')[0].times, 2);
});

test('a request about to expire warns the founder once, then expires', () => {
  const { store } = project();
  const ap = requestApproval(store, { agent: 'w', action: 'git push: git push', command: 'git push' });
  const age = (h) => store.update('approvals', (l) => { l.find((x) => x.id === ap.id).askedMs = Date.now() - h * 3600e3; });
  age(21);
  expireApprovals(store);
  assert.equal(store.read('approvals')[0].warned, undefined, 'not yet');
  age(22.5);
  expireApprovals(store);
  expireApprovals(store);
  assert.ok(store.read('approvals')[0].warned);
  assert.equal(store.readLog(50).filter((e) => e.event === 'approvals_expiring').length, 1);
  age(25);
  expireApprovals(store);
  assert.equal(store.read('approvals')[0].status, 'expired');
});

test('a delete lists its items, leaving out folders a build makes again', () => {
  const { dir } = project();
  const items = itemsOf('rm -rf src docs out', dir);
  assert.deepEqual(items.map((x) => [path.basename(x.path), x.kind]), [['src', 'folder'], ['docs', 'folder']]);
  assert.equal(items[0].bytes, 7);
  assert.equal(itemsOf('rm -rf src && find . -name "*.log" -delete', dir), null, 'mixed deletes cannot be listed');
  assert.equal(itemsOf('git reset --hard', dir), null);
  assert.equal(itemsOf('rm -rf $HOME/x', dir), null);
});

test('the founder ticks only some items: only those may go, once', () => {
  const { dir, store } = project();
  const command = 'rm -rf src docs';
  const items = itemsOf(command, dir);
  const ap = requestApproval(store, { agent: 'w', action: `deleting data: ${command}`, command, items });
  const src = items.find((x) => x.path.endsWith('src'));
  const docs = items.find((x) => x.path.endsWith('docs'));
  resolveApproval(store, { id: ap.id, yes: true, items: [docs.path, '/somewhere/else'] });
  assert.deepEqual(store.read('approvals')[0].chosen, [docs.path]);
  assert.equal(consumeApproval(store, command, items), null, 'the whole command is not approved');
  assert.equal(consumeApproval(store, `rm -rf ${src.path}`, [src]), null, 'an item not ticked');
  assert.ok(consumeApproval(store, `rm -rf ${docs.path}`, [docs]));
  assert.equal(consumeApproval(store, `rm -rf ${docs.path}`, [docs]), null, 'used up');
  assert.ok(coveredBy([docs], [docs.path]));
});

test('ticking nothing is a no, and a hand-widened list does not pass', () => {
  const { dir, store } = project();
  const command = 'rm -rf src docs';
  const items = itemsOf(command, dir);
  const a = requestApproval(store, { agent: 'w', action: `deleting data: ${command}`, command, items });
  assert.equal(resolveApproval(store, { id: a.id, yes: true, items: [] }).status, 'denied');
  const b = requestApproval(store, { agent: 'w', action: `deleting data: ${command} `, command: `${command} `, items });
  resolveApproval(store, { id: b.id, yes: true, items: [items[0].path] });
  store.update('approvals', (l) => { l.find((x) => x.id === b.id).chosen = items.map((x) => x.path); });
  assert.equal(consumeApproval(store, 'rm -rf x', items), null);
});

test('through the guard: the page request carries the items, a ticked delete runs, and a copy is kept first', () => {
  const { dir, store } = project();
  const first = guard(store, dir, 'rm -rf src docs');
  assert.equal(first.permissionDecision, 'deny');
  assert.match(first.permissionDecisionReason, /tick only some/);
  const ap = store.read('approvals')[0];
  assert.equal(ap.items.length, 2);
  resolveApproval(store, { id: ap.id, yes: true, items: [path.join(dir, 'src')] });
  assert.equal(guard(store, dir, 'rm -rf docs').permissionDecision, 'deny', 'docs was not ticked');
  assert.equal(guard(store, dir, 'rm -rf src').permissionDecision, 'allow');
  const snap = snapshots(store)[0];
  assert.equal(snap.files.length, 1);
  fs.rmSync(path.join(dir, 'src'), { recursive: true });
  const back = restoreSnapshot(store, snap.stamp);
  assert.deepEqual(back.restored, [path.join(dir, 'src')]);
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'a.txt'), 'utf8'), 'keep me');
  assert.deepEqual(restoreSnapshot(store, snap.stamp).kept, [path.join(dir, 'src')], 'never overwrites');
});

test('asking in the chat lists what would go and keeps a copy', () => {
  const { dir, store } = project();
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), approveIn: undefined, remoteApprovals: false }));
  const out = guard(store, dir, 'rm -rf docs');
  assert.equal(out.permissionDecision, 'ask');
  assert.match(out.permissionDecisionReason, /刪嘢：.*docs\/ \(9 B\)/);
  assert.equal(snapshots(store).length, 1);
});

test('a snapshot keeps uncommitted git changes, and undo puts them back', () => {
  const { dir, store } = project();
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' }).toString().trim();
  g('init', '-q'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', 'src'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'one');
  fs.writeFileSync(path.join(dir, 'src', 'a.txt'), 'changed, not committed');
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), approveIn: undefined, remoteApprovals: false }));
  assert.equal(guard(store, dir, 'git reset --hard').permissionDecision, 'ask');
  const snap = snapshots(store)[0];
  assert.match(snap.sha, /^[0-9a-f]{40}$/);
  assert.equal(g('rev-parse', `refs/warroom/snap/${snap.stamp}`), snap.sha);
  g('reset', '--hard', '-q');
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'a.txt'), 'utf8'), 'keep me');
  assert.match(restoreSnapshot(store, snap.stamp).git, /put back/);
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'a.txt'), 'utf8'), 'changed, not committed');
});

test('a chat cannot turn the phone page on or off for the founder', () => {
  assert.match(founderYesReason({ tool_name: 'Bash', tool_input: { command: 'node ~/.claude/plugins/cache/war-room/war-room/0.22.0/bin/war-room.mjs phone --on' } }), /approving, answering/);
});

test('the same question from many runs of one job is one item with a count', () => {
  const g = groupAsks([
    { title: 'Investor mail (run 14)', needs: 'Log Chrome in to help@x.com', lastMs: 1 },
    { title: 'Investor mail (run 15)', needs: 'Log Chrome in to help@x.com', lastMs: 3 },
    { title: 'Art director', needs: 'Use this brief?', lastMs: 2 },
  ]);
  assert.deepEqual(g.map((x) => [x.title, x.count]), [['Investor mail (run 15)', 2], ['Art director', 1]]);
});

test('the phone page: counts, delete items, missed requests, and ticking from the phone', async (tc) => {
  const { dir, store } = project();
  register(dir);
  guard(store, dir, 'rm -rf src docs');
  guard(store, dir, 'rm -rf src docs');
  const old = requestApproval(store, { agent: 'w', action: 'git push: git push old', command: 'git push old' });
  store.update('approvals', (l) => { l.find((x) => x.id === old.id).askedMs = Date.now() - 30 * 3600e3; });
  const room = overview()[0];
  assert.equal(room.name, 'Demo');
  assert.equal(room.approvals.length, 1);
  const del = room.approvals[0];
  assert.equal(del.kind, 'delete');
  assert.equal(del.times, 2);
  assert.deepEqual(del.items.map((x) => path.basename(x.path)), ['src', 'docs']);
  assert.ok(del.expiresMs > Date.now());
  assert.deepEqual(room.missed.map((x) => x.id), [old.id]);
  assert.throws(() => decide({ dir: '/not/registered', id: del.id, yes: true }), /呢部機搵唔到呢個項目/);
  assert.throws(() => decide({ dir, id: del.id, yes: true, items: 'all' }), /清單唔啱/);
  const ap = decide({ dir, id: del.id, yes: true, items: [path.join(dir, 'docs')] });
  for (const id of [del.id, old.id, 'a99']) assert.throws(() => decide({ dir, id, yes: true }), { message: '呢個請求已經處理咗或者過期。' }, 'settled, expired or never there');
  assert.deepEqual(ap.chosen, [path.join(dir, 'docs')]);
  assert.match(store.read('messages').at(-1).text, /these items only/);

  const token = 'x'.repeat(32);
  const srv = await startHub({ port: 0, token, host: '127.0.0.1' });
  tc.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  assert.equal((await fetch(`${base}/`)).status, 403);
  const page = await fetch(`${base}/?t=${token}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /刪剔咗嘅/);
  const j = await (await fetch(`${base}/api/overview?t=${token}`)).json();
  assert.equal(j.rooms[0].name, 'Demo');
  assert.equal((await fetch(`${base}/api/decide?t=${token}`, { method: 'POST', body: '{}' })).status, 415);
  const bad = await fetch(`${base}/api/decide?t=${token}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' });
  assert.equal(bad.status, 403);
});
