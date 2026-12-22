import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'bin/war-room.mjs');
const env = { ...process.env, WAR_ROOM_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-cyhome-')) };
delete env.WAR_ROOM_AGENT;
const room = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-cy-'));
  spawnSync(process.execPath, [CLI, 'init'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir } });
  return dir;
};
const guard = (dir, command, extra = {}) => JSON.parse(spawnSync(process.execPath, [CLI, 'hook-guard'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir, ...extra }, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' }).stdout).hookSpecificOutput;
const requests = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.warroom/approvals.json'), 'utf8'));

test('a chat the founder sits in asks in the chat; a background member files on the page', () => {
  const dir = room();
  const here = guard(dir, 'git push origin main');
  assert.equal(here.permissionDecision, 'ask');
  assert.match(here.permissionDecisionReason, /上載 code 去 GitHub。准唔准/);
  assert.equal(requests(dir).length, 0);
  assert.equal(guard(dir, 'git push origin main', { WAR_ROOM_AGENT: 'shipper' }).permissionDecision, 'deny');
  assert.equal(requests(dir)[0].status, 'pending');
});

test('asking in the chat retires the same request left on the page, and never allows by itself', () => {
  const dir = room();
  guard(dir, 'git push origin release/a', { WAR_ROOM_AGENT: 'shipper' });
  assert.equal(guard(dir, 'git push origin release/a').permissionDecision, 'ask');
  assert.equal(requests(dir)[0].status, 'expired');
});

test('"approveIn": "page" sends every chat to the page', () => {
  const dir = room();
  const file = path.join(dir, '.warroom/config.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), approveIn: 'page' }));
  assert.equal(guard(dir, 'git push origin main').permissionDecision, 'deny');
});
