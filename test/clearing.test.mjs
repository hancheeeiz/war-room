// Cards and questions nobody is waiting on clear themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.WAR_ROOM_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-home-'));
const { Store } = await import('../server/store.mjs');
const { expireApprovals, requestApproval } = await import('../server/tools.mjs');
const { groupAsks, seeChat, stillAsked } = await import('../server/chats.mjs');

const BUSY = '11111111-1111-4111-8111-111111111111';
const IDLE = '22222222-2222-4222-8222-222222222222';

test('a card goes once its chat has worked on for an hour; what leaves the computer stays', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-'));
  fs.mkdirSync(path.join(dir, '.warroom'));
  fs.writeFileSync(path.join(dir, '.warroom', 'config.json'), '{}');
  const store = new Store(path.join(dir, '.warroom'));
  const ask = (action, session, why = 'Asked by the guard before running it.') => requestApproval(store, { agent: 'w', action, command: action, why, session }).id;
  const read = ask('passwords or keys (secret file): cat .env', BUSY);
  const push = ask('git push: git push', BUSY);
  const idle = ask('deleting data: rm -rf old', IDLE);
  const own = ask('Read the file', BUSY, 'The chat wants it');
  const age = (ms) => store.update('approvals', (l) => { for (const x of l) x.askedMs = Date.now() - ms; });
  for (const session_id of [BUSY, IDLE]) seeChat(store, { session_id, cwd: dir, tool_name: 'Read', tool_input: {} }, 'tool');
  store.update('chats', (c) => { c[IDLE].toolMs = Date.now() - 2 * 3600e3; });
  age(30 * 60e3);
  assert.equal(expireApprovals(store), 0, 'half an hour is not enough');
  age(2 * 3600e3);
  store.update('chats', (c) => { c[IDLE].toolMs = Date.now() - 2 * 3600e3 + 60e3; });
  expireApprovals(store);
  const now = Object.fromEntries(store.read('approvals').map((x) => [x.id, x.status]));
  assert.deepEqual([now[read], now[push], now[idle], now[own]], ['expired', 'pending', 'pending', 'pending']);
});

test('runs of one job are one line, and a question two days old is not listed', () => {
  const g = groupAsks([1, 2, 3].map((n) => ({ id: `c${n}`, title: 'Investor mail', needs: `log in, way ${'x'.repeat(n)}`, lastMs: n })));
  assert.deepEqual(g.map((x) => [x.count, x.chatId]), [[3, 'c3']]);
  assert.equal(stillAsked({ lastMs: Date.now() - 47 * 3600e3 }), true);
  assert.equal(stillAsked({ lastMs: Date.now() - 49 * 3600e3 }), false);
});
