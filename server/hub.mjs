// The phone page: ONE page for every war room on this computer, so the founder approves and checks progress from a
// phone without opening any chat. It lists each registered war room's progress and what waits on the founder, and
// approves or declines a request exactly as the project's own page does. Every request needs the secret link token.
import { wakeCommander } from './agents.mjs';
import { SECRET } from './tools.mjs';
import { addToThread, collectReplies, linkMessage, pickProject, readThread } from './talk.mjs';
import { ask, secretaryReady } from './secretary.mjs';
import { handToBackground, tickTalk } from './talkwake.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { registered } from './engine.mjs';
import { explainApproval, shortWhat } from './explain.mjs';
import { Store, userDir } from './store.mjs';
import { chatList, groupAsks } from './chats.mjs';
import { plainSize } from './deletes.mjs';
import { pushFounder } from './push.mjs';
import { APPROVAL_WAIT_HOURS, callTool, expireApprovals, resolveApproval } from './tools.mjs';
import { resumeAfterApproval } from './agents.mjs';
import { summary } from './widget.mjs';
import { PAGE } from './hubpage.mjs';
import { knownProjects } from './brain.mjs';
import { projectView } from './projectview.mjs';

export const HUB_PORT = 4819;
const tokenFile = () => path.join(userDir(), 'phone-token');

// The secret in the phone link: made once and kept in the user folder (never a project), so the link on the phone's
// Home Screen keeps working. `fresh` replaces it, which cuts off every phone that had the old link.
export function phoneToken({ fresh = false } = {}) {
  if (!fresh) { try { const t = fs.readFileSync(tokenFile(), 'utf8').trim(); if (t.length >= 20) return t; } catch {} }
  const t = crypto.randomBytes(24).toString('base64url');
  fs.writeFileSync(tokenFile(), t, { mode: 0o600 });
  return t;
}

// The addresses the phone can use: the Wi-Fi one at home, and the Tailscale one (100.x) from anywhere.
export function phoneLinks(port = HUB_PORT, token = phoneToken()) {
  const out = [];
  for (const nets of Object.values(os.networkInterfaces())) for (const n of nets || []) {
    if (n.family !== 'IPv4' || n.internal) continue;
    const tailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(n.address);
    out.push({ kind: tailscale ? 'anywhere (Tailscale)' : 'same Wi-Fi', url: `http://${n.address}:${port}/?t=${token}` });
  }
  return out;
}

