import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin/war-room.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const HOME = tmp('war-room-apphome-');
const env = { ...process.env, HOME, WAR_ROOM_HOME: path.join(HOME, '.config', 'war-room') };
delete env.WAR_ROOM_AGENT;
delete env.CLAUDE_PROJECT_DIR;

// A fake Claude app folder: one record per chat, as the app keeps them, plus the sidebar groups.
function app() {
  const dir = tmp('war-room-appdir-');
  const sessions = path.join(dir, 'claude-code-sessions', 'acct', 'org');
  fs.mkdirSync(sessions, { recursive: true });
  const groups = [];
  const assignments = {};
  const add = (o) => {
    const id = o.id || crypto.randomUUID();
    const rec = { sessionId: `local_${id}`, recordKind: 'ccd', cliSessionId: o.cli || crypto.randomUUID(), title: o.title, cwd: o.cwd, isArchived: !!o.archived, lastActivityAt: o.last ?? Date.now() - 60e3, createdAt: Date.now() - 3600e3, lastAssistantUuid: o.turn || 'u1', postTurnSummaryFor: o.turnDone === false ? 'u0' : (o.turn || 'u1'), postTurnSummary: o.status ? { status_category: o.status, needs_action: o.needs, status_detail: 'detail' } : undefined, spawnedFrom: o.from ? { sessionId: `local_${o.from}` } : undefined, remoteMcpServersConfig: { secret: 'never-shown' } };
    fs.writeFileSync(path.join(sessions, `local_${id}.json`), JSON.stringify(rec));
    if (o.group) {
      let g = groups.find((x) => x.name === o.group);
      if (!g) groups.push(g = { id: `g${groups.length}`, name: o.group, mode: 'manual' });
      assignments[`code:local_${id}`] = g.id;
    }
    fs.writeFileSync(path.join(dir, 'claude_desktop_config.json'), JSON.stringify({ preferences: { epitaxyPrefs: { 'dframe-group-scopes': { s: { groups, assignments } } } } }));
    return id;
  };
  return { dir, add, sessions };
}

const room = () => {
  const dir = tmp('war-room-appchats-');
  spawnSync(process.execPath, [CLI, 'init', '--project', 'demo'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir } });
  return dir;
};
const run = (dir, appDir, args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir, WAR_ROOM_APP_DIR: appDir }, input: '', encoding: 'utf8' });
const call = (dir, appDir, tool, args) => { const r = run(dir, appDir, ['call', tool, JSON.stringify(args)]); return r.status === 0 ? JSON.parse(r.stdout) : { error: r.stderr }; };
const page = (dir, appDir) => fs.readFileSync(run(dir, appDir, ['dashboard']).stdout.trim(), 'utf8');

test('every chat the Claude app lists in this project shows at once, filed in the founder\'s own sidebar groups', () => {
  const dir = room();
  const elsewhere = tmp('war-room-elsewhere-');
  const a = app();
  const site = a.add({ title: 'Website hero', cwd: path.join(dir, '.claude', 'worktrees', 'hero'), group: '🌐 Forge 網站', status: 'blocked', needs: 'Pick one of the two hero images' });
  a.add({ title: 'Old archived chat', cwd: dir, archived: true, group: '🌐 Forge 網站' });
  a.add({ title: 'Someone else\'s project', cwd: elsewhere });
  a.add({ title: 'Copy for the site', cwd: elsewhere, from: site, group: '🎨 藝術／UI／UX' });
  a.add({ title: 'Building the app', cwd: dir, turn: 'u2', turnDone: false, group: '⚙️ App 系統' });
  a.add({ title: 'Ready to look at', cwd: dir, status: 'review_ready' });
  a.add({ title: 'Long ago', cwd: dir, last: Date.now() - 40 * 86400e3 });
  fs.writeFileSync(path.join(a.sessions, `local_${crypto.randomUUID()}.json`), '{not json');

  const out = run(dir, a.dir, ['chats']).stdout;
  assert.match(out, /working +Building the app · ⚙️ App 系統/);
  assert.match(out, /needs +Website hero · 🌐 Forge 網站[\s\S]*needs you: Pick one of the two hero images/);
  assert.match(out, /review +Ready to look at/);
  assert.match(out, /Copy for the site · 🎨 藝術／UI／UX/);
  assert.doesNotMatch(out, /Old archived chat|Someone else|Long ago/);
  assert.match(run(dir, a.dir, ['chats', '--all']).stdout, /Long ago/);

  const html = page(dir, a.dir);
  assert.match(html, /1 thing chats are waiting on you for/);
  assert.match(html, /Pick one of the two hero images/);
  assert.match(html, new RegExp(`claude://claude.ai/epitaxy/local_${site}`));
  assert.match(html, /⚙️ App 系統/);
  assert.match(html, /opened by Website hero/);
  assert.doesNotMatch(html, /never-shown/);

  const text = run(dir, a.dir, ['brief', '--agent', 'commander']).stdout;
  assert.match(text, /WAITING ON THE FOUNDER: Pick one of the two hero images/);
  assert.match(text, /opened by "Website hero"/);
  assert.match(text, /1 waiting on the founder/);
});

test('the founder\'s commander chat can be one the war room only knows from the app', () => {
  const dir = room();
  const a = app();
  const boss = a.add({ title: '大佬', cwd: dir, group: '🧠 大佬' });
  const r = call(dir, a.dir, 'name_chat', { agent: 'commander', chat: `local_${boss}`, name: 'boss', commander: true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.chat.appId, boss);
  assert.equal(r.chat.commander, true);
  assert.match(run(dir, a.dir, ['chats']).stdout, /boss \(commander\) · 🧠 大佬/);
  assert.match(page(dir, a.dir), /Commander · 大佬/);
});

test('the note on one chat\'s last turn is found without opening every record', async (t) => {
  const a = app();
  const cli = () => crypto.randomUUID();
  const [asks, busy, old] = [cli(), cli(), cli()];
  a.add({ title: 'Asks', cli: asks, status: 'blocked', needs: 'Pick one' });
  a.add({ title: 'Mid-turn', cli: busy, status: 'blocked', turn: 'u2', turnDone: false });
  const id = a.add({ title: 'Long ago', cli: old, status: 'blocked' });
  const ago = new Date(Date.now() - 3600e3);
  fs.utimesSync(path.join(a.sessions, `local_${id}.json`), ago, ago);
  const before = process.env.WAR_ROOM_APP_DIR;
  process.env.WAR_ROOM_APP_DIR = a.dir;
  t.after(() => { process.env.WAR_ROOM_APP_DIR = before; });
  const { appNote } = await import('../server/appchats.mjs');
  assert.deepEqual(appNote(asks), { status: 'blocked', needs: 'Pick one' });
  assert.equal(appNote(busy), null, 'the note is of an earlier turn');
  assert.equal(appNote(old), null);
  assert.equal(appNote(cli()), null);
});

test('without the app\'s files the war room falls back to what the hooks report', () => {
  const dir = room();
  const none = tmp('war-room-noapp2-');
  const id = crypto.randomUUID();
  const r = spawnSync(process.execPath, [CLI, 'hook-chat', 'prompt'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir, WAR_ROOM_APP_DIR: none }, input: JSON.stringify({ session_id: id, cwd: dir }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(run(dir, none, ['chats']).stdout, new RegExp(`working .*\\n.*id ${id}`));
});
