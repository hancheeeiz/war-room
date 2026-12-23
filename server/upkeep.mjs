// Looking after the war room itself: what in this project's war room needs tending, and how. `war-room doctor`
// prints it, and the commander's brief lists it so the commander can hand the upkeep to one chat (a check chat)
// instead of the founder doing it. Items marked founder are decisions only the founder makes; the rest a chat fixes.
import fs from 'node:fs';
import path from 'node:path';
import { pastDue } from './chats.mjs';
import { keepState, launcherPath, loginItem, registered } from './engine.mjs';

const DAY = 24 * 3600e3;
const ms = (at) => { const t = Date.parse(String(at || '').replace(' ', 'T')); return Number.isFinite(t) ? t : 0; };

export function upkeep(store, { nowMs = Date.now() } = {}) {
  if (!store.exists()) return [];
  const cfg = store.config();
  const out = [];
  const add = (what, fix, founder = false) => out.push({ what, fix, founder });

  if (!cfg.commanderChat) add('No chat is the commander, so the war room may start a background commander of its own.', 'Ask the founder which chat is their commander; they run /war-room in it once (or: war-room commander --chat "part of its title").', true);

  const approvals = store.read('approvals');
  const old = approvals.filter((a) => a.status === 'pending' && !a.quiet && nowMs - ms(a.asked || a.created || a.at) > 3 * DAY);
  if (old.length) add(`${old.length} request${old.length > 1 ? 's have' : ' has'} waited over 3 days for the founder: ${old.slice(0, 5).map((a) => a.id).join(', ')}.`, 'Remind the founder once in a line (the page lists them); withdraw any that is no longer needed.', true);

  // What stopped the chats in the last day. A safe kind that keeps asking is a War Room bug to report, or a standing yes to ask for.
  const asks = {};
  let lines = [];
  try { lines = fs.readFileSync(path.join(store.root, 'log.jsonl'), 'utf8').split('\n').slice(-3000); } catch {}
  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (o.event !== 'founder_yes_asked' || nowMs - ms(o.at) > DAY) continue;
    const k = `${o.reason}${o.tool && o.tool !== 'Bash' ? ` (${o.tool})` : ''}`;
    asks[k] = (asks[k] || 0) + 1;
  }
  const many = Object.entries(asks).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]);
  if (many.length) add(`The founder was asked ${many.map(([k, n]) => `${n}× ${k}`).join('; ')} in the last day.`, 'Look at what asked (log.jsonl, event founder_yes_asked, tool and what). If it is safe and keeps asking, tell the founder it is a War Room bug to fix; if it is a kind they approve every time, ask them once for a standing yes (war-room allow).');

  const late = store.read('goals').filter((g) => ['approved', 'active'].includes(g.status) && pastDue(g));
  if (late.length) add(`${late.length} goal${late.length > 1 ? 's are' : ' is'} past ${late.length > 1 ? 'their' : 'its'} own dates: ${late.map((g) => g.id).join(', ')}.`, 'The commander brings them up to date (the brief says how).');

  // The same war room copied into a second folder: two pages and two logs for one project.
  const here = path.resolve(path.dirname(store.root));
  const twins = registered().filter((p) => path.resolve(p.dir) !== here && (() => { try { return JSON.parse(fs.readFileSync(path.join(p.dir, '.warroom', 'config.json'), 'utf8')).project === cfg.project; } catch { return false; } })());
  if (twins.length) add(`Another war room has the same project name "${cfg.project}": ${twins.map((p) => p.dir).join(', ')}.`, 'Ask the founder which one is real; the other can be taken off the engine (war-room engine remove, in that folder). Delete nothing without their yes.', true);

  let up = null;
  try { up = JSON.parse(fs.readFileSync(path.join(store.root, 'up.json'), 'utf8')); process.kill(up.pid, 0); } catch { up = null; }
  if (!up) add('The page is not running.', 'war-room up (in this project\'s folder).');
  const keep = keepState(store);
  if (keep === 'not asked') add('Nobody has asked the founder whether this war room should keep running when no chat is open.', 'Ask them once; yes → war-room engine install.', true);
  const item = loginItem();
  if (keep === 'on' && item && fs.existsSync(item.file) && !fs.readFileSync(item.file, 'utf8').includes(launcherPath())) add('The engine does not follow War Room updates.', 'war-room engine install (once).');
  return out;
}

export const upkeepText = (list) => list.map((u) => `- ${u.founder ? '[founder decides] ' : ''}${u.what} → ${u.fix}`);
