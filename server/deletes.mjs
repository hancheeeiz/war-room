// Deleting is the one local action that still asks. Two things make it safe to say yes from a phone:
// the list of what would go, so the founder ticks which items may be deleted, and a copy kept first, so a delete
// that should not have happened can be undone (`war-room undo`).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SPLIT = /&&|\|\||;|\n/;
const GLOB = /[*?[{]/;
const MAX_WALK = 50000;
export const SNAPSHOT_MAX_BYTES = 200 * 1024 * 1024;
export const SNAPSHOT_KEEP_DAYS = 7;

// The size of a file or folder, counting at most MAX_WALK entries (a huge folder reports "at least").
function sizeOf(p) {
  let bytes = 0;
  let seen = 0;
  const walk = (q) => {
    if (seen++ > MAX_WALK) return;
    let st;
    try { st = fs.lstatSync(q); } catch { return; }
    if (st.isDirectory()) { let names = []; try { names = fs.readdirSync(q); } catch {} for (const n of names) walk(path.join(q, n)); } else bytes += st.size;
  };
  walk(p);
  return { bytes, capped: seen > MAX_WALK };
}

// Each part of a command that is a plain "rm", with the folder it runs in. Null when the command deletes in any
// other way too (find -delete, git clean, SQL…): then there is no list to choose from, only yes or no.
export function rmParts(command, cwd, isDelete = () => false) {
  let dir = path.resolve(cwd || process.cwd());
  const parts = [];
  for (const raw of String(command).split(SPLIT)) {
    const seg = raw.trim();
    if (!seg) continue;
    const cd = seg.match(/^cd\s+(["']?)([^"']+)\1$/);
    if (cd) { dir = path.resolve(dir, cd[2].trim().replace(/^~(?=\/|$)/, os.homedir())); continue; }
    const rm = seg.match(/^rm\s+(.*)$/);
    if (rm) {
      if (/[$`|<>]/.test(rm[1])) return null;
      const targets = rm[1].split(/\s+/).filter((x) => x && x !== '--' && !x.startsWith('-')).map((x) => x.replace(/^["']|["']$/g, ''));
      if (!targets.length) return null;
      parts.push({ dir, targets });
      continue;
    }
    if (isDelete(seg)) return null;
  }
  return parts.length ? parts : null;
}

// What a delete command would remove: [{ path, kind, bytes }], or null when it cannot be listed. `keep(path)` drops
// items that do not count (folders a build makes again).
export function deleteItems(command, cwd, { isDelete, keep = () => false } = {}) {
  const parts = rmParts(command, cwd, isDelete);
  if (!parts) return null;
  const out = [];
  for (const { dir, targets } of parts) for (const t of targets) {
    const p = path.resolve(dir, t.replace(/^~(?=\/|$)/, os.homedir()));
    if (keep(p) || out.some((x) => x.path === p)) continue;
    if (GLOB.test(t)) { out.push({ path: p, kind: 'pattern' }); continue; }
    let st = null;
    try { st = fs.lstatSync(p); } catch {}
    if (!st) { out.push({ path: p, kind: 'missing' }); continue; }
    const s = st.isDirectory() ? sizeOf(p) : { bytes: st.size, capped: false };
    out.push({ path: p, kind: st.isDirectory() ? 'folder' : 'file', bytes: s.bytes, ...(s.capped && { atLeast: true }) });
  }
  return out.length ? out : null;
}

export const plainSize = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`);

// True when every path this delete would remove is one the founder ticked.
export function coveredBy(items, chosen) {
  const ok = new Set(chosen || []);
  return !!items?.length && items.every((x) => ok.has(x.path));
}

// ── Snapshots ──────────────────────────────────────────
const snapRoot = (store) => path.join(store.root, 'snapshots');
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000 }).trim();

// A copy of what is about to be deleted, kept SNAPSHOT_KEEP_DAYS days: the files themselves (up to
// SNAPSHOT_MAX_BYTES in all), and for a git project its uncommitted changes as a commit object that git keeps under
// refs/warroom/snap/ (git stash create: the working tree is not touched).
export function snapshot(store, { command, cwd, items = [] }) {
  pruneSnapshots(store);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(snapRoot(store), stamp);
  const m = { at: new Date().toISOString(), stamp, command: String(command || '').slice(0, 2000), cwd, files: [], skipped: [] };
  try {
    const repo = git(cwd, ['rev-parse', '--show-toplevel']);
    const sha = git(repo, ['stash', 'create', `war-room snapshot ${stamp}`]);
    if (sha) { git(repo, ['update-ref', `refs/warroom/snap/${stamp}`, sha]); Object.assign(m, { repo, sha }); }
  } catch {}
  let total = 0;
  items.forEach((it, i) => {
    if (!['file', 'folder'].includes(it.kind)) return;
    if (it.atLeast || total + (it.bytes || 0) > SNAPSHOT_MAX_BYTES) { m.skipped.push({ from: it.path, why: 'too big to copy (over 200 MB in all)' }); return; }
    const to = path.join(dir, 'files', String(i), path.basename(it.path));
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.cpSync(it.path, to, { recursive: true, verbatimSymlinks: true });
      total += it.bytes || 0;
      m.files.push({ from: it.path, to, bytes: it.bytes || 0 });
    } catch (e) { m.skipped.push({ from: it.path, why: e.code || 'could not copy' }); }
  });
  if (!m.files.length && !m.sha) return null;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  store.log({ agent: 'war room', event: 'snapshot', id: stamp, text: `${m.files.length} item(s) copied${m.sha ? ', uncommitted changes kept' : ''} before: ${m.command.slice(0, 200)}` });
  return m;
}

export function snapshots(store) {
  let names = [];
  try { names = fs.readdirSync(snapRoot(store)); } catch {}
  return names.sort().reverse().map((n) => { try { return JSON.parse(fs.readFileSync(path.join(snapRoot(store), n, 'manifest.json'), 'utf8')); } catch { return null; } }).filter(Boolean);
}

export function pruneSnapshots(store, days = SNAPSHOT_KEEP_DAYS) {
  const cut = Date.now() - days * 86400e3;
  for (const m of snapshots(store)) {
    if (Date.parse(m.at) >= cut) continue;
    if (m.sha && m.repo) try { git(m.repo, ['update-ref', '-d', `refs/warroom/snap/${m.stamp}`]); } catch {}
    fs.rmSync(path.join(snapRoot(store), m.stamp), { recursive: true, force: true });
  }
}

// Put a snapshot back. Never overwrites: an item that exists again is left alone and reported.
export function restoreSnapshot(store, stamp) {
  const m = snapshots(store).find((x) => x.stamp === stamp);
  if (!m) throw new Error(`No snapshot ${stamp}. See: war-room undo`);
  const out = { restored: [], kept: [], git: null };
  for (const f of m.files) {
    if (fs.existsSync(f.from)) { out.kept.push(f.from); continue; }
    fs.mkdirSync(path.dirname(f.from), { recursive: true });
    fs.cpSync(f.to, f.from, { recursive: true, verbatimSymlinks: true });
    out.restored.push(f.from);
  }
  if (m.sha && m.repo) {
    try { git(m.repo, ['stash', 'apply', m.sha]); out.git = 'uncommitted changes put back'; } catch { out.git = `uncommitted changes not put back (they clash with what is there now). By hand: git -C "${m.repo}" stash apply ${m.sha}`; }
  }
  store.log({ agent: 'founder', event: 'snapshot_restored', id: stamp, text: `${out.restored.length} restored, ${out.kept.length} left alone` });
  return out;
}
