// War Room on Telegram: reach the war rooms on this computer from anywhere. The computer asks Telegram for new
// messages (long polling), so nothing on it is opened to the internet. Only the founder's own chat is listened to.
// What goes to Telegram passes through their servers: short titles, file names and what a chat asks, never commands,
// keys or passwords, and the approvals that matter most (money, secrets, the guard itself) cannot be answered here.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { askedBefore } from './answers.mjs';
import { goalNews, isNight, newsText, nightHours } from './night.mjs';
import { userDir } from './store.mjs';
import { shortAsk, shortWhatAll } from './explain.mjs';
import { addToThread, lastProject, pickProject } from './talk.mjs';
import { RULE_MOST } from './brain.mjs';
import { FILE_MOST, isPicture, keepIncoming, keptFile, takenName } from './files.mjs';
import { SECRET, saysSecret } from './tools.mjs';
import { briefText, card, mainOf, short, thisWeek, toApprove, todayText, whole } from './morning.mjs';

export { card };
const POLL_SECONDS = 25;
const LAPTOP_WAIT = 15 * 60e3; // at the laptop: only a chat left this long is worth a message
const AWAY_AFTER = 10 * 60; // no keyboard or mouse for this long counts as away, in "auto"

// Seconds since anything was typed or moved on this Mac (macOS). Unknown counts as away: better a message too many.
let idleCache = { at: 0, value: Infinity };
export function idleSeconds() {
  if (process.env.WAR_ROOM_IDLE_SECONDS) return Number(process.env.WAR_ROOM_IDLE_SECONDS);
  if (process.platform !== 'darwin') return Infinity;
  if (Date.now() - idleCache.at < 20e3) return idleCache.value;
  let value = Infinity;
  try { const m = execFileSync('/usr/sbin/ioreg', ['-c', 'IOHIDSystem'], { encoding: 'utf8', timeout: 3000, maxBuffer: 8e6 }).match(/"HIDIdleTime"\s*=\s*(\d+)/); if (m) value = Number(m[1]) / 1e9; } catch {}
  idleCache = { at: Date.now(), value };
  return value;
}
// Is the founder surely not at this computer? Only with Telegram on, where they can be reached; where the idle time cannot
// be read, no.
export function founderAway({ idle = idleSeconds } = {}) {
  if (!telegramConfig()) return false;
  const mode = read(stateFile(), {}).mode || 'auto';
  if (mode !== 'auto') return mode === 'away';
  const seconds = idle();
  return Number.isFinite(seconds) && seconds >= AWAY_AFTER;
}
const MAX_ITEMS = 8;
export const telegramFile = () => path.join(userDir(), 'telegram.json');
const stateFile = () => path.join(userDir(), 'telegram-state.json');
const read = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const write = (f, v) => { fs.writeFileSync(`${f}.tmp`, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(`${f}.tmp`, f); };

export const telegramConfig = () => { const c = read(telegramFile(), null); return c?.token && c?.chatId ? c : null; };

const BASE = () => process.env.WAR_ROOM_TG_API || 'https://api.telegram.org';
// Never the address in an error: it holds the token.
const unreached = (method, e) => Object.assign(new Error(`Telegram ${method}: ${e.name === 'TimeoutError' ? 'timed out' : 'could not connect'}`), { slow: e.name === 'TimeoutError' });
async function call(token, method, init, seconds) {
  let res;
  try {
    res = await fetch(`${BASE()}/bot${token}/${method}`, { method: 'POST', ...init, signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) { throw unreached(method, e); }
  const out = await res.json().catch(() => ({}));
  // refused: Telegram will not take this message, however often it is sent (unlike a limit, or a bot that is blocked).
  if (!out.ok) throw Object.assign(new Error(`Telegram ${method}: ${out.description || res.status}`), { refused: [400, 413].includes(out.error_code || res.status) });
  return out.result;
}
export const api = (token, method, body = {}) => call(token, method, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, POLL_SECONDS + 10);

const FILE_SECONDS = 120;
// The same with a file in it. file: { field, name, type, data }.
export function apiForm(token, method, fields, file) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  form.append(file.field, new Blob([file.data], { type: file.type }), file.name);
  return call(token, method, { body: form }, FILE_SECONDS);
}
// What the founder attached. Read piece by piece, so nothing bigger than it may be is ever taken in.
async function download(token, id) {
  const tooBig = () => Object.assign(new Error('too big'), { big: true });
  const { file_path: at, file_size: size } = await api(token, 'getFile', { file_id: id }).catch((e) => { throw /too big/i.test(e.message) ? tooBig() : e; });
  if (size > FILE_MOST) throw tooBig();
  const parts = [];
  let n = 0;
  try {
    const res = await fetch(`${BASE()}/file/bot${token}/${encodeURI(at)}`, { signal: AbortSignal.timeout(FILE_SECONDS * 1000) });
    if (!res.ok) throw new Error(String(res.status));
    for await (const part of res.body) { n += part.length; if (n > FILE_MOST) throw tooBig(); parts.push(part); }
  } catch (e) { throw e.big ? e : unreached('file', e); }
  return Buffer.concat(parts);
}

// Never answered from Telegram: whoever holds the phone or the chat must not be able to do these.
const AT_THE_COMPUTER = /^(money|passwords or keys|switching off|approving, answering|pressing a button|changing an agent|changing what a team member)/;
const atTheComputer = (reasons) => reasons.some((r) => AT_THE_COMPUTER.test(r));
const unseenDelete = (ap, reasons) => reasons.some((r) => r.startsWith('deleting data')) && !ap.items?.length;
// A chat's own words, without the command and without anything that looks like a key or password.
const clean = (t) => (SECRET.test(t) ? '（入面有似密碼嘅嘢，冇顯示）' : String(t));
// all: nothing of them is left out but that command. (A very long one is itself cut by overview(), so where it ends is
// not known.)
function saidBy(ap) {
  const t = String(ap.title || '一個請求');
  const at = ap.command ? t.indexOf(ap.command) : -1;
  const lost = at >= 0 && ap.command.length >= 600;
  const words = at < 0 ? t : `${t.slice(0, at)}…${lost ? '' : t.slice(at + ap.command.length)}`;
  return { text: clean(words), all: !lost && !SECRET.test(words) };
}
const cutTo = (t, n) => (t.length > n ? `${whole(t.slice(0, n - 1))}…` : t);
const SAID_SHOWN = 200; // in the list, of a chat's words and of its reason; its own message has all of both
const wordsOf = (ap) => cutTo(saidBy(ap).text, SAID_SHOWN);
// A chat's own request, or a yes would go by nothing else: its words are shown.
const speaks = (ap, reasons) => ap.kind !== 'rule' && (!reasons.length || ap.askedBy === 'chat');

const ONE_MESSAGE = 3900; // Telegram takes 4096
const LIST_ITEMS = 3; // a delete of more than this is opened from the list before it can be allowed
// A long path keeps its start and its end, so a message is never cut off with something unseen in it.
const nameOf = (x) => { const s = String(x.show || x.path); return `${s.length > 90 ? `${s.slice(0, 40)}…${s.slice(-48)}` : s}${x.size ? ` (${x.size})` : ''}`; };
const BLIND = '⚠️ 睇唔到刪乜。想睇清楚：手機頁撳「睇指令」。唔肯定就唔准。';

// reason: everything the request does (see reasonsOf in explain.mjs), or one reason.
export function askMessage(room, ap, reason, key) {
  const reasons = [reason].flat().filter(Boolean);
  const items = ap.items || [];
  const said = saidBy(ap);
  const lines = [`【${room.name}】${ap.who}`];
  if (ap.kind === 'rule') lines.push(ap.way ? clean(ap.title) : `新規矩：${ap.title}`);
  else if (items.length) lines.push(`${shortWhatAll(reasons)}（${items.length} 樣，會先留副本）：`, ...items.slice(0, MAX_ITEMS).map((x) => `• ${nameOf(x)}`));
  else lines.push(reasons.length ? shortAsk(reasons) : `${said.text}。准唔准？`);
  if (speaks(ap, reasons) && reasons.length) lines.push(`個 chat 話：${said.text}`);
  if (ap.says) lines.push(clean(ap.says));
  // A delete whose targets cannot be listed must not be approved on the title alone.
  if (unseenDelete(ap, reasons)) lines.push(BLIND);
  const yes = { text: items.length > 1 ? '✅ 全部准' : '✅ 准', callback_data: `y:${key}` };
  const no = { text: '❌ 唔准', callback_data: `n:${key}` };
  const pick = [{ text: '☑️ 逐樣揀', callback_data: `pick:${key}:0` }];
  const text = lines.join('\n');
  const long = text.length > ONE_MESSAGE;
  const cut = cutTo(text, ONE_MESSAGE - 100);
  if (atTheComputer(reasons)) return { text: `${cut}\n🔒 呢類唔可以喺 Telegram 批，返電腦批。`, reply_markup: { inline_keyboard: [[no]] } };
  // Nothing can be allowed whose end is cut off, or that holds words that are not shown.
  if (long || (speaks(ap, reasons) && !said.all)) return { text: `${long ? `${cut}\n⚠️ 太長，呢度顯示唔晒` : `${text}\n⚠️ 有啲字冇喺度顯示`}。喺手機頁或者電腦睇晒先准得。`, reply_markup: { inline_keyboard: [[no]] } };
  // Too many to show at once: only what was shown and ticked can be allowed.
  if (items.length > MAX_ITEMS) return { text: `${text}\n…仲有 ${items.length - MAX_ITEMS} 樣。撳「逐樣揀」睇晒同揀。`, reply_markup: { inline_keyboard: [pick, [no]] } };
  return { text, reply_markup: { inline_keyboard: items.length > 1 ? [[yes, no], pick] : [[yes, no]] } };
}
const mayAllow = (view) => view.reply_markup.inline_keyboard.flat().some((b) => b.callback_data.startsWith('y:'));

const rowsOf = (list, n) => list.reduce((rows, b, i) => { if (i % n) rows.at(-1).push(b); else rows.push([b]); return rows; }, []);
const hashOf = (text, n = 16) => crypto.createHash('sha256').update(text).digest('hex').slice(0, n);

// Something that waits for the founder's words (see waitingFor in answers.mjs): a question, or a new goal to choose on.
const CHOICE = { keep: '照做', improve: '做改良版', later: '遲啲', drop: '唔做' };
export function waitMessage(name, w, waited = '') {
  const button = (text, act) => ({ text, callback_data: `w:${w.key}:${act}` });
  if (w.kind === 'goal') {
    const choices = Object.keys(CHOICE).filter((c) => c !== 'improve' || (w.suggested ? !SECRET.test(w.suggested) : w.recommendation === 'improve'));
    return {
      text: [`🎯 【${name}】新目標${waited}：${clean(w.text)}`, w.suggested && `改良版：${clean(w.suggested)}`, CHOICE[w.recommendation] && `建議：${CHOICE[w.recommendation]}${w.reason ? `，因為 ${clean(w.reason)}` : ''}`].filter(Boolean).join('\n'),
      reply_markup: { inline_keyboard: rowsOf(choices.map((c) => button(CHOICE[c], c)), 2) },
    };
  }
  if (w.kind === 'task') return { text: `🛑 【${name}】${waited}${clean(w.text)}`, reply_markup: { inline_keyboard: [[button('✍️ 自己答', 'own')]] } };
  // What cannot be shown cannot be agreed to with one tap.
  const agree = w.suggested && !SECRET.test(w.suggested);
  return {
    text: [`🙋 【${name}】${w.who || '一個 chat'} 問${w.count > 1 ? `（問咗 ${w.count} 次）` : ''}${waited}：`, clean(w.text), w.suggested && `建議：${clean(w.suggested)}`].filter(Boolean).join('\n'),
    reply_markup: { inline_keyboard: [[...(agree ? [button('✅ 照建議', 'sug')] : []), button('✍️ 自己答', 'own')]] },
  };
}

// The picture or file in a message, when it is a kind a chat can look at: { id, name, size }. Of a photo the largest size.
function attachment(m) {
  const photo = Array.isArray(m.photo) ? m.photo.filter((p) => p.file_id).sort((a, b) => (a.width || 0) * (a.height || 0) - (b.width || 0) * (b.height || 0)).at(-1) : null;
  if (photo) return { id: photo.file_id, size: photo.file_size || 0, name: 'photo.jpg' };
  const name = m.document?.file_id && takenName(m.document.file_name, m.document.mime_type);
  return name ? { id: m.document.file_id, size: m.document.file_size || 0, name } : null;
}
// Forwarded, and first written by somebody else: that they pass it on does not make it their words.
function fromOthers(m, me) {
  if (!m.forward_origin && !m.forward_from && !m.forward_from_chat && !m.forward_sender_name && !m.forward_date) return false;
  return String((m.forward_origin?.sender_user || m.forward_from)?.id) !== String(me);
}
// What a message holds that cannot be looked at here.
const unseen = (m) => (m.voice || m.audio || m.video_note || m.video ? '聽唔到錄音。用鍵盤個咪講就得。'
  : m.document ? '呢種檔案我收唔到（收得相、PDF、txt、md、csv）。打字講就得。'
  : m.photo || m.sticker || m.animation || m.location || m.contact || m.poll ? '呢樣嘢我睇唔到。打字講就得。' : '');

// The buttons that stay under the typing box, so nothing has to be typed or remembered.
const KEYS = { list: '📋 等我批', status: '👀 做緊乜', today: '☀️ 今日', mode: '🔔 提醒' };
const WELCOME = '下面有四個掣，唔使打字：\n📋 等我批：一次過睇晒，揀邊樣准、邊樣唔准\n👀 做緊乜：每個 chat 做到邊\n☀️ 今日：重點\n🔔 提醒：出門定喺電腦前\n\n想交嘢做，直接打字就得。加規矩：「規矩：…」\n想到時提你：「星期五提我交稅」\n睇記住咗啲乜：「記憶」\n有 chat 問你嘢會送嚟呢度：撳掣，或者回覆嗰條訊息，就係答佢。';
const KEYBOARD = { keyboard: [[{ text: KEYS.list }, { text: KEYS.status }], [{ text: KEYS.today }, { text: KEYS.mode }]], resize_keyboard: true, is_persistent: true };

// A text too long for one message, cut at the ends of lines.
function pieces(text) {
  const out = [];
  let rest = String(text);
  while (rest.length > ONE_MESSAGE) {
    const at = rest.lastIndexOf('\n', ONE_MESSAGE);
    out.push(rest.slice(0, at > 1000 ? at : ONE_MESSAGE));
    rest = rest.slice(at > 1000 ? at + 1 : ONE_MESSAGE);
  }
  return [...out, rest].filter((t) => t.trim());
}

// deps: overview(), decide({dir,id,yes,items}), say(room, text) -> string, main() -> the folders the founder added,
// addRule({text,scope,project}) saves a rule the founder confirmed with a button; describe({project,text}) saves what a
// project is; answer({dir,kind,id,text}) and goal({dir,id,choice}) settle something in "waiting"; stop({dir,id}) ends a
// chat's 做到完; changeMemory({dir,id,status}) takes something out of memory or back; dropReminder({id}) takes a reminder
// away. These seven return the line the founder reads. say (in its third argument) and answer (as a second one) also take
// files, what they attached: [{ id, name }]; say also takes re, the message they replied to, which is not their words.
// remembered({project,q,most,refs}) gives what is remembered, reminders() those
// still to come, failing() the names of scheduled jobs that keep failing
const none = () => { throw new Error('唔支援。'); };
export function telegramBot({ overview, decide, say, answer = none, goal = none, stop = none, idle = idleSeconds, main = () => [], addRule = none, describe = none, remembered = none, changeMemory = none, reminders = () => [], dropReminder = none, failing = () => [], news = () => [], advise = async () => '', clock = () => Date.now() }) {
  const load = () => ({ offset: 0, sent: {}, ...read(stateFile(), {}) });
  const send = (cfg, text, extra = {}) => api(cfg.token, 'sendMessage', { chat_id: cfg.chatId, text: whole(text.slice(0, 4000)), ...extra });

  // ── What still has to be sent ──
  // It is written down together with the state it belongs to and taken off only once Telegram has it, so a broken
  // connection loses nothing. later: it does not go out at night. to: what a reply to this message answers.
  const OUTBOX = 50;
  // Which question each message is about, so a reply to it reaches whoever asked. Numbers go up, so the newest stay.
  const about = (state, sent, to) => { if (to && sent?.message_id) state.replyTo = Object.fromEntries([...Object.entries(state.replyTo || {}), [sent.message_id, to]].sort((a, b) => a[0] - b[0]).slice(-200)); };
  const queued = (state, items) => {
    const outbox = [...(state.outbox || []), ...items.flatMap(({ text, ...rest }) => rest.file ? [{ ...rest, text, tries: 0 }] : pieces(text).map((t, i, all) => ({ ...rest, text: t, extra: i === all.length - 1 ? rest.extra : undefined, tries: 0 })))];
    while (outbox.length > OUTBOX) outbox.splice(Math.max(0, outbox.findIndex((x) => x.later)), 1);
    return { ...state, outbox };
  };
  // A picture or file from a chat (files.mjs). A picture Telegram will not show as one (too big, too narrow) goes as a file.
  async function sendFile(cfg, { text, file }, extra) {
    const got = keptFile(file.id);
    if (!got) return send(cfg, `${text}\n（${file.name} 已經唔喺度，傳唔到。）`.trim(), extra);
    const fields = { chat_id: cfg.chatId, ...(text && { caption: whole(text.slice(0, 1000)) }), ...extra };
    if (isPicture(got.name) && got.data.length < 10 * 1024 * 1024) try { return await apiForm(cfg.token, 'sendPhoto', fields, { field: 'photo', ...got }); } catch (e) { if (!e.refused) throw e; }
    return apiForm(cfg.token, 'sendDocument', fields, { field: 'document', ...got });
  }
  // In order; stops at the first one that fails, and the next round goes on from there. One that Telegram refuses five
  // times is dropped, or it would hold back all the others. So is a file that takes too long each time, and that is told.
  async function flush(cfg) {
    for (;;) {
      const night = isNight(clock());
      const at = (load().outbox || []).findIndex((x) => !(night && x.later));
      if (at < 0) return;
      const item = load().outbox[at];
      const put = (change) => { const state = load(); change(state); write(stateFile(), state); };
      let sent;
      const extra = { disable_notification: night, ...item.extra };
      try { sent = await (item.file ? sendFile(cfg, item, extra) : send(cfg, item.text, extra)); } catch (e) {
        const counts = e.refused || (item.file && e.slow);
        if (!counts || item.tries < 4) { if (counts) put((state) => { state.outbox[at].tries += 1; }); throw e; }
        console.error(`not sent, failed 5 times: ${e.message}`);
        if (item.file) { put((state) => { const { file, ...rest } = item; state.outbox[at] = { ...rest, tries: 0, text: `${item.text}\n（${file.name} 傳唔到上 Telegram，喺手機頁「對話」睇。）`.trim() }; }); continue; }
      }
      put((state) => { state.outbox.splice(at, 1); about(state, sent, item.to); });
    }
  }
  const tryFlush = (cfg) => flush(cfg).then(() => true, (e) => { console.error(e.message); return false; });
  // The answer to something the founder wrote: at once, or as soon as Telegram can be reached again.
  async function reply(cfg, text, extra, to) {
    let sent;
    try { sent = await send(cfg, text, extra); } catch (e) { console.error(e.message); return void write(stateFile(), queued(load(), [{ text, extra, to }])); }
    if (to) { const state = load(); about(state, sent, to); write(stateFile(), state); }
  }

  const mode = () => load().mode || 'auto';
  const atLaptop = () => mode() === 'laptop' || (mode() === 'auto' && idle() < AWAY_AFTER);
  const modeText = () => ({ laptop: '喺電腦前：淨係有 chat 擺咗超過 15 分鐘先提你', away: '出門：即時話你知邊個 chat 要乜、做到邊', auto: `自動（而家當你${atLaptop() ? '喺電腦前' : '唔喺度'}）：用鍵盤滑鼠有冇郁判斷` }[mode()]);

  async function pushAsks(cfg) {
    const hold = atLaptop() ? LAPTOP_WAIT : 0;
    for (const room of overview()) {
      for (const ap of room.approvals.filter((a) => !a.way)) {
        const dir = ap.dir || room.dir;
        const key = crypto.createHash('sha256').update(`${dir}|${ap.id}|${ap.askedMs}`).digest('hex').slice(0, 16);
        if (load().sent[key]) continue;
        if (hold && clock() - (ap.askedMs || clock()) < hold) continue;
        await send(cfg, ...(({ text, reply_markup }) => [text, { reply_markup, disable_notification: isNight(clock()) }])(askMessage(room, ap, ap.reasons, key)));
        // Noted one by one: an error at the next one must not send this one again.
        write(stateFile(), { ...load(), sent: Object.fromEntries([...Object.entries(load().sent), [key, { dir, id: ap.id }]].slice(-500)) });
      }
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
      const waiting = toApprove(rooms);
      return [`【${name}】${waiting ? `${waiting} 樣等你批 · ` : ''}${w.length} 個 chat 做緊`, ...w.slice(0, 6).map((c) => `• ${c.title}${c.doing ? `：${c.doing}` : ''}`)].join('\n');
    }).join('\n\n') + `\n\n提醒模式：${modeText()}${nightHours().from === nightHours().to ? '' : `\n夜晚 ${nightHours().from}:00–${nightHours().to}:00 唔響，照做，朝早一次過講`}`;
  }

  const markOfProject = (name) => hashOf(name, 10);
  function todayView(note = '') {
    const [list, coming] = [projects(), reminders()];
    const open = list.slice(0, 40).map(({ name }) => ({ text: `🔎 ${short(name, 30)}`, callback_data: `p:${markOfProject(name)}` }));
    const drop = thisWeek(coming, clock()).map((r, i) => ({ text: `唔使提 ${i + 1}`, callback_data: `rem:${r.id}` }));
    return { text: [note, todayText(list, coming, clock())].filter(Boolean).join('\n\n'), reply_markup: { inline_keyboard: [...rowsOf(open, 2), ...rowsOf(drop, 4)] } };
  }
  const pressReminder = (id) => { try { return dropReminder({ id }); } catch (e) { return why(e); } };

  // One project under Today: its milestones, its chats, and what waits, each with a button that brings it up again.
  const MILESTONES = { working: '做緊', late: '落後', next: '之後' };
  function projectText(p) {
    const { groups, late = [] } = mainOf(p.rooms);
    const others = late.filter((m) => m.other);
    const part = (head, list, most = 6) => (list.length ? `${head}：\n${[...list.slice(0, most), ...(list.length > most ? [`…仲有 ${list.length - most} 個`] : [])].join('\n')}` : null);
    const waits = p.rooms.flatMap((r) => r.waiting || []).slice(0, PAGE);
    const approvals = toApprove(p.rooms);
    return {
      text: [card(p),
        ...Object.entries(MILESTONES).map(([g, head]) => part(head, (groups?.[g] || []).map((m) => `• ${short(m.title)} ${m.pct}%${m.due ? `（${m.due} 到期）` : ''}`))),
        part('其他目標落後', others.map((m) => `• ${short(m.title)}（${m.due} 到期）`)),
        groups?.done?.length ? `已完成：${groups.done.length} 個` : null,
        part('做緊嘢嘅 chat', p.rooms.flatMap((r) => r.project.working).map((c) => `• ${short(c.title)}${c.doing ? `：${short(c.doing)}` : ''}`)),
        part('等你答或者揀（撳數字睇）', waits.map((w, i) => `${i + 1}. ${{ goal: '新目標', task: '卡住' }[w.kind] || short(w.who, 40)}：${short(clean(w.text))}`), PAGE),
        approvals ? `等你批：${approvals} 樣（撳「${KEYS.list}」）` : null].filter(Boolean).join('\n\n'),
      reply_markup: { inline_keyboard: [...rowsOf(waits.map((w, i) => ({ text: `${{ goal: '🎯', task: '🛑' }[w.kind] || '🙋'} ${i + 1}`, callback_data: `w:${w.key}:show` })), 4), [{ text: '✏️ 改介紹', callback_data: `c:${markOfProject(p.name)}` }, { text: '⬅️ 返回', callback_data: 'today' }]] },
    };
  }
  // What this project is, in the founder's words: they write it as a reply to this message, and only then is it taken.
  function askCard(cfg, mark) {
    const p = projects().find((x) => markOfProject(x.name) === mark);
    if (!p) return reply(cfg, '搵唔到呢個項目。');
    const now = mainOf(p.rooms).card;
    return reply(cfg, `【${p.name}】係乜嘢項目？覆呢條訊息，一句講晒。${now ? `\n而家寫住${now.guess ? '（估嘅）' : ''}：${short(now.what, 200)}` : ''}`, { reply_markup: { force_reply: true } }, { card: p.name });
  }

  // No name needed: see pickProject.
  // Without a name it is the project they spoke of last anywhere: the thread also holds what was said on the page.
  function spokenOf(list, text) {
    const spoke = lastProject();
    return pickProject(list, text, list.some((p) => p.name === spoke) ? spoke : load().last);
  }
  function route(text, files = []) {
    const list = projects();
    if (!list.length) return '未有項目。';
    const { project, words, sure, named } = spokenOf(list, text);
    write(stateFile(), { ...load(), last: project.name });
    return say(project.rooms[0], words, { sure, named, ...(files.length && { files }) });
  }

  // ── Answering what waits ──
  // Our own refusals are in Chinese; anything else went wrong inside and is only logged.
  const why = (e) => { if (/[一-鿿]/.test(e.message)) return e.message; console.error(e.message); return '⚠️ 未處理到，請再試一次。'; };
  // direct: a chat that ended a 做到完 on "等你決定", told before the app has listed it as asking. It is answered the same way.
  const findWaiting = (key) => {
    for (const r of overview()) { const w = (r.waiting || []).find((x) => x.key === key); if (w) return { ...w, room: r }; }
    return load().direct?.[key];
  };
  // After an answer: the message shows it, and the same question asked again later is new.
  async function settled(cfg, w, id, text, said) {
    // Nothing here may fail loudly: the answer is given, and must not be asked for again.
    try {
      const state = load();
      delete state.askedKeys?.[w.key];
      delete state.direct?.[w.key];
      write(stateFile(), state);
    } catch (e) { console.error(e.message); }
    await api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: id, text: whole(`${text.slice(0, 3400)}\n\n${said}`) }).catch((e) => console.error(e.message));
  }
  // A goal that was judged again is another choice, with a message of its own.
  const gone = (msg) => `呢樣已經處理咗${/^🎯/.test(msg?.text) ? '，或者改咗' : ''}。`;
  const textOf = (w) => pieces(w.shown || waitMessage(w.room.name, w).text).at(-1);

  async function pressWaiting(cfg, q, msg) {
    const [, key, act] = String(q.data).split(':');
    const toast = (text) => api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id, ...(text && { text }) }).then(() => true, () => false);
    const w = findWaiting(key);
    if (!w) {
      const over = gone(msg);
      const seen = await toast(over);
      if (act !== 'show') await api(cfg.token, 'editMessageReplyMarkup', { chat_id: cfg.chatId, message_id: msg.message_id }).catch(() => {});
      return seen || void await reply(cfg, over);
    }
    if (act === 'show') {
      await toast();
      write(stateFile(), queued(load(), [{ ...(({ text, reply_markup }) => ({ text, extra: { reply_markup } }))(waitMessage(w.room.name, w)), to: { key } }]));
      return tryFlush(cfg);
    }
    if (act === 'own') {
      await toast();
      return reply(cfg, `打低你嘅答案：\n「${short(clean(w.text), 200)}」`, { reply_markup: { force_reply: true } }, { key, at: msg.message_id });
    }
    let line;
    try {
      if (w.kind === 'goal') line = goal({ dir: w.dir, id: w.id, choice: act, mark: w.mark });
      else if (act === 'sug' && w.suggested) line = answer({ dir: w.dir, kind: w.kind, id: w.id, text: w.suggested });
      else if (act === 'stop') line = stop({ dir: w.dir, id: w.id, since: w.since });
      else throw new Error('呢個掣用唔到。');
    } catch (e) { await toast(); return reply(cfg, why(e)); }
    await toast();
    return settled(cfg, w, msg.message_id, msg.text || textOf(w), `✓ ${w.kind === 'goal' ? `你揀咗：${CHOICE[act]}` : act === 'stop' ? '你叫佢停' : `你答：${w.suggested === '繼續' ? '繼續' : '照建議'}`}\n${line}`);
  }

  // What a project wrote: a reply to it is for that project, not for the one they spoke of last.
  const of = (project, text) => ({ project, about: String(text).split('\n')[0] });
  // Of the message itself, as Telegram sends it along: what "that one" in a reply means often stands in its last lines.
  const QUOTED = 600;
  const quoted = (m, about = '') => { const t = String(m?.text || m?.caption || about).replace(/\s+/g, ' ').trim(); return t.length > QUOTED ? whole(`${t.slice(0, QUOTED / 2)} … ${t.slice(3 - QUOTED / 2)}`) : t; };
  // What the message they reply to was about. When that was not kept, its own words say whose it is: 【X】, and no other.
  function repliesTo(msg) {
    const m = msg.reply_to_message;
    const to = load().replyTo?.[m?.message_id];
    const names = new Set(to ? [] : [...String(m?.text || m?.caption || '').matchAll(/【([^】]+)】/g)].map((x) => x[1]));
    const [name] = names;
    return to || (names.size === 1 && projects().some((p) => p.name === name) ? of(name, m.text || m.caption) : undefined);
  }

  // What the founder writes as a reply to a question goes to whoever asked it, and to nobody else. Returns false when it
  // is not such a reply.
  async function answerReply(cfg, msg, text, came) {
    const to = repliesTo(msg);
    if (!to || to.mem || Object.values(KEYS).includes(text) || /^\/[a-z]+$/.test(text)) return false;
    // To an answer the same word may be the answer ("今日"); to news of a project it is not.
    if (to.project && !to.files && isCommand(text)) return false;
    const files = to.files ? [...held(), ...came] : came; // they were asked what those are
    if (to.files && !files.length && !saysSecret(text)) { await reply(cfg, '張相已經唔喺度（過咗 10 分鐘，或者已經交咗），所以呢句未交出去。請再傳一次張相，連埋句嘢。'); return true; }
    if (to.card) {
      let line;
      try { line = describe({ project: to.card, text }); } catch (e) { line = why(e); }
      await reply(cfg, `${line}${files.length ? `\n${NOT_PASSED}` : ''}`);
      return true;
    }
    if (to.project) {
      const room = projects().find((p) => p.name === to.project)?.rooms[0];
      if (!room) return false;
      const line = say(room, text, { sure: true, named: true, re: to.files ? to.about : quoted(msg.reply_to_message, to.about), ...(files.length && { files }) });
      if (to.files) letGo(text);
      if (line) await reply(cfg, line);
      return true;
    }
    const w = findWaiting(to.key);
    if (!w) { await reply(cfg, `${gone(msg.reply_to_message)}你呢句冇交俾任何人。`); return true; }
    const at = to.at || msg.reply_to_message.message_id;
    const shown = (!to.at && msg.reply_to_message.text) || textOf(w);
    try {
      if (w.kind !== 'goal') {
        const line = answer({ dir: w.dir, kind: w.kind, id: w.id, text }, files);
        if (to.files) letGo(text);
        await settled(cfg, w, at, shown, `✓ 你答：${short(text, 400)}`);
        await reply(cfg, line);
        return true;
      }
      const choice = !files.length && Object.keys(CHOICE).find((c) => CHOICE[c] === text);
      if (choice) await settled(cfg, w, at, shown, `✓ 你揀咗：${CHOICE[choice]}\n${goal({ dir: w.dir, id: w.id, choice, mark: w.mark })}`);
      else {
        // Not one of the choices: the project hears what they think of it, and the goal goes on waiting.
        const line = say(w.room, text, { sure: true, named: true, re: short(`新目標：${w.text}`, 200), ...(files.length && { files }) });
        if (to.files) letGo(text);
        if (line) await reply(cfg, line);
      }
    } catch (e) { await reply(cfg, why(e)); }
    return true;
  }

  // ── What they attached ──
  const JOINS = 10 * 60e3;
  const NOT_PASSED = '（附件未交俾任何人。）';
  // Pictures and files without a word: kept back for the message that says what they are.
  const held = () => { const p = load().pending; return p && clock() - p.at < JOINS ? p.files : []; };
  const letGo = (text) => { if (load().pending && !saysSecret(text)) write(stateFile(), { ...load(), pending: undefined }); };
  // Takes in what is attached. One that cannot be taken holds back the whole message: words about a picture nobody can
  // see help nobody. That is told, and null comes back.
  async function takeIn(cfg, msgs) {
    const files = [];
    for (const a of msgs.map(attachment).filter(Boolean)) {
      try {
        if (a.size > FILE_MOST) throw Object.assign(new Error('too big'), { big: true });
        files.push(keepIncoming(await download(cfg.token, a.id), a.name));
      } catch (e) {
        if (!e.big) console.error(e.message);
        await reply(cfg, e.big ? '個檔案太大（最多 20 MB），所以成句都未交出去。縮細啲再傳，或者淨係打字講。' : /[一-鿿]/.test(e.message) ? e.message : '⚠️ 附件攞唔到，所以成句都未交出去。請再傳一次。');
        return null;
      }
    }
    return files;
  }
  // Asked once: more that comes while it waits joins the same.
  async function askWhat(cfg, msg, files, what_ = `${files.some((f) => isPicture(f.name)) ? '呢張係咩' : '呢個檔案係咩'}，想點`) {
    const before = held();
    const replied = msg.reply_to_message?.message_id;
    const to = load().replyTo?.[replied];
    write(stateFile(), { ...load(), pending: { at: clock(), files: [...before, ...files] } });
    // It answers a question: so does what they say about it.
    if (to?.key || to?.project) return reply(cfg, '呢張係咩，想點？10 分鐘內覆呢條訊息講。', { reply_markup: { force_reply: true } }, { ...to, ...(to.project && { about: to.files ? to.about : quoted(msg.reply_to_message, to.about) }), at: to.at || replied, files: true });
    if (!before.length) return reply(cfg, `${what_}？10 分鐘內打字講，我一齊交出去。`);
  }

  // ── What it remembers ──
  // "記憶", "記憶 Shop", "記憶 付款", "記憶 Shop 付款". Each message keeps which items it shows (replyTo: { mem }), so its
  // buttons always mean what stands next to them.
  const MEMORY = /^(?:記憶|\/memory)(?:\s*[:：]\s*|\s+|$)([\s\S]*)$/;
  const memoryLines = (items) => ({
    lines: items.map((m, i) => (m ? `${i + 1}. ${m.removed ? `〔${m.removed}〕` : ''}【${m.project}】${m.kind}：${short(m.text, 200)}${m.date ? `（${m.date}）` : ''}` : `${i + 1}. （搵唔返）`)),
    reply_markup: { inline_keyboard: rowsOf(items.map((m, i) => m && (m.removed ? m.back && { text: `↩️ ${i + 1} 復原`, callback_data: `m:${i}:active` } : { text: `🗑 ${i + 1}`, callback_data: `m:${i}:forgotten` })).filter(Boolean), 4) },
  });
  async function showMemory(cfg, asked) {
    const named = projects().find(({ name }) => asked.toLowerCase() === name.toLowerCase() || asked.toLowerCase().startsWith(`${name.toLowerCase()} `));
    const q = named ? asked.slice(named.name.length).trim() : asked;
    const { items, more } = remembered({ project: named ? named.name : '*', q, most: PAGE });
    if (!items.length) return reply(cfg, q ? `記憶入面搵唔到「${short(q, 60)}」。` : '未記住任何嘢。');
    const { lines, reply_markup } = memoryLines(items);
    return reply(cfg, [`🧠 記住咗${named ? `（${named.name}）` : ''}${q ? `，同「${short(q, 60)}」有關` : ''}：`, ...lines, more ? `…仲有 ${more} 樣。打「記憶 」加個字搵。` : '', '撳 🗑 就唔再記住，之後可以復原。'].filter(Boolean).join('\n'), { reply_markup }, { mem: items.map((m) => [m.dir, m.id]) });
  }
  // Under a line that says 取代: the old item comes back, and what took its place goes.
  const undoButtons = (refs) => ({ reply_markup: { inline_keyboard: rowsOf(refs.map((_, i) => ({ text: `↩️ ${refs.length > 1 ? `${i + 1} ` : ''}用返舊嗰樣`, callback_data: `m:${i}:active` })), 2) } });
  async function pressMemory(cfg, q, msg) {
    const [, i, status] = String(q.data).split(':');
    const { mem, undo } = load().replyTo?.[msg.message_id] || {};
    const refs = mem || undo;
    const toast = (text) => api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id, ...(text && { text: short(text, 150) }) }).catch(() => {});
    if (!refs?.[i]) { await toast(); return reply(cfg, '呢張清單太舊。打「記憶」睇新嘅。'); }
    let line;
    try { line = changeMemory({ dir: refs[i][0], id: refs[i][1], status }); } catch (e) { await toast(); return reply(cfg, why(e)); }
    await toast(line);
    const others = (msg.reply_markup?.inline_keyboard || []).flat().filter((b) => b.callback_data !== q.data);
    if (!mem) return api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: msg.message_id, text: `${msg.text || ''}\n\n${line}`.slice(0, 4000), ...(others.length && { reply_markup: { inline_keyboard: rowsOf(others, 2) } }) }).catch((e) => { if (!/not modified/.test(e.message)) throw e; });
    const { lines, reply_markup } = memoryLines(remembered({ project: '*', refs }));
    const text = [`🧠 記憶：`, ...lines, line].join('\n');
    return api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: msg.message_id, text: whole(text.slice(0, 4000)), reply_markup }).catch((e) => { if (!/not modified/.test(e.message)) throw e; });
  }

  // Tell the founder what changed without being asked: a chat that worked a while has stopped, a chat is asking
  // something, and a short brief every morning. At night see night.mjs, and never more than a few lines an hour.
  const hourOf = (ms) => new Date(ms).getHours();
  const SLEPT = 10 * 60e3; // so long without a look: the Mac was asleep, or off
  const LISTED = 40; // as many as the morning tells of the night, and of what was too much the day before
  function pushNews() {
    const state = load();
    const t = clock();
    const rooms = overview();
    const wait = atLaptop() ? LAPTOP_WAIT : 0;
    const watch = { ...state.watch };
    const stopped = { ...state.stopped };
    const asked = { ...state.askedKeys };
    const direct = { ...state.direct };
    const waiting = new Map();
    const first = state.watch === undefined;
    const live = new Set();
    const ending = new Set(); // it has stopped, and only the app has not closed its turn yet
    for (const r of rooms) for (const c of r.project.working) {
      if (c.ending) { ending.add(c.id); continue; }
      live.add(c.id);
      delete stopped[c.id];
      watch[c.id] = { ...watch[c.id], since: watch[c.id]?.since || t, last: t, title: c.title, doing: c.doing, project: r.name };
    }
    // A chat that worked a while and then stopped. Not while the Mac slept: what worked until then gets time to show itself.
    const slept = t - (state.lookedAt || t) > SLEPT;
    for (const [id, w] of Object.entries(watch)) {
      if (slept && !live.has(id)) watch[id] = { ...w, since: w.since + t - w.last, last: t, woke: t };
      else if (live.has(id)) delete w.woke;
      if (live.has(id) || ending.has(id) || t - watch[id].last < (w.woke ? SLEPT : 20e3)) continue;
      delete watch[id];
      if (w.last - w.since >= 90e3 && !first) stopped[id] = { at: w.last, project: w.project, title: w.title, doing: w.doing };
    }
    // What waits for their words: kept until it has waited long enough, and dropped the moment it is answered. What was
    // there before the first look is only counted.
    let old = 0;
    // absent: told, and then no longer waiting (answered on the page, or in the chat itself). Asked after that it is a new
    // question, though its words are the same; a chat that asks it over and over is told once in ten minutes.
    const open = new Set(rooms.flatMap((r) => (r.waiting || []).map((w) => w.key)));
    const absent = Object.fromEntries(Object.keys(asked).filter((k) => state.absent?.[k] || !open.has(k)).map((k) => [k, state.absent?.[k] || t]));
    for (const r of rooms) for (const w of r.waiting || []) {
      if (w.kind === 'chat' && asked[w.key]) delete stopped[w.id];
      if (absent[w.key] && w.atMs > absent[w.key] && t - asked[w.key] >= 10 * 60e3) { delete asked[w.key]; delete absent[w.key]; }
      if (asked[w.key]) continue;
      if (!state.askedKeys) { asked[w.key] = t; old += 1; continue; }
      if (w.kind === 'chat' && Object.values(direct).some((d) => d.id === w.id && w.atMs < d.at + 2 * 60e3)) { asked[w.key] = t; continue; }
      waiting.set(w.key, { w, name: r.name, since: state.waitAsk?.[w.key]?.since || t });
      if (w.kind === 'chat') delete stopped[w.id]; // the question says that it stopped
    }
    const mins = (ms) => Math.max(1, Math.round(ms / 60e3));
    const said = Object.assign({}, ...rooms.map((r) => r.project.said || {}));
    const broke = Object.assign({}, ...rooms.map((r) => r.project.broke || {}));
    const stuck = new Map(rooms.flatMap((r) => r.waiting || []).filter((w) => w.told).map((w) => [w.told, w.key]));
    const lines = []; // needs: it waits on the founder
    const last = (doing) => (doing ? `\n最後做咗：${String(doing).replace(/^Finished: /, '').slice(0, 140)}` : '');
    const night = isNight(t);
    const kept = [...(state.night || [])]; // for the morning
    // How each 做到完 ended, and what War Room tells by itself. A goal that is being worked on again is old news. At
    // night only what needs the founder is sent (without a sound); the rest waits for the morning.
    const ended = goalNews();
    const top = ended.reduce((n, x) => Math.max(n, x.id), 0);
    const goalSeen = state.goalSeen ?? top;
    const goals = [...(state.goals || []), ...ended.filter((x) => x.id > goalSeen)].filter((g) => g.kind === 'line' || !live.has(g.chat));
    const goalsLater = [];
    const files = [];
    for (const g of goals) {
      delete stopped[g.chat];
      delete watch[g.chat];
      if (g.kind === 'silent') continue;
      if (wait && t - g.at < wait && !night && !g.onTime) { goalsLater.push(g); continue; }
      if (g.kind === 'file') { files.push(...g.files.map((file, i) => ({ text: i ? '' : newsText(g), file, to: { project: g.project, about: g.text }, later: true }))); continue; }
      // About a chat whose turn broke off: not when it works again by now.
      if (g.kind === 'line' && g.dir && !broke[g.chat] && !String(g.key).startsWith('stalled:')) continue;
      // A task that failed too often stands in "waiting" too: one message for both, or none once it is answered.
      const task = stuck.get(g.key);
      if (!task && String(g.key).startsWith('stuck:')) continue;
      if (task) { waiting.delete(task); asked[task] = t; }
      const asks = ['waiting', 'paused'].includes(g.kind);
      const line = { text: newsText(g), needs: asks || g.needs === true };
      if (g.project) line.to = of(g.project, line.text);
      if (task) Object.assign(line, { to: { key: task }, extra: { reply_markup: { inline_keyboard: [[{ text: '✍️ 自己答', callback_data: `w:${task}:own` }]] } } });
      if (g.undo) Object.assign(line, { to: { ...line.to, undo: [g.undo] }, extra: { ...undoButtons([g.undo]), disable_notification: true } });
      if (g.kind === 'line' && g.chat && g.dir) {
        // About one chat: the answer goes to that chat.
        const key = hashOf(`${g.dir}|${g.chat}`);
        direct[key] = { key, kind: 'chat', dir: g.dir, id: g.chat, who: g.title, text: line.text, shown: line.text, at: g.at, suggested: '繼續' };
        Object.assign(line, { to: { key }, extra: { reply_markup: { inline_keyboard: [[{ text: '▶️ 繼續', callback_data: `w:${key}:sug` }, { text: '✍️ 自己答', callback_data: `w:${key}:own` }]] } } });
      }
      if (asks && g.dir) {
        // It says what the chat needs, so it can be answered like any other question: the answer goes to that chat.
        const paused = g.kind === 'paused'; // its buttons are its own, whatever else the app lists for that chat
        let key = !paused && [...waiting.values()].find(({ w }) => w.kind === 'chat' && w.id === g.chat)?.w.key;
        if (!key) { key = hashOf(`${g.dir}|${g.chat}|${g.since}`); direct[key] = { key, kind: 'chat', dir: g.dir, id: g.chat, who: g.title, text: g.words || g.goal || '', shown: line.text, at: g.at, ...(paused && { suggested: '繼續', since: g.since }) }; }
        if (g.kind === 'waiting' && !g.did && rooms.some((r) => askedBefore(r.waiting || [], g.chat, g.words))) continue;
        const button = (text, act) => ({ text, callback_data: `w:${key}:${act}` });
        Object.assign(line, { to: { key }, extra: { reply_markup: { inline_keyboard: [paused ? [button('▶️ 繼續', 'sug'), button('⏹ 停', 'stop')] : [button('✍️ 自己答', 'own')]] } } });
      }
      if (night) kept.push(line.text);
      if (!night || line.needs) lines.push(line);
    }
    // Told, or about to be, with how its goal ended.
    for (const [key, { w }] of waiting) if (w.kind === 'chat' && goals.some((g) => ['waiting', 'paused'].includes(g.kind) && (g.chat === w.id || g.title === w.who))) { waiting.delete(key); asked[key] = t; }
    for (const [id, s] of Object.entries(stopped)) {
      if (t - s.at < wait) continue;
      delete stopped[id];
      // Its turn broke off. With work left undone that is told on its own (rounds.mjs), else it is said here.
      if (broke[id] === 'told') continue;
      if (broke[id]) {
        const text = broke[id] === 'limit' ? `⛽️ 【${s.project}】${s.title} 撞到用量上限，停咗。` : `⚠️ 【${s.project}】${s.title} 中途斷咗。`;
        if (night) kept.push(text); else lines.push({ text, to: of(s.project, text) });
        continue;
      }
      const next = rooms.find((r) => r.name === s.project)?.project.next;
      const text = `✅ 【${s.project}】${s.title} 停咗${wait ? ` ${mins(t - s.at)} 分鐘` : ''}${said[id] ? `\n佢話：${said[id]}` : last(s.doing)}${next ? `\n項目下一步：${String(next).slice(0, 140)}` : ''}`;
      // Most of what comes in a day is this, and none of it asks for anything: no sound.
      if (night) kept.push(text); else lines.push({ text, to: of(s.project, text), extra: { disable_notification: true } });
    }
    if (old) lines.push({ needs: true, text: `🙋 有 ${old} 樣之前問落、等緊你答或者揀。撳「${KEYS.today}」，再撳個項目睇。` });
    for (const [key, { w, name, since }] of waiting) {
      if (t - since < wait) continue;
      waiting.delete(key);
      asked[key] = t;
      const { text, reply_markup } = waitMessage(name, w, wait ? `（已等 ${mins(t - since)} 分鐘）` : '');
      lines.push({ needs: true, text, extra: { reply_markup }, to: { key } });
    }
    for (const k of Object.keys(asked).slice(0, Math.max(0, Object.keys(asked).length - 300))) delete asked[k];
    // At most 6 an hour of what needs nothing; the rest wait for the next day's brief.
    const hour = Math.floor(t / 3600e3);
    const sentThisHour = state.hour === hour ? state.hourCount || 0 : 0;
    let left = 6 - sentThisHour;
    const out = lines.filter((l) => l.needs || (left -= 1) >= 0);
    const over = [...(state.over || []), ...lines.filter((l) => !out.includes(l)).map((l) => ({ day: new Date(t).toDateString(), text: l.text }))];
    const asleep = [...new Set(kept)];
    // What is let go here is at least counted in the morning.
    const lost = { night: (state.lost?.night || 0) + Math.max(0, asleep.length - LISTED), over: (state.lost?.over || 0) + Math.max(0, over.length - LISTED) };
    write(stateFile(), queued({ ...load(), lookedAt: t, watch, stopped, askedGroups: undefined, askedKeys: asked, absent, direct: Object.fromEntries(Object.entries(direct).slice(-50)), waitAsk: Object.fromEntries([...waiting].map(([key, { since }]) => [key, { since }])), hour, hourCount: sentThisHour + out.filter((l) => !l.needs).length, goalSeen: ended.length ? top : goalSeen, goals: goalsLater, night: asleep.slice(-LISTED), over: over.slice(-LISTED), lost },
      [...out.map((l) => ({ text: l.text, extra: l.extra, to: l.to, later: !l.needs })), ...files]));
  }

  // Once a day, after the brief hour: where each project is, and what to do first.
  async function maybeBrief(cfg) {
    const t = clock();
    const at = cfg.briefHour === undefined ? 8 : cfg.briefHour;
    const day = new Date(t).toDateString();
    const night = load().night || [];
    const over = (load().over || []).filter((x) => x.day !== day);
    if (isNight(t) || load().briefDay === day || hourOf(t) >= 20) return;
    // With the brief off, only something that was not told yet is worth a message.
    if (at === false ? !night.length && !over.length : hourOf(t) < at) return;
    let brief = '';
    if (at !== false) {
      // Before the paid call: if this fails, the call is not made again every round.
      const facts = { projects: projects(), reminders: reminders(), jobs: failing(), nowMs: t };
      let advice = '';
      try { advice = await advise(); } catch (e) { console.error(e.message); }
      brief = briefText({ ...facts, advice });
    }
    const { lost } = load();
    const listed = (head, list, more) => (list.length ? [head, more ? `（仲有 ${more} 樣更早嘅，冇留低。）` : null, ...list.map((x) => x.slice(0, 420))].filter(Boolean).join('\n\n') : '');
    const texts = [listed('🌙 你瞓咗之後：', night, lost?.night), listed('📋 之前太多嘢，未講嘅：', over.map((x) => x.text), lost?.over), brief].filter(Boolean);
    write(stateFile(), queued({ ...load(), briefDay: day, night: [], lost: undefined, over: (load().over || []).filter((x) => x.day === day) }, texts.map((text) => ({ text }))));
    if (brief) try { addToThread({ from: 'it', kind: 'news', project: 'War Room', text: brief }); } catch (e) { console.error(e.message); }
  }

  // What came back since last time. The first time, only remember where the thread is: no old history.
  function pushReplies() {
    const all = news();
    const top = all.reduce((n, e) => Math.max(n, e.id), 0);
    const told = load().told;
    // Ahead of the thread: it went back to an older copy of itself (see shared.mjs), and its numbers with it.
    if (told === undefined || (all.length && told > top)) return void write(stateFile(), { ...load(), told: top });
    const fresh = all.filter((x) => x.kind === 'reply' && x.id > told);
    if (fresh.length) write(stateFile(), queued({ ...load(), told: fresh.at(-1).id }, fresh.map((e) => `【${e.project}】${e.text}`).map((text, i) => ({ text, to: { ...of(fresh[i].project, text), ...(fresh[i].undo && { undo: fresh[i].undo }) }, ...(fresh[i].undo && { extra: undoButtons(fresh[i].undo) }) }))));
  }

  // Turning everything down is always safe: nothing runs because of it. One button, so it is never by accident.
  // The whole message, or it is an order about something else ("清走首頁啲舊相").
  const WAITS = '(?:等緊我?批?|等我?批|未批)';
  const CLEAR = new RegExp(['\\/?clear', '清[舊空]?',
    '(?:please )?(?=.*(?:wait|pending|request|approval))(?:clear|remove|delete)(?: (?:all|the|my|a|old|waiting|pending|requests?|approvals?|things?|ones?|everything|what(?: is|\'s)))+(?: please)?',
    `(?:唔該)?(?:幫我)?清[走空晒理]*啲?(?:所有|全部)?舊?啲?(?:${WAITS}嘅?嘢?|嘅?請求|${WAITS}嘅?請求)(?:啦|喇|呀|吖|唔該)?`].map((x) => `^(?:${x})[.。!！]?$`).join('|'), 'i');
  const RULE = /^(?:規矩|\/rule|rule)\s*[:：]?\s+([\s\S]+)$|^規矩\s*[:：]\s*([\s\S]+)$/;
  const [AWAY, LAPTOP, AUTO] = [/^(\/away|出門|唔喺度)$/, /^(\/laptop|喺電腦前|返工)$/, /^(\/auto|自動)$/];
  const LIST = /^(\/list|等我批|批|有咩要批)$/;
  const isCommand = (text) => ['狀態', '規矩', '今日'].includes(text) || [RULE, AWAY, LAPTOP, AUTO, LIST, MEMORY, CLEAR].some((x) => x.test(text));

  // ── Choosing: the list of everything waiting, and the items inside one delete ──
  // Its button turns down what was waiting when it was drawn, and nothing that came in since.
  const allOf = (asks) => hashOf(asks.map((a) => a.key).sort().join(), 10);
  function clearView(note = '') {
    const all = allAsks();
    const rules = all.filter((a) => a.kind === 'rule').length;
    if (!all.length) return { text: '冇嘢等緊。' };
    return { text: [note, `有 ${all.length} 樣等緊你${rules ? `（包括 ${rules} 條新規矩提議）` : ''}。全部當「唔准」清走？`].filter(Boolean).join('\n'), reply_markup: { inline_keyboard: [[{ text: `🧹 清走 ${all.length} 個`, callback_data: `clear:${allOf(all)}` }]] } };
  }
  function pressClear(mark) {
    const all = allAsks();
    if (allOf(all) !== mark) return clearView('等緊你嘅嘢啱啱變咗，睇多次先。');
    let done = 0;
    for (const { dir, id } of all) try { decide({ dir, id, yes: false }); done += 1; } catch (e) { console.error(e.message); }
    return { text: `🧹 清咗 ${done} 個。` };
  }
  // What is ticked belongs to one message, so an older copy of the list never acts on ticks it does not show.
  const PAGE = 8;
  const keyOf = (dir, ap) => crypto.createHash('sha256').update(`${dir}|${ap.id}|${ap.askedMs}`).digest('hex').slice(0, 16);
  const allAsks = () => overview().flatMap((r) => r.approvals.map((ap) => ({ ...ap, dir: ap.dir || r.dir, room: r.name })))
    .map((ap) => ({ ...ap, reasons: ap.reasons || [], key: keyOf(ap.dir, ap) })).reverse()
    .sort((a, b) => !!a.way - !!b.way || (a.kind === 'rule') - (b.kind === 'rule') || (b.askedMs || 0) - (a.askedMs || 0));
  const findAsk = (key) => {
    const old = load().sent[key];
    return allAsks().find((a) => a.key === key || (old && a.dir === old.dir && a.id === old.id));
  };
  const locked = (ap) => atTheComputer(ap.reasons);
  const what = (ap) => (ap.way ? `新做法「${short(clean(ap.way))}」` : ap.kind === 'rule' ? '新規矩' : ap.reasons.length ? shortWhatAll(ap.reasons) : wordsOf(ap));
  const ticks = (id) => load().ticks?.[id] || [];
  const setTicks = (id, list) => {
    const all = { ...load().ticks };
    delete all[id];
    if (list.length) all[id] = list;
    write(stateFile(), { ...load(), ticks: Object.fromEntries(Object.entries(all).slice(-40)) });
  };
  const since = (ms) => { const m = Math.max(1, Math.round((clock() - ms) / 60e3)); return m < 60 ? `${m} 分鐘` : m < 1440 ? `${Math.round(m / 60)} 個鐘` : `${Math.round(m / 1440)} 日`; };

  // Too long for the list: it is read in a message of its own first.
  const RULE_SHOWN = 200;
  const toRead = (ap) => !!ap.way || (ap.kind === 'rule' && String(ap.title).length > RULE_SHOWN) || clean(ap.says || '').length > SAID_SHOWN
    || (speaks(ap, ap.reasons) && (!saidBy(ap).all || saidBy(ap).text.length > SAID_SHOWN));
  function lineOf(a, i) {
    const items = a.items || [];
    const line = a.way ? `${what(a)}（撳「睇晒」先准得）` : a.kind === 'rule' ? `新規矩：${whole(String(a.title).slice(0, RULE_SHOWN))}${toRead(a) ? '…（撳「睇晒」先准得）' : ''}` : `${what(a)}${items.length ? `：${items.slice(0, LIST_ITEMS).map(nameOf).join('、')}${items.length > LIST_ITEMS ? ` …共 ${items.length} 樣（撳「逐樣揀」先准得）` : ''}` : ''}`;
    return [`${i + 1}. 【${a.room}】${line}`, `     ${String(a.who || '').slice(0, 40)}${a.askedMs ? ` · 等咗 ${since(a.askedMs)}` : ''}`, speaks(a, a.reasons) && a.reasons.length ? `     個 chat 話：${wordsOf(a)}` : null, a.says ? `     ${cutTo(clean(a.says), SAID_SHOWN)}` : null,
      !a.way && a.kind !== 'rule' && toRead(a) && !locked(a) ? '     （撳「睇晒」先准得）' : null,
      unseenDelete(a, a.reasons) ? `     ${BLIND}` : null, locked(a) ? '     🔒 要返電腦批（呢度只可以唔准）' : null].filter(Boolean).join('\n');
  }
  // As many as fit in one message, the newest first: what is not shown cannot be ticked.
  function shownOf(all, note = '') {
    let room = ONE_MESSAGE - 100 - note.length;
    return all.slice(0, PAGE).filter((a, i) => { room -= lineOf(a, i).length + 5; return !i || room >= 0; });
  }

  // Everything waiting, numbered; tap numbers to tick, then one button for all the ticked ones.
  function listView(messageId, note = '') {
    const all = allAsks();
    const shown = shownOf(all, note);
    if (!shown.length) return { text: [note, '👍 冇嘢等你批。'].filter(Boolean).join('\n\n'), reply_markup: { inline_keyboard: [[{ text: '🔄 再睇', callback_data: 'list' }]] } };
    const on = ticks(messageId).filter((k) => shown.some((a) => a.key === k));
    // Newer ones can push a ticked one off the list: what is not shown is not ticked.
    if (on.length !== ticks(messageId).length) setTicks(messageId, on);
    const lines = shown.map((a, i) => `${on.includes(a.key) ? '☑️' : '▫️'} ${lineOf(a, i)}`);
    const tick = shown.map((a, i) => ({ text: `${on.includes(a.key) ? '☑️' : '▫️'} ${i + 1}`, callback_data: `t:${a.key}` }));
    const picks = shown.map((a, i) => ({ a, i })).filter(({ a }) => toRead(a) || ((a.items?.length || 0) > 1 && !locked(a))).map(({ a, i }) => ({ text: toRead(a) ? `📖 ${i + 1} 睇晒` : `🔍 ${i + 1} 逐樣揀`, callback_data: `open:${a.key}` }));
    const act = on.length ? [[{ text: `✅ 准 ${on.length} 樣`, callback_data: 'ly' }, { text: `❌ 唔准 ${on.length} 樣`, callback_data: 'ln' }]] : [];
    const every = { text: on.length === shown.length ? '▫️ 全部唔揀' : '☑️ 揀晒', callback_data: on.length === shown.length ? 'none' : `all:${crypto.createHash('sha256').update(shown.map((a) => a.key).join()).digest('hex').slice(0, 10)}` };
    return {
      text: [note, `📋 有 ${all.length} 樣等你${all.length > shown.length ? `（呢度係最新嗰 ${shown.length} 樣）` : ''}。撳數字揀，再撳准定唔准：`, ...lines].filter(Boolean).join('\n\n'),
      reply_markup: { inline_keyboard: [...rowsOf(tick, 4), ...rowsOf(picks, 2), ...act, [every, { text: '🔄 更新', callback_data: 'list' }]] },
    };
  }

  // The items of one delete, a page at a time. The mark in each button ties it to this exact list of items.
  const markOf = (ap) => crypto.createHash('sha256').update((ap.items || []).map((x) => x.path).join('\n')).digest('hex').slice(0, 8);
  function pickView(messageId, ap, page, note = '') {
    const items = ap.items || [];
    const pages = Math.max(1, Math.ceil(items.length / PAGE));
    const p = Math.min(Math.max(0, Number(page) || 0), pages - 1);
    const on = ticks(messageId).filter((x) => items.some((i) => i.path === x));
    const mark = markOf(ap);
    const here = items.slice(p * PAGE, p * PAGE + PAGE).map((x, n) => ({ x, i: p * PAGE + n }));
    const nav = pages > 1 ? [[p > 0 ? { text: '◀️ 上頁', callback_data: `pick:${ap.key}:${p - 1}` } : null, p < pages - 1 ? { text: '下頁 ▶️', callback_data: `pick:${ap.key}:${p + 1}` } : null].filter(Boolean)] : [];
    return {
      text: [note, `【${ap.room}】${ap.who || ''}\n${what(ap)}：揀邊樣可以刪（會先留副本）${pages > 1 ? `　第 ${p + 1}/${pages} 頁` : ''}`,
        here.map(({ x, i }) => `${on.includes(x.path) ? '☑️' : '▫️'} ${i + 1}. ${nameOf(x)}`).join('\n'),
        on.length ? `揀咗 ${on.length} 樣：${on.map((o) => items.findIndex((x) => x.path === o) + 1).sort((a, b) => a - b).join('、')}。其他唔會刪。` : null].filter(Boolean).join('\n\n'),
      reply_markup: { inline_keyboard: [
        ...rowsOf(here.map(({ x, i }) => ({ text: `${on.includes(x.path) ? '☑️' : '▫️'} ${i + 1}`, callback_data: `it:${ap.key}:${mark}:${i}` })), 4), ...nav,
        [...(on.length ? [{ text: `✅ 淨係准呢 ${on.length} 樣`, callback_data: `ok:${ap.key}:${mark}` }] : []), { text: '❌ 全部唔准', callback_data: `n:${ap.key}` }],
        [{ text: '⬅️ 返回', callback_data: `back:${ap.key}` }],
      ] },
    };
  }
  const modeView = () => ({
    text: `🔔 提醒模式\n${modeText()}`,
    reply_markup: { inline_keyboard: [['auto', '自動'], ['away', '出門：即刻話我知'], ['laptop', '喺電腦前：15 分鐘先提']].map(([m, label]) => [{ text: `${mode() === m ? '✅ ' : ''}${label}`, callback_data: `mode:${m}` }]) },
  });
  // A chat on a 做到完 can be stopped from here.
  const onGoal = () => [...new Map(projects().flatMap(({ rooms }) => rooms.flatMap((r) => r.project.working)).filter((c) => c.stop).map((c) => [hashOf(`${c.stop}|${c.id}|${c.since}`), c]))];
  const statusView = (note = '') => ({ text: [note, status()].filter(Boolean).join('\n\n'), reply_markup: { inline_keyboard: [...onGoal().slice(0, 10).map(([key, c]) => [{ text: `⏹ 停「${short(c.title, 30)}」`, callback_data: `stop:${key}` }]), [{ text: '🔄 更新', callback_data: 'status' }]] } });
  function pressStop(key) {
    const c = onGoal().find(([k]) => k === key)?.[1];
    if (!c) return '嗰樣嘢已經停咗或者完咗。';
    try { return `⏹ 「${short(c.title, 40)}」：${stop({ dir: c.stop, id: c.id, since: c.since })}`; } catch (e) { return why(e); }
  }

  // Returns the new look of the message for a button of the views above, or null for the other buttons.
  function press(id, data) {
    const [act, key, a, b] = data.split(':');
    if (act === 'list') return listView(id);
    if (act === 'status') return statusView();
    if (act === 'clear') return pressClear(key);
    if (act === 'stop') return statusView(pressStop(key));
    if (act === 'today') return todayView();
    if (act === 'rem') return todayView(pressReminder(key));
    if (act === 'p') { const p = projects().find((x) => markOfProject(x.name) === key); return p ? projectText(p) : todayView(); }
    if (act === 'mode') { if (['auto', 'away', 'laptop'].includes(key)) write(stateFile(), { ...load(), mode: key }); return modeView(); }
    if (act === 'none') { setTicks(id, []); return listView(id); }
    if (act === 'all') {
      const shown = shownOf(allAsks()).map((x) => x.key);
      // Something came in since this list was drawn: show it first, tick nothing unseen.
      if (crypto.createHash('sha256').update(shown.join()).digest('hex').slice(0, 10) !== key) return listView(id, '清單啱啱變咗，睇多次先。');
      setTicks(id, shown);
      return listView(id);
    }
    if (act === 't') {
      if (!allAsks().some((x) => x.key === key)) return listView(id, '嗰樣已經處理咗或者過期。');
      const on = ticks(id);
      setTicks(id, on.includes(key) ? on.filter((k) => k !== key) : [...on, key]);
      return listView(id);
    }
    if (act === 'ly' || act === 'ln') {
      const yes = act === 'ly';
      let done = 0;
      const notes = [];
      for (const k of ticks(id)) {
        const ap = allAsks().find((x) => x.key === k);
        if (!ap) { notes.push('有一樣已經處理咗或者過期。'); continue; }
        const name = `【${ap.room}】${what(ap)}`;
        if (yes && locked(ap)) { notes.push(`🔒 ${name} 要返電腦批。`); continue; }
        if (yes && toRead(ap)) { notes.push(`${name} 要撳「睇晒」先准得。`); continue; }
        if (yes && (ap.items?.length || 0) > LIST_ITEMS) { notes.push(`${name} 太多樣，要「逐樣揀」。`); continue; }
        try { decide({ dir: ap.dir, id: ap.id, yes }); done += 1; } catch (e) { notes.push(`${name}：${e.message}`); }
      }
      setTicks(id, []);
      return listView(id, [done ? `${yes ? '✅ 准咗' : '❌ 拒絕咗'} ${done} 樣。` : null, ...notes].filter(Boolean).join('\n') || '你未揀。');
    }
    if (!['pick', 'it', 'ok', 'back'].includes(act)) return null;
    const ap = findAsk(key);
    if (!ap) { setTicks(id, []); return { text: '呢個請求已經處理咗或者過期。' }; }
    if (act === 'back') { setTicks(id, []); return askMessage({ name: ap.room }, ap, ap.reasons, ap.key); }
    if (locked(ap) || !ap.items?.length) return askMessage({ name: ap.room }, ap, ap.reasons, ap.key);
    if (act === 'pick') return pickView(id, ap, a);
    if (a !== markOf(ap)) { setTicks(id, []); return pickView(id, ap, 0, '清單啱啱變咗，請再揀。'); }
    if (act === 'it') {
      const item = ap.items[Number(b)];
      if (!item) return pickView(id, ap, 0);
      const on = ticks(id);
      setTicks(id, on.includes(item.path) ? on.filter((x) => x !== item.path) : [...on, item.path]);
      return pickView(id, ap, Math.floor(Number(b) / PAGE));
    }
    const chosen = ticks(id).filter((x) => ap.items.some((i) => i.path === x));
    if (!chosen.length) return pickView(id, ap, 0, '你未揀。');
    decide({ dir: ap.dir, id: ap.id, yes: true, items: chosen });
    setTicks(id, []);
    return { text: `【${ap.room}】✅ 淨係准刪呢 ${chosen.length} 樣：\n${ap.items.filter((x) => chosen.includes(x.path)).map((x) => `• ${nameOf(x)}`).join('\n')}\n\n其他唔會刪。個 chat 會自己繼續（部 Mac 同 Claude 要開住）。` };
  }

  async function handle(cfg, update) {
    const q = update.callback_query;
    const msg = q ? q.message : update.message;
    const from = q ? q.from : msg?.from;
    // Only the founder, in their own private chat with the bot.
    if (!msg || String(from?.id) !== String(cfg.chatId) || String(msg.chat?.id) !== String(cfg.chatId)) return;
    if (q) {
      const show = (view) => api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: msg.message_id, ...view, text: view.text.slice(0, 4000) }).catch((e) => { if (!/not modified/.test(e.message)) throw e; });
      const [yn, key] = String(q.data || '').split(':');
      if (yn === 'w') return void await pressWaiting(cfg, q, msg);
      if (yn === 'm') return void await pressMemory(cfg, q, msg);
      if (yn === 'c') {
        await api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
        return void await askCard(cfg, key);
      }
      if (yn === 'open') { // from the list: the request gets a message of its own to choose in
        const ap = findAsk(key);
        await api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
        if (!ap) return void await show(listView(msg.message_id, '嗰樣已經處理咗或者過期。'));
        const view = toRead(ap) ? askMessage({ name: ap.room }, ap, ap.reasons, ap.key) : pickView(0, ap, 0);
        return void await reply(cfg, view.text, { reply_markup: view.reply_markup });
      }
      let view = null;
      try { view = press(msg.message_id, String(q.data || '')); } catch (e) { view = { text: `${msg.text || ''}\n\n${e.message}` }; }
      if (view) {
        await api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
        return void await show(view);
      }
      const target = load().sent[key] || findAsk(key);
      let result = '呢個請求搵唔到。';
      if (yn === 'rule') {
        const pending = load().rules?.[key];
        if (pending) {
          // A button sent before v0.36 says neither which projects nor the name, only the folders: it meant that project.
          const project = pending.project || projects().find((p) => p.rooms.some((r) => pending.dirs?.includes(r.dir)))?.name;
          try { result = addRule({ text: pending.text, scope: String(q.data).split(':')[2] === 'all' ? 'all' : 'one', project }); } catch (e) { result = why(e); }
          const rules = { ...load().rules };
          delete rules[key];
          write(stateFile(), { ...load(), rules });
        }
      } else if (yn === 'norule') result = '冇記低。';
      else if (target) {
        try {
          const ap = overview().flatMap((r) => r.approvals.map((a) => ({ ...a, dir: a.dir || r.dir, room: r.name }))).find((a) => a.dir === target.dir && a.id === target.id);
          if (!ap) throw new Error('已經處理咗或者過期');
          const yes = yn === 'y';
          // Checked again here: a button is only data, and the same limits hold however it arrives.
          if (yes && (!ap.reasons || !mayAllow(askMessage({ name: ap.room }, ap, ap.reasons, key)))) throw new Error('呢個唔可以喺 Telegram 批');
          decide({ dir: ap.dir, id: ap.id, yes });
          result = ap.way ? (yes ? '✅ 記低咗。做類似嘢嘅 chat 會見到。' : '❌ 冇記低。') : yes ? '✅ 已批。個 chat 會自己繼續（部 Mac 同 Claude 要開住）。' : '❌ 已拒絕。';
        } catch (e) { result = e.message; }
      }
      await api(cfg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
      await api(cfg.token, 'editMessageText', { chat_id: cfg.chatId, message_id: msg.message_id, text: `${msg.text || ''}\n\n${result}` });
      return;
    }
    const text = String(msg.text || msg.caption || '').trim();
    // Several pictures sent together come one by one, and only one of them has the words: they are answered once.
    const album = msg.media_group_id;
    const again = album && load().album === album;
    if (album && !again) write(stateFile(), { ...load(), album });
    const passedOn = msg.passedOn || [];
    const msgs = [...(msg.album || [msg]), ...passedOn];
    const theirs = passedOn.map((m) => m.text || m.caption).filter(Boolean).join('\n\n');
    if (saysSecret(theirs)) return void await reply(cfg, '你轉寄嗰段入面好似有密碼、key 或者卡號，所以冇收，連埋你嗰句都未交出去。');
    // Words with a password in them go nowhere, so what came with them is not fetched.
    const files = saysSecret(text) ? [] : await takeIn(cfg, msgs);
    if (!files) return;
    // What somebody else wrote goes along as a file: it is what the founder's words are about, and no order.
    if (theirs && !saysSecret(text)) files.push(keepIncoming(Buffer.from(theirs), '轉寄.txt'));
    if (text && !passedOn.length && msgs.some((m) => fromOthers(m, cfg.chatId))) {
      if (saysSecret(text)) return void await reply(cfg, '入面好似有密碼、key 或者卡號，所以冇收。');
      return void await askWhat(cfg, msg, [...files, keepIncoming(Buffer.from(text), '轉寄.txt')], '呢段唔係你寫嘅，我唔會當係你叫我做。想點');
    }
    if (!text && files.length) return void await askWhat(cfg, msg, files);
    if (!text) { if (unseen(msg) && !again) await reply(cfg, unseen(msg)); return; }
    const wordsOnly = async () => { if (msgs.some((m) => unseen(m) && !attachment(m))) await reply(cfg, '（淨係收到你打嘅字，附件我睇唔到。）'); };
    if (await answerReply(cfg, msg, text, files)) return void await wordsOnly();
    let passed = false;
    const rule = text.match(RULE);
    if (rule) {
      const list = projects();
      if (!list.length) return void await reply(cfg, '未有項目。');
      // "規矩：Shop：…" names the project; otherwise it is the one they reply to, or spoke of last, here or on the page.
      const spoken = spokenOf(list, (rule[1] || rule[2]).trim());
      const { words } = spoken;
      const project = (!spoken.named && list.find((p) => p.name === repliesTo(msg)?.project)) || spoken.project;
      const body = words.trim();
      if (body.length > RULE_MOST) return void await reply(cfg, `規矩太長（最多 ${RULE_MOST} 字），請寫短啲。`);
      if (saysSecret(body)) return void await reply(cfg, '入面好似有密碼、key 或者卡號，所以冇記低。');
      const key = crypto.randomBytes(8).toString('hex');
      write(stateFile(), { ...load(), rules: { ...load().rules, [key]: { text: body, project: project.name } } });
      await reply(cfg, `新規矩：${body}\n邊度嘅 chat 要跟？`, { reply_markup: { inline_keyboard: [[{ text: `淨係 ${short(project.name, 30)}`, callback_data: `rule:${key}:one` }, { text: '所有項目', callback_data: `rule:${key}:all` }], [{ text: '❌ 唔使', callback_data: `norule:${key}` }]] } });
    } else if ([AWAY, LAPTOP, AUTO].some((x) => x.test(text))) {
      const mode_ = AWAY.test(text) ? 'away' : LAPTOP.test(text) ? 'laptop' : 'auto';
      write(stateFile(), { ...load(), mode: mode_ });
      await reply(cfg, `好。提醒模式：${modeText()}`);
    } else if (text === KEYS.list || LIST.test(text)) {
      const view = listView(0);
      await reply(cfg, view.text, { reply_markup: view.reply_markup });
    } else if (text === KEYS.mode) {
      const view = modeView();
      await reply(cfg, view.text, { reply_markup: view.reply_markup });
    } else if (text === KEYS.status || text === '/status' || text === '狀態') {
      const view = statusView();
      await reply(cfg, view.text, { reply_markup: view.reply_markup });
    } else if (text === '/rule' || text === '規矩') await reply(cfg, '咁打：規矩：你想 chat 跟嘅嘢。跟住揀淨係一個項目，定係所有項目。');
    else if (MEMORY.test(text)) await showMemory(cfg, text.match(MEMORY)[1].trim());
    else if (text === '/today' || text === '今日' || text === KEYS.today) { const view = todayView(); await reply(cfg, view.text, { reply_markup: view.reply_markup }); }
    else if (text === '/start') await reply(cfg, WELCOME, { reply_markup: KEYBOARD });
    else if (CLEAR.test(text)) { const view = clearView(); await reply(cfg, view.text, { reply_markup: view.reply_markup }); } else {
      const now_ = route(text, [...held(), ...files]);
      passed = true;
      letGo(text);
      if (now_) await reply(cfg, now_); else await api(cfg.token, 'sendChatAction', { chat_id: cfg.chatId, action: 'typing' }).catch(() => {});
      await wordsOnly();
    }
    if (files.length && !passed) await reply(cfg, NOT_PASSED);
  }

  // Several pictures sent together come as a message each, and only one of them has the words: they are made one again
  // (msg.album). When the last thing that came is one of those, the others may still be on their way.
  const UPDATES = ['message', 'callback_query'];
  // The same for what they type while forwarding something: it comes first, by itself, and what it is about right after.
  const typed = (m, me) => !!m?.text && String(m.from?.id) === String(me) && !fromOthers(m, me) && !Object.values(KEYS).includes(m.text.trim()) && !/^\//.test(m.text) && !isCommand(m.text.trim());
  const TOGETHER = 3; // seconds
  function withForwards(list, me) {
    const out = [];
    for (const u of list) {
      const [m, before] = [u.message, out.at(-1)];
      const words = before?.message;
      if (m && String(m.from?.id) === String(me) && fromOthers(m, me) && typed(words, me) && Math.abs((m.date || 0) - (words.date || 0)) <= TOGETHER) {
        words.passedOn = [...(words.passedOn || []), ...(m.album || [m])];
        before.last = u.last || u.update_id;
      } else out.push(u);
    }
    return out;
  }
  async function withAlbums(cfg, updates) {
    const all = [...updates];
    const words = (m) => typed(m, cfg.chatId);
    const open = (m) => words(m) || (String(m?.from?.id) === String(cfg.chatId) && (m.media_group_id || (fromOthers(m, cfg.chatId) && all.some((u) => words(u.message)))));
    for (let i = 0; i < 10 && open(all.at(-1)?.message); i += 1) {
      const { update_id: after, message } = all.at(-1);
      // Asked for from the first one again: a higher number would tell Telegram to forget what is not handled yet.
      if (Math.abs(clock() / 1000 - message.date) < TOGETHER) await sleep(1000);
      const more = (await api(cfg.token, 'getUpdates', { offset: all[0].update_id, timeout: 0, allowed_updates: UPDATES }).catch(() => [])).filter((u) => u.update_id > after);
      if (!more.length) break;
      all.push(...more);
    }
    const first = new Map();
    return withForwards(all.filter((u) => {
      const m = u.message;
      if (!m?.media_group_id) return true;
      const key = [m.from?.id, m.chat?.id, m.media_group_id].join('|');
      const f = first.get(key);
      if (!f) { first.set(key, u); m.album = [m]; return true; }
      f.message.album.push(m);
      f.message.caption = [f.message.caption, m.caption].filter(Boolean).join('\n');
      f.message.reply_to_message ||= m.reply_to_message;
      f.last = u.update_id;
      return false;
    }), cfg.chatId);
  }

  // One round: hand over what Telegram holds for us, then tell the founder what is newly waiting.
  async function once({ wait = POLL_SECONDS } = {}) {
    const cfg = telegramConfig();
    if (!cfg) return false;
    let up = await tryFlush(cfg); // when it fails, the rest waits for the next round
    await pushAsks(cfg);
    for (const look of [pushReplies, pushNews]) try { look(); } catch (e) { console.error(e.message); }
    up = up && await tryFlush(cfg);
    try { await maybeBrief(cfg); } catch (e) { console.error(e.message); }
    if (up) await tryFlush(cfg);
    const updates = await api(cfg.token, 'getUpdates', { offset: load().offset, timeout: wait, allowed_updates: UPDATES });
    let read = 0;
    for (const u of await withAlbums(cfg, updates)) {
      // Marked as read first, so one bad message cannot be handled over and over.
      read = Math.max(read, u.last || u.update_id);
      write(stateFile(), { ...load(), offset: read + 1 });
      try { await handle(cfg, u); } catch (e) {
        console.error(e.message);
        if (u.message) await reply(cfg, '⚠️ 呢句未處理到，請再講一次。');
      }
    }
    return true;
  }

  let stopped = false;
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });
  // The "/" menu in Telegram, set once per bot.
  async function menu() {
    const cfg = telegramConfig();
    if (!cfg) return;
    await api(cfg.token, 'setMyCommands', { commands: [{ command: 'list', description: '等我批：揀邊樣准' }, { command: 'today', description: '今日重點' }, { command: 'status', description: '邊個 chat 做緊乜' }, { command: 'memory', description: '記住咗啲乜，同埋唔要邊樣' }, { command: 'clear', description: '清走舊請求' }, { command: 'rule', description: '加一條規矩' }, { command: 'away', description: '出門：即時提我' }, { command: 'laptop', description: '喺電腦前：擺咗 15 分鐘先提' }, { command: 'auto', description: '自動判斷' }] }).catch((e) => console.error(e.message));
    // The buttons only appear with a message, so that message is sent once.
    if (load().keyboard === 1) return;
    try { await send(cfg, WELCOME, { reply_markup: KEYBOARD, disable_notification: isNight(clock()) }); write(stateFile(), { ...load(), keyboard: 1 }); } catch (e) { console.error(e.message); }
  }
  async function run() {
    await menu();
    while (!stopped) {
      try { if (!(await once({ wait: 5 }))) await sleep(5000); } catch (e) { console.error(e.message); await sleep(15000); }
    }
  }
  return { once, run, menu, stop: () => { stopped = true; } };
}