// Every war room the brain knows, plus those kept running by the engine.
const allProjects = () => [...new Map([...knownProjects(), ...registered()].map((p) => [p.dir, p])).values()];
const rooms = () => allProjects().filter((p) => fs.existsSync(path.join(p.dir, '.warroom', 'config.json')));
const storeOf = (dir) => new Store(path.join(dir, '.warroom'));
const MISSED_DAYS = 7;
// A path as the founder reads it on a phone: inside the project from its folder, elsewhere from ~.
const shortPath = (p, dir) => { const r = path.relative(dir, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p.replace(os.homedir(), '~'); };

// What the page shows: for each war room its progress, each request waiting for the founder (with the items of a
// delete), the chats that asked them something (grouped), and what expired unseen this week.
// A second copy of a project (another clone or folder with the same name) is the same project to the founder. The
// folder they added to War Room leads; each request remembers its own folder, so it is answered in the right place.
export function overview() {
  const mine = registered().map((p) => p.dir);
  const byName = new Map();
  for (const r of perFolder().sort((a, b) => mine.includes(b.dir) - mine.includes(a.dir))) byName.set(r.name, [...(byName.get(r.name) || []), r]);
  return [...byName.values()].map((same_) => {
    if (same_.length === 1) return same_[0];
    const base = same_.find((r) => r.project.goal) || same_[0];
    const all = (pick) => same_.flatMap(pick);
    const once = (list) => [...new Map(list.map((c) => [c.id, c])).values()];
    const working = once(all((r) => r.project.working));
    const tied = new Set(Object.values(base.project.groups).flat().flatMap((m) => m.chats || []).map((c) => c.id));
    return {
      ...base, dir: same_[0].dir, approvals: all((r) => r.approvals), missed: all((r) => r.missed),
      asks: all((r) => r.asks).sort((a, b) => b.lastMs - a.lastMs).slice(0, 8),
      project: { ...base.project, working, other: working.filter((c) => !tied.has(c.id)), activity: { working: working.length, today: Math.max(...same_.map((r) => r.project.activity.today)), total: Math.max(...same_.map((r) => r.project.activity.total)) } },
    };
  });
}

function perFolder() {
  return rooms().map((p) => {
    const store = storeOf(p.dir);
    try { expireApprovals(store); } catch {}
    const s = summary(store);
    const limit = (Number(store.config().approvalExpireHours) || APPROVAL_WAIT_HOURS) * 3600e3;
    const all = store.read('approvals');
    const approvals = all.filter((a) => a.status === 'pending').map((a) => {
      const e = explainApproval(a);
      return {
        dir: p.dir, id: a.id, who: a.agent, title: e.fromGuard ? shortWhat(String(a.action).split(': ')[0]) + (/^deleting data/.test(a.action) && !a.items?.length ? '（睇唔到刪乜，撳「睇指令」）' : '') : String(e.title).replace(/^New [^:]{0,20}rule for every chat: /, ''), askedBy: e.fromGuard ? 'guard' : 'chat', says: e.says, kind: a.type === 'rule' ? 'rule' : a.items?.length ? 'delete' : 'approve',
        risks: (e.risks || []).map((r) => ({ title: r.title, meaning: r.meaning })), command: a.command ? String(a.command).slice(0, 600) : undefined,
        items: a.items?.map((x) => ({ path: x.path, show: shortPath(x.path, p.dir), kind: x.kind, size: x.bytes != null ? `${x.atLeast ? 'at least ' : ''}${plainSize(x.bytes)}` : '' })),
        times: a.times || 1, askedMs: a.askedMs, expiresMs: a.type === 'rule' || !a.askedMs ? null : a.askedMs + limit,
      };
    });
    const cut = Date.now() - MISSED_DAYS * 86400e3;
    const missed = all.filter((a) => a.status === 'expired' && a.type !== 'rule' && Date.parse(a.expired || 0) >= cut && !a.note).map((a) => ({ id: a.id, who: a.agent, title: explainApproval(a).title }));
    let asks = [];
    let project = { goal: null, groups: { working: [], late: [], next: [], done: [] }, other: [], activity: { working: 0, today: 0, total: 0 }, working: [] };
    try {
      const chats = chatList(store, { days: 14 });
      asks = groupAsks(chats.filter((c) => c.now === 'needs')).slice(0, 8);
      project = projectView(store, { chats });
    } catch {}
    return { dir: p.dir, name: store.config().project || path.basename(p.dir), pct: s.pct, done: s.done, total: s.total, steps: s.steps, review: s.review, approvals, asks, missed, project };
  });
}

// The founder's decision, from the phone. Only a registered war room can be decided in. `items` is what they ticked
// on a delete (only those may go).
export function decide({ dir, id, yes, items }) {
  const p = rooms().find((x) => x.dir === dir);
  if (!p) throw new Error('That war room is not on this computer.');
  if (items !== undefined && !(Array.isArray(items) && items.length <= 200 && items.every((x) => typeof x === 'string' && x.length < 2000))) throw new Error('Bad list of items.');
  const store = storeOf(p.dir);
  const ap = resolveApproval(store, { id: String(id), yes: yes === true, by: 'founder (phone)', items });
  const what = ap.chosen ? `${ap.id} approved by the founder for these items only: ${ap.chosen.join(', ')}` : `${ap.id} ${ap.status} by the founder: ${ap.action}`;
  callTool(store, 'post_message', { agent: 'founder', to: ap.agent, kind: 'info', text: what });
  try { resumeAfterApproval(store, ap); } catch {}
  return ap;
}

export { pushFounder, groupAsks };

// The thread with War Room. The secretary answers at once. Work is left for that project's commander (started if it
// can be) in the founder's own words; its one-line reply comes back into the same thread (page and Telegram).
function handOver(room, words) {
  const store = storeOf(room.dir);
  const text = `Founder: ${words}\n(Close this with read_messages close=[its id] and a reply. The founder reads that reply: write it in Traditional Chinese.)`;
  const out = callTool(store, 'post_message', { agent: 'founder', to: 'commander', kind: 'info', text });
  if (out.error) return { note: out.error };
  const msgId = store.read('messages').filter((m) => m.from === 'founder' && m.text === text).pop()?.id;
  let note = '已留言俾大佬，但佢未能喺背景開工，要等你喺大佬 chat 睇。';
  try {
    const how = msgId ? handToBackground(store, msgId) : 'cannot';
    if (how === 'started' || how === 'running') note = '大佬開工緊，做完覆你。';
    else if (how === 'limit') note = '今日背景開工次數用晒，要等你喺大佬 chat 睇。';
  } catch {}
  return { note, msgId };
}

// Returns what to show straight away: nothing when the secretary is about to answer in the thread.
export function sayTo(room, words) {
  const history = readThread().filter((e) => e.kind !== 'ack').slice(-8);
  const [mine] = addToThread({ from: 'me', kind: 'say', project: room.name, text: words, dir: room.dir });
  const plain = () => {
    const { note, msgId } = handOver(room, words);
    linkMessage(mine.id, msgId);
    const ack = `收到，${room.name}：${note}`;
    addToThread({ from: 'it', kind: 'ack', project: room.name, text: ack });
    return ack;
  };
  if (!secretaryReady()) return plain();
  ask({ projects: overview(), history, words }).then((answer) => {
    let text = answer.reply;
    if (answer.forward) { const { note, msgId } = handOver(room, words); linkMessage(mine.id, msgId); text += `\n（${note}）`; }
    addToThread({ from: 'it', kind: 'reply', project: room.name, text: SECRET.test(text) ? '（回覆入面有似密碼嘅嘢，冇顯示）' : text });
  }).catch((e) => {
    console.error(e.message);
    const { note, msgId } = handOver(room, words);
    linkMessage(mine.id, msgId);
    addToThread({ from: 'it', kind: 'reply', project: room.name, text: `秘書答唔到。${note}` });
  });
  return '';
}

// The secretary's view of the day, for the morning brief. Nothing is posted or handed to a commander.
export async function advise() {
  if (!secretaryReady()) return '';
  const a = await ask({ projects: overview(), history: [], words: '寫今朝簡報：項目去到邊、今日最應該先做乜、有乜卡住。四句內，要具體，用條列。' });
  return SECRET.test(a.reply) ? '' : a.reply;
}

export function say(words) {
  const list = overview();
  if (!list.length) return '未有項目。';
  const picked = pickProject(list, words, readThread().filter((e) => e.kind === 'say').pop()?.project);
  return sayTo(picked.project, picked.words);
}

export function thread() {
  return collectReplies((dir, id) => storeOf(dir).read('messages').find((m) => m.id === id), (t) => (SECRET.test(t) ? '（回覆入面有似密碼嘅嘢，冇顯示）' : t))
    .slice(-60).map(({ id, at, from, kind, project, text }) => ({ id, at, from, kind, project, text }));
}

const same = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Pushes the overview to every open page the moment it changes (checked every 3 seconds, one check for all pages).
function liveStream() {
  const clients = new Set();
  let timer = null;
  let last = '';
  const tick = () => {
    let body;
    try { body = JSON.stringify({ at: new Date().toISOString(), rooms: overview(), talk: thread() }); } catch { return; }
    const key = body.replace(/^\{"at":"[^"]*",/, '{');
    if (key === last) { for (const r of clients) r.write(': ping\n\n'); return; }
    last = key;
    for (const r of clients) r.write(`data: ${body}\n\n`);
  };
  return {
    add(res) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      clients.add(res);
      last = '';
      tick();
      if (!timer) { timer = setInterval(tick, 3000); timer.unref?.(); }
      res.on('close', () => { clients.delete(res); if (!clients.size && timer) { clearInterval(timer); timer = null; } });
    },
    close() { if (timer) clearInterval(timer); timer = null; for (const r of clients) r.end(); clients.clear(); },
  };
}

export function startHub({ port = HUB_PORT, token = phoneToken(), host = '0.0.0.0' } = {}) {
  const live = liveStream();
  // Messages handed over from the phone keep moving: tried again, or given up on, every half minute.
  const talkTimer = setInterval(() => { for (const p of rooms()) try { tickTalk(storeOf(p.dir)); } catch {} }, 30000);
  talkTimer.unref?.();
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!same(url.searchParams.get('t') || req.headers['x-war-room-token'], token)) { res.writeHead(403); return res.end('Forbidden'); }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
      return res.end(PAGE);
    }
    if (req.method === 'GET' && url.pathname === '/api/events') return live.add(res);
    if (req.method === 'GET' && url.pathname === '/api/overview') { try { return json(res, 200, { at: new Date().toISOString(), rooms: overview(), talk: thread() }); } catch (e) { return json(res, 500, { error: e.message }); } }
    if (req.method === 'POST' && (url.pathname === '/api/decide' || url.pathname === '/api/say')) {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON only.' });
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Cross-site request refused.' });
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 65536) req.destroy(); });
      req.on('end', () => {
        let b;
        try { b = JSON.parse(body); } catch { return json(res, 400, { error: 'Bad request.' }); }
        try {
          if (url.pathname === '/api/say') {
            const words = String(b.text || '').trim().slice(0, 2000);
            if (!words) return json(res, 400, { error: '未打字。' });
            return json(res, 200, { ok: true, ack: say(words) });
          }
          const ap = decide(b); return json(res, 200, { ok: true, status: ap.status });
        } catch (e) { return json(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(404); res.end('Not found');
  });
  server.on('close', () => { clearInterval(talkTimer); live.close(); });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server)); });
}
