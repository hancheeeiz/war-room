// War Room on Telegram: reach the war rooms on this computer from anywhere. The computer asks Telegram for new
// messages (long polling), so nothing on it is opened to the internet. Only the founder's own chat is listened to.
// What goes to Telegram passes through their servers: short titles and file names, never commands, keys or passwords,
// and the approvals that matter most (money, secrets, the guard itself) cannot be answered here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { userDir } from './store.mjs';
import { shortAsk } from './explain.mjs';
import { pickProject } from './talk.mjs';

const POLL_SECONDS = 25;
const MAX_ITEMS = 8;
export const telegramFile = () => path.join(userDir(), 'telegram.json');
const stateFile = () => path.join(userDir(), 'telegram-state.json');
const read = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v), { mode: 0o600 });

export const telegramConfig = () => { const c = read(telegramFile(), null); return c?.token && c?.chatId ? c : null; };

export async function api(token, method, body = {}) {
  const base = process.env.WAR_ROOM_TG_API || 'https://api.telegram.org';
  let res;
  try {
    res = await fetch(`${base}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout((POLL_SECONDS + 10) * 1000) });
  } catch (e) { throw new Error(`Telegram ${method}: ${e.name === 'TimeoutError' ? 'timed out' : 'could not connect'}`); } // never the address: it holds the token
  const out = await res.json().catch(() => ({}));
  if (!out.ok) throw new Error(`Telegram ${method}: ${out.description || res.status}`);
  return out.result;
}

// Never answered from Telegram: whoever holds the phone or the chat must not be able to do these.
const AT_THE_COMPUTER = /^(money|passwords or keys|switching off|approving, answering|pressing a button|changing an agent|changing what a team member)/;

export function askMessage(room, ap, reason, key) {
  const items = ap.items || [];
  const names = items.slice(0, MAX_ITEMS).map((x) => x.show || x.path);
  const lines = [`【${room.name}】${ap.who}`, ap.kind === 'rule' ? `新規矩：${ap.title}` : shortAsk(reason, names)];
  if (ap.says) lines.push(String(ap.says).slice(0, 120));
  // A delete whose targets cannot be listed must not be approved on the title alone.
  if (/^deleting data/.test(reason) && !items.length) lines.push('⚠️ 睇唔到刪乜。想睇清楚：手機頁撳「睇指令」。唔肯定就唔准。');
  let buttons = [{ text: '✅ 准', callback_data: `y:${key}` }, { text: '❌ 唔准', callback_data: `n:${key}` }];
  if (AT_THE_COMPUTER.test(reason)) { lines.push('呢類唔可以喺 Telegram 批，返電腦批。'); buttons = [buttons[1]]; }
  else if (items.length > MAX_ITEMS) { lines.push(`共 ${items.length} 樣，太多睇唔晒。想准就喺手機頁揀。`); buttons = [buttons[1]]; }
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: [buttons] } };
}

// The reason the guard gave, from the stored request ("reason: command").
const reasonOf = (dir, id) => String(read(path.join(dir, '.warroom', 'approvals.json'), []).find((a) => a.id === id)?.action || '').split(': ')[0];

// deps: overview(), decide({dir,id,yes,items}), say(room, text) -> string, main() -> the folders the founder added,
// addRule(dirs, text) saves a rule the founder confirmed with a button
export function telegramBot({ overview, decide, say, main = () => [], addRule = () => { throw new Error('唔支援。'); }, news = () => [], advise = async () => '', clock = () => Date.now() }) {
  const load = () => ({ offset: 0, sent: {}, ...read(stateFile(), {}) });
  const send = (cfg, text, extra = {}) => api(cfg.token, 'sendMessage', { chat_id: cfg.chatId, text: text.slice(0, 4000), ...extra });

  async function pushAsks(cfg) {
    const state = load();
    let changed = false;
    for (const room of overview()) {
      for (const ap of room.approvals) {
        const dir = ap.dir || room.dir;
        const key = crypto.createHash('sha256').update(`${dir}|${ap.id}|${ap.askedMs}`).digest('hex').slice(0, 16);
        if (state.sent[key]) continue;
        await send(cfg, ...(({ text, reply_markup }) => [text, { reply_markup }])(askMessage(room, ap, reasonOf(dir, ap.id), key)));
        state.sent[key] = { dir, id: ap.id };
        changed = true;
      }
    }
    if (changed) {
      const keys = Object.keys(state.sent);
      for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete state.sent[k];
      write(stateFile(), { ...load(), sent: state.sent });
    }
  }

  // Two folders of the same project (a second clone, a worktree) are one project to the founder. The one they added
  // to War Room comes first: that is where a message goes.
  function projects() {
    const mine = main();
    const byName = new Map();
    for (const r of overview().sort((a, b) => mine.includes(b.dir) - mine.includes(a.dir))) byName.set(r.name, [...(byName.get(r.name) || []), r]);
    return [...byName].map(([name, rooms]) => ({ name, rooms }));
  }

  function status() {
    const list = projects();
    if (!list.length) return '未有項目。';
    return list.map(({ name, rooms }) => {
      const w = rooms.flatMap((r) => r.project.working);
      const waiting = rooms.reduce((n, r) => n + r.approvals.length, 0);
      return [`【${name}】${waiting ? `${waiting} 樣等你批 · ` : ''}${w.length} 個 chat 做緊`, ...w.slice(0, 6).map((c) => `• ${c.title}${c.doing ? `：${c.doing}` : ''}`)].join('\n');
    }).join('\n\n');
  }

  function today() {
    const list = projects();
    if (!list.length) return '未有項目。';
    return list.map(({ name, rooms }) => {
      const asks = rooms.flatMap((r) => r.approvals);
      const first = asks.filter((a) => a.kind !== 'rule')[0] || asks[0];
      const working = rooms.flatMap((r) => r.project.working).length;
      return [`【${name}】${asks.length ? `${asks.length} 件事等你` : '冇嘢等你'} · ${working} 個 chat 做緊`, first ? `下一件：${String(first.title || '').slice(0, 120)}` : null].filter(Boolean).join('\n');
    }).join('\n\n');
  }

  // No name needed: see pickProject. The reply always says which project took it.
  function route(text) {
    const list = projects();
    if (!list.length) return '未有項目。';
    const { project, words } = pickProject(list, text, load().last);
    write(stateFile(), { ...load(), last: project.name });
    return say(project.rooms[0], words);
  }

  // Tell the founder what changed without being asked: a chat that worked a while has stopped, a chat is asking
  // something, and a short brief every morning. Quiet at night (no sound), and never more than a few lines an hour.
  const hourOf = (ms) => new Date(ms).getHours();
  async function pushNews(cfg) {
    const state = load();
    const t = clock();
    const rooms = overview();
    const watch = { ...state.watch };
    const asked = { ...state.askedGroups };
    const first = state.watch === undefined;
    const lines = [];
    const live = new Set();
    for (const r of rooms) for (const c of r.project.working) {
      live.add(c.id);
      watch[c.id] = { ...watch[c.id], since: watch[c.id]?.since || t, last: t, title: c.title, doing: c.doing, project: r.name };
    }
    for (const [id, w] of Object.entries(watch)) {
      if (live.has(id) || t - w.last < 20e3) continue;
      delete watch[id];
      if (w.last - w.since >= 90e3 && !first) lines.push(`✅ 【${w.project}】${w.title} 停低喇${w.doing ? `\n最後：${String(w.doing).replace(/^Finished: /, '').slice(0, 120)}` : ''}`);
    }
    for (const r of rooms) for (const g of r.asks || []) {
      const key = crypto.createHash('sha256').update(`${r.name}|${String(g.title).replace(/\d+/g, '#')}|${String(g.needs).replace(/\d+/g, '#').slice(0, 160)}`).digest('hex').slice(0, 16);
      if (asked[key]) continue;
      asked[key] = t;
      if (!first) lines.push(`💬 【${r.name}】${g.title} 等你答：${String(g.needs || '').slice(0, 140)}`);
    }
    for (const k of Object.keys(asked).slice(0, Math.max(0, Object.keys(asked).length - 300))) delete asked[k];
    // At most 6 of these an hour; the rest wait for the brief.
    const hour = Math.floor(t / 3600e3);
    const sentThisHour = state.hour === hour ? state.hourCount || 0 : 0;
    const out = lines.slice(0, Math.max(0, 6 - sentThisHour));
    const quiet = hourOf(t) >= 23 || hourOf(t) < 8;
    write(stateFile(), { ...load(), watch, askedGroups: asked, hour, hourCount: sentThisHour + out.length });
    for (const text of out) await send(cfg, text, { disable_notification: quiet });
    await maybeBrief(cfg, t);
  }

  // Once a day, after the brief hour: where each project is, and what to do first.
  async function maybeBrief(cfg, t) {
    const at = cfg.briefHour === undefined ? 8 : cfg.briefHour;
    const day = new Date(t).toDateString();
    if (at === false || load().briefDay === day || hourOf(t) < at || hourOf(t) >= 20) return;
    write(stateFile(), { ...load(), briefDay: day });
    let advice = '';
    try { advice = await advise(); } catch (e) { console.error(e.message); }
    await send(cfg, ['🌅 早晨', today(), advice].filter(Boolean).join('\n\n'));
  }

  // What came back since last time. The first time, only remember where the thread is: no old history.
  async function pushReplies(cfg) {
    const all = news();
    const top = all.reduce((n, e) => Math.max(n, e.id), 0);
    const told = load().told;
    if (told === undefined) return void write(stateFile(), { ...load(), told: top });
    for (const e of all.filter((x) => x.kind === 'reply' && x.id > told)) {
      await send(cfg, `【${e.project}】${e.text}`);
      write(stateFile(), { ...load(), told: e.id });
    }
  }

  const waiting = () => overview().flatMap((r) => r.approvals.map((ap) => ({ dir: ap.dir || r.dir, id: ap.id, kind: ap.kind })));
  // Turning everything down is always safe: nothing runs because of it. One button, so it is never by accident.
  const CLEAR = /^(清|清舊|清空|clear)$|(remove|clear|delete)\b.*\b(wait|waiting|pending|old)|清.*(舊|等緊|請求)/i;

  async function handle(cfg, update) {
    const q = update.callback_query;
    const msg = q ? q.message : update.message;
    const from = q ? q.from : msg?.from;
    // Only the founder, in their own private chat with the bot.
    if (!msg || String(from?.id) !== String(cfg.chatId) || String(msg.chat?.id) !== String(cfg.chatId)) return;
    if (q) {
      const [yn, key] = String(q.data || '').split(':');
      const target = load().sent[key];
      let result = '呢個請求搵唔到。';
      if (yn === 'rule') {
        const pending = load().rules?.[key];
        if (pending) {
          try { addRule(pending.dirs, pending.text); result = '✅ 記低咗，之後開嘅 chat 都會跟。'; } catch (e) { result = e.message; }
          const rules = { ...load().rules };
          delete rules[key];
          write(stateFile(), { ...load(), rules });
        }
      } else if (yn === 'norule') result = '冇記低。';
      else if (yn === 'clear') {
        let done = 0;
        for (const { dir, id } of waiting()) try { decide({ dir, id, yes: false }); done += 1; } catch (e) { console.error(e.message); }
        result = `清咗 ${done} 個。`;
      } else if (target) {
        try {
          const ap = overview().flatMap((r) => r.approvals.map((a) => ({ ...a, dir: a.dir || r.dir }))).find((a) => a.dir === target.dir && a.id === target.id);
          if (!ap) throw new Error('已經處理咗或者過期');
          const yes = yn === 'y';
          // Checked again here: a button is only data, and the same limits hold however it arrives.
          if (yes && (AT_THE_COMPUTER.test(reasonOf(ap.dir, ap.id)) || (ap.items?.length || 0) > MAX_ITEMS)) throw new Error('呢個唔可以喺 Telegram 批');
          decide({ dir: ap.dir, id: ap.id, yes });
          result = yes ? '✅ 已批。如果個 chat 停咗，同佢講聲「繼續」。' : '❌ 已拒絕。';
        } catch (e) { result = e.message; }
      }
      await api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
      await api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: msg.message_id, text: `${msg.text || ''}\n\n${result}` });
      return;
    }
    const text = String(msg.text || '').trim();
    if (!text) return;
    const rule = text.match(/^(?:規矩|\/rule|rule)\s*[:：]?\s+([\s\S]+)$|^規矩\s*[:：]\s*([\s\S]+)$/);
    if (rule) {
      const body = (rule[1] || rule[2]).trim().slice(0, 500);
      const list = projects();
      if (!list.length) return void await send(cfg, '未有項目。');
      const target = list.find((p) => p.name === load().last) || list[0];
      const key = crypto.randomBytes(8).toString('hex');
      const rules = { ...load().rules, [key]: { text: body, dirs: target.rooms.flatMap((r) => [r.dir, ...r.approvals.map((a) => a.dir || r.dir)]).filter((d, i, all) => all.indexOf(d) === i) } };
      write(stateFile(), { ...load(), rules });
      await send(cfg, `【${target.name}】新規矩：${body}\n所有 chat 都要跟。記低？`, { reply_markup: { inline_keyboard: [[{ text: '✅ 記低', callback_data: `rule:${key}` }, { text: '❌ 唔使', callback_data: `norule:${key}` }]] } });
    } else if (text === '/rule' || text === '規矩') await send(cfg, '咁打：規矩：你想所有 chat 跟嘅嘢');
    else if (text === '/today' || text === '今日') await send(cfg, today());
    else if (text === '/start') await send(cfg, '接通咗。有嘢要批我會傳俾你。打「今日」睇重點，「狀態」睇邊個做緊乜，「清」清走舊請求，「規矩：…」加規矩，其他字直接交俾項目。');
    else if (text === '/status' || text === '狀態') await send(cfg, status());
    else if (CLEAR.test(text) || text === '/clear') {
      const n = waiting().length;
      const rules = waiting().filter((w) => w.kind === 'rule').length;
      if (!n) await send(cfg, '冇嘢等緊。');
      else await send(cfg, `有 ${n} 樣等緊你${rules ? `（包括 ${rules} 條新規矩提議）` : ''}。全部當「唔准」清走？`, { reply_markup: { inline_keyboard: [[{ text: `🧹 清走 ${n} 個`, callback_data: 'clear:all' }]] } });
    } else {
      const now_ = route(text);
      if (now_) await send(cfg, now_); else await api(cfg.token, 'sendChatAction', { chat_id: cfg.chatId, action: 'typing' }).catch(() => {});
    }
  }

  // One round: hand over what Telegram holds for us, then tell the founder what is newly waiting.
  async function once({ wait = POLL_SECONDS } = {}) {
    const cfg = telegramConfig();
    if (!cfg) return false;
    await pushAsks(cfg);
    await pushReplies(cfg);
    try { await pushNews(cfg); } catch (e) { console.error(e.message); }
    const updates = await api(cfg.token, 'getUpdates', { offset: load().offset, timeout: wait, allowed_updates: ['message', 'callback_query'] });
    for (const u of updates) {
      // Marked as read first, so one bad message cannot be handled over and over.
      write(stateFile(), { ...load(), offset: u.update_id + 1 });
      try { await handle(cfg, u); } catch (e) { console.error(e.message); }
    }
    return true;
  }

  let stopped = false;
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });
  // The "/" menu in Telegram, set once per bot.
  async function menu() {
    const cfg = telegramConfig();
    if (!cfg) return;
    await api(cfg.token, 'setMyCommands', { commands: [{ command: 'today', description: '今日重點' }, { command: 'status', description: '邊個 chat 做緊乜' }, { command: 'clear', description: '清走舊請求' }, { command: 'rule', description: '加一條規矩' }] }).catch((e) => console.error(e.message));
  }
  async function run() {
    await menu();
    while (!stopped) {
      try { if (!(await once({ wait: 5 }))) await sleep(5000); } catch (e) { console.error(e.message); await sleep(15000); }
    }
  }
  return { once, run, menu, stop: () => { stopped = true; } };
}
