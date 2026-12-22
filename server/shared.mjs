// The founder's shared files (the brain, the Talk thread, goal news), in the user folder. Hooks, MCP servers and the page
// all write there at the same time, so every change goes through updateShared: one at a time, never half-written.
import fs from 'node:fs';
import path from 'node:path';
import { userDir, withLock } from './store.mjs';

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
  return { raw, data: bak ?? structuredClone(dflt), damaged: true };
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
  return withLock(`${file}.lock`, () => {
    const { raw, data, damaged } = load(name, dflt);
    if (raw !== undefined && !damaged) {
      const kept = fs.statSync(`${file}.bak`, { throwIfNoEntry: false });
      if (!kept || Date.now() - kept.mtimeMs > DAY) put(`${file}.bak`, raw);
    }
    const result = fn(data);
    const text = JSON.stringify(data, null, 2);
    if (damaged) fs.copyFileSync(file, `${file}.damaged-${Date.now()}`);
    if (text !== raw) put(file, text);
    return result;
  });
}
