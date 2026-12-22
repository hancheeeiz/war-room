// The founder's shared files (the brain, the Talk thread, goal news), in the user folder. Hooks, MCP servers and the page
// all write there at the same time, so every change goes through updateShared: one at a time, never half-written.
import fs from 'node:fs';
import path from 'node:path';
import { NEWS, addGoalNews } from './news.mjs';
import { now, userDir, withLock } from './store.mjs';

const DAY = 86400e3;
const fileOf = (name) => path.join(userDir(), name);

// What a text holds, or undefined when it is cut off or not the kind of thing this file holds (dflt: a list or an object).
function parse(text, dflt) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && Array.isArray(v) === Array.isArray(dflt) ? v : undefined;
  } catch { return undefined; }
}

// { raw, data, damaged }. Only a file that is not there counts as empty: one that cannot be read right now throws, or
// the next save would replace it.
function load(name, dflt) {
  let raw;
  try { raw = fs.readFileSync(fileOf(name), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (raw === undefined) return { data: structuredClone(dflt) };
  const data = parse(raw, dflt);
  if (data !== undefined) return { raw, data };
  let bak;
  try { bak = parse(fs.readFileSync(`${fileOf(name)}.bak`, 'utf8'), dflt); } catch {}
  return { raw, data: bak ?? structuredClone(dflt), damaged: true, copied: bak !== undefined };
}

// The founder hears of a damaged file once a day at most: which one, and from when the copy is. Not with tell(): this
// file stands below all the others, and these words hold no secret.
const CALLED = {
  'brain/memory.json': '所有項目共用嘅記憶', 'brain/memory-archive.json': '所有項目嘅舊記憶', 'brain/rules.json': '所有項目嘅規矩', 'brain/cards.json': '項目介紹',
  'brain/projects.json': '項目清單', 'brain/inbox.json': '未分項目嘅諗法', 'brain/inbox-archive.json': '未分項目嘅舊諗法', 'brain/thread.json': '你同 War Room 嘅對話', 'brain/reminders.json': '提醒', 'goal-news.json': '通知清單',
};
function tellDamaged(name, copyMs) {
  if (!CALLED[name]) return;
  const at = copyMs && new Date(copyMs).toLocaleString('zh-HK', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const text = `🩹 「${CALLED[name]}」個檔案壞咗，${at ? `已經用返 ${at} 嘅副本。之後改過嘅嘢可能唔見咗` : '又冇好嘅副本，所以由空白開始'}。壞咗嗰個檔案有留低，冇刪。發現少咗嘢，再講一次就得。`;
  // The list of news went back to older numbers with its copy: this one is above all it ever had, or it is not seen as new.
  try { addGoalNews({ kind: 'line', text, project: 'War Room', needs: false, key: `damaged:${name}:${now().slice(0, 10)}`, ...(name === NEWS && { id: Math.floor(Date.now() / 1000) }) }); } catch {}
}

function put(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// name: a path under the user folder, such as 'brain/memory.json'. Never throws.
export function readShared(name, dflt) {
  try { return load(name, dflt).data; } catch { return structuredClone(dflt); }
}

// fn changes the data in place; what it returns is returned here. When it throws, nothing is written. fn may update
// another shared file, never this same one.
export function updateShared(name, dflt, fn) {
  const file = fileOf(name);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let restored = false;
  let copyMs;
  const out = withLock(`${file}.lock`, () => {
    const { raw, data, damaged, copied } = load(name, dflt);
    if (raw !== undefined && !damaged) {
      const kept = fs.statSync(`${file}.bak`, { throwIfNoEntry: false });
      if (!kept || Date.now() - kept.mtimeMs > DAY) put(`${file}.bak`, raw);
    }
    const result = fn(data);
    const text = JSON.stringify(data, null, 2);
    if (damaged) fs.copyFileSync(file, `${file}.damaged-${Date.now()}`);
    if (text !== raw) put(file, text);
    restored = !!damaged;
    copyMs = copied && fs.statSync(`${file}.bak`, { throwIfNoEntry: false })?.mtimeMs;
    return result;
  });
  if (restored) tellDamaged(name, copyMs);
  return out;
}
