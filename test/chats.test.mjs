import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.mjs';
import { mayStartCli } from '../server/relay.mjs';
import { callTool } from '../server/tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin/war-room.mjs');
const GUARD = path.join(ROOT, 'bin/guard.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const HOME = tmp('war-room-chatshome-');
// A fake claude that only records being started: a background commander must not be started next to a commander chat.
const BIN = tmp('war-room-chatsbin-');
fs.writeFileSync(path.join(BIN, 'claude'), '#!/bin/sh\necho "$WAR_ROOM_AGENT|$*" >> "$HOME/claude-calls.txt"\n');
fs.chmodSync(path.join(BIN, 'claude'), 0o755);
const env = { ...process.env, HOME, WAR_ROOM_HOME: path.join(HOME, '.config', 'war-room'), PATH: `${BIN}${path.delimiter}${process.env.PATH}` };
delete env.WAR_ROOM_AGENT;
delete env.CLAUDE_PROJECT_DIR;

const room = (base) => {
  const dir = base ? fs.mkdtempSync(path.join(base, 'war-room-chats-')) : tmp('war-room-chats-');
  spawnSync(process.execPath, [CLI, 'init', '--project', 'demo'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir } });
  return dir;
};
const run = (dir, args, input, extra = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir, ...extra }, input: input === undefined ? '' : JSON.stringify(input), encoding: 'utf8' });
const call = (dir, tool, args) => { const r = run(dir, ['call', tool, JSON.stringify(args)]); return r.status === 0 ? JSON.parse(r.stdout) : { error: r.stderr }; };
// The page's own way in: no tool a chat can call speaks as the founder.
const founder = (dir, text) => callTool(new Store(path.join(dir, '.warroom')), 'post_message', { agent: 'founder', to: 'commander', kind: 'info', text });
const chats = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.warroom/chats.json'), 'utf8'));

// A chat as the Claude app leaves it: a transcript whose rename lines carry the title, in a git worktree.
function chat(dir, title, { branch = 'claude/demo-1', folder } = {}) {
  const id = crypto.randomUUID();
  const cwd = folder || path.join(dir, '.claude', 'worktrees', 'demo-1');
  fs.mkdirSync(cwd, { recursive: true });
  const gitdir = path.join(dir, '.gitdirs', id);
  fs.mkdirSync(gitdir, { recursive: true });
  fs.writeFileSync(path.join(gitdir, 'HEAD'), `ref: refs/heads/${branch}\n`);
  fs.writeFileSync(path.join(cwd, '.git'), `gitdir: ${gitdir}\n`);
  const transcript = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: 'hi' })}\n${JSON.stringify({ type: 'custom-title', customTitle: 'old name', sessionId: id })}\n${JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: id })}\n`);
  return { session_id: id, transcript_path: transcript, cwd };
}

test('every chat reports itself: title from the app, folder, branch, working or waiting', () => {
  const dir = room();
  const c = chat(dir, '🌐 網站主管');
  const start = run(dir, ['hook-session-start'], c);
  assert.match(JSON.parse(start.stdout).hookSpecificOutput.additionalContext, new RegExp(`war-room id: ${c.session_id}`));
  let rec = chats(dir)[c.session_id];
  assert.equal(rec.title, '🌐 網站主管');
  assert.equal(rec.branch, 'claude/demo-1');
  assert.match(rec.folder, /demo-1$/);
  assert.equal(rec.state, 'idle');
  run(dir, ['hook-chat', 'prompt'], c);
  assert.equal(chats(dir)[c.session_id].state, 'working');
  // A tool call through the guard keeps it fresh and never changes the guard's answer.
  const g = spawnSync(process.execPath, [GUARD], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, input: JSON.stringify({ ...c, tool_name: 'Read', tool_input: { file_path: 'a.txt' } }), encoding: 'utf8' });
  assert.equal(g.status, 0);
  run(dir, ['hook-chat', 'stop'], c);
  rec = chats(dir)[c.session_id];
  assert.equal(rec.state, 'idle');
  assert.equal(rec.turns, 1);
  run(dir, ['hook-chat', 'end'], c);
  assert.equal(chats(dir)[c.session_id].state, 'ended');
  assert.match(run(dir, ['chats', '--all']).stdout, /網站主管/);
});

test('the page shows the real chats, grouped, each opening in the Claude app', () => {
  const dir = room();
  const a = chat(dir, '🎨 藝術總監');
  const b = chat(dir, '⚙️ 系統主管', { folder: path.join(dir, 'app') });
  run(dir, ['hook-chat', 'prompt'], a);
  run(dir, ['hook-chat', 'stop'], b);
  assert.equal(call(dir, 'name_chat', { agent: 'commander', chat: '藝術', name: 'art', group: '🎨 藝術／UI／UX' }).ok, true);
  const html = fs.readFileSync(run(dir, ['dashboard']).stdout.trim(), 'utf8');
  assert.match(html, /🎨 藝術總監/);
  assert.match(html, /⚙️ 系統主管/);
  assert.match(html, /🎨 藝術／UI／UX/);
  // A chat opens from the page once its app id is known; the hook's session id is not the app's id.
  assert.doesNotMatch(html, /claude:\/\/claude.ai\/epitaxy/);
  const appId = `local_${crypto.randomUUID()}`;
  assert.equal(call(dir, 'name_chat', { agent: 'commander', chat: 'art', appId }).chat.appId, appId.slice(6));
  assert.ok(call(dir, 'name_chat', { agent: 'commander', chat: 'art', appId: 'javascript:alert(1)' }).error);
  assert.match(fs.readFileSync(run(dir, ['dashboard']).stdout.trim(), 'utf8'), new RegExp(`claude://claude.ai/epitaxy/${appId}`));
  assert.match(html, /1 chat working/);
  assert.doesNotMatch(html, /No team yet/);
  assert.match(html, /None of these is set as the commander/);
  // Names stay unique; an unknown chat is refused.
  assert.ok(call(dir, 'name_chat', { agent: 'commander', chat: b.session_id, name: 'art' }).error);
  assert.ok(call(dir, 'name_chat', { agent: 'commander', chat: 'nobody', name: 'x' }).error);
});

