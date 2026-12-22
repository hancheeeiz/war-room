// The pretend clock of day.test.mjs, loaded by the test and by every hook it starts (--import). DAY_CLOCK is a file with
// two numbers: the moment it is in the pretend day, and the real moment that was written. From there it goes on by
// itself, so a wait that looks at the clock still ends, but slowly: a busy Mac must not change the minute of a message.
import fs from 'node:fs';

const Real = Date;
const SLOW = 4;
let last = [Real.now(), Real.now()];
function clock() {
  try { const t = fs.readFileSync(process.env.DAY_CLOCK, 'utf8').split(' ').map(Number); if (t.length === 2 && t.every(Boolean)) last = t; } catch {}
  return Math.floor(last[0] + (Real.now() - last[1]) / SLOW);
}
globalThis.Date = class extends Real {
  constructor(...args) { if (args.length) super(...args); else super(clock()); }
  static now() { return clock(); }
};
export function setClock(ms) {
  const file = process.env.DAY_CLOCK;
  fs.writeFileSync(`${file}.tmp`, `${ms} ${Real.now()}`);
  fs.renameSync(`${file}.tmp`, file);
}
export const realNow = () => Real.now();

// In a hook the naps are shorter too: it looks every 2 seconds, and nobody has to wait for that here.
const speed = Number(process.env.DAY_SPEED);
if (speed) {
  const { setTimeout: nap } = globalThis;
  globalThis.setTimeout = (fn, ms, ...args) => nap(fn, (ms || 0) / speed, ...args);
  const { wait } = Atomics;
  Atomics.wait = (array, index, value, ms) => wait(array, index, value, ms / speed);
  // It says when it reads its input, and is only given it then: on a busy Mac it comes late too.
  const { readFileSync } = fs;
  fs.readFileSync = (file, ...args) => { if (file === 0) fs.writeSync(3, '.'); return readFileSync(file, ...args); };
}
