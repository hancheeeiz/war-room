// One whole day, rehearsed: two projects (one of them in two folders), their chats with the real hook commands as Claude
// Code runs them, a pretend Telegram, secretary, app and clock. What is checked is what the founder reads: every message,
// in order, with its time. One more, one less, or one that says it differently fails here. No model, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const base = path.join(here, '.scratch-day');
fs.rmSync(base, { recursive: true, force: true });
const running = new Set();
const stopAll = () => { for (const c of running) try { c.kill('SIGKILL'); } catch {} };
process.on('exit', () => { stopAll(); try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
fs.mkdirSync(path.join(base, 'home'), { recursive: true });
fs.writeFileSync(path.join(base, 'home', 'config.json'), JSON.stringify({ phoneHub: true })); // as "telegram --on" leaves it
Object.assign(process.env, { WAR_ROOM_HOME: path.join(base, 'home'), WAR_ROOM_APP_DIR: path.join(base, 'app'), WAR_ROOM_NO_PUSH: '1', DAY_CLOCK: path.join(base, 'clock') });

// A Tuesday that is over: files written now are never older than the pretend day (locks go by that).
const { realNow, setClock } = await import('./day-clock.mjs');
const timeOf = (hm, day = 15) => new Date(2026, 11, day, ...hm.split(':').map(Number)).getTime();
setClock(timeOf('08:40'));

const { Store } = await import('../server/store.mjs');
const { callTool } = await import('../server/tools.mjs');
const { fromChat, registerProject } = await import('../server/brain.mjs');
const { register, registered } = await import('../server/engine.mjs');
const hub = await import('../server/hub.mjs');
const { round } = await import('../server/rounds.mjs');
const { readThread } = await import('../server/talk.mjs');
const { useRunner } = await import('../server/secretary.mjs');
const { telegramBot, telegramFile } = await import('../server/telegram.mjs');

// Nothing here waits longer than this for one thing, so a day that goes wrong ends soon, and says where.
const PATIENCE = 20e3;
let done = false;
async function until(what, ok) {
  for (const end = realNow() + PATIENCE; !ok();) {
    if (done || realNow() > end) throw new Error(`waited too long: ${what}\nSo far:\n${heard().join('\n')}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}

// ── The founder's phone ──────────────────────────────
const phone = { got: [], updates: [], n: 0 };
const heard = () => phone.got.map((m) => `${m.at} ${m.text}`);
const last = (word) => { const m = phone.got.findLast((x) => x.text.includes(word)); assert.ok(m, `no message with ${word}:\n${heard().join('\n')}`); return m; };
const buttonsOf = (b) => (b.reply_markup?.inline_keyboard || []).flat();
const telegram = http.createServer(async (req, res) => {
  const parts = [];
  for await (const p of req) parts.push(p);
  const type = req.headers['content-type'];
  const form = /multipart/.test(type);
  const b = form ? Object.fromEntries(await new Response(Buffer.concat(parts), { headers: { 'content-type': type } }).formData()) : JSON.parse(Buffer.concat(parts).toString() || '{}');
  const method = req.url.split('/').pop();
  let result = {};
  if (method === 'getUpdates') result = phone.updates.splice(0);
  if (/^send(Message|Photo|Document)$/.test(method)) {
    result = { message_id: 100 + phone.got.length };
    const now = new Date();
    const at = `${now.getDate() === 15 ? '' : '翌日 '}${[now.getHours(), now.getMinutes()].map((x) => String(x).padStart(2, '0')).join(':')}`;
    phone.got.push({ id: result.message_id, at, text: form ? `${b.photo ? '〔相〕' : '〔檔案〕'}${b.caption || ''}` : b.text, buttons: buttonsOf(b) });
  }
  // What a message says after a button is not a new message: nothing rings.
  if (method.startsWith('editMessage')) Object.assign(phone.got.find((x) => x.id === b.message_id) || {}, { ...(b.text && { now: b.text }), buttons: buttonsOf(b) });
  res.end(JSON.stringify({ ok: true, result }));
});
// Or it hangs up at the moment a next message comes over the same line.
telegram.keepAliveTimeout = 60e3;

// ── The clock, and what War Room does by itself meanwhile ──
const chats = [];
let bot;
const look = async () => { round(Date.now()); await bot.once({ wait: 0 }); };
// Moves on to this time. War Room looks around once a minute, here less often when nothing happens for a while. What
// waits beside a chat shows a sign of life as the clock moves, and is given the time to.
const MIN = 60e3;
const beats = (c, t) => !c.waiter || c.waiter.over || !c.record().waiterPid || c.record().waiterMs > t - 1.5 * MIN;
async function at(hm, day) {
  const to = timeOf(hm, day);
  for (let n = 1, t = Date.now(); t < to; n += 1) {
    const step = n <= 5 ? MIN : 30 * MIN;
    t = Math.min(to, (Math.floor(t / step) + 1) * step);
    setClock(t);
    await until('what waits beside the chats is alive', () => chats.every((c) => beats(c, t)));
    await look();
  }
}

const founder = {
  async does(update) { phone.updates.push({ update_id: phone.n += 1, ...update }); await look(); },
  write: (text, to) => founder.does({ message: { from: { id: 7 }, chat: { id: 7 }, text, ...(to && { reply_to_message: { message_id: to.id, text: to.now || to.text } }) } }),
  tap(m, label) {
    const b = m.buttons.find((x) => x.text.includes(label));
    assert.ok(b, `no button ${label} on: ${m.text}`);
    return founder.does({ callback_query: { id: 'q', from: { id: 7 }, data: b.callback_data, message: { message_id: m.id, chat: { id: 7 }, text: m.now || m.text } } });
  },
};

// ── A chat, as Claude Code runs it ───────────────────
const wired = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
const command = (...args) => ({ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/war-room.mjs', ...args] }] });
// StopFailure as it is meant to be, for as long as hooks.json does not have it.
const hooksOf = { StopFailure: [command('hook-chat', 'broke'), command('hook-wake')], ...wired };
const env = { ...process.env, CLAUDE_PLUGIN_ROOT: ROOT, NODE_OPTIONS: `--import ${pathToFileURL(path.join(here, 'day-clock.mjs'))}`, DAY_SPEED: '40', NODE_COMPILE_CACHE: path.join(base, 'cache') };
delete env.WAR_ROOM_NO_HOLD;

class Chat {
  constructor(store, title) {
    chats.push(this);
    Object.assign(this, { store, title, dir: path.dirname(store.root), id: `${String(chats.length).repeat(8)}-2222-3333-4444-555555555555`, turn: 0, passed: new Set() });
    this.transcript = path.join(base, `${this.id}.jsonl`);
    this.writes({ type: 'custom-title', customTitle: title });
  }
  record() { return this.store.read('chats')[this.id] || {}; }
  writes(entry) { fs.appendFileSync(this.transcript, `${JSON.stringify(entry)}\n`); }
  answers(content) { this.writes({ type: 'assistant', timestamp: new Date().toISOString(), message: { model: 'claude-opus-5-5', content: [content] } }); }
  // The app's own record. A turn is open until the app's note on it is there, or an error.
  app({ note, error } = {}) {
    if (note) this.note = { postTurnSummary: note, postTurnSummaryFor: `u${this.turn}` };
    else if (!error) this.turn += 1;
    const folder = path.join(base, 'app', 'claude-code-sessions', 'a', 'b');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `local_${this.id}.json`), JSON.stringify({ sessionId: `local_${this.id}`, recordKind: 'ccd', cliSessionId: this.id, title: this.title, cwd: this.dir, lastActivityAt: Date.now(), lastAssistantUuid: `u${this.turn}`, ...this.note, ...(error && { error, errorAt: Date.now() }) }));
  }

  // Starts every command hooks.json has for this event.
  hook(event, input, matches = () => true) {
    const fill = (t) => t.replaceAll('${CLAUDE_PLUGIN_ROOT}', ROOT);
    return (hooksOf[event] || []).filter(matches).flatMap((x) => x.hooks).map((h) => {
      const [bin, args] = h.args ? [process.execPath, h.args.map(fill)] : ['/bin/sh', ['-c', `exec ${fill(h.command)}`]];
      const child = spawn(bin, args, { cwd: this.dir, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
      running.add(child);
      const out = { pid: child.pid, stdout: '', stderr: '', over: false };
      child.stdout.on('data', (d) => { out.stdout += d; });
      child.stderr.on('data', (d) => { out.stderr += d; });
      child.stdin.on('error', () => {});
      child.stdio[3].once('data', () => child.stdin.end(JSON.stringify({ session_id: this.id, transcript_path: this.transcript, cwd: this.dir, hook_event_name: event, ...input })));
      child.on('close', (code) => { running.delete(child); Object.assign(out, { code, over: true }); });
      return out;
    });
  }
  async told(event, input, matches) {
    const all = this.hook(event, input, matches);
    await until(`${event} in ${this.title}`, () => all.every((x) => x.over));
    return all[0]?.stdout ? JSON.parse(all[0].stdout).hookSpecificOutput : {};
  }

  async opens() { return (await this.told('SessionStart', { source: 'startup' })).additionalContext; }
  async prompt(prompt) { const { additionalContext } = await this.told('UserPromptSubmit', { prompt }); this.app(); return additionalContext; }
  // A turn that nobody typed: it starts with what the hook beside the chat says.
  async woken(...words) {
    await until(`${this.title} is woken`, () => this.waiter.over);
    assert.equal(this.waiter.code, 2, `${this.title} is not woken any more: ${this.waiter.stderr}`);
    for (const w of words) assert.match(this.waiter.stderr, w);
    this.app();
  }
  // The guard looks at each tool first.
  guard(name, input) {
    this.answers({ type: 'tool_use', name, input });
    return this.told('PreToolUse', { tool_name: name, tool_input: input }, (x) => new RegExp(`^(${x.matcher})$`).test(name));
  }
  // The same thing once more in the same chat is not asked again: the answer is the same, and each is a process to start.
  async uses(name, input) {
    const key = [name, input.command, input.file_path].join(' ');
    if (this.passed.has(key)) { this.answers({ type: 'tool_use', name, input }); return; }
    this.passed.add(key);
    const { permissionDecision: d } = await this.guard(name, input); assert.ok(!['ask', 'deny'].includes(d), `${this.title} is held up at ${name}`);
  }
  async calls(tool, args) {
    await this.uses(`mcp__plugin_war-room_war-room__${tool}`, args);
    const { error } = callTool(this.store, tool, fromChat(args));
    assert.ok(!error, `${tool}: ${error}`);
  }
  edits(file) { return this.uses('Edit', { file_path: path.join(this.dir, file), old_string: 'a', new_string: 'b' }); }
  tests() { return this.uses('Bash', { command: 'npm test' }); }
  // It means to stop with these words. Returns what sends it on, or undefined. note: what the app makes of the turn.
  async says(text, note = { status_category: 'completed' }) {
    this.answers({ type: 'text', text });
    return this.ends('Stop', { last_assistant_message: text }, { note });
  }
  breaks(error) { return this.ends('StopFailure', { last_assistant_message: error, error: 'rate_limit' }, { error }); }
  async ends(event, input, app) {
    const [first, waiter] = this.hook(event, input);
    this.waiter = waiter;
    await until(`${this.title} stops`, () => first.over);
    if (first.stdout) return JSON.parse(first.stdout).reason;
    this.app(app);
    await until(`${this.title} listens`, () => waiter.over || this.record().waiterPid === waiter.pid);
  }
}

// ── Two projects as they stand in the morning ────────
function project(name, folder, goal) {
  const dir = path.join(base, folder);
  fs.mkdirSync(dir, { recursive: true });
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: name });
  // No model may start here: every chat is one the founder opened.
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), autoCommander: false, approveIn: 'page' }));
  registerProject(store);
  if (goal) store.update('goals', (all) => { all.push({ id: 'g1', status: 'active', created: '2026-12-01 09:00', ...goal }); });
  return store;
}
// Of the first milestone the first check is done.
const plan = (...milestones) => milestones.map(([title, due, ...checks], m) => ({ id: `g1.m${m + 1}`, title, win: title, due, checks: checks.map((text, i) => ({ id: `g1.m${m + 1}.c${i + 1}`, text, verified: !m && !i })) }));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a whole day: the founder hears what they need, once, in order, and nothing else', { timeout: 58e3 }, async (t) => {
  // Also when its time is up: what still goes on then ends at its next step.
  t.after(() => { done = true; stopAll(); telegram.closeAllConnections(); telegram.close(); });
  await new Promise((r) => { telegram.listen(0, '127.0.0.1', r); });
  process.env.WAR_ROOM_TG_API = `http://127.0.0.1:${telegram.address().port}`;
  fs.writeFileSync(telegramFile(), JSON.stringify({ token: 'T', chatId: 7, briefHour: 9 }));
  fs.writeFileSync(path.join(base, 'home', 'telegram-state.json'), JSON.stringify({ keyboard: 1 }));
  const shop = project('Shop', 'shop', { title: '聖誕前開到網店', milestones: plan(['結帳做得到', '2026-12-17', '揀到貨', '結帳計到運費'], ['收到第一單', '2026-12-22', '朋友試買一次']) });
  const forge = project('Forge', 'forge', { title: '新版 app 上架', milestones: plan(['登入穩陣', '2026-12-20', '註冊到', '登入之後唔會跳返出嚟'], ['送審', '2026-12-28', '交俾 Apple']) });
  const copy = project('Forge', 'forge-2');
  for (const s of [shop, forge]) register(path.dirname(s.root));
  bot = telegramBot({ ...hub, stop: hub.stopChat, say: hub.sayTo, news: hub.thread, main: () => registered().map((p) => p.dir) });
  // What the secretary answers to words that begin like this. Anything else must not be asked: it costs.
  const secretary = { 寫今朝簡報: { reply: '• Forge 登入試咗兩次都未得，今日先搞掂佢\n• Shop 差運費就收得錢' } };
  useRunner(async (prompt) => JSON.stringify(secretary[Object.keys(secretary).find((k) => prompt.split('創辦人而家講：').pop().startsWith(k))]));

  const [boss, front] = [new Chat(shop, 'Shop 大佬'), new Chat(shop, 'Shop 前台')];
  const [chief, back] = [new Chat(forge, 'Forge 大佬'), new Chat(forge, 'Forge 後台')];
  const writer = new Chat(copy, 'Forge 文案');
  const named = new Map([[front, 'frontend'], [back, 'backend']]);
  await Promise.all([...chats].map(async (c) => {
    await c.opens();
    await c.prompt([boss, chief].includes(c) ? '/war-room' : '早晨');
    const name = named.get(c);
    if (name) for (const [tool, args] of [['hire', { role: c.title }], ['name_chat', { chat: c.id }]]) assert.ok(!callTool(c.store, tool, { agent: 'commander', name, ...args }).error);
    await c.says('準備好。');
  }));
  // Left from yesterday: the login failed its check twice, and was handed in once more.
  forge.update('tasks', (all) => { all.push({ id: 't1', goalId: 'g1', checkId: 'g1.m1.c2', title: '登入之後唔會跳返出嚟', agent: 'backend', files: ['login.js'], doneCheck: 'npm test', rules: [], tags: [], status: 'reported', fails: 2, created: '2026-12-14 15:00', report: { summary: '登入記耐啲', evidence: 'npm test', date: '2026-12-14 19:00' } }); });
  await at('09:01');

  // One message: work for two projects, a reminder, and how they want to be written to. Both commanders start on it.
  secretary.Shop = { reply: '明白，兩邊都要郁。', parts: [
    { kind: 'do', project: 'Shop', words: 'Shop 結帳要加埋運費' }, { kind: 'do', project: 'Forge', words: 'Forge 登入成日跳返出嚟幫我整返好' },
    { kind: 'remind', project: null, words: '下晝三點提我打俾會計師', at: '2026-12-15 15:00' }, { kind: 'remember', project: '*', words: '以後同我講嘢用短句' }] };
  await at('09:05');
  await founder.write('Shop 結帳要加埋運費，Forge 登入成日跳返出嚟幫我整返好。下晝三點提我打俾會計師。以後同我講嘢用短句');
  await until('the secretary answers', () => readThread().some((e) => e.kind === 'reply'));
  await look();
  await Promise.all([boss.woken(/結帳要加埋運費/, /目標完成/), chief.woken(/登入成日跳返出嚟/, /目標完成/)]);

  // One asks a question; the other finds the login broken for the third time. Both are answered from the phone.
  await Promise.all([
    boss.calls('ask_founder', { agent: 'commander', question: '運費點計？', suggested: '滿 $300 免運，唔夠就收 $30' }),
    chief.tests(), chief.calls('verify_task', { agent: 'commander', taskId: 't1', accepted: false, howChecked: '手機開住十分鐘，又跳返出嚟' }),
  ]);
  await at('09:09');
  await Promise.all([
    boss.says('等你決定：運費點計？我建議滿 $300 免運，唔夠就收 $30。', { status_category: 'blocked', needs_action: '答運費點計：滿 $300 免運，唔夠收 $30？' }),
    chief.says('等你決定：登入試咗三次都未整好，想點做？', { status_category: 'blocked', needs_action: '話點處理登入嗰個問題' }),
  ]);
  await at('09:20');
  await founder.write('劃一收 $40', last('運費點計'));
  await founder.write('唔好再補，換成 Google 登入', last('🛑'));
  await Promise.all([boss.woken(/劃一收 \$40/), chief.woken(/換成 Google 登入/)]);

  // Each hands it to a chat with a name, which is woken for it.
  await Promise.all([
    boss.calls('create_task', { agent: 'commander', goalId: 'g1', checkId: 'g1.m1.c2', title: '結帳加運費，劃一 $40', assignTo: 'frontend', files: ['checkout.js'], doneCheck: 'npm test' }),
    chief.calls('reassign_task', { agent: 'commander', taskId: 't1', assignTo: 'backend', reason: 'the founder said: 唔好再補，換成 Google 登入' }),
  ]);
  await Promise.all([boss.says('等其他 chat：前台做緊運費。'), chief.says('等其他 chat：後台換緊 Google 登入。'), front.woken(/get_task_packet/), back.woken(/get_task_packet/)]);
  const starts = async (c, file) => { await c.calls('get_task_packet', { agent: named.get(c) }); await c.edits(file); };
  const handsIn = async (c, summary) => {
    await Promise.all([c.tests(), c.calls('report_done', { agent: named.get(c), taskId: 't1', summary, evidence: 'npm test: 18 passed' })]);
    await c.says('做好，已經交咗俾大佬檢查。');
  };
  await Promise.all([starts(front, 'checkout.js'), starts(back, 'login.js')]);

  // The check fails twice, then passes. A second one looks at the result, and a picture of it comes along.
  await at('09:40');
  await handsIn(front, '結帳頁加咗 $40 運費');
  for (const [time, why] of [['10:00', '電話版睇唔到運費'], ['10:30', '總數冇計埋運費']]) {
    await boss.woken(/reported/);
    await Promise.all([boss.tests(), boss.calls('verify_task', { agent: 'commander', taskId: 't1', accepted: false, howChecked: why })]);
    await Promise.all([boss.says('等其他 chat：前台改緊運費。'), front.woken(new RegExp(why))]);
    await starts(front, 'checkout.js');
    await at(time);
    await handsIn(front, `改好：${why}`);
  }
  await boss.woken(/reported/);
  await Promise.all([boss.calls('verify_task', { agent: 'commander', taskId: 't1', accepted: true, howChecked: '電話同電腦都試過，總數啱' }), boss.edits('config.js'), boss.tests()]);
  const SHOP_DONE = '目標完成：結帳會加 $40 運費，電話同電腦都試過，18 個測試過。';
  assert.match(await boss.says(SHOP_DONE), /somebody who did not make it has to try it/);
  await boss.uses('Agent', { prompt: 'Try the checkout. Say PASS or list what fails.', model: 'sonnet' });
  await at('10:36');
  fs.writeFileSync(path.join(boss.dir, 'checkout.png'), PNG);
  await boss.calls('send_to_founder', { agent: 'commander', files: [path.join(boss.dir, 'checkout.png')], caption: '結帳頁，$40 運費計埋' });
  assert.equal(await boss.says(SHOP_DONE), undefined);

  // The other one passes at once and goes live: one request that names both things the command does.
  await at('11:00');
  await handsIn(back, '換成 Google 登入');
  await chief.woken(/reported/);
  await Promise.all([chief.tests(), chief.calls('verify_task', { agent: 'commander', taskId: 't1', accepted: true, howChecked: '手機開住一個鐘，冇再跳' })]);
  const live = chief.guard('Bash', { command: 'git push origin main && firebase deploy --only hosting', description: '上線新登入' });
  await until('the request is there', () => forge.read('approvals').some((a) => a.status === 'pending'));
  await at('11:04');
  await founder.tap(last('上線'), '准');
  assert.equal((await live).permissionDecision, 'allow', 'their yes lets this one through');
  const FORGE_DONE = '目標完成：登入換咗 Google，開住一個鐘冇再跳，已經上線。';
  assert.match(await chief.says(FORGE_DONE), /Check that once now/);
  await chief.tests();
  await at('11:12');
  assert.equal(await chief.says(FORGE_DONE), undefined);

  // A rule for all projects reaches a chat of the one they were not talking about.
  await at('12:00');
  await founder.write('規矩：價錢一律寫港幣');
  await founder.tap(last('新規矩'), '所有項目');
  assert.match(last('新規矩').now, /記低咗（所有項目）/);
  assert.match(await new Chat(shop, 'Shop 客服').opens(), /價錢一律寫港幣/);

  // They ask for a project's card, and say in their own words what it is.
  await at('12:30');
  await founder.write('☀️ 今日');
  const today = last('會提你');
  await founder.tap(today, 'Shop');
  assert.match(today.now, /^【Shop】[\s\S]*收到第一單 0%/);
  await founder.tap(today, '改介紹');
  await founder.write('賣手工杯嘅網店', last('係乜嘢項目'));

  // Typed at the computer, in the other folder of Forge. It breaks on the usage limit, goes on by itself when that is
  // over, and is done in the night.
  await at('14:00');
  assert.match(await writer.prompt('做到完：寫好 App Store 介紹'), /carried through to the end/);
  await at('15:20');
  await writer.uses('Write', { file_path: path.join(writer.dir, 'store.txt'), content: '一半' });
  await writer.breaks(`You've hit your weekly limit · resets 11pm (${Intl.DateTimeFormat().resolvedOptions().timeZone})`);
  await at('23:05');
  await writer.woken(/your last turn broke off/);
  await writer.uses('Write', { file_path: path.join(writer.dir, 'store.txt'), content: '全部' });
  await at('00:20', 16);
  const TEXT_DONE = '目標完成：App Store 介紹寫好，中英文各一份，喺 store.txt。';
  assert.match(await writer.says(TEXT_DONE), /Check that once now/);
  assert.equal(await writer.says(TEXT_DONE), undefined);
  secretary.寫今朝簡報.reply = '• 兩個項目都差最後一步，今日由頭到尾試一次';
  await at('09:05', 16);

  assert.deepEqual(heard(), [
    '09:00 🌅 早晨\n\n'
      + '【Shop】聖誕前開到網店（估嘅）\n33%（1/3）\n⏰ 2日後到期：結帳做得到；7日後到期：收到第一單\n下一步：結帳計到運費 · 冇嘢等你\n\n'
      + '【Forge】新版 app 上架（估嘅）\n33%（1/3）\n⏰ 5日後到期：登入穩陣\n下一步：登入之後唔會跳返出嚟 · 冇嘢等你\n\n'
      + '• Forge 登入試咗兩次都未得，今日先搞掂佢\n• Shop 差運費就收得錢',
    '09:05 【War Room】明白，兩邊都要郁。\n\n'
      + '⏰ 12月15日（二）15:00 提你：「下晝三點提我打俾會計師」\n\n'
      + '🧠 記住咗（所有項目）：「以後同我講嘢用短句」\n\n'
      + '📤 【Shop】「Shop 結帳要加埋運費」\n叫緊大佬起身做，做完覆你。\n\n'
      + '📤 【Forge】「Forge 登入成日跳返出嚟幫我整返好」\n叫緊大佬起身做，做完覆你。',
    '09:06 🛑 【Forge】「登入之後唔會跳返出嚟」試咗三次都唔得，停低咗。\n原因：手機開住十分鐘，又跳返出嚟\n想點做，直接覆我。',
    '09:06 🙋 【Shop】Shop 大佬 問：\n運費點計？\n建議：滿 $300 免運，唔夠就收 $30',
    '09:20 交咗，佢即刻做。',
    '09:20 交咗，佢即刻做。',
    '10:37 【Shop】做完咗：結帳會加 $40 運費，電話同電腦都試過，18 個測試過。',
    '10:37 〔相〕📎 【Shop】結帳頁，$40 運費計埋',
    '11:01 【Forge】Forge 大佬\n上載 code 去 GitHub ＋ 上線。用戶即刻見到。准唔准？\n上線新登入',
    '11:13 【Forge】做完咗：登入換咗 Google，開住一個鐘冇再跳，已經上線。',
    '12:00 新規矩：價錢一律寫港幣\n邊度嘅 chat 要跟？',
    '12:30 【Shop】聖誕前開到網店（估嘅）\n67%（2/3）\n⏰ 7日後到期：收到第一單\n下一步：朋友試買一次 · 冇嘢等你\n\n'
      + '【Forge】新版 app 上架（估嘅）\n67%（2/3）\n下一步：交俾 Apple · 冇嘢等你\n\n'
      + '⏰ 會提你：\n1. 12月15日（二）15:00：下晝三點提我打俾會計師',
    '12:30 【Shop】係乜嘢項目？覆呢條訊息，一句講晒。\n而家寫住（估嘅）：聖誕前開到網店',
    '12:30 ✓ 記低咗，【Shop】：賣手工杯嘅網店',
    '15:00 ⏰ 你叫我提你：「下晝三點提我打俾會計師」',
    '15:24 ⛽️ 用量到頂，今日 23:00 先恢復。停咗：【Forge】Forge 文案。\n恢復之後，喺嗰個 chat 講「繼續」就得。',
    '翌日 09:00 🌙 你瞓咗之後：\n\n🎉 【Forge】Forge 文案 做完咗\n目標：寫好 App Store 介紹\nApp Store 介紹寫好，中英文各一份，喺 store.txt。',
    '翌日 09:00 🌅 早晨\n\n'
      + '【Shop】賣手工杯嘅網店\n67%（2/3）\n⏰ 6日後到期：收到第一單\n下一步：朋友試買一次 · 冇嘢等你\n\n'
      + '【Forge】新版 app 上架（估嘅）\n67%（2/3）\n下一步：交俾 Apple · 冇嘢等你\n\n'
      + '• 兩個項目都差最後一步，今日由頭到尾試一次',
  ]);
});
