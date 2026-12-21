import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shortTitle } from '../server/widget.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin/war-room.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const env = { ...process.env, HOME: tmp('war-room-wghome-'), WAR_ROOM_HOME: tmp('war-room-wgcfg-') };
delete env.WAR_ROOM_AGENT;
delete env.CLAUDE_PROJECT_DIR;
const run = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, encoding: 'utf8' });
const room = () => {
  const dir = tmp('war-room-widget-');
  run(dir, 'init', '--project', 'Demo game launch');
  const checks = (n, ok) => Array.from({ length: n }, (_, i) => ({ id: `c${n}${i}`, text: 'x', verified: i < ok }));
  fs.writeFileSync(path.join(dir, '.warroom/goals.json'), JSON.stringify([{ id: 'g1', title: 'Launch', status: 'active', milestones: [{ id: 'g1.m1', title: 'Backend live and safe (M8)', checks: checks(4, 2) }, { id: 'g1.m2', title: 'Money works', checks: checks(4, 0) }] }]));
  fs.writeFileSync(path.join(dir, '.warroom/approvals.json'), JSON.stringify([{ id: 'a1', status: 'pending', type: 'action', action: 'x' }, { id: 'a2', status: 'approved' }]));
  return dir;
};

test('titles shrink to whole words that fit a small screen', () => {
  assert.equal(shortTitle('Backend live and safe (M8)'), 'Backend live');
  assert.equal(shortTitle('Money works'), 'Money works');
  assert.equal(shortTitle('The app works on a real iPhone (M7)'), 'The app works');
  assert.equal(shortTitle(''), '');
});

test('the widget numbers come from the goal and what waits, and say nothing a person wrote', () => {
  const dir = room();
  const d = JSON.parse(run(dir, 'widget').stdout);
  assert.equal(d.pct, 25);
  assert.deepEqual([d.done, d.total, d.approve], [2, 8, 1]);
  assert.deepEqual(d.steps, [{ t: 'Backend live', p: 50 }, { t: 'Money works', p: 0 }]);
  assert.match(d.at, /^\d{4}-\d\d-\d\dT[\d:]+Z$/);
  assert.deepEqual(Object.keys(d).sort(), ['approve', 'at', 'chats', 'done', 'name', 'pct', 'review', 'steps', 'total']);
});

test('it only asks for a new publish when the numbers changed, and keeps the artifact it was told', () => {
  const dir = room();
  const file = path.join(dir, 'data.json');
  assert.equal(run(dir, 'widget', '--task').status, 1, 'no artifact yet, no task');
  assert.equal(run(dir, 'widget', '--set', 'not-a-slug').status, 1);
  assert.equal(run(dir, 'widget', '--set', '878e1cd0-f40a-49e4-b47d-6587b1fde397').status, 0);
  assert.equal(run(dir, 'widget', '--check', file).stdout.trim(), 'CHANGED');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pct, 25);
  assert.equal(run(dir, 'widget', '--sent', file).status, 0);
  assert.equal(run(dir, 'widget', '--check', file).stdout.trim(), 'UNCHANGED');
  fs.writeFileSync(path.join(dir, '.warroom/approvals.json'), '[]');
  assert.equal(run(dir, 'widget', '--check', file).stdout.trim(), 'CHANGED');
  const task = run(dir, 'widget', '--task').stdout;
  assert.match(task, /list_files with slug 878e1cd0-f40a-49e4-b47d-6587b1fde397/);
  assert.match(task, /widget --check/);
  assert.match(task, /Send only that one file/);
  assert.match(task, new RegExp(`cd "${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
});

test('the widget that ships with the plugin is whole', () => {
  const dir = run(room(), 'widget', '--files').stdout.trim();
  for (const f of ['widget.js', 'widget.json', 'preview.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  const w = JSON.parse(fs.readFileSync(path.join(dir, 'widget.json'), 'utf8'));
  assert.equal(w.feed, true);
  assert.deepEqual(w.hosts, []);
  assert.equal(w.connector, null);
  assert.match(fs.readFileSync(path.join(dir, 'widget.js'), 'utf8'), /storage\.get\("data"/);
});
