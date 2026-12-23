#!/usr/bin/env node
// War room CLI: init, status, brief, call, and the hooks (session-start briefing, founder-yes guard).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isatty } from 'node:tty';
import { execFile } from 'node:child_process';
import { Store, addressOf, now, sameKey, sign, userConfig, userDir } from '../server/store.mjs';
import { addonList, approveAddon, startAddons } from '../server/addons.mjs';
import { decideSkill, installedSkills } from '../server/skills.mjs';
import { addBrainRule, brainRules, fromChat, switchBrainRule } from '../server/brain.mjs';
import { LABEL, installedCli, launcherPath, launcherText, pageCopy, autoFindSkills, commanderCall, keepState, enginePidFile, enginePath, engineRunning, loginItem, morningRun, vbsText, plistPath, plistText, register, registered, sweepWork, tidyInbox, unregister } from '../server/engine.mjs';
import { resumeAfterApproval, setAccess, shellSpec, wakeMember } from '../server/agents.mjs';
import { runGuardSafely } from '../server/guard.mjs';
import { notify } from '../server/notify.mjs';
import { HUB_PORT, phoneLinks, phoneToken, sayAt, startHub } from '../server/hub.mjs';
import { STANDING_KINDS, grantStanding, revokeStanding, standingList } from '../server/standing.mjs';
import { alertBox, createApp, launchApp } from '../server/macapp.mjs';
import { address, chatList, claimCommander, deliveryText, findChat, goesOn, linkFolder, roomFor, seeChat, setCommanderChat, takeMessages, undelivered } from '../server/chats.mjs';
import { answerQuestion, clean, decideGoal } from '../server/answers.mjs';
import { STARTER_RULES, starterRules } from '../server/starter-rules.mjs';
import { askLine, autoRemember, brief, callTool, dailyCheck, founderSays, resolveApproval, markRead, ruleInForce, tickToday } from '../server/tools.mjs';
import { memoryNote, rulesInForce } from '../server/memory.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };
const store = new Store();
// What Claude Code passes a hook on stdin (session id, transcript, folder). Empty when run by hand. Not process.stdin: that
// stops waiting for input, so on a busy Mac, where it comes a moment later, the hook would do nothing.
const hookInput = () => { try { return isatty(0) ? {} : JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; } };

// One stale pass: post an inbox alert to the commander for every silent claimed task (deduped).
function checkStale(store) {
  const hours = Number(store.config().staleHours) || 2;
  const cutoff = Date.now() - hours * 3600e3;
  const stale = store.read('tasks').filter((t) => t.status === 'claimed' && new Date(t.claimed).getTime() < cutoff);
  if (!stale.length) return 0;
  const commander = store.config().commander;
  let posted = 0;
  store.update('messages', (messages) => {
    for (const t of stale) {
      const tag = `stale ${t.id} claimed ${t.claimed}`;
      // Once for each time it was taken: the commander has closed it because it knows, not to be told again in an hour.
      if (messages.some((m) => m.text.startsWith(tag))) continue;
      messages.push({ id: messages.length + 1, from: 'war-room-watch', to: commander, kind: 'conflict', text: `${tag}: "${t.title}" claimed by ${t.agent}, no report for over ${hours}h. Nudge it or reassign_task.`, date: now(), open: true });
      posted += 1;
    }
  });
  if (posted) {
    store.log({ agent: 'war-room-watch', event: 'stale_alert', count: posted });
    for (const t of stale) autoRemember(store, { kind: 'problem', text: `${t.id} (${t.title}): ${t.agent} went silent after claiming it at ${t.claimed}`, source: 'war-room-watch', tags: [t.id, t.agent] });
  }
  return posted;
}

function bar(pct, width = 20) {
  const n = Math.round((pct / 100) * width);
  return `${'█'.repeat(n)}${'░'.repeat(width - n)} ${String(pct).padStart(3)}%`;
}

// The founder's page: answers, thoughts, approvals. 127.0.0.1 by default; --lan opens it to phones on the same
// Wi-Fi, and then every request must carry the secret link token.
async function serve(opts = {}) {
  const http = await import('node:http');
  const crypto = await import('node:crypto');
  const os = await import('node:os');
  const { renderDashboard } = await import('../server/dashboard.mjs');
  const port = Number(opts.port ?? flag('port', 4818));
  const lan = opts.lan ?? rest.includes('--lan');
  // A fresh secret link on every start; --keep-link reuses the last one (kept in the user folder, never the project).
  const keepFile = `${userDir()}/lan-link`;
  let token = (opts.keepLink ?? rest.includes('--keep-link')) && fs.existsSync(keepFile) ? fs.readFileSync(keepFile, 'utf8').trim() : crypto.randomBytes(24).toString('base64url');
  if (lan) fs.writeFileSync(keepFile, token, { mode: 0o600 });
  const tokenOk = (got) => !lan || sameKey(got, token);
  const version = () => ['memory', 'goals', 'tasks', 'messages', 'approvals', 'runs', 'debates', 'team', 'shelf', 'progress', 'skills'].map((n) => { try { return fs.statSync(`${store.root}/${n}.json`).mtimeMs; } catch { return 0; } }).join('-')
    + [`${store.root}/log.jsonl`, `${userDir()}/brain/thread.json`].map((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs || 0).join('-');
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const told = (fn) => { try { return { text: fn() }; } catch (e) { return { error: e.message }; } };
  // Into the one thread with War Room, like what is said on the phone page or in Telegram (hub.mjs). When the secretary
  // answers, that comes later, in the thread.
  const talk = (text) => told(() => sayAt(path.dirname(store.root), clean(text)) || '收到，答案會喺呢頁出。');
  const actions = {
    '/api/answer': (b) => told(() => answerQuestion(store, String(b.questionId), b.text)),
    '/api/thought': (b) => talk(b.text),
    // The one box on the page: tell the project anything, answer one of its questions, or talk to one team member.
    // Whoever it is for is started in the background to handle it, so the founder never has to open a chat.
    '/api/say': (b) => {
      if (b.answer) return told(() => answerQuestion(store, String(b.answer), b.text));
      if (!b.to || b.to === store.config().commander || b.to === 'commander') return talk(b.text);
      if (!store.read('team').some((m) => m.name === b.to)) return { error: `No team member ${b.to}.` };
      const checked = told(() => clean(b.text));
      if (checked.error) return checked;
      // Its own chat is woken for this when it is open; no copy is started beside it.
      founderSays(store, `From the founder: ${checked.text}`, { to: String(b.to), words: checked.text });
      try {
        const run = wakeMember(store, String(b.to));
        return { text: run ? `started ${run.name}` : 'queued' };
      } catch (e) {
        autoRemember(store, { kind: 'problem', text: `Could not start a chat for the founder's message: ${e.message}`, source: 'war-room page' });
        return { text: 'queued' };
      }
    },
    '/api/approve': (b) => {
      try {
        const items = Array.isArray(b.items) && b.items.length <= 200 && b.items.every((x) => typeof x === 'string') ? b.items : undefined;
        const ap = resolveApproval(store, { id: String(b.id), yes: b.yes === true, by: 'founder (war-room page)', items });
        callTool(store, 'post_message', { agent: 'founder', to: ap.agent, kind: 'info', text: `${ap.id} ${ap.status} by the founder: ${askLine(ap)}` });
        resumeAfterApproval(store, ap);
        return { text: 'ok' };
      } catch (e) { return { error: e.message }; }
    },
    // The founder ticks one of today's goals that has no task behind it.
    '/api/today': (b) => {
      if (!Number.isInteger(b.index) || b.index < 0) return { error: 'Bad item.' };
      try {
        tickToday(store, { goalId: String(b.goalId), index: b.index, text: b.text === undefined ? undefined : String(b.text), done: b.done !== false });
        return { text: 'ok' };
      } catch (e) { return { error: e.message }; }
    },
    // The founder marks a shelf note read or unread.
    '/api/read': (b) => {
      try { markRead(store, { id: String(b.id), read: b.read !== false }); return { text: 'ok' }; } catch (e) { return { error: e.message }; }
    },
    // The founder approves or switches off an add-on the commander registered.
    '/api/addon': (b) => {
      try { approveAddon(store, { name: String(b.name), approve: b.approve !== false }); return { text: 'ok' }; } catch (e) { return { error: e.message }; }
    },
    // The founder approves (installs for every agent) or declines a suggested skill.
    '/api/skill': (b) => {
      try { decideSkill(store, { id: String(b.id), approve: b.approve === true }); return { text: 'ok' }; } catch (e) { return { error: e.message }; }
    },
    '/api/goal': (b) => told(() => decideGoal(store, b.goalId, b.choice, b.mark)),
  };
  const server = http.createServer((req, res) => {
    const url = addressOf(req);
    if (!url) { res.writeHead(400); return res.end('Bad address'); }
    if (!tokenOk(url.searchParams.get('t') || req.headers['x-war-room-token'])) { res.writeHead(403); return res.end('Forbidden'); }
    // A local page must only answer to localhost names, or a malicious site could rebind its DNS to it.
    if (!lan && !new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]).has(req.headers.host)) { res.writeHead(403); return res.end('Forbidden host'); }
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON only.' });
    const origin = req.headers.origin;
    if (req.method === 'POST' && origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Cross-site request refused.' });
    if (req.method === 'GET' && url.pathname === '/api/version') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(version()); }
    if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }); return res.end(renderDashboard(store, { live: true })); }
    if (req.method === 'POST' && actions[url.pathname]) {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 20000) req.destroy(); });
      req.on('end', () => {
        let b = {};
        try { b = JSON.parse(body); } catch { return json(res, 400, { error: 'Bad request.' }); }
        if (['/api/answer', '/api/thought', '/api/say'].includes(url.pathname) && !String(b.text || '').trim()) return json(res, 400, { error: 'Empty.' });
        const out = actions[url.pathname](b);
        if (out.error) return json(res, 400, { error: out.error });
        notify(store, `Founder used the war-room page (${url.pathname.slice(5)}).`);
        return json(res, 200, { ok: true, result: out.text });
      });
      return;
    }
    res.writeHead(404); res.end('Not found');
  });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy: the war room page is probably already running (open http://127.0.0.1:${port}/), or pick another with --port.` : e.message);
    process.exit(1);
  });
  server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
    opts.onListen?.({ port, lan, token });
    console.log(`War room page: http://127.0.0.1:${port}/${lan ? `?t=${token}` : ''}`);
    if (lan) {
      for (const nets of Object.values(os.networkInterfaces())) for (const n of nets || []) if (n.family === 'IPv4' && !n.internal) console.log(`On your phone (same Wi-Fi): http://${n.address}:${port}/?t=${token}`);
      console.log('Keep this link private: anyone on the same Wi-Fi with it can answer and approve.');
    }
  });
}

