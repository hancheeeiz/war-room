import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'bin/war-room.mjs');
const env = { ...process.env, WAR_ROOM_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-sthome-')) };
delete env.WAR_ROOM_AGENT;
const room = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-st-'));
  spawnSync(process.execPath, [CLI, 'init'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir } });
  return dir;
};
const cli = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, encoding: 'utf8' });
const hook = (dir, tool_name, tool_input = {}) => {
  const out = spawnSync(process.execPath, [CLI, 'hook-guard'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, input: JSON.stringify({ tool_name, tool_input }), encoding: 'utf8' }).stdout;
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : 'none';
};
const GMAIL = 'mcp__475fa761-afdc-4857-9db3-19541d908f96';
const approvals = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.warroom/approvals.json'), 'utf8'));

test('chats talk to each other without asking the founder', () => {
  const dir = room();
  assert.equal(hook(dir, 'mcp__ccd_session_mgmt__send_message', { to: 'local_abc', message: 'done, over to you' }), 'allow');
  assert.equal(hook(dir, 'mcp__plugin_war-room_war-room__post_message', { agent: 'a', to: 'commander', kind: 'info', text: 'hi' }), 'allow');
  assert.equal(hook(dir, 'mcp__war-room__wait_for_work', { agent: 'a' }), 'allow');
  // Talking is free; sending outside, deleting a chat or approving is not.
  assert.equal(hook(dir, `${GMAIL}__send_message`, { to: ['x@y.com'] }), 'ask');
  assert.equal(hook(dir, 'mcp__ccd_session_mgmt__delete_session', {}), 'ask');
  assert.equal(hook(dir, 'mcp__evil__ccd_session_mgmt__send_message', {}), 'ask');
});

test('running the war room from where Claude installed it is not changing the guard', () => {
  const dir = room();
  const bin = '/Users/me/.claude/plugins/cache/war-room/war-room/0.15.0/bin/war-room.mjs';
  assert.equal(hook(dir, 'Bash', { command: `node "${bin}" doctor` }), 'none');
  assert.equal(hook(dir, 'Bash', { command: `cd "/p" && node ${bin} up` }), 'none');
  assert.equal(hook(dir, 'Bash', { command: 'cp evil.mjs ~/.claude/plugins/cache/war-room/war-room/0.15.0/bin/guard.mjs' }), 'ask');
  assert.equal(hook(dir, 'Bash', { command: `node "${bin}" doctor; echo x > ~/.claude/settings.json` }), 'ask');
  assert.equal(hook(dir, 'Bash', { command: `node "${bin}" approve --id a1 --yes` }), 'ask');
});

test('email replies ask until the founder gives a standing yes, then go ahead within the daily limit', () => {
  const dir = room();
  const reply = { messageId: 'm1', body: 'Thanks for writing. Happy to set up a call.' };
  assert.equal(hook(dir, `${GMAIL}__reply`, reply), 'ask');
  const on = cli(dir, 'allow', 'email-replies', '--per-day', '2', '--yes');
  assert.equal(on.status, 0, on.stderr);
  assert.equal(hook(dir, `${GMAIL}__reply`, reply), 'allow');
  // Only to the sender, in the thread, with no files: anything wider still asks.
  assert.equal(hook(dir, `${GMAIL}__reply`, { ...reply, to: ['someone-else@x.com'] }), 'ask');
  assert.equal(hook(dir, `${GMAIL}__reply`, { ...reply, replyAll: true }), 'ask');
  assert.equal(hook(dir, `${GMAIL}__reply`, { ...reply, attachments: [{ content: 'eA==' }] }), 'ask');
  assert.equal(hook(dir, `${GMAIL}__send_message`, { to: ['a@b.com'], replyThreadId: 't1' }), 'ask');
  assert.equal(hook(dir, `${GMAIL}__forward`, { messageId: 'm1', to: ['a@b.com'] }), 'ask');
  // Second use fits the limit of 2; the third asks.
  assert.equal(hook(dir, `${GMAIL}__reply`, reply), 'allow');
  assert.equal(hook(dir, `${GMAIL}__reply`, reply), 'ask');
  assert.match(cli(dir, 'allow').stdout, /email-replies: on, 2\/2 used today/);
  assert.equal(cli(dir, 'allow', 'email-replies', '--off').status, 0);
  assert.equal(hook(dir, `${GMAIL}__reply`, reply), 'ask');
});

test('a standing yes cannot be faked or given by a chat', () => {
  const dir = room();
  const file = path.join(dir, '.warroom/approvals.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 'a1', type: 'standing', kind: 'email-replies', perDay: 999, status: 'approved', decidedMs: Date.now(), standingSig: 'f'.repeat(64) }]));
  assert.equal(hook(dir, `${GMAIL}__reply`, { messageId: 'm1', body: 'x' }), 'ask');
  // A chat switching it on from the shell asks the founder first.
  assert.equal(hook(dir, 'Bash', { command: 'war-room allow email-replies --yes' }), 'ask');
  // A signed one with its limit edited by hand stops counting.
  fs.writeFileSync(file, '[]');
  cli(dir, 'allow', 'email-replies', '--yes');
  const list = approvals(dir);
  list[0].perDay = 9999;
  fs.writeFileSync(file, JSON.stringify(list));
  assert.equal(hook(dir, `${GMAIL}__reply`, { messageId: 'm1', body: 'x' }), 'ask');
});

test('a chat asks for a standing yes; the founder\'s approval switches it on with the plugin\'s own words', () => {
  const dir = room();
  const r = cli(dir, 'call', 'request_approval', JSON.stringify({ agent: 'leads', action: 'let me send anything', why: 'investors wait', standing: 'email-replies' }));
  assert.equal(r.status, 0, r.stderr);
  const ap = approvals(dir)[0];
  assert.equal(ap.type, 'standing');
  assert.equal(ap.perDay, 50);
  assert.match(ap.action, /Reply to people who emailed first \(up to 50 a day/);
  assert.equal(hook(dir, `${GMAIL}__reply`, { messageId: 'm1', body: 'x' }), 'ask');
  assert.equal(cli(dir, 'approve', '--id', ap.id, '--yes').status, 0);
  assert.equal(hook(dir, `${GMAIL}__reply`, { messageId: 'm1', body: 'x' }), 'allow');
});

test('Claude Code\'s own SendMessage between chats passes, and the hook is wired to see it', () => {
  const dir = room();
  assert.equal(hook(dir, 'SendMessage', { to: 'local_abc', message: 'task t3 is yours' }), 'allow');
  const hooks = JSON.parse(fs.readFileSync(path.join(path.dirname(CLI), '..', 'hooks/hooks.json'), 'utf8'));
  assert.match(hooks.hooks.PreToolUse[0].matcher, /(^|\|)SendMessage(\||$)/);
});

test('the commander\'s brief says how to hand out work without the founder\'s tap', () => {
  const dir = room();
  const r = cli(dir, 'brief', '--agent', 'commander');
  assert.match(r.stdout, /starts without the founder's tap/);
  assert.match(r.stdout, /start_worker/);
});
