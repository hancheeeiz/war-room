// War Room on Telegram: reach the war rooms on this computer from anywhere. The computer asks Telegram for new
// messages (long polling), so nothing on it is opened to the internet. Only the founder's own chat is listened to.
// What goes to Telegram passes through their servers: short titles and file names, never commands, keys or passwords,
// and the approvals that matter most (money, secrets, the guard itself) cannot be answered here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { userDir } from './store.mjs';
import { shortAsk } from './explain.mjs';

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
  let buttons = [{ text: '✅ 准', callback_data: `y:${key}` }, { text: '❌ 唔准', callback_data: `n:${key}` }];
  if (AT_THE_COMPUTER.test(reason)) { lines.push('呢類唔可以喺 Telegram 批，返電腦批。'); buttons = [buttons[1]]; }
  else if (items.length > MAX_ITEMS) { lines.push(`共 ${items.length} 樣，太多睇唔晒。想准就喺手機頁揀。`); buttons = [buttons[1]]; }
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: [buttons] } };
}

// The reason the guard gave, from the stored request ("reason: command").
const reasonOf = (dir, id) => String(read(path.join(dir, '.warroom', 'approvals.json'), []).find((a) => a.id === id)?.action || '').split(': ')[0];

// deps: overview(), decide({dir,id,yes,items}), say(room, text) -> string
export function telegramBot({ overview, decide, say }) {
  const load = () => ({ offset: 0, sent: {}, ...read(stateFile(), {}) });
  const send = (cfg, text, extra = {}) => api(cfg.token, 'sendMessage', { chat_id: cfg.chatId, text: text.slice(0, 4000), ...extra });

  async function pushAsks(cfg) {
    const state = load();
    let changed = false;
    for (const room of overview()) {
      for (const ap of room.approvals) {
        const key = crypto.createHash('sha256').update(`${room.dir}|${ap.id}|${ap.askedMs}`).digest('hex').slice(0, 16);
        if (state.sent[key]) continue;
        await send(cfg, ...(({ text, reply_markup }) => [text, { reply_markup }])(askMessage(room, ap, reasonOf(room.dir, ap.id), key)));
        state.sent[key] = { dir: room.dir, id: ap.id };
        changed = true;
      }
    }
    if (changed) {
      const keys = Object.keys(state.sent);
      for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete state.sent[k];
      write(stateFile(), { ...load(), sent: state.sent });
    }
  }

  function status() {
    const rooms = overview();
    if (!rooms.length) return '未有項目。';
    return rooms.map((r) => {
      const w = r.project.working;
      return [`【${r.name}】${r.approvals.length ? `${r.approvals.length} 樣等你批 · ` : ''}${w.length} 個 chat 做緊`, ...w.slice(0, 6).map((c) => `• ${c.title}${c.doing ? `：${c.doing}` : ''}`)].join('\n');
    }).join('\n\n');
  }

  function route(text) {
    const rooms = overview();
    const m = text.match(/^([^:：]{1,40})[:：]\s*([\s\S]+)$/);
    const named = m && rooms.find((r) => r.name.toLowerCase().includes(m[1].trim().toLowerCase()));
    if (named) return say(named, m[2]);
    if (rooms.length === 1) return say(rooms[0], text);
    return `講邊個項目？咁打：項目名: 你想講嘅嘢\n${rooms.map((r) => `• ${r.name}`).join('\n')}`;
  }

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
      if (target) {
        try {
          const room = overview().find((r) => r.dir === target.dir);
          const ap = room?.approvals.find((a) => a.id === target.id);
          if (!ap) throw new Error('已經處理咗或者過期');
          const yes = yn === 'y';
          // Checked again here: a button is only data, and the same limits hold however it arrives.
          if (yes && (AT_THE_COMPUTER.test(reasonOf(room.dir, ap.id)) || (ap.items?.length || 0) > MAX_ITEMS)) throw new Error('呢個唔可以喺 Telegram 批');
          decide({ dir: room.dir, id: ap.id, yes });
          result = yes ? '✅ 已批。如果個 chat 停咗，同佢講聲「繼續」。' : '❌ 已拒絕。';
        } catch (e) { result = e.message; }
      }
      await api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
      await api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: msg.message_id, text: `${msg.text || ''}\n\n${result}` });
      return;
    }
    const text = String(msg.text || '').trim();
    if (!text) return;
    if (text === '/start') await send(cfg, '接通咗。有嘢要批我會傳俾你。打「狀態」睇邊個做緊乜。');
    else if (text === '/status' || text === '狀態') await send(cfg, status());
    else await send(cfg, route(text));
  }

  // One round: hand over what Telegram holds for us, then tell the founder what is newly waiting.
  async function once({ wait = POLL_SECONDS } = {}) {
    const cfg = telegramConfig();
    if (!cfg) return false;
    await pushAsks(cfg);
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
  async function run() {
    while (!stopped) {
      try { if (!(await once({ wait: 5 }))) await sleep(5000); } catch (e) { console.error(e.message); await sleep(15000); }
    }
  }
  return { once, run, stop: () => { stopped = true; } };
}