// Stale-task alarm plus instant notify on war-room file changes. No polling of chats.
async function startWatch(opts = {}) {
  const mins = Number(opts.every ?? flag('every', 10));
  const { renderDashboard } = await import('../server/dashboard.mjs');
  const redraw = () => { try { fs.writeFileSync(`${store.root}/dashboard.html`, renderDashboard(store)); } catch {} };
  console.log(`Watching ${store.root}: stale check every ${mins} min; file changes redraw the dashboard and notify instantly. Ctrl-C to stop.`);
  const pass = () => {
    const n = checkStale(store);
    if (n) notify(store, `${n} stale task(s) — alert in the commander's inbox.`);
    try { const daily = dailyCheck(store); if (daily) notify(store, daily); } catch {}
    try { tidyInbox(store); } catch {}
    // Hand fresh untaken work to the team, then wake the commander once each morning when something needs it.
    try {
      const s = sweepWork(store);
      if (s.started.length) notify(store, `Started ${s.started.map((x) => `${x.name} for ${x.task}`).join(', ')}.`);
    } catch (e) { console.error(`sweep: ${e.message}`); }
    try {
      const m = morningRun(store);
      if (m?.run) notify(store, `Morning run: the commander is looking at ${m.need.join(', ')}.`);
    } catch (e) { console.error(`morning run: ${e.message}`); }
    try {
      const c = commanderCall(store);
      if (c?.run) notify(store, `The commander is looking at ${c.waiting} message${c.waiting > 1 ? 's' : ''} from the team.`);
    } catch (e) { console.error(`commander call: ${e.message}`); }
    autoFindSkills(store).then((added) => { if (added.length) notify(store, `Skill suggestion${added.length > 1 ? 's' : ''} on your page: ${added.map((s) => s.skill).join(', ')}.`); }, () => {});
    redraw();
  };
  pass();
  setInterval(pass, mins * 60e3);
  let debounce;
  let quiet;
  fs.watch(store.root, (ev, f) => {
    if (!f?.endsWith('.json') && f !== 'log.jsonl') return;
    if (['config.json', 'lock', 'up.json'].includes(f)) return;
    // Heartbeats and progress lines change all the time: redraw for them, but do not notify the founder.
    if (['duty.json', 'progress.json'].includes(f)) { clearTimeout(quiet); quiet = setTimeout(redraw, 1500); return; }
    clearTimeout(debounce);
    debounce = setTimeout(() => { redraw(); notify(store, `War room updated (${f}).`); }, 1500);
  });
}

