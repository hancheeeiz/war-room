// A double-click Mac app for one war room: it starts that war room's page and watcher if they are not running,
// then opens the page. Nothing here starts by itself; that stays "war-room keep".
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { enginePath, registered } from './engine.mjs';
import { userDir } from './store.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const portsFile = () => path.join(userDir(), 'app-ports.json');
const readJson = (file, empty) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return empty; } };

// The engine's port if it keeps this war room, else a port of its own that stays the same, so two apps never collide.
export function appPort(dir) {
  const abs = path.resolve(dir);
  const kept = registered().find((p) => path.resolve(p.dir) === abs);
  if (kept) return kept.port;
  const ports = readJson(portsFile(), {});
  if (ports[abs]) return ports[abs];
  const taken = new Set([...Object.values(ports), ...registered().map((p) => p.port)]);
  let port = 4900;
  while (taken.has(port)) port += 1;
  fs.mkdirSync(userDir(), { recursive: true });
  fs.writeFileSync(portsFile(), JSON.stringify({ ...ports, [abs]: port }, null, 2), { mode: 0o600 });
  return port;
}

// The script inside the app. A plugin update moves the plugin to a new version folder, so it picks the newest one.
export function launcherText({ dir, node, cli, pathEnv, home }) {
  const versioned = cli.match(/^(.*\/plugins\/cache\/[^/]+\/[^/]+)\/\d+\.\d+\.\d+\/bin\/war-room\.mjs$/);
  const newest = versioned ? `BASE=${sh(versioned[1])}
for v in $(ls "$BASE" 2>/dev/null | grep -E '^[0-9]+\\.[0-9]+\\.[0-9]+$' | sort -t. -k1,1n -k2,2n -k3,3n); do
  if [ -f "$BASE/$v/server/macapp.mjs" ]; then CLI="$BASE/$v/bin/war-room.mjs"; fi
done
` : '';
  return `#!/bin/sh
# Opens one war room. Written by "war-room app"; to remove it, move this app to the Bin.
export PATH=${sh(pathEnv)}
${home ? `export WAR_ROOM_HOME=${sh(home)}\n` : ''}CLI=${sh(cli)}
${newest}NODE=${sh(node)}
[ -x "$NODE" ] || NODE=$(command -v node)
if [ -z "$NODE" ] || [ ! -f "$CLI" ]; then
  /usr/bin/osascript -e 'display alert "War room cannot start" message "Node or the war-room plugin was moved. Ask your war-room chat to make the app again."'
  exit 1
fi
exec "$NODE" "$CLI" app --launch --project ${sh(dir)} "$@"
`;
}

function plist({ name, id, version }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${xml(name)}</string>
  <key>CFBundleDisplayName</key><string>${xml(name)}</string>
  <key>CFBundleIdentifier</key><string>${xml(id)}</string>
  <key>CFBundleVersion</key><string>${xml(version)}</string>
  <key>CFBundleShortVersionString</key><string>${xml(version)}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>war-room</string>
  <key>CFBundleIconFile</key><string>war-room</string>
  <key>LSUIElement</key><true/>
  <key>NSDocumentsFolderUsageDescription</key><string>War room reads and writes the war room kept inside your project.</string>
</dict>
</plist>
`;
}

// The node on the PATH survives upgrades better than the exact versioned file this process runs from.
function stableNode() {
  for (const f of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    try { if (fs.realpathSync(f) === fs.realpathSync(process.execPath)) return f; } catch {}
  }
  return process.execPath;
}

export function createApp(dir, { name, out = path.join(process.env.HOME, 'Applications'), cli = path.join(PLUGIN_ROOT, 'bin', 'war-room.mjs') } = {}) {
  const abs = path.resolve(dir);
  const cfg = readJson(path.join(abs, '.warroom', 'config.json'), null);
  if (!cfg) throw new Error(`No war room in ${abs}. Start one there with /war-room first.`);
  const title = String(name || `War Room - ${cfg.project || path.basename(abs)}`).replace(/[\/:\\\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'War Room';
  const app = path.join(out, `${title}.app`);
  const script = path.join(app, 'Contents', 'MacOS', 'war-room');
  // Replace only an app this command made for this same project.
  if (fs.existsSync(app) && !(readJson(path.join(app, 'Contents', 'Resources', 'war-room.json'), {}).dir === abs)) {
    throw new Error(`${app} already exists and is not this project's app. Choose another name with --name.`);
  }
  const port = appPort(abs);
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
  const id = `com.war-room.app.p${port}`;
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), plist({ name: title, id, version: readJson(path.join(PLUGIN_ROOT, 'package.json'), {}).version || '1' }));
  fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'war-room.json'), JSON.stringify({ dir: abs, port }, null, 2));
  fs.copyFileSync(path.join(PLUGIN_ROOT, 'assets', 'war-room.icns'), path.join(app, 'Contents', 'Resources', 'war-room.icns'));
  fs.writeFileSync(script, launcherText({ dir: abs, node: stableNode(), cli, pathEnv: enginePath(), home: process.env.WAR_ROOM_HOME }));
  fs.chmodSync(script, 0o755);
  return { app, port };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const answers = (port) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/version', timeout: 1500 }, (res) => { res.resume(); resolve(res.statusCode < 500); });
  req.on('timeout', () => req.destroy());
  req.on('error', () => resolve(false));
});
const free = (port) => new Promise((resolve) => {
  const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});

// What a double-click does. Returns the page address; throws with plain words if the page does not come up.
export async function launchApp(dir, { cli, waitMs = 30000 } = {}) {
  const root = path.join(path.resolve(dir), '.warroom');
  let config;
  try { config = fs.readFileSync(path.join(root, 'config.json'), 'utf8'); } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `There is no war room in ${dir} any more. If the project moved, ask its chat to make the app again.`
      : `macOS did not let this app read ${dir}. Allow it in System Settings, Privacy & Security, Files and Folders.`);
  }
  if (!config) throw new Error(`The war room in ${dir} could not be read.`);
  const up = () => readJson(path.join(root, 'up.json'), null);
  const running = up();
  if (running?.port && alive(running.pid) && await answers(running.port)) return `http://127.0.0.1:${running.port}/`;
  let port = appPort(dir);
  for (let i = 0; i < 20 && !(await free(port)); i += 1) port += 1;
  fs.mkdirSync(userDir(), { recursive: true });
  const logFile = path.join(userDir(), `app-${port}.log`);
  const log = fs.openSync(logFile, 'a');
  spawn(process.execPath, [cli, 'up', '--no-open', '--port', String(port)], { cwd: path.resolve(dir), env: { ...process.env, WAR_ROOM_DIR: path.resolve(dir) }, detached: true, stdio: ['ignore', log, log] }).unref();
  fs.closeSync(log);
  for (const end = Date.now() + waitMs; Date.now() < end;) {
    const now = up();
    if (now?.port && alive(now.pid) && await answers(now.port)) return `http://127.0.0.1:${now.port}/`;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`The war room page did not start. Show your war-room chat this file: ${logFile}`);
}

export function alertBox(message) {
  try { execFileSync('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'display alert "War room cannot open" message (item 1 of argv)', '-e', 'end run', String(message)], { stdio: 'ignore' }); } catch {}
}
