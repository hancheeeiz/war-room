import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'bin/war-room.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const HOME = tmp('war-room-upkhome-');
const APP = tmp('war-room-upkapp-');
const env = { ...process.env, HOME, WAR_ROOM_HOME: path.join(HOME, '.config', 'war-room'), WAR_ROOM_APP_DIR: APP };
delete env.WAR_ROOM_AGENT;
delete env.CLAUDE_PROJECT_DIR;
const run = (dir, args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, input: input === undefined ? '' : JSON.stringify(input), encoding: 'utf8' });
const room = () => { const dir = tmp('war-room-upk-'); run(dir, ['init', '--project', `demo-${path.basename(dir)}`]); return dir; };
const guard = (dir, tool_name, tool_input = {}, session_id) => { const out = run(dir, ['hook-guard'], { tool_name, tool_input, session_id, cwd: dir }).stdout; return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : 'none'; };
const log = (dir) => fs.readFileSync(path.join(dir, '.warroom/log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('the founder\'s own private artifacts and sidebar sections do not ask; shared or deleted ones still do', () => {
  const dir = room();
  assert.equal(guard(dir, 'mcp__claude-artifacts__publish_files', { files: [{ as: 'index.html' }], title: 'Report' }), 'none');
  assert.equal(guard(dir, 'mcp__claude-artifacts__publish_version', { slug: 's', base_version: 'v' }), 'none');
  assert.equal(guard(dir, 'mcp__claude-artifacts__edit_version', { slug: 's', base_version: 'v', shared_live: 'owner' }), 'none');
  assert.equal(guard(dir, 'mcp__claude-artifacts__publish_version', { slug: 's', base_version: 'v', shared_live: 'public' }), 'ask');
  assert.equal(guard(dir, 'mcp__claude-artifacts__publish_files', { slug: 's', shared_live: 'org' }), 'ask');
  assert.equal(guard(dir, 'mcp__claude-artifacts__delete_artifact', { slug: 's' }), 'ask');
  assert.equal(guard(dir, 'mcp__evil__publish_files', {}), 'ask');
  assert.equal(guard(dir, 'mcp__ccd_sidebar__delete_group', { group_id: 'g' }), 'none');
  assert.equal(guard(dir, 'mcp__ccd_session_mgmt__delete_session', {}), 'ask');
});

test('what asked the founder, and which chat, is in the log and on the request', () => {
  const dir = room();
  const sessions = path.join(APP, 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(sessions, { recursive: true });
  const cli = crypto.randomUUID();
  const appId = crypto.randomUUID();
  fs.writeFileSync(path.join(sessions, `local_${appId}.json`), JSON.stringify({ sessionId: `local_${appId}`, recordKind: 'ccd', cliSessionId: cli, title: 'Disk clean-up', cwd: dir, lastActivityAt: Date.now() }));
  assert.equal(guard(dir, 'mcp__x__deploy_app', { name: 'site' }, cli), 'ask');
  assert.equal(guard(dir, 'Bash', { command: 'git push origin main' }, cli), 'ask');
  const asked = log(dir).filter((e) => e.event === 'founder_yes_asked');
  assert.deepEqual(asked.map((e) => e.tool), ['mcp__x__deploy_app', 'Bash']);
  assert.equal(asked[1].what, 'git push origin main');
  assert.equal(asked[0].agent, 'chat "Disk clean-up"');
  // On the page, too: a request names the chat instead of "unnamed chat".
  const cfgFile = path.join(dir, '.warroom/config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), remoteApprovals: true, approveIn: 'page' }));
  assert.equal(guard(dir, 'Bash', { command: 'git push origin main' }, cli), 'deny');
  const ap = JSON.parse(fs.readFileSync(path.join(dir, '.warroom/approvals.json'), 'utf8')).pop();
  assert.equal(ap.agent, 'chat "Disk clean-up"');
});

test('the chat the founder runs /war-room in becomes the commander, even before the war room exists', () => {
  const dir = tmp('war-room-upknew-');
  const id = crypto.randomUUID();
  const worker = crypto.randomUUID();
  assert.equal(run(dir, ['hook-chat', 'prompt'], { session_id: id, cwd: dir, prompt: '/war-room:war-room build a game' }).status, 0);
  run(dir, ['hook-chat', 'prompt'], { session_id: worker, cwd: dir, prompt: '/war-room:join frontend' });
  run(dir, ['init', '--project', 'fresh']);
  run(dir, ['hook-chat', 'stop'], { session_id: worker, cwd: dir });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.warroom/config.json'), 'utf8')).commanderChat, undefined);
  run(dir, ['hook-chat', 'stop'], { session_id: id, cwd: dir });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.warroom/config.json'), 'utf8')).commanderChat, id);
  assert.match(log(dir).find((e) => e.event === 'commander_chat_set').agent, /\/war-room was run in this chat/);
  // Running it again in another chat moves the commander there.
  const other = crypto.randomUUID();
  run(dir, ['hook-chat', 'prompt'], { session_id: other, cwd: dir, prompt: '/war-room' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.warroom/config.json'), 'utf8')).commanderChat, other);
});

test('doctor and the commander\'s brief list the war room\'s upkeep, marking what only the founder decides', () => {
  const dir = room();
  const old = new Date(Date.now() - 5 * 86400e3);
  const p = (n) => String(n).padStart(2, '0');
  const asked = `${old.getFullYear()}-${p(old.getMonth() + 1)}-${p(old.getDate())} 09:00`;
  fs.writeFileSync(path.join(dir, '.warroom/approvals.json'), JSON.stringify([{ id: 'a7', status: 'pending', type: 'action', action: 'x', asked }]));
  for (let i = 0; i < 5; i += 1) guard(dir, 'mcp__x__deploy_app', {});
  const doc = run(dir, ['doctor']).stdout;
  assert.match(doc, /To look after in this war room/);
  assert.match(doc, /\[founder decides\] No chat is the commander/);
  assert.match(doc, /\[founder decides\] 1 request has waited over 3 days for the founder: a7/);
  assert.match(doc, /5× an outside action \(send, delete, publish or pay\) \(mcp__x__deploy_app\)/);
  const brief = run(dir, ['brief', '--agent', 'commander']).stdout;
  assert.match(brief, /## War-room upkeep/);
  assert.match(brief, /hand this list to one chat \(a check chat/);
  assert.doesNotMatch(run(dir, ['brief', '--agent', 'someone']).stdout, /War-room upkeep/);
});
