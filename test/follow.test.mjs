import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin/war-room.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const HOME = tmp('war-room-followhome-');
const env = { ...process.env, HOME, WAR_ROOM_HOME: path.join(HOME, '.config', 'war-room'), WAR_ROOM_PLUGINS_FILE: path.join(HOME, 'installed_plugins.json') };
delete env.WAR_ROOM_LAUNCHER;

// A fake installed War Room version that only records how it was started.
function fakeVersion(v) {
  const dir = path.join(HOME, 'cache', v);
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', 'war-room.mjs'), `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(path.join(HOME, 'started.txt'))}, ${JSON.stringify(v)} + ' ' + process.argv.slice(2).join(' ') + ' ' + process.env.WAR_ROOM_LAUNCHER + '\\n');\n`);
  return dir;
}
const install = (dir) => fs.writeFileSync(env.WAR_ROOM_PLUGINS_FILE, JSON.stringify({ version: 2, plugins: { 'war-room@war-room': [{ scope: 'user', installPath: dir, version: path.basename(dir) }] } }));

test('the login item starts whichever War Room version is installed now', () => {
  const proj = tmp('war-room-follow-');
  spawnSync(process.execPath, [CLI, 'init'], { cwd: proj, env: { ...env, WAR_ROOM_DIR: proj } });
  const out = spawnSync(process.execPath, [CLI, 'engine', 'install', '--no-load'], { cwd: proj, env: { ...env, WAR_ROOM_DIR: proj }, encoding: 'utf8' });
  assert.match(out.stdout, /follows War Room updates by itself/);
  const launcher = path.join(env.WAR_ROOM_HOME, 'engine-launcher.mjs');
  if (process.platform === 'darwin') assert.match(fs.readFileSync(path.join(HOME, 'Library', 'LaunchAgents', 'com.war-room.engine.plist'), 'utf8'), new RegExp(launcher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  install(fakeVersion('1.0.0'));
  spawnSync(process.execPath, [launcher], { env, encoding: 'utf8' });
  install(fakeVersion('1.1.0'));
  spawnSync(process.execPath, [launcher], { env, encoding: 'utf8' });
  assert.deepEqual(fs.readFileSync(path.join(HOME, 'started.txt'), 'utf8').trim().split('\n'), ['1.0.0 engine run 1', '1.1.0 engine run 1']);
  // Nothing installed: it falls back to the copy that wrote it.
  fs.rmSync(env.WAR_ROOM_PLUGINS_FILE);
  assert.match(fs.readFileSync(launcher, 'utf8'), new RegExp(`const FALLBACK = ${JSON.stringify(CLI).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (process.platform === 'darwin') {
    assert.match(spawnSync(process.execPath, [CLI, 'engine', 'status'], { cwd: proj, env: { ...env, WAR_ROOM_DIR: proj }, encoding: 'utf8' }).stdout, /follows War Room updates by itself/);
    spawnSync(process.execPath, [CLI, 'engine', 'uninstall', '--no-load'], { cwd: proj, env: { ...env, WAR_ROOM_DIR: proj } });
  }
  assert.equal(fs.existsSync(launcher), false);
});

test('a running engine sees a newer version installed and steps aside for it', async () => {
  install(fakeVersion('9.9.9'));
  const log = [];
  const eng = spawn(process.execPath, [CLI, 'engine', 'run'], { env: { ...env, WAR_ROOM_LAUNCHER: '1' } });
  eng.stdout.on('data', (d) => log.push(String(d)));
  const code = await new Promise((resolve) => { const t = setTimeout(() => { eng.kill(); resolve('timeout'); }, 8000); eng.on('exit', (c) => { clearTimeout(t); resolve(c); }); });
  assert.equal(code, 0);
  assert.match(log.join(''), /War Room was updated .*9\.9\.9/);
  // Started by hand (not by the launcher), it keeps running and says how to follow updates.
  const hand = spawn(process.execPath, [CLI, 'engine', 'run'], { env });
  const said = [];
  hand.stdout.on('data', (d) => said.push(String(d)));
  // A busy computer needs longer to start it; after it has spoken, it must still be there a moment later.
  for (let i = 0; i < 200 && !/engine install/.test(said.join('')); i += 1) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(hand.exitCode, null);
  hand.kill();
  assert.match(said.join(''), /Run "war-room engine install" once/);
});
