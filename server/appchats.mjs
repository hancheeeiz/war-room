// The Claude desktop app's own list of chats, read from the founder's computer: every chat with its title, the id the
// app uses for it ("local_…"), the session id the hooks see, its folder and branch, whether it is archived, which chat
// opened it, the sidebar group the founder filed it under, and the app's note at the end of its last turn (done,
// ready for review, or blocked on the founder, with what it needs).
// These are the app's private files, not a published format: only the fields below are read, nothing is written, and
// when they are missing or change shape the war room falls back to what the chats report through the hooks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function appDir() {
  if (process.env.WAR_ROOM_APP_DIR) return process.env.WAR_ROOM_APP_DIR;
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude');
  return path.join(os.homedir(), 'Library', 'Application Support', 'Claude');
}

const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : null);
const num = (v) => (Number.isFinite(v) ? v : 0);
const local = (v) => (typeof v === 'string' && /^local_[0-9a-f-]{36}$/i.test(v) ? v.slice(6) : null);

// Sidebar groups: { "<app id without local_>": "group name" }.
function sidebarGroups(dir) {
  const out = {};
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(dir, 'claude_desktop_config.json'), 'utf8')).preferences?.epitaxyPrefs || {};
    for (const scope of Object.values(prefs['dframe-group-scopes'] || {})) {
      const names = Object.fromEntries((scope.groups || []).filter((g) => typeof g?.id === 'string').map((g) => [g.id, str(g.name, 60)]));
      for (const [k, gid] of Object.entries(scope.assignments || {})) {
        const id = local(String(k).replace(/^code:/, ''));
        if (id && names[gid]) out[id] = names[gid];
      }
    }
  } catch {}
  return out;
}

let cache = { at: 0, dir: null, list: [] };
// Hundreds of records, some large: one is parsed again only when its file changed.
const files_ = new Map();
function record(file) {
  const st = fs.statSync(file);
  const key = `${st.mtimeMs}:${st.size}`;
  const have = files_.get(file);
  if (have?.key === key) return have.value;
  const o = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Only the fields below are used; the rest of a large record is not kept in memory.
  const value = Object.fromEntries(['sessionId', 'recordKind', 'postTurnSummary', 'cliSessionId', 'title', 'cwd', 'originCwd', 'branch', 'isArchived', 'lastActivityAt', 'createdAt', 'spawnedFrom', 'lastAssistantUuid', 'postTurnSummaryFor', 'scheduledTaskId', 'error', 'errorAt'].map((k) => [k, o?.[k]]));
  files_.set(file, { key, value });
  return value;
}

const status = (s) => (['completed', 'review_ready', 'blocked'].includes(s.status_category) ? s.status_category : null);

function recordFiles(dir) {
  const root = path.join(dir, 'claude-code-sessions');
  const list = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  return list(root).flatMap((a) => list(path.join(root, a)).map((b) => path.join(root, a, b)))
    .flatMap((folder) => list(folder).filter((f) => /^local_[0-9a-f-]{36}\.json$/i.test(f)).map((f) => path.join(folder, f)));
}

// The app's note on the turn one chat just ended ({ status, needs }), or null when it has none for that turn. For a
// hook: only records that changed in the last minutes are opened, not all of them.
const JUST_NOW = 10 * 60e3;
export function appNote(cliId) {
  for (const file of recordFiles(appDir())) {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > JUST_NOW) continue;
      const o = record(file);
      if (o.cliSessionId !== cliId) continue;
      const s = o.postTurnSummary && typeof o.postTurnSummary === 'object' ? o.postTurnSummary : null;
      return s && o.postTurnSummaryFor === o.lastAssistantUuid ? { status: status(s), needs: str(s.needs_action, 200) || null } : null;
    } catch {}
  }
  return null;
}

// Every chat the app knows about (archived ones flagged), newest first. Cached for a few seconds: the page, the
// brief and the guard may all ask within one moment.
export function appChats({ fresh = false } = {}) {
  const dir = appDir();
  if (!fresh && cache.dir === dir && Date.now() - cache.at < 5000) return cache.list;
  const groups = sidebarGroups(dir);
  const list = [];
  for (const file of recordFiles(dir)) {
    let o;
    try { o = record(file); } catch { continue; }
    const appId = local(o?.sessionId);
    if (!appId || o.recordKind !== 'ccd') continue;
    // An error ended its last turn (the app takes it away at the next message), so the note is of an earlier one.
    const error = str(o.error, 300) || null;
    const s = !error && o.postTurnSummary && typeof o.postTurnSummary === 'object' ? o.postTurnSummary : {};
    list.push({
      appId,
      cliId: typeof o.cliSessionId === 'string' && /^[0-9a-f-]{36}$/i.test(o.cliSessionId) ? o.cliSessionId : null,
      title: str(o.title, 120),
      cwd: str(o.cwd, 1000) || str(o.originCwd, 1000),
      branch: str(o.branch, 200),
      archived: o.isArchived === true,
      lastMs: num(o.lastActivityAt),
      createdMs: num(o.createdAt),
      openedBy: local(o.spawnedFrom?.sessionId),
      group: groups[appId] || null,
      // The app writes a note after each turn; a newer reply with no note yet means the chat is mid-turn.
      turnOpen: !error && typeof o.lastAssistantUuid === 'string' && o.postTurnSummaryFor !== o.lastAssistantUuid,
      error,
      errorAt: error ? num(o.errorAt) : 0,
      job: str(o.scheduledTaskId, 200) || null, // a run of this scheduled job
      status: status(s),
      needs: str(s.needs_action, 200) || null,
      detail: str(s.status_detail, 200) || null,
    });
  }
  list.sort((a, b) => b.lastMs - a.lastMs);
  cache = { at: Date.now(), dir, list };
  return list;
}
