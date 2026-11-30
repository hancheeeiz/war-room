import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin/war-room.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const HOME = tmp('war-room-apphome-');
const env = { ...process.env, HOME, WAR_ROOM_HOME: path.join(HOME, '.config', 'war-room') };
Object.assign(process.env, { HOME, WAR_ROOM_HOME: env.WAR_ROOM_HOME });
const run = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, encoding: 'utf8' });
const mac = process.platform === 'darwin';

test('app: starts the war room on double-click, reuses it the second time', { skip: !mac }, async (t) => {
  // A folder name with spaces, quotes and Chinese, like real project paths.
  const dir = path.join(tmp('war-room-app-'), "文件 - chan's project");
  fs.mkdirSync(dir);
  run(dir, 'init');
  const out = path.join(HOME, 'Applications');
  const made = run(dir, 'app', '--name', 'Test Room', '--out', out);
  assert.match(made.stdout, /App made: .*Test Room\.app/);
  const app = path.join(out, 'Test Room.app', 'Contents');
  assert.equal(spawnSync('plutil', ['-lint', path.join(app, 'Info.plist')]).status, 0);
  assert.ok(fs.statSync(path.join(app, 'Resources', 'war-room.icns')).size > 1000);

  const upFile = path.join(dir, '.warroom', 'up.json');
  t.after(() => { try { process.kill(JSON.parse(fs.readFileSync(upFile, 'utf8')).pid); } catch {} });
  // A double-click runs this script with almost no environment.
  const click = () => spawnSync(path.join(app, 'MacOS', 'war-room'), ['--no-open'], { env: { HOME }, encoding: 'utf8', timeout: 40000 });
  const first = click();
  assert.equal(first.status, 0, first.stderr);
  const url = first.stdout.trim();
  assert.match(url, /^http:\/\/127\.0\.0\.1:49\d\d\/$/);
  assert.equal((await fetch(url)).status, 200);
  const pid = JSON.parse(fs.readFileSync(upFile, 'utf8')).pid;
  assert.equal(click().stdout.trim(), url);
  assert.equal(JSON.parse(fs.readFileSync(upFile, 'utf8')).pid, pid);
});

test('app: two projects get different ports, and another app is never overwritten', { skip: !mac }, () => {
  const out = path.join(HOME, 'Apps2');
  const [a, b] = [tmp('war-room-appa-'), tmp('war-room-appb-')];
  run(a, 'init'); run(b, 'init');
  run(a, 'app', '--name', 'Same', '--out', out);
  assert.equal(run(a, 'app', '--name', 'Same', '--out', out).status, 0);
  const clash = run(b, 'app', '--name', 'Same', '--out', out);
  assert.equal(clash.status, 1);
  assert.match(clash.stderr, /already exists/);
  run(b, 'app', '--name', 'Other', '--out', out);
  const port = (n) => JSON.parse(fs.readFileSync(path.join(out, `${n}.app`, 'Contents', 'Resources', 'war-room.json'), 'utf8')).port;
  assert.notEqual(port('Same'), port('Other'));
});

test('app: the script follows the plugin to its newest version', { skip: !mac }, async () => {
  const { launcherText } = await import('../server/macapp.mjs');
  const base = path.join(tmp('war-room-cache-'), 'plugins', 'cache', 'war-room', 'war-room');
  for (const v of ['0.9.0', '0.12.0']) {
    fs.mkdirSync(path.join(base, v, 'server'), { recursive: true });
    fs.mkdirSync(path.join(base, v, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(base, v, 'server', 'macapp.mjs'), '');
    fs.writeFileSync(path.join(base, v, 'bin', 'war-room.mjs'), `console.log('${v}')`);
  }
  const script = path.join(tmp('war-room-sh-'), 'run');
  fs.writeFileSync(script, launcherText({ dir: '/x', node: process.execPath, cli: path.join(base, '0.9.0', 'bin', 'war-room.mjs'), pathEnv: '/usr/bin:/bin' }));
  assert.equal(spawnSync('/bin/sh', [script], { encoding: 'utf8' }).stdout.trim(), '0.12.0');
});
