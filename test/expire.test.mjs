import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.WAR_ROOM_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-exphome-'));
const { Store } = await import('../server/store.mjs');
const { consumeApproval, expireApprovals, requestApproval, resolveApproval } = await import('../server/tools.mjs');
const { renderDashboard } = await import('../server/dashboard.mjs');

const room = () => { const s = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-exp-')), '.warroom')); s.init(); return s; };
const age = (s, id, hours) => s.update('approvals', (a) => { a.find((x) => x.id === id).askedMs = Date.now() - hours * 3600e3; });
const ask = (s, command, extra = {}) => requestApproval(s, { agent: 'w', action: `git push: ${command}`, why: 'guard', command, ...extra });

test('a request left for a day clears itself, can no longer be approved, and can be asked again', () => {
  const s = room();
  const old = ask(s, 'git push origin a');
  const fresh = ask(s, 'git push origin b');
  const rule = requestApproval(s, { agent: 'w', type: 'rule', memoryId: 'm1', action: 'New rule', why: 'x' });
  age(s, old.id, 25); age(s, fresh.id, 23); age(s, rule.id, 200);
  assert.equal(expireApprovals(s), 1);
  assert.deepEqual(s.read('approvals').map((x) => x.status), ['expired', 'pending', 'pending']);
  assert.throws(() => resolveApproval(s, { id: old.id, yes: true }), /already expired/);
  assert.ok(!consumeApproval(s, 'git push origin a'));
  assert.notEqual(ask(s, 'git push origin a').id, old.id);
});

test('an old request cannot be approved from a page that was left open', () => {
  const s = room();
  const ap = ask(s, 'git push origin c');
  age(s, ap.id, 48);
  assert.throws(() => resolveApproval(s, { id: ap.id, yes: true }), /already expired/);
});

test('the page shows three requests, newest first, with long text behind Details', () => {
  const s = room();
  for (let i = 1; i <= 6; i += 1) ask(s, `git push origin n${i}`, { about: `step ${i}` });
  const html = renderDashboard(s, { live: true });
  assert.match(html, /Show 3 more/);
  assert.ok(html.indexOf('step 6') < html.indexOf('step 4') && html.indexOf('step 4') < html.indexOf('Show 3 more'));
  assert.match(html, /<details class="ap-more"><summary>Details<\/summary>[\s\S]*Will run exactly/);
});