test('the founder\'s own chat as commander: no background commander, and the page\'s words reach it', () => {
  const dir = room();
  const boss = chat(dir, '🧠 大佬');
  const other = chat(dir, '📱 App 功能');
  run(dir, ['hook-chat', 'prompt'], boss);
  run(dir, ['hook-chat', 'prompt'], other);
  const set = run(dir, ['commander', '--chat', '大佬']);
  assert.equal(set.status, 0, set.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.warroom/config.json'), 'utf8')).commanderChat, boss.session_id);
  // The page's message is queued for the chat, and no background commander starts.
  founder(dir, 'Founder: focus on the website today');
  const store = new Store(path.join(dir, '.warroom'));
  assert.equal(mayStartCli(store, 'commander'), false);
  assert.equal(mayStartCli(store, 'website'), true);
  assert.doesNotMatch(run(dir, ['morning']).stdout, /Commander started/);
  assert.equal(fs.existsSync(path.join(HOME, 'claude-calls.txt')), false);
  // Another chat does not get it; the commander chat gets it when it would stop, once.
  assert.equal(run(dir, ['hook-chat', 'stop'], other).stdout, '');
  const stop = JSON.parse(run(dir, ['hook-chat', 'stop'], boss).stdout);
  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, /focus on the website today/);
  assert.equal(run(dir, ['hook-chat', 'stop'], boss).stdout, '');
  // A chat-to-chat note reaches it at its next message, not by holding it back from stopping.
  call(dir, 'post_message', { agent: 'website', to: 'commander', kind: 'handoff', text: 'site is up on staging' });
  assert.equal(run(dir, ['hook-chat', 'stop'], { ...boss, stop_hook_active: false }).stdout, '');
  const prompt = JSON.parse(run(dir, ['hook-chat', 'prompt'], boss).stdout);
  assert.match(prompt.hookSpecificOutput.additionalContext, /site is up on staging/);
  // The page names the chat as the commander and says where the words go.
  const html = fs.readFileSync(run(dir, ['dashboard']).stdout.trim(), 'utf8');
  assert.match(html, /Commander · 🧠 大佬/);
  assert.match(html, /goes to 🧠 大佬/);
  // The same app chat after /clear comes back with a new session id: it takes the old one's place, commander and all.
  const again = { ...boss, session_id: crypto.randomUUID() };
  run(dir, ['hook-chat', 'prompt'], again);
  assert.equal(chats(dir)[boss.session_id], undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.warroom/config.json'), 'utf8')).commanderChat, again.session_id);
  Object.assign(boss, again);
  // Its session start says it is the commander; naming the chat is allowed without the founder's tap.
  assert.match(JSON.parse(run(dir, ['hook-session-start'], boss).stdout).hookSpecificOutput.additionalContext, /You are the commander/);
  const hook = spawnSync(process.execPath, [CLI, 'hook-guard'], { cwd: dir, env: { ...env, WAR_ROOM_DIR: dir }, input: JSON.stringify({ tool_name: 'mcp__plugin_war-room_war-room__name_chat', tool_input: { agent: 'commander', chat: 'x' } }), encoding: 'utf8' });
  assert.equal(JSON.parse(hook.stdout).hookSpecificOutput.permissionDecision, 'allow');
});

test('another folder of the project reports to the same war room once linked', () => {
  const dir = room();
  const site = tmp('war-room-site-');
  assert.equal(run(dir, ['link', site]).status, 0);
  const c = chat(dir, '網站｜Lead 與電郵', { folder: path.join(site, '.claude', 'worktrees', 'leads') });
  // The hook runs in the website's folder and lands in the main war room.
  run(site, ['hook-chat', 'prompt'], c, { WAR_ROOM_DIR: c.cwd });
  assert.equal(chats(dir)[c.session_id].title, '網站｜Lead 與電郵');
  assert.equal(fs.existsSync(path.join(site, '.warroom', 'chats.json')), false);
  assert.match(run(dir, ['link']).stdout, new RegExp(path.basename(site)));
  // A folder with a war room of its own is not swallowed.
  assert.notEqual(run(dir, ['link', room()]).status, 0);
});

test('a folder with no war room records nothing', () => {
  const dir = tmp('war-room-none-');
  const c = chat(dir, 'x');
  assert.equal(run(dir, ['hook-chat', 'prompt'], c).stdout, '');
  assert.equal(fs.existsSync(path.join(dir, '.warroom')), false);
});

test('a goal whose dates have passed is marked, and the commander can set it aside on the founder\'s word', () => {
  const dir = room();
  call(dir, 'propose_goal', { agent: 'commander', title: 'Launch on the App Store', founderWords: 'submit 2020-11-03, live 2020-11-06' });
  call(dir, 'judge_goal', { agent: 'commander', goalId: 'g1', fit: 'core', cost: 'a week', risks: 'none', strongerVersion: 'none', learn: [], recommendation: 'keep', reason: 'ok' });
  call(dir, 'decide_goal', { agent: 'commander', goalId: 'g1', choice: 'keep', founderWords: 'yes' });
  const html = fs.readFileSync(run(dir, ['dashboard']).stdout.trim(), 'utf8');
  assert.match(html, /Dates passed/);
  assert.match(run(dir, ['brief', '--agent', 'commander']).stdout, /Goals past their own dates/);
  const aside = call(dir, 'decide_goal', { agent: 'commander', goalId: 'g1', choice: 'later', founderWords: 'that launch is old, we work on the website now' });
  assert.equal(aside.status, 'later');
  assert.doesNotMatch(run(dir, ['brief', '--agent', 'commander']).stdout, /Goals past their own dates/);
});

test('a chat opened by a war-room chat joins that war room, even in another project, and links that project', () => {
  // Both projects inside the home folder, as on the founder's computer (a link inside it never points outside it).
  const dir = room(HOME);
  const boss = chat(dir, '🧠 大佬');
  run(dir, ['hook-chat', 'prompt'], boss);
  // The new chat works in a new git project (inside the home folder), with no war room of its own.
  const proj = path.join(HOME, `bot-${crypto.randomUUID().slice(0, 8)}`);
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const kid = { session_id: crypto.randomUUID(), cwd: proj, transcript_path: path.join(dir, 'kid.jsonl') };
  fs.writeFileSync(kid.transcript_path, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: kid.session_id, sessions: [{ type: 'claude_code_session', id: boss.session_id, via: 'launch', started: kid.session_id }] })}\n${JSON.stringify({ type: 'custom-title', customTitle: '🤖 Discord bot', sessionId: kid.session_id })}\n`);
  const start = run(proj, ['hook-session-start'], kid, { WAR_ROOM_DIR: proj });
  const ctx = JSON.parse(start.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /WAR ROOM · demo/);
  assert.match(ctx, /Other chats in this war room/);
  assert.match(ctx, /🧠 大佬/);
  assert.equal(chats(dir)[kid.session_id].title, '🤖 Discord bot');
  assert.equal(JSON.parse(fs.readFileSync(path.join(proj, '.warroom', 'link.json'), 'utf8')).root, path.join(dir, '.warroom'));
  // The war-room tools in that chat now find the same war room.
  assert.match(run(proj, ['call', 'war_room_status', '{}'], undefined, { WAR_ROOM_DIR: proj }).stdout, /"goals"/);
  // A message to its address reaches it at its next message.
  call(dir, 'post_message', { agent: 'commander', to: kid.session_id.slice(0, 8), kind: 'request', text: 'add the /rank command' });
  assert.match(JSON.parse(run(proj, ['hook-chat', 'prompt'], kid, { WAR_ROOM_DIR: proj }).stdout).hookSpecificOutput.additionalContext, /add the \/rank command/);
  // The commander's brief shows how to reach it.
  assert.match(run(dir, ['brief', '--agent', 'commander']).stdout, new RegExp(`🤖 Discord bot.*address "${kid.session_id.slice(0, 8)}"`));
});

test('a chat nobody in a war room opened stays out, and the home folder is never linked', () => {
  const dir = room();
  const loose = { session_id: crypto.randomUUID(), cwd: HOME, transcript_path: path.join(dir, 'loose.jsonl') };
  fs.writeFileSync(loose.transcript_path, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: loose.session_id, sessions: [{ type: 'claude_code_session', id: crypto.randomUUID(), via: 'launch' }] })}\n`);
  assert.equal(run(HOME, ['hook-session-start'], loose, { WAR_ROOM_DIR: HOME }).stdout, '');
  // Opened by a war-room chat but working in the home folder itself: it joins, but nothing is written there.
  const boss = chat(dir, '🧠 大佬');
  run(dir, ['hook-chat', 'prompt'], boss);
  const kid = { ...loose, session_id: crypto.randomUUID(), transcript_path: path.join(dir, 'kid2.jsonl') };
  fs.writeFileSync(kid.transcript_path, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: kid.session_id, sessions: [{ type: 'claude_code_session', id: boss.session_id, via: 'launch' }] })}\n`);
  run(HOME, ['hook-chat', 'prompt'], kid, { WAR_ROOM_DIR: HOME });
  assert.ok(chats(dir)[kid.session_id]);
  assert.equal(fs.existsSync(path.join(HOME, '.warroom')), false);
});

test('a chat holding a task it took is told to carry on; it may stop when it reports, waits on the founder, or has been pushed enough', () => {
  const dir = room();
  const c = chat(dir, '🛠 Builder');
  run(dir, ['hook-session-start'], c);
  run(dir, ['hook-chat', 'prompt'], c);
  const store = new Store(path.join(dir, '.warroom'));
  const stop = () => run(dir, ['hook-chat', 'stop'], c).stdout;
  const setName = () => store.update('chats', (all) => { all[c.session_id].name = 'builder'; });
  const task = (status) => store.update('tasks', (tasks) => { tasks.length = 0; tasks.push({ id: 't1', agent: 'builder', title: 'Add search', status, files: [] }); });

  setName();
  assert.equal(stop(), '', 'no task: it stops');
  task('claimed');
  const first = JSON.parse(stop());
  assert.equal(first.decision, 'block');
  assert.match(first.reason, /t1 "Add search"/);
  assert.match(first.reason, /carry-on 1 of 8/);
  assert.equal(JSON.parse(run(dir, ['hook-chat', 'stop'], { ...c, stop_hook_active: true }).stdout).decision, 'block', 'it keeps pushing while the hook is already active');

  store.update('approvals', (a) => { a.push({ id: 'a1', agent: 'chat "🛠 Builder"', status: 'pending' }); });
  assert.equal(stop(), '', 'waiting on the founder: it stops');
  store.update('approvals', (a) => { a.length = 0; });

  task('reported');
  assert.equal(stop(), '', 'reported: it stops');
  task('claimed');
  store.update('chats', (all) => { all[c.session_id].carry = { key: 't1:claimed', n: 8 }; });
  assert.equal(stop(), '', 'pushed 8 times on the same task: it stops');
  assert.match(fs.readFileSync(path.join(store.root, 'log.jsonl'), 'utf8'), /carry_on_gave_up/);

  fs.writeFileSync(path.join(dir, '.warroom/config.json'), JSON.stringify({ ...store.config(), carryOn: false }));
  store.update('chats', (all) => { delete all[c.session_id].carry; });
  assert.equal(stop(), '', '"carryOn": false turns it off');
});

test('做到完: a chat with no task carries on until it says done and has checked it, waits on the founder, or runs out of turns', () => {
  const dir = room();
  const c = chat(dir, '⚙️ 系統主管');
  run(dir, ['hook-session-start'], c);
  const say = (prompt) => run(dir, ['hook-chat', 'prompt'], { ...c, prompt }).stdout;
  const stop = (said) => run(dir, ['hook-chat', 'stop'], { ...c, stop_hook_active: true, last_assistant_message: said }).stdout;
  say('幫我睇下');
  assert.equal(stop('睇完'), '', 'no goal: it stops as before');
  say('<cross-session-message>做到完：x</cross-session-message>');
  assert.equal(stop('ok'), '', 'words inside another chat\'s message set no goal');

  new Store(path.join(dir, '.warroom')).update('memory', (all) => { all.push(
    { id: 'm1', kind: 'pref', text: 'Founder prefers big quest cards', date: '2026-12-01 10:00', status: 'active' },
    { id: 'm2', kind: 'pref', text: 'Founder likes the old notice board', date: '2026-11-01 10:00', status: 'replaced' }); });
  const told = say('做到完：加搜尋功能');
  assert.match(told, /m1.*big quest cards/);
  assert.doesNotMatch(told, /notice board/, 'a replaced preference is not handed over');
  assert.match(run(dir, ['call', 'recall', JSON.stringify({ query: '大任務卡' })]).stdout, /in English words/);
  assert.match(told, /目標完成/);
  assert.match(told, /Do not ask which option/);
  assert.match(told, /no new permissions/);
  assert.match(JSON.parse(stop('寫好一半')).reason, /加搜尋功能.*Carry on/s);
  assert.equal(stop('等你決定：用邊隻顏色？'), '', 'waits on the founder');
  say('藍色');
  assert.match(JSON.parse(stop('目標完成：測試過')).reason, /Check that once/);
  assert.equal(stop('目標完成：172 個測試過'), '', 'checked: done');
  assert.equal(chats(dir)[c.session_id].goal, undefined);

  const cfg = path.join(dir, '.warroom/config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), goalTurns: 2 }));
  say('做到完');
  assert.ok(stop('a')); assert.ok(stop('b'));
  assert.equal(stop('c'), '', 'out of turns');
  say('繼續');
  assert.ok(stop('d'), 'the founder\'s next message gives it fresh turns');
  say('唔使做到完');
  assert.equal(stop('e'), '');
});

test('做到完: "done" is refused while files were changed after the last command', () => {
  const dir = room();
  const c = chat(dir, 'Fixer');
  const record = path.join(dir, 'record.jsonl');
  const use = (name, input = {}) => fs.appendFileSync(record, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })}\n`);
  const at = { ...c, transcript_path: record };
  fs.writeFileSync(record, '');
  run(dir, ['hook-session-start'], at);
  run(dir, ['hook-chat', 'prompt'], { ...at, prompt: '做到完：修好佢' });
  const stop = () => run(dir, ['hook-chat', 'stop'], { ...at, last_assistant_message: '目標完成：修好' }).stdout;
  use('Bash', { command: 'npm test' });
  use('Edit', { file_path: '/x/a.js' });
  assert.match(JSON.parse(stop()).reason, /nothing has tested them/);
  assert.match(JSON.parse(stop()).reason, /nothing has tested them/, 'saying it again does not help');
  use('Bash', { command: 'npm test' });
  use('Agent', { prompt: 'Try it. Say PASS or list what fails.' });
  use('Write', { file_path: '/x/NOTES.md' });
  assert.equal(stop(), '', 'tested and checked after the change; a note does not count');
  assert.equal(chats(dir)[c.session_id].goal, undefined);
});

test('in the middle of a goal the founder\'s words are handed over at the next stop, once', () => {
  const dir = room();
  const boss = chat(dir, '🧠 大佬');
  run(dir, ['hook-chat', 'prompt'], { ...boss, prompt: '做到完: 整好個網站' });
  assert.equal(run(dir, ['commander', '--chat', '大佬']).status, 0);
  founder(dir, 'Founder: 停咗佢啦');
  const stop = () => run(dir, ['hook-chat', 'stop'], { ...boss, stop_hook_active: true }).stdout;
  assert.match(stop(), /停咗佢啦/);
  assert.doesNotMatch(stop(), /停咗佢啦/);
});
