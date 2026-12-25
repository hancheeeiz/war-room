// After War Room is updated (or a project is moved to this computer): do the tools it grew for the founder still work?
// Each project is looked at once per version, beside the phone page (rounds.mjs). What is broken goes to that project's
// commander to repair, and the founder hears it in one line. What the founder approved is never changed here.
// test/update.test.mjs holds a project as earlier versions wrote it: an update that cannot read it does not pass.
import fs from 'node:fs';
import path from 'node:path';
import { addonInForce, waitingFor } from './addons.mjs';
import { projectName } from './brain.mjs';
import { tell } from './night.mjs';
import { readShared, updateShared } from './shared.mjs';
import { now } from './store.mjs';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const SEEN = 'updates.json'; // { folder: the version it was last looked at with }

// Why a start command cannot work, as far as that shows without running it.
function cannotStart(dir, start) {
  const script = start.match(/^(?:npm|pnpm|yarn) run ([\w:.-]+)\s*$/)?.[1];
  if (script) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts?.[script] ? '' : `package.json has no script "${script}"`; } catch { return 'package.json cannot be read'; }
  }
  const file = start.match(/^(?:node|python3?|bash|sh) ([\w./-]+\.\w+)(?:\s|$)/)?.[1];
  return file && !fs.existsSync(path.resolve(dir, file)) ? `${file} is not there` : '';
}

// [{ name, why, yes }] of the tools the founder approved and that do not work now. yes: they must approve it again.
export function brokenTools(store) {
  const dir = path.dirname(store.root);
  return store.read('addons').filter((a) => a.sig && !a.off).flatMap((a) => {
    if (!addonInForce(a)) return [{ name: a.name, why: 'the founder\'s approval is not valid here any more', yes: true }];
    const why = (a.start && cannotStart(dir, a.start)) || waitingFor(store, a, { fresh: true })?.error;
    return why ? [{ name: a.name, why: String(why).replace(/\s+/g, ' ') }] : [];
  });
}

export function afterUpdate(stores, { version = VERSION, at = Date.now() } = {}) {
  const seen = readShared(SEEN, {});
  for (const store of stores) {
    const dir = path.dirname(store.root);
    if (seen[dir] === version) continue;
    // Noted first: one project that cannot be read is not tried again every minute.
    updateShared(SEEN, {}, (s) => { s[dir] = version; });
    const bad = brokenTools(store);
    if (!bad.length) continue;
    const again = bad.filter((b) => b.yes).length;
    const fix = bad.length - again;
    store.update('messages', (m) => { m.push({ id: m.length + 1, from: 'war-room', to: store.config().commander, kind: 'info', wake: true, date: now(), open: true, text: `War Room is now ${version} and looked at this project's tools. Not working: ${bad.map((b) => `${b.name} (${b.why})`).join('; ')}. Repair what is broken in this project's own files, test it, and keep url and start as they are if you can: a changed command needs the founder's yes again.${again ? ' Where the approval is not valid, only the founder can approve it again, in the app.' : ''}` }); });
    store.log({ agent: 'war-room', event: 'tools_broken', text: bad.map((b) => b.name).join(', ') });
    // Without their names: this line also goes to Telegram.
    tell(`🔧 War Room 更新咗，檢查過「${projectName(store)}」嘅工具：${[fix && `${fix} 個用唔到，已經叫大佬整返`, again && `${again} 個要你喺 app 再批准一次（項目 → 工具）`].filter(Boolean).join('；')}。`, { project: projectName(store), needs: again > 0, key: `tools:${dir}:${version}`, at });
  }
}