switch (cmd) {
  case 'init': {
    const cfg = store.init({ project: flag('project'), commander: flag('commander', 'commander') });
    console.log(`War room ready in ${store.root} (project ${cfg.project}, commander "${cfg.commander}").`);
    break;
  }
  case 'status': {
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const out = JSON.parse(callTool(store, 'war_room_status').text);
    for (const g of out.goals) {
      console.log(`\n${g.id} ${g.title} [${g.status}]\n  ${bar(g.percent)}  (${g.verifiedChecks} checks verified)`);
      for (const m of g.milestones) console.log(`  ${m.id.padEnd(8)} ${bar(m.percent, 10)}  ${m.title}`);
      for (const t of g.today) console.log(`  today ${t.done ? '[x]' : '[ ]'} ${t.text}`);
    }
    for (const [agent, ts] of Object.entries(out.agents)) console.log(`\n${agent}:\n  ${ts.join('\n  ')}`);
    console.log(`\nLast ${out.log.length} events:`);
    for (const e of out.log) console.log(`  ${e.at} ${e.agent || ''} ${e.event} ${e.id || ''}`);
    break;
  }
  case 'brief':
    console.log(brief(store, flag('agent', process.env.WAR_ROOM_AGENT)));
    break;
  case 'call': {
    // Never as the founder, in a terminal either (a chat can make one): their own words go with "answer", which the guard asks about.
    const out = await callTool(store, rest[0], fromChat(rest[1] ? JSON.parse(rest[1]) : {}));
    if (out.error) { console.error(out.error); process.exitCode = 1; } else console.log(out.text);
    break;
  }
  case 'dashboard': {
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const { renderDashboard } = await import('../server/dashboard.mjs');
    const file = `${store.root}/dashboard.html`;
    fs.writeFileSync(file, renderDashboard(store));
    console.log(file);
    break;
  }
  case 'serve':
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    await serve();
    break;
  case 'up': {
    // One command for the founder: the page (and the phone link with --phone) plus the dead-chat watcher.
    if (!store.exists()) { console.log('No war room here. Start one with /war-room in Claude Code.'); break; }
    const port = Number(flag('port', 4818));
    const lan = rest.includes('--phone') || rest.includes('--lan');
    const upFile = `${store.root}/up.json`;
    // Claim the war room before starting anything, so the engine and a hand-started page never both run watchers
    // (two watchers could start the same worker twice). Create-exclusive; a claim left by a dead process is replaced.
    let claimed = false;
    for (let i = 0; i < 2 && !claimed; i += 1) {
      try { fs.writeFileSync(upFile, JSON.stringify({ pid: process.pid, starting: now() }), { flag: 'wx' }); claimed = true; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let up = {};
        try { up = JSON.parse(fs.readFileSync(upFile, 'utf8')); } catch {}
        let alive = false;
        try { process.kill(up.pid, 0); alive = true; } catch (err) { alive = err.code === 'EPERM'; }
        if (alive && up.pid !== process.pid) { console.log(`The war room is already up${up.port ? `: http://127.0.0.1:${up.port}/` : ''} (process ${up.pid}). Stop it with: kill ${up.pid}`); break; }
        fs.rmSync(upFile, { force: true });
      }
    }
    if (!claimed) break;
    process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(upFile, 'utf8')).pid === process.pid) fs.rmSync(upFile); } catch {} });
    await serve({ port, lan, keepLink: rest.includes('--keep-link'), onListen: () => {
      fs.writeFileSync(upFile, JSON.stringify({ pid: process.pid, port, lan, started: now() }));
      if (!rest.includes('--no-open') && process.platform === 'darwin') execFile('open', [`http://127.0.0.1:${port}/`], () => {});
      if (!rest.includes('--no-open') && process.platform === 'win32') execFile(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '""', `http://127.0.0.1:${port}/`], { windowsHide: true }, () => {});
    } });
    await startWatch({ every: Number(flag('every', 10)) });
    for (const a of await startAddons(store)) console.log(`Started add-on ${a.name} (log ${a.log}).`);
    const bye = () => { try { if (JSON.parse(fs.readFileSync(upFile, 'utf8')).pid === process.pid) fs.rmSync(upFile); } catch {} process.exit(0); };
    process.on('SIGINT', bye); process.on('SIGTERM', bye);
    break;
  }
  case 'spawn': {
    // Start a worker chat in the background: war-room spawn frontend [--agent claude|codex|gemini|cursor] [--model sonnet]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const { startWorker } = await import('../server/agents.mjs');
    try {
      const run = startWorker(store, { name: rest[0], agent: flag('agent', 'claude'), model: flag('model') });
      console.log(`${run.id}: worker "${run.name}" started with ${run.agent}${run.model ? ` (${run.model})` : ''}. Log: ${run.log}`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'runs': {
    const { runStatus } = await import('../server/agents.mjs');
    const runs = store.exists() ? store.read('runs') : [];
    if (!runs.length) console.log('No worker chats started yet.');
    for (const r of runs) console.log(`${r.id} ${r.name.padEnd(14)} ${r.agent}${r.model ? `:${r.model}` : ''} ${runStatus(r).padEnd(9)} started ${r.started} · ${r.log}`);
    break;
  }
  case 'debate': {
    // war-room debate "question" [--seats claude:opus,codex,gemini] [--rounds 2]   (or --id dN to run a queued one)
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const { createDebate, runDebate } = await import('../server/agents.mjs');
    let id = flag('id');
    try {
      if (!id) {
        const q = rest.find((x, i) => !x.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')));
        if (!q) { console.log('Ask a question: war-room debate "Should we …?"'); process.exitCode = 1; break; }
        const d = createDebate(store, { question: q, seats: flag('seats')?.split(',').filter(Boolean), rounds: Number(flag('rounds', 2)), by: flag('by', 'founder (cli)') });
        id = d.id;
        console.log(`${d.id}: ${d.seats.map((x) => x.seat).join(', ')} (${d.companies.join(', ')})${d.companies.length < 2 ? '\nAll seats are from one company: agreement between them is weak evidence. Run war-room doctor to connect another.' : ''}`);
      }
      const d = await runDebate(store, id, { timeoutMs: Number(flag('timeout', 600)) * 1000 });
      for (const [r, round] of d.results.entries()) {
        console.log(`\n── Round ${r + 1}${r ? ' (after reading the others)' : ' (blind)'} ──`);
        for (const a of round) console.log(`\n[${a.seat}]${a.ok ? '' : ' FAILED'}\n${a.text}`);
      }
      console.log('\n── Final answers ──');
      for (const f of d.finals) console.log(`${f.seat}: ${f.final}`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'connect': {
    // Join Codex, Gemini CLI or Cursor to this computer's war room. Shows the change first; writes with --yes.
    const { connectAgent } = await import('../server/agents.mjs');
    try {
      const project = store.exists() ? path.dirname(store.root) : null;
      const out = connectAgent(rest[0], { project, write: rest.includes('--yes') });
      if (!out.changes.length) { console.log(`${rest[0]} is already connected.`); break; }
      console.log(`${rest.includes('--yes') ? 'Done' : 'Will'}:\n  ${out.changes.join('\n  ')}`);
      if (!rest.includes('--yes')) console.log(`\nRun again with --yes to do it (a backup is kept next to the file).`);
      if (!out.installed) console.log(`\nNote: ${rest[0]} is not installed on this computer yet.`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'doctor': {
    // One look at everything: what is installed, connected and running, and the next step for each gap.
    const { recipes, which, isConnected, CONNECT, runStatus } = await import('../server/agents.mjs');
    const ok = (b) => (b ? '✓' : '·');
    console.log(`War room doctor · node ${process.versions.node}${Number(process.versions.node.split('.')[0]) < 18 ? ' (needs 18+)' : ''}`);
    console.log(`\nThis project: ${store.exists() ? `war room ready (${store.root})` : 'no war room yet → type /war-room your goal in Claude Code'}`);
    if (store.exists()) {
      let up = null;
      try { up = JSON.parse(fs.readFileSync(`${store.root}/up.json`, 'utf8')); process.kill(up.pid, 0); } catch { up = null; }
      console.log(`Keep this war room running: ${keepState(store)}`);
      console.log(`Page: ${up ? `running at http://127.0.0.1:${up.port}/${up.lan ? ' (phone link on)' : ''}` : 'not running → war-room up   (add --phone for your phone)'}`);
      const runs = store.read('runs').filter((r) => runStatus(r) === 'running');
      console.log(`Worker chats running: ${runs.length ? runs.map((r) => r.name).join(', ') : 'none'}`);
    }
    console.log('\nCoding agents (different companies argue better):');
    for (const [name, r] of Object.entries(recipes())) {
      const have = !!which(r.bin);
      const conn = CONNECT[name] ? isConnected(name) : null;
      // Debates only need the agent installed; taking tasks from the war room also needs it connected.
      const next = !have ? `not installed${name === 'claude' ? '' : ' (optional)'}` : conn === false ? `ready for debates · to take tasks too: war-room connect ${name} --yes` : 'ready';
      console.log(`  ${ok(have)} ${name.padEnd(8)} ${r.company.padEnd(16)} ${next}`);
    }
    console.log(`Engine: ${loginItem() && fs.existsSync(loginItem().file) ? `on (${registered().length} war room(s))` : 'off → war-room engine install (keeps war rooms running when no chat is open)'}`);
    console.log(`\nNotifications: ${userConfig().notifyCommand ? 'on' : 'off (optional: set notifyCommand in ~/.config/war-room/config.json)'}`);
    if (store.exists()) {
      const { upkeep, upkeepText } = await import('../server/upkeep.mjs');
      const list = upkeep(store);
      console.log(list.length ? `\nTo look after in this war room (${list.length}):\n${upkeepText(list).join('\n')}` : '\nTo look after in this war room: nothing.');
    }
    break;
  }
  case 'check-stale': {
    if (!store.exists()) { console.log('No war room here.'); break; }
    const n = checkStale(store);
    console.log(n ? `${n} stale task alert(s) posted to the commander's inbox.` : 'No stale tasks.');
    break;
  }
  case 'rules': {
    // Built-in starter rules (on for everyone) plus the rules this project's founder confirmed.
    const id = flag('off') || flag('on');
    if (/^r\d+$/.test(id || '')) {
      // The founder's own rule for all projects.
      const on = !flag('off');
      const rule = brainRules({ all: true }).find((r) => r.id === id && r.status === (on ? 'off' : 'active'));
      if (!rule) { console.log(`No rule ${id} for all projects that is ${on ? 'off' : 'on'}.`); process.exitCode = 1; break; }
      console.log(`${rule.id} [${rule.kind}] ${rule.text}`);
      if (!rest.includes('--yes')) { console.log(`Add --yes to switch it ${on ? 'on' : 'off'} for every project.`); break; }
      if (!switchBrainRule(id, on)) { console.log(`${id} was not switched: you never confirmed these words on this computer. Write it as a new rule.`); process.exitCode = 1; break; }
      console.log(`It is now ${on ? 'on' : 'off'} for every project. Chats that start from now on ${on ? 'follow it' : 'no longer get it'}.`);
      break;
    }
    if (id) {
      if (!STARTER_RULES.some((r) => r.id === id)) { console.log(`No starter rule ${id}.`); process.exitCode = 1; break; }
      if (!rest.includes('--yes')) { console.log(`Add --yes to switch ${id} ${flag('off') ? 'off' : 'on'} on this computer.`); break; }
      const f = `${userDir()}/config.json`;
      const cfg = userConfig();
      const off = new Set(cfg.startersOff || []);
      if (flag('off')) off.add(id); else off.delete(id);
      fs.writeFileSync(f, JSON.stringify({ ...cfg, startersOff: [...off] }, null, 2), { mode: 0o600 });
      console.log(`Starter rule ${id} is now ${flag('off') ? 'off' : 'on'} for every war room on this computer.`);
      break;
    }
    console.log('Starter rules (built in):');
    for (const r of starterRules({ includeOff: true })) console.log(`  ${r.id}${r.off ? ' (off)' : ''} [${r.kind}] ${r.text}`);
    const general = brainRules({ all: true }).filter((r) => r.status !== 'replaced');
    console.log(`\nYour rules for all projects: ${general.length}`);
    for (const r of general) console.log(`  ${r.id}${r.status === 'off' ? ' (off)' : ''} [${r.kind}] ${r.text}`);
    const mine = store.exists() ? rulesInForce(store).filter((m) => m.from !== 'all projects') : [];
    console.log(`\nYour confirmed rules here: ${mine.length}`);
    for (const m of mine) console.log(`  ${m.id} [${m.kind}] ${m.text}`);
    console.log('\nAdd your own rule: tell the commander "new rule: …" in chat, then tap Approve on the page. Or write 規矩：… in Telegram or on the phone page.');
    console.log('Switch a starter rule, or one for all projects, off: war-room rules --off s3 --yes · back on: --on s3 --yes');
    break;
  }
  case 'confirm-rules': {
    // The founder signs rules that came from elsewhere (an import, an older war room) so they take effect here.
    const pending = store.read('memory').filter((m) => ['rule', 'never'].includes(m.kind) && ['active', 'proposed'].includes(m.status) && !ruleInForce(m));
    if (!pending.length) { console.log('All rules are confirmed.'); break; }
    const retires = (m, list) => m.replaces && [...list, ...(m.scope === 'all' ? brainRules() : [])].find((x) => x.id === m.replaces && x.status === 'active');
    for (const m of pending) { const old = retires(m, store.read('memory')); console.log(`  ${m.id} [${m.kind}]${m.scope === 'all' ? ' (all projects)' : ''} ${m.text}${old ? `\n     takes the place of ${old.id}: ${old.text}` : ''}`); }
    if (!rest.includes('--yes')) { console.log(`\n${pending.length} rule(s) are not in force. Read them, then run: war-room confirm-rules --yes`); break; }
    store.update('memory', (memory) => {
      for (const m of memory) if (pending.some((p) => p.id === m.id)) {
        const general = m.scope === 'all' && addBrainRule(m.text, m.kind, { replaces: m.replaces });
        if (general) Object.assign(m, { status: 'moved', movedTo: general.id });
        else Object.assign(m, { status: 'active', confirmedBy: 'founder (cli)', sig: sign(`rule|${m.id}|${m.kind}|${m.text}`) });
        const old = m.replaces && memory.find((x) => x.id === m.replaces && x.status === 'active');
        if (old) Object.assign(old, { status: 'replaced', replacedBy: general?.id || m.id });
      }
    });
    store.log({ agent: 'founder (cli)', event: 'rules_confirmed', count: pending.length });
    console.log(`${pending.length} rule(s) confirmed and now shown to every chat.`);
    break;
  }
  case 'approve': {
    // Founder approves or denies from any terminal (also over SSH from a phone).
    try {
      const ap = resolveApproval(store, { id: flag('id'), yes: rest.includes('--yes'), by: 'founder (cli)' });
      console.log(`${ap.id} ${ap.status}: ${ap.action}`);
      const resumed = resumeAfterApproval(store, ap);
      if (resumed) console.log(`Worker "${resumed.name}" restarted to carry on (${resumed.id}).`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'allow': {
    // Standing yeses: war-room allow [KIND [--per-day N] --yes | KIND --off]. Founder only (the guard asks a chat first).
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    try {
      const kind = rest[0];
      if (!kind) {
        const live = standingList(store);
        console.log(live.length ? live.map((s) => `${s.kind}: on, ${s.usedToday}/${s.perDay} used today. ${s.meaning}`).join('\n') : 'No standing yeses. Every risky action asks you.');
        console.log(`\nKinds you can allow: ${Object.entries(STANDING_KINDS).map(([k, v]) => `${k} (${v.title})`).join(', ')}.\nOn: war-room allow KIND [--per-day N] --yes · Off: war-room allow KIND --off`);
      } else if (rest.includes('--off')) {
        console.log(revokeStanding(store, { kind }) ? `${kind} is off. Those actions ask you again.` : `${kind} was not on.`);
      } else if (rest.includes('--yes')) {
        const s = grantStanding(store, { kind, perDay: Number(flag('per-day')) || undefined });
        console.log(`${s.id} on: ${s.action}. ${STANDING_KINDS[kind].meaning} Each use is logged and sent to your notifier. Off: war-room allow ${kind} --off`);
      } else {
        console.log(`${STANDING_KINDS[kind]?.meaning || `No standing yes called "${kind}".`}\nAdd --yes to switch it on.`);
      }
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'tick': {
    // The founder ticks today's goal number N (as shown on the page) from the terminal: war-room tick --item 2 [--undo]
    if (!store.exists()) { console.log('No war room here.'); break; }
    const goals = store.read('goals').filter((g) => g.status !== 'dropped');
    const goalId = flag('goal') || (goals.find((g) => g.status === 'active') || goals[0])?.id;
    try {
      const it = tickToday(store, { goalId, index: Number(flag('item')) - 1, done: !rest.includes('--undo') });
      console.log(`${it.done ? '[x]' : '[ ]'} ${it.text}`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'read': {
    // The founder marks a shelf note read from the terminal: war-room read --note b2 [--undo]
    if (!store.exists()) { console.log('No war room here.'); break; }
    try {
      const b = markRead(store, { id: flag('note'), read: !rest.includes('--undo') });
      console.log(`${b.readAt ? '[read]' : '[not read]'} ${b.title}`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'answer': {
    // The founder answers a queued question from the terminal (or a phone bridge calls this): instant, no polling.
    // Without --question it is a message of theirs, to the commander or --to a member (the page kept as a file gives this).
    try {
      if (!flag('question')) {
        const words = clean(flag('text'));
        founderSays(store, `Founder: ${words}`, { to: flag('to'), words });
        console.log('收到，交咗。');
        break;
      }
      const said = answerQuestion(store, flag('question'), flag('text'));
      console.log(`${flag('question')}: ${flag('text')}\n${said}`);
      notify(store, `Founder answered ${flag('question')} — whoever asked can continue.`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'watch':
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    await startWatch();
    break;
  case 'keep': {
    // Keep THIS war room (and no other) running when no chat is open: war-room keep [--yes|--no]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const dir = path.dirname(path.resolve(store.root));
    const setKeep = (v) => fs.writeFileSync(`${store.root}/config.json`, JSON.stringify({ ...store.config(), keepRunning: v }, null, 2));
    if (rest.includes('--yes')) {
      setKeep(true);
      // The first war room on this computer sets up the login item; later ones only join its list.
      const item = loginItem();
      const ready = item && fs.existsSync(item.file) && engineRunning() && fs.readFileSync(item.file, 'utf8').includes(path.basename(path.resolve(process.argv[1])));
      const { spawnSync } = await import('node:child_process');
      const r = spawnSync(process.execPath, [path.resolve(process.argv[1]), 'engine', ready ? 'add' : 'install', '--project', dir, ...(rest.includes('--no-load') ? ['--no-load'] : [])], { stdio: 'inherit' });
      process.exitCode = r.status || 0;
      if (!process.exitCode) console.log('This war room is kept running. Only this one was added.');
    } else if (rest.includes('--no')) {
      setKeep(false);
      unregister(dir);
      console.log('This war room runs only while you have it open. Other war rooms are unchanged.');
    } else console.log(`Keep running: ${keepState(store)}`);
    break;
  }
  case 'app': {
    // A double-click Mac app for this war room: war-room app [--name "..."]. The app itself runs it with --launch.
    if (process.platform !== 'darwin') { console.log('The app is for Mac only. On this computer, start the page with: war-room up'); break; }
    const dir = flag('project', process.env.WAR_ROOM_DIR || path.dirname(store.root));
    const quiet = rest.includes('--no-open');
    try {
      if (rest.includes('--launch')) {
        const url = await launchApp(dir, { cli: path.resolve(process.argv[1]) });
        console.log(url);
        if (!quiet) execFile('open', [url], () => {});
        break;
      }
      const made = createApp(dir, { name: flag('name'), out: flag('out') });
      console.log(`App made: ${made.app}
Double-click it to start this war room and open its page. Drag it to the Dock to keep it there.
While the war room runs, its commander may start by itself (once each morning plus up to 6 times a day), which uses your plan. It runs until you restart this computer or ask a chat to stop it.
If macOS asks to let it use your project folder, choose Allow.`);
    } catch (e) {
      console.error(e.message);
      if (rest.includes('--launch') && !quiet) alertBox(e.message);
      process.exitCode = 1;
    }
    break;
  }
  case 'hub': {
    // The phone page: every war room on this computer, on one page. The engine runs it when `phone --on` was done.
    // Telegram runs beside the page and does nothing until the founder has set it up.
    const tg = await import('../server/telegram.mjs');
    const { overview, decide, answer, goal, stopChat: stop, sayTo: say, thread: news, advise, addRule, describe, remembered, changeMemory, reminders, dropReminder, failing } = await import('../server/hub.mjs');
    const { startRounds } = await import('../server/rounds.mjs');
    tg.telegramBot({ overview, decide, answer, goal, stop, say, news, advise, addRule, describe, remembered, changeMemory, reminders, dropReminder, failing, main: () => registered().map((p) => p.dir) }).run();
    try { await startHub({ port: Number(flag('port', HUB_PORT)) }); } catch (e) { console.error(e.code === 'EADDRINUSE' ? `Port ${HUB_PORT} is busy: the phone page is probably already running.` : e.message); process.exit(1); }
    startRounds();
    console.log(`${now()} phone page on port ${flag('port', HUB_PORT)}`);
    break;
  }
  case 'telegram': {
    // War Room on Telegram, from anywhere: war-room telegram [--on | --off]. Only the founder, in a real terminal.
    const tg = await import('../server/telegram.mjs');
    if (rest.includes('--off')) { fs.rmSync(tg.telegramFile(), { force: true }); console.log('Telegram turned off.'); break; }
    if (rest.includes('--night')) {
      const { setNight } = await import('../server/night.mjs');
      try { const n = setNight(rest[rest.indexOf('--night') + 1]); console.log(n.from === n.to ? 'No quiet night.' : `Night is ${n.from}:00 to ${n.to}:00: chats keep working, no sound, one message in the morning.`); } catch (e) { console.error(e.message); process.exitCode = 1; }
      break;
    }
    if (rest.includes('--brief')) {
      const cfg = tg.telegramConfig();
      const v = rest[rest.indexOf('--brief') + 1];
      if (!cfg) { console.error('Turn Telegram on first: war-room telegram --on'); process.exitCode = 1; break; }
      const hour = v === 'off' ? false : Number(v);
      if (hour !== false && !(Number.isInteger(hour) && hour >= 0 && hour <= 19)) { console.error('Give an hour from 0 to 19, or off. Example: war-room telegram --brief 8'); process.exitCode = 1; break; }
      fs.writeFileSync(tg.telegramFile(), JSON.stringify({ ...JSON.parse(fs.readFileSync(tg.telegramFile(), 'utf8')), briefHour: hour }), { mode: 0o600 });
      console.log(hour === false ? 'Morning brief off.' : `Morning brief at ${hour}:00 (after your Mac wakes, once a day).`);
      break;
    }
    if (!rest.includes('--on')) { console.log(`Telegram: ${tg.telegramConfig() ? 'on' : 'off → war-room telegram --on'}`); break; }
    if (!process.stdin.isTTY) { console.error('Run this yourself in your Terminal.'); process.exitCode = 1; break; }
    const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout });
    console.log('1. In Telegram, open @BotFather, send /newbot, and follow it.\n2. It gives you a token. Paste it here (never into a chat).');
    const token = (await rl.question('Token: ')).trim();
    try {
      const me = await tg.api(token, 'getMe');
      console.log(`3. Now open @${me.username} in Telegram and send it any message. Waiting…`);
      let found = null;
      for (let i = 0; i < 12 && !found; i += 1) found = (await tg.api(token, 'getUpdates', { timeout: 15 })).map((u) => u.message).find((m) => m?.chat?.type === 'private');
      if (!found) throw new Error('No message arrived. Run this again.');
      const yes = (await rl.question(`Message from "${[found.from.first_name, found.from.last_name].filter(Boolean).join(' ')}"${found.from.username ? ` (@${found.from.username})` : ''}. Is that you? (y/n) `)).trim().toLowerCase();
      if (yes !== 'y') throw new Error('Not saved.');
      fs.writeFileSync(tg.telegramFile(), JSON.stringify({ token, chatId: found.chat.id }), { mode: 0o600 });
      const file = path.join(userDir(), 'config.json');
      fs.writeFileSync(file, JSON.stringify({ ...userConfig(), phoneHub: true }, null, 2), { mode: 0o600 });
      // Requests wait to be answered (here or on the page) instead of an Allow box in a chat nobody is watching.
      for (const p of registered()) {
        const f = path.join(p.dir, '.warroom', 'config.json');
        try { const c = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...c, remoteApprovals: true, approveIn: 'page' }, null, 2)); } catch {}
      }
      console.log(`Telegram is on. It starts within a minute${engineRunning() ? '' : ' once the engine runs: war-room engine install'}. Your Mac must be on and awake.`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    rl.close();
    break;
  }
  case 'secretary': {
    // Which account answers in Talk and Telegram: war-room secretary [--key | --off]. Only the founder, in a terminal.
    const sec = await import('../server/secretary.mjs');
    if (rest.includes('--off')) { fs.rmSync(sec.keyFile(), { force: true }); console.log('API key removed. The secretary uses your plan again.'); break; }
    if (!rest.includes('--key')) { console.log(`Secretary: ${sec.apiKey() ? 'uses your API key' : 'uses your plan → war-room secretary --key to use an API key'}`); break; }
    if (!process.stdin.isTTY) { console.error('Run this yourself in your Terminal.'); process.exitCode = 1; break; }
    const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const asked = rl.question('API key (from console.anthropic.com; it will not show as you paste): ');
    rl._writeToOutput = () => {}; // the key is not echoed to the screen
    const key = (await asked).trim();
    rl.close();
    console.log('');
    try {
      await sec.runApi('Say hi.', key);
      fs.mkdirSync(userDir(), { recursive: true });
      fs.rmSync(sec.keyFile(), { force: true });
      fs.writeFileSync(sec.keyFile(), key, { mode: 0o600 });
      console.log('Saved. The secretary now uses this key. Turn auto-reload off in the Console so used-up credit cannot charge your card.');
    } catch (e) { console.error(`Not saved: ${e.message}`); process.exitCode = 1; }
    break;
  }
  case 'phone': {
    // War Room on your phone: war-room phone [--on | --off | --push [topic] | --new-link]
    const cfgFile = path.join(userDir(), 'config.json');
    const cfg = userConfig();
    const save = (o) => fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, ...o }, null, 2), { mode: 0o600 });
    if (rest.includes('--new-link')) { phoneToken({ fresh: true }); console.log('New link made. Every phone with the old link is cut off.'); }
    if (rest.includes('--on')) {
      save({ phoneHub: true });
      // Requests go to the page (so the phone sees them), not to an Allow box in a chat nobody is watching.
      for (const p of registered()) {
        const f = path.join(p.dir, '.warroom', 'config.json');
        try { const c = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...c, remoteApprovals: true, approveIn: 'page' }, null, 2)); console.log(`  ${c.project || p.dir}: requests now wait on the phone page`); } catch {}
      }
      console.log('Phone page turned on. The engine runs it (it starts within a minute: war-room engine status).');
    }
    if (rest.includes('--off')) {
      save({ phoneHub: false });
      for (const p of registered()) {
        const f = path.join(p.dir, '.warroom', 'config.json');
        try { const c = JSON.parse(fs.readFileSync(f, 'utf8')); delete c.approveIn; fs.writeFileSync(f, JSON.stringify(c, null, 2)); } catch {}
      }
      console.log('Phone page turned off. Requests ask in the chat again.');
    }
    if (rest.includes('--push')) {
      const given = rest[rest.indexOf('--push') + 1];
      const topic = given && !given.startsWith('--') ? given : `war-room-${crypto.randomBytes(12).toString('base64url').replace(/[^\w]/g, 'x')}`;
      if (!/^[\w-]{8,64}$/.test(topic)) { console.error('The topic must be 8 to 64 letters, digits, - or _.'); process.exitCode = 1; break; }
      save({ push: { ntfy: topic } });
      console.log(`Push is on. In the free "ntfy" app on your iPhone, subscribe to the topic:\n  ${topic}\nIt gets one line when something waits for you: the project's name and the kind of thing (e.g. "Forge: deploy"), never a command. ntfy.sh passes it on, so anyone who learns the topic can read those lines: keep it private.`);
    }
    const now2 = userConfig();
    console.log(`Phone page: ${now2.phoneHub ? 'on' : 'off → war-room phone --on'}${now2.phoneHub && !engineRunning() ? ' (the engine is not running: war-room engine install)' : ''}`);
    console.log(`Push to your phone: ${now2.push?.ntfy ? `on (topic ${now2.push.ntfy})` : 'off → war-room phone --push'}`);
    if (now2.phoneHub) {
      for (const l of phoneLinks()) console.log(`  ${l.kind}: ${l.url}`);
      if (!phoneLinks().some((l) => l.kind.startsWith('anywhere'))) console.log('  Away from home: install Tailscale (free) on this Mac and your iPhone, sign in on both, and a second "anywhere" link appears here.');
      console.log('  Open one on your phone, then Share → Add to Home Screen. Keep the link private: it can approve things.');
    }
    break;
  }
  case 'engine': {
    // The always-on engine. install/uninstall need the founder (the guard asks); run is what macOS starts at login.
    const sub = rest[0] || 'status';
    const dirs = () => { const d = rest.filter((x, i) => i > 0 && rest[i - 1] === '--project'); return d.length ? d : [process.env.WAR_ROOM_DIR || process.cwd()]; };
    const engineLog = path.join(userDir(), 'engine.log');
    try {
      if (sub === 'add') { for (const d of dirs()) { const e = register(d); console.log(`Added ${e.dir} (page port ${e.port}).`); } break; }
      if (sub === 'remove') { for (const d of dirs()) console.log(unregister(d) ? `Removed ${path.resolve(d)}.` : `${path.resolve(d)} was not in the list.`); break; }
      if (sub === 'install') {
        for (const d of dirs()) { const e = register(d); console.log(`War room: ${e.dir} (page port ${e.port})`); }
        // The login item runs the launcher, which follows plugin updates by itself.
        fs.writeFileSync(launcherPath(), launcherText(path.resolve(process.argv[1])), { mode: 0o600 });
        const cli = launcherPath();
        console.log(`It follows War Room updates by itself (launcher: ${cli}).`);
        if (process.platform === 'win32') {
          const file = loginItem().file;
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, vbsText({ node: process.execPath, cli }));
          console.log(`\nStartup script written: ${file}`);
          if (rest.includes('--no-load')) break;
          if (engineRunning()) { console.log('Engine is already running. It starts by itself every time you log in. Log: ' + engineLog); break; }
          const { spawn } = await import('node:child_process');
          spawn(process.execPath, [cli, 'engine', 'run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
          console.log('Engine is on: it starts now and every time you log in. Log: ' + engineLog);
          break;
        }
        if (process.platform !== 'darwin') { console.log('\nStarting at login is built in for macOS and Windows. On this computer, keep this running instead (e.g. in tmux or a service): war-room engine run'); break; }
        const file = plistPath();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, plistText({ node: process.execPath, cli, pathEnv: enginePath(), log: engineLog }));
        console.log(`\nLogin item written: ${file}`);
        if (rest.includes('--no-load')) break;
        const { spawnSync } = await import('node:child_process');
        const uid = process.getuid();
        spawnSync('launchctl', ['bootout', `gui/${uid}/${LABEL}`], { stdio: 'ignore' });
        const r = spawnSync('launchctl', ['bootstrap', `gui/${uid}`, file], { encoding: 'utf8' });
        console.log(r.status === 0 ? 'Engine is on: it starts now and every time you log in. Log: ' + engineLog : `Could not start it: ${(r.stderr || '').trim()}`);
        break;
      }
      if (sub === 'uninstall') {
        if (process.platform === 'darwin') {
          const { spawnSync } = await import('node:child_process');
          if (!rest.includes('--no-load')) spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${LABEL}`], { stdio: 'ignore' });
          fs.rmSync(plistPath(), { force: true });
        }
        fs.rmSync(launcherPath(), { force: true });
        if (process.platform === 'win32') {
          fs.rmSync(loginItem().file, { force: true });
          const pid = engineRunning();
          if (pid > 0 && !rest.includes('--no-load')) try { process.kill(pid); } catch {}
        }
        console.log('Engine is off. War rooms run only while a page or chat is open. (Your war rooms and their data are untouched.)');
        break;
      }
      if (sub === 'run') {
        // Supervisor: keep `war-room up` running for every registered war room. Each one's watcher does the work.
        const { spawn } = await import('node:child_process');
        const other = engineRunning();
        if (other && other !== process.pid) { console.log(`${now()} the engine is already running (process ${other}).`); break; }
        fs.writeFileSync(enginePidFile(), String(process.pid));
        // Windows has no login-item log: write it ourselves. (macOS sends this process's output to the log already.)
        const logFd = process.platform === 'win32' ? fs.openSync(engineLog, 'a') : null;
        if (logFd !== null) { const w = (...a) => fs.writeSync(logFd, `${a.join(' ')}\n`); console.log = w; console.error = w; }
        const kids = new Map();
        const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
        const me = path.resolve(process.argv[1]);
        let warned = false;
        const stopKids = () => { for (const k of kids.values()) try { k.kill(); } catch {} };
        const check = () => {
          // A newer War Room is installed: under the launcher, stop and let the login item start the new one.
          const latest = installedCli();
          if (latest && latest !== me) {
            if (process.env.WAR_ROOM_LAUNCHER === '1') {
              console.log(`${now()} War Room was updated (${latest}); the engine restarts on the new version.`);
              stopKids();
              try { if (Number(fs.readFileSync(enginePidFile(), 'utf8')) === process.pid) fs.rmSync(enginePidFile()); } catch {}
              process.exit(0);
            }
            if (!warned) { warned = true; console.log(`${now()} War Room ${latest} is installed but this engine runs ${me}. Run "war-room engine install" once; after that the engine follows updates by itself.`); }
          }
          // The phone page (one for every war room), when the founder turned it on with `war-room phone --on`.
          if (userConfig().phoneHub === true) {
            const hub = kids.get('__hub');
            if (!hub || hub.exitCode !== null) {
              const child = spawn(process.execPath, [path.resolve(process.argv[1]), 'hub'], { env: process.env, stdio: ['ignore', logFd ?? 'inherit', logFd ?? 'inherit'] });
              kids.set('__hub', child);
              console.log(`${now()} started the phone page (port ${HUB_PORT}).`);
            }
          } else if (kids.get('__hub')?.exitCode === null) { try { kids.get('__hub').kill(); } catch {} }
          for (const p of registered()) {
            if (!fs.existsSync(path.join(p.dir, '.warroom', 'config.json'))) continue;
            let up = null;
            try { up = JSON.parse(fs.readFileSync(path.join(p.dir, '.warroom', 'up.json'), 'utf8')); } catch {}
            // A page left on an older War Room (started before an update, by this engine or by a chat): replace it.
            if (up && alive(up.pid) && (!latest || latest === me)) {
              const copy = pageCopy(up.pid);
              if (copy && copy !== me) { try { process.kill(up.pid, 'SIGTERM'); console.log(`${now()} the page in ${p.dir} ran an older War Room (${copy}); restarting it on this one.`); } catch {} continue; }
            }
            if (up && alive(up.pid)) continue;
            const k = kids.get(p.dir);
            if (k && k.exitCode === null) continue;
            const child = spawn(process.execPath, [path.resolve(process.argv[1]), 'up', '--no-open', '--port', String(p.port)], { cwd: p.dir, env: { ...process.env, WAR_ROOM_DIR: p.dir }, stdio: ['ignore', logFd ?? 'inherit', logFd ?? 'inherit'], windowsHide: true });
            kids.set(p.dir, child);
            console.log(`${now()} started the war room in ${p.dir} (page http://127.0.0.1:${p.port}/)`);
          }
        };
        check();
        setInterval(check, 60e3);
        const bye = () => { stopKids(); try { if (Number(fs.readFileSync(enginePidFile(), 'utf8')) === process.pid) fs.rmSync(enginePidFile()); } catch {} process.exit(0); };
        process.on('SIGINT', bye); process.on('SIGTERM', bye);
        console.log(`${now()} engine running for ${registered().length} war room(s).`);
        break;
      }
      // status
      const item = loginItem();
      const on = !!item && fs.existsSync(item.file);
      console.log(`Engine: ${on ? `on (starts at login${engineRunning() ? ', running now' : ', not running now'})` : 'off → turn it on with: war-room engine install'}`);
      // A plugin update can move the plugin folder; the login item must point at the copy that exists now.
      const follows = on && fs.readFileSync(item.file, 'utf8').includes(launcherPath());
      if (follows) console.log(`  It follows War Room updates by itself${installedCli() ? ` (installed now: ${installedCli()})` : ''}.`);
      if (on && !follows && process.platform === 'win32') {
        const [, node, cli] = fs.readFileSync(item.file, 'utf8').match(/Run """(.*?)"" ""(.*?)"" engine run/) || [];
        if (node && !fs.existsSync(node.replace(/""/g, '"'))) console.log(`  The node it runs (${node}) is gone. Run war-room engine install again.`);
        if (cli && cli.replace(/""/g, '"') !== path.resolve(process.argv[1])) console.log(`  It runs ${cli}, not this copy. Run war-room engine install again to point it here.`);
      }
      if (on && !follows && process.platform === 'darwin') {
        const cli = /<string>engine<\/string>/.test(fs.readFileSync(plistPath(), 'utf8')) && fs.readFileSync(plistPath(), 'utf8').match(/<array><string>[^<]*<\/string><string>([^<]*)<\/string>/)?.[1];
        const node = fs.readFileSync(plistPath(), 'utf8').match(/<array><string>([^<]*)<\/string>/)?.[1];
        if (node && !fs.existsSync(node)) console.log(`  The node it runs (${node}) is gone. Run war-room engine install again.`);
        if (cli && cli !== path.resolve(process.argv[1])) console.log(`  It runs ${cli}, not this copy (${path.resolve(process.argv[1])}).${fs.existsSync(cli) ? '' : ' That file is gone.'} Run war-room engine install again to point it here.`);
      }
      const list = registered();
      if (!list.length) console.log('No war rooms in its list yet.');
      for (const p of list) {
        let up = null;
        try { up = JSON.parse(fs.readFileSync(path.join(p.dir, '.warroom', 'up.json'), 'utf8')); process.kill(up.pid, 0); } catch { up = null; }
        console.log(`  ${up ? '●' : '○'} ${p.dir}  http://127.0.0.1:${p.port}/${up ? '' : '  (not running)'}`);
      }
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'addon': {
    // The founder's add-ons: list them, approve one (--approve), switch one off (--off), or start the approved ones.
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const name = flag('name') || flag('id');
    try {
      if (name && (rest.includes('--approve') || rest.includes('--off'))) {
        const a = approveAddon(store, { name, approve: rest.includes('--approve') });
        console.log(`${a.name}: ${a.off ? 'switched off' : 'approved'}.`);
        break;
      }
      if (rest.includes('--start')) { const s = await startAddons(store); console.log(s.length ? s.map((a) => `Started ${a.name} (log ${a.log})`).join('\n') : 'Nothing to start (not approved, no start command, or already running).'); break; }
      const list = addonList(store, { fresh: true });
      if (!list.length) { console.log('No add-ons yet. The commander registers one with add_feature.'); break; }
      for (const a of list) {
        console.log(`\n${a.name} · ${a.title} · ${a.active ? 'approved' : a.off ? 'off' : 'NOT approved'}${a.purpose ? `\n  ${a.purpose}` : ''}`);
        for (const k of ['url', 'start', 'waiting']) if (a[k]) console.log(`  ${k}: ${a[k]}`);
        if (a.waitingNow) console.log(a.waitingNow.error ? `  waiting check failed: ${a.waitingNow.error}` : `  ${a.waitingNow.items.length} waiting${a.waitingNow.items.slice(0, 5).map((l) => `\n    · ${l}`).join('')}`);
      }
      if (list.some((a) => !a.active && !a.off)) console.log('\nRead the commands above, then approve one with: war-room addon --name NAME --approve');
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'commander': {
    // Which chat is the commander's brain: war-room commander [--agent claude|codex|gemini|cursor] [--model name]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const { commanderBrain, recipes } = await import('../server/agents.mjs');
    if (flag('chat') || rest.includes('--no-chat')) {
      // Make one of the founder's own chats the commander: war-room commander --chat ID (or a piece of its title)
      try {
        const c = rest.includes('--no-chat') ? null : findChat(store, flag('chat'));
        if (!c && !rest.includes('--no-chat')) throw new Error(`No chat "${flag('chat')}" seen yet. Send it one message, then try again (war-room chats lists them).`);
        setCommanderChat(store, c?.id, 'founder (cli)');
        console.log(c ? `The commander is now your chat "${c.title || c.id}". The war room no longer starts a background commander while that chat is around; what you type on the page reaches it at its next turn.` : 'No commander chat: the war room may start a background commander again.');
      } catch (e) { console.error(e.message); process.exitCode = 1; }
      break;
    }
    const a = flag('agent'), m = flag('model');
    if (a || m) {
      if (a && !(recipes()[a] || {}).work) { console.error(`"${a}" cannot run background work. Pick one of: ${Object.entries(recipes()).filter(([, v]) => v.work).map(([k]) => k).join(', ')}.`); process.exitCode = 1; break; }
      fs.writeFileSync(`${store.root}/config.json`, JSON.stringify({ ...store.config(), ...(a ? { commanderAgent: a } : {}), ...(m ? { commanderModel: m } : {}) }, null, 2));
    }
    const b = commanderBrain(store);
    console.log(b.error || `The commander "${store.config().commander}" thinks with ${b.agent}${b.model ? ` (${b.model})` : ''}.`);
    break;
  }
  case 'morning': {
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    try {
      const m = morningRun(store, { force: true });
      console.log(m?.run ? `Commander started (${m.run.id}). It is looking at: ${m.need.join(', ') || 'a general check'}. Log: ${m.run.log}` : m?.skipped || 'Nothing started.');
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'skills': {
    // Installed skills, suggestions, and the founder's approve / decline: war-room skills [--find "query"] [--id k1 --approve|--no]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    try {
      const id = flag('id');
      if (id) { const s = decideSkill(store, { id, approve: rest.includes('--approve') }); console.log(`${s.id} ${s.source}@${s.skill}: ${s.status}${s.status === 'installing' ? ' (for every agent; log in .warroom/runs/)' : ''}`); break; }
      if (flag('find')) { const out = JSON.parse((await callTool(store, 'find_skills', { agent: 'founder', query: flag('find'), online: true })).text); console.log(JSON.stringify(out, null, 2)); break; }
      const list = installedSkills(path.dirname(store.root), { fresh: true });
      console.log(`${list.length} skills installed and used by the war room:`);
      for (const s of list) console.log(`  ${s.name.padEnd(32)} ${s.source}`);
      const sug = store.read('skills');
      if (sug.length) console.log('\nSuggestions:');
      for (const s of sug) console.log(`  ${s.id} ${s.status.padEnd(10)} ${s.source}@${s.skill} · ${s.installs} installs${s.stars ? ` · ${s.stars} stars` : ''}${s.known ? ' · known publisher' : ''} · for: ${s.need}`);
      if (sug.some((s) => s.status === 'suggested')) console.log('\nInstall one for every agent: war-room skills --id k1 --approve   (or --no)');
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'daily': {
    // Make today's list and send the daily summary now (the watcher does this by itself once a day).
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const text = dailyCheck(store, { force: true });
    notify(store, text);
    console.log(text);
    break;
  }
  case 'brain': {
    // What the brain holds across projects, and where to edit it.
    const { brainDir, knownProjects, models, sharedMemory, profile } = await import('../server/brain.mjs');
    console.log(`Brain folder: ${brainDir()}`);
    console.log(`About you: ${profile() ? 'profile.md is set' : 'write profile.md in that folder (who you are, priorities); every chat reads it'}`);
    console.log(`Projects (${knownProjects().length}): ${knownProjects().map((p) => p.name).join(', ') || 'none yet; one is added when a chat starts in it'}`);
    console.log(`Shared facts: ${sharedMemory().length}`);
    console.log(`Models: ${Object.entries(models()).map(([t, m]) => `${t}=${m}`).join(', ')} (change in models.json)`);
    break;
  }
  case 'hook-session-start': {
    // Silent when the chat belongs to no war room: no clear goal, no war room.
    const input = hookInput();
    const room = roomFor(input, store);
    if (!room.exists()) break;
    let chat = null;
    let known = true;
    try { known = !!room.read('chats')[String(input.session_id || '')]; chat = seeChat(room, input, 'start'); } catch {}
    const cfg = room.config();
    const me = chat?.id === cfg.commanderChat ? cfg.commander : chat ? address(chat) : process.env.WAR_ROOM_AGENT;
    let additionalContext = brief(room, me || 'unnamed chat (set WAR_ROOM_AGENT, or use the name the commander gave you)');
    if (chat) additionalContext += `\n\nThis chat's war-room id: ${chat.id}${chat.title ? ` ("${chat.title}")` : ''}; other chats reach you with post_message to "${address(chat)}". The founder's page lists you by yourself.${chat.id === cfg.commanderChat ? ' You are the commander: what the founder types on the page reaches you here.' : ' If this chat is the founder\'s commander, the founder runs /war-room in it once (or the chat calls name_chat with this id and commander: true).'}`;
    // It came along from the session before this one, and nothing the founder sees says so.
    if (!known && chat?.goal) additionalContext += `\n\nThe founder's 做到完 from before this session still holds here${chat.goal.text ? `: "${chat.goal.text.slice(0, 150)}"` : ''}. You are sent on until it is done. Say so in your first reply, in one line of Traditional Chinese, and that 「唔使做到完」 ends it.`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
    break;
  }
  case 'hook-wake': {
    // Beside a chat that has stopped: wait for the founder's yes or answer to what it asked (for the commander, also for
    // anything they write from the phone and for its team; for a team member's chat, for its next task), then wake it
    // (exit code 2).
    // Members the war room started itself are restarted by the approval instead.
    if (process.env.WAR_ROOM_AGENT) break;
    try {
      const input = hookInput();
      const room = roomFor(input, store);
      const id = String(input.session_id || '');
      const parent = process.ppid;
      // In a new war room this chat's record is being written at this very moment by the other Stop hook.
      let chat;
      for (let i = 0; i < 10 && !(chat = room.exists() && room.read('chats')[id]); i += 1) await new Promise((r) => { setTimeout(r, 500); });
      if (!chat) break;
      // Under StopFailure: the turn broke off, so its last words are the error, not a question.
      const broke = input.hook_event_name === 'StopFailure';
      const { asksSomething, oneOffParent, waitForYes } = await import('../server/wake.mjs');
      const { lastSaid } = await import('../server/carryon.mjs');
      const alive = () => process.ppid === parent;
      // A one-off run holds its answer back as long as this waits: only a yes it asked for is worth that.
      const text = await waitForYes(room, { ...chat, id }, oneOffParent() ? { alive } : { words: true, asked: !broke && asksSomething(lastSaid(input)), noteMs: 60e3, graceMs: 5000, alive });
      if (text) { process.stderr.write(text); process.exitCode = 2; }
    } catch {}
    break;
  }
  case 'hook-question': {
    // A chat opens a box with choices, and the founder is not at this Mac: nobody would see it, and it would stand still.
    // It is told to end its turn with the question instead, which reaches the phone. Silent in every other case.
    if (process.env.WAR_ROOM_AGENT) break;
    try {
      const input = JSON.parse(fs.readFileSync(0, 'utf8'));
      if (input.tool_name !== 'AskUserQuestion' || !roomFor(input, store).exists()) break;
      const { founderAway } = await import('../server/telegram.mjs');
      if (founderAway()) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'The founder is not at the Mac. Finish everything that does not need the answer. Then end your turn with the question, the options and your suggestion on a line that starts with 等你決定：' } }));
    } catch {}
    break;
  }
  case 'hook-chat': {
    // Every message, finished turn and closed chat: keep the page's list of real chats current, and hand each chat
    // what was sent to it through the war room. Never blocks the chat when something here fails.
    const event = rest[0];
    const input = hookInput();
    try {
      const room = roomFor(input, store);
      try { claimCommander(room, input, event); } catch {}
      if (!room.exists()) break;
      const ending = event === 'stop' ? await import('../server/carryon.mjs') : null;
      const said = ending ? ending.lastSaid(input) : '';
      const chat = seeChat(room, { ...input, said: ending ? ending.publicWords(said) : '' }, event);
      if (!chat || !['prompt', 'stop'].includes(event)) break;
      if (event === 'prompt') {
        const { goalFromMessages, goalFromPrompt } = await import('../server/carryon.mjs');
        const goal = goalFromPrompt(room, chat, input.prompt);
        // A goal brings what is known about it along itself.
        let note = null;
        try { note = memoryNote(room, chat, input.prompt, { hints: !goal }); } catch {}
        const msgs = undelivered(room, chat);
        const got = takeMessages(room, chat, msgs.map((m) => m.id));
        if (!got.length && !goal && !note) break;
        const additionalContext = [goal, got.length ? deliveryText(got) : null, goalFromMessages(room, chat, got), note].filter(Boolean).join('\n\n');
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }));
      } else {
        // Sent on: it is still at work, so nothing beside it takes it for idle.
        const row = ending.inARow(input, room.read('chats')[chat.id]);
        const sendOn = (reason) => { process.stdout.write(JSON.stringify({ decision: 'block', reason })); goesOn(room, chat.id, row + 1); };
        // The founder's own words keep a chat going after it meant to stop, also in the middle of a goal. Each message
        // is handed over once, so this ends by itself.
        const got = takeMessages(room, chat, undelivered(room, chat, { founderOnly: true }).map((m) => m.id));
        const { carryOn, goalFromMessages, goalOnStop, handedIn, workSince } = ending;
        if (got.length) { sendOn([deliveryText(got, { stopping: true }), goalFromMessages(room, chat, got)].filter(Boolean).join('\n\n')); break; }
        // So does the founder's 做到完, or a task it took and has not reported (each has its own limit).
        const { goal } = room.read('chats')[chat.id] || {};
        const reason = goal ? goalOnStop(room, chat, said, { ...workSince(input, goal), row }) : carryOn(room, chat, { row });
        if (reason) sendOn(reason); else if (!goal) handedIn(room, chat);
      }
    } catch {}
    break;
  }
  case 'chats': {
    // The founder's real chats, as the page shows them: war-room chats [--all]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const list = chatList(store, { days: rest.includes('--all') ? 3650 : 14 });
    if (!list.length) console.log('No chats in this project yet. Chats you open in the Claude app in this folder, or a linked one (war-room link FOLDER), show here.');
    for (const c of list) console.log(`${c.now.padEnd(8)} ${c.label}${c.commander ? ' (commander)' : ''}${c.group ? ` · ${c.group}` : ''}\n         ${c.folder}${c.branch ? ` · ${c.branch}` : ''} · last ${c.last} · id ${c.id}${c.needs ? `\n         needs you: ${c.needs}` : ''}`);
    break;
  }
  case 'undo': {
    // Copies kept before each delete: war-room undo [SNAPSHOT]. Lists them; with a name, puts that one back.
    const { snapshots, restoreSnapshot, plainSize: size } = await import('../server/deletes.mjs');
    if (!store.exists()) { console.error('No war room here.'); process.exitCode = 1; break; }
    const pick = rest.find((x) => !x.startsWith('--'));
    if (!pick) {
      const list = snapshots(store);
      if (!list.length) { console.log('No copies kept in the last 7 days.'); break; }
      for (const m of list) console.log(`${m.stamp}  ${m.files.length} item(s), ${size(m.files.reduce((n, f) => n + (f.bytes || 0), 0))}${m.sha ? ' + uncommitted changes' : ''}${m.skipped.length ? `, ${m.skipped.length} too big to copy` : ''}\n    before: ${m.command.slice(0, 160)}`);
      console.log('\nPut one back: war-room undo <the name on the left>. Nothing that exists again is overwritten.');
      break;
    }
    try {
      const r = restoreSnapshot(store, pick);
      for (const p of r.restored) console.log(`put back: ${p}`);
      for (const p of r.kept) console.log(`left alone (it exists again): ${p}`);
      if (r.git) console.log(r.git);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'widget': {
    // The phone widget's numbers: war-room widget [--check FILE | --sent FILE | --set SLUG | --task | --files]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    const w = await import('../server/widget.mjs');
    const at = (flag) => rest[rest.indexOf(flag) + 1];
    if (rest.includes('--set')) { try { w.setArtifact(store, at('--set')); console.log('The widget artifact is set. Its updates are asked for by the scheduled task: war-room widget --task'); } catch (e) { console.error(e.message); process.exitCode = 1; } break; }
    if (rest.includes('--files')) { console.log(w.bundled()); break; }
    if (rest.includes('--task')) { try { console.log(w.taskPrompt(store)); } catch (e) { console.error(e.message); process.exitCode = 1; } break; }
    if (rest.includes('--sent')) { try { w.markSent(store, JSON.parse(fs.readFileSync(at('--sent'), 'utf8'))); console.log('marked as sent'); } catch (e) { console.error(`cannot mark: ${e.message}`); process.exitCode = 1; } break; }
    const data = w.summary(store);
    if (rest.includes('--check')) { if (w.changed(store, data)) { fs.writeFileSync(at('--check'), JSON.stringify(data)); console.log('CHANGED'); } else console.log('UNCHANGED'); break; }
    console.log(JSON.stringify(data, null, 2));
    break;
  }
  case 'link': {
    // Let another folder's chats report here: war-room link ../website (run in the main war room's folder)
    if (!store.exists()) { console.log('No war room here. Run this in the folder of the war room the other folder should join.'); break; }
    if (!rest[0]) { console.log(`Linked folders:${(store.config().linked || []).map((d) => `\n  ${d}`).join('') || ' none'}\nAdd one: war-room link FOLDER`); break; }
    try { console.log(`Chats in ${linkFolder(store, rest[0])} now report to this war room (${store.config().project}).`); } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  case 'hook-guard': {
    process.exitCode = await runGuardSafely(fs.readFileSync(0, 'utf8'), { store, notify });
    break;
  }
  case 'access': {
    // What a team member's background chat may do: war-room access [NAME read|edit|run]
    if (!store.exists()) { console.log('No war room here. Start one with /war-room.'); break; }
    try { console.log(setAccess(store, rest[0], rest[1])); } catch (e) { console.error(e.message); process.exitCode = 1; }
    break;
  }
  default:
    console.log(`war-room <command>
  up [--phone] [--no-open]        start the page and the watcher (one command)
  app [--name "..."]              make a double-click Mac app for this war room
  keep [--yes|--no]               keep this war room (only) running when no chat is open (asks first)
  engine install [--project DIR]  keep your war rooms running in the background, from login (asks first)
  engine status | add | remove | uninstall   which war rooms the engine keeps running
  morning                         wake the commander now to work through what needs it
  doctor                          what is installed, connected and running
  status                          progress bars in the terminal
  spawn NAME [--agent claude|codex|gemini|cursor] [--model M]   start a worker chat
  runs                            worker chats and whether they still run
  debate "QUESTION" [--seats claude:opus,codex,gemini] [--rounds 2]   agents argue
  access [NAME read|edit|run]     what each team member's background chat may do
  connect codex|gemini|cursor [--yes]   join another agent to the war room
  rules [--off sN --yes | --on sN --yes]   starter rules and your rules
  allow [KIND [--per-day N] --yes | KIND --off]   standing yeses (e.g. email-replies): chats go ahead without asking
  approve --id A --yes|--no · answer --question ID --text "..." · confirm-rules [--yes]
  addon [--name N --approve|--off] [--start]   your add-ons: list, approve, switch off, start
  daily                           make today's list and send the daily summary now
  skills [--find "Q"] [--id kN --approve|--no]   installed skills, suggestions, approve an install
  tick --item N [--goal G] [--undo]   tick today's goal N yourself (one with no task behind it)
  read --note bN [--undo]             mark a shelf note read (moves your study bar)
  chats [--all]                   your real chats: title, folder, branch, working or not
  commander --chat ID|TITLE       make one of your chats the commander (--no-chat to undo)
  widget [--check F|--sent F|--set SLUG|--task|--files]   the phone widget: its numbers, and what keeps it up to date
  link FOLDER                     another folder's chats (website, bot…) report to this war room
  init · serve [--lan] · watch · dashboard · brief [--agent N] · call TOOL [JSON] · check-stale`);
}
