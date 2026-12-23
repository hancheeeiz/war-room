// The guard: which tool calls need the founder's yes, including what a script would run. It only ever adds a
// question; it cannot see everything (a program can build a command at run time), so what a chat is allowed to do
// (war-room access) is the stronger limit.
import { branchPushOnly, dropEnvCodeNames, dropGitReads, dropOnlyRead, dropOrdinaryStarts, dropStartListing, dropSearchWords, dropUnusedImport, undoable } from './calm.mjs';
import { fillPlainNames, onlyLooks, runText } from './shelltext.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consumeApproval, requestApproval, retireRequest } from './tools.mjs';
import { chatLabelFor, seeChat } from './chats.mjs';
import { shortAsk } from './explain.mjs';
import { useStanding } from './standing.mjs';
import { pushFounder } from './push.mjs';
import { deleteItems, plainSize, snapshot } from './deletes.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_OK = 'example|sample|template|dist|demo[\\w-]*|test[\\w-]*';
const SECRET_FILE = /(^|\/)(\.env(?!\.(example|sample|template|dist|demo[\w-]*|test[\w-]*)$)(\.[\w-]+)?|id_(rsa|ed25519|ecdsa)|[^/]+\.(pem|p8|p12))$/;

// Actions that always need the founder's yes at that step, whatever permissions the agent has.
// An agent must never answer for the founder or rewrite the war room's approvals and settings.
// Switching the guard itself off is a founder decision too.
const GUARD_FILES = /\bclaude\s+(plugin|plugins|mcp)\s+(disable|uninstall|remove|rm)\b|\.claude\/(settings[^\s/]*\.json|plugins\/)|hooks\/hooks\.json/;
const FOUNDER_YES = [
  // War Room's own keys (Telegram bot token, the secretary's API key).
  [/war-room[\/\\](secretary-key|telegram\.json)\b/, 'passwords or keys (secret file)'],
  [/\bgit\b[^|;&\n]*?\bpush\b/, 'git push'],
  [GUARD_FILES, 'switching off or changing the safety guard'],
  // Any shell command that touches .warroom or names the approvals file asks first (covers cd, cp, node -e …).
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\b(approve|answer|founder_answer|decide_goal|confirm-rules|tick|read|addon|allow|phone|telegram|secretary)\b|\bwar-room(\.mjs)?\b[^|;&\n]*\brules\s+--o(ff|n)\b|\.warroom\b|\bapprovals\.json\b|\.config\/war-room\b|\bWAR_ROOM_HOME\b/, 'approving, answering for the founder, or changing war-room files'],
  // Task tools from the shell would let one chat take, report or check work under another chat's name.
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\bcall\s+['"]?(get_task_packet|report_done|verify_task|create_task|reassign_task)\b/, 'taking, reporting or checking a task from the shell (each role works in its own chat)'],
  [/\b(firebase|vercel|netlify|fly|flyctl|wrangler|eas|amplify|gcloud|aws|heroku|render)\b[^|;&]*\b(deploy|publish|submit)\b|--prod\b|\bkubectl\s+(apply|delete|rollout|scale)\b|\bterraform\s+(apply|destroy)\b|\bdocker\s+push\b|\bsupabase\s+(db\s+push|functions\s+deploy)\b|\brailway\s+up\b/, 'deploy'],
  [/\b(npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bgem\s+push\b|\bpod\s+trunk\s+push\b|\bgh\s+release\s+(create|upload|edit)\b|\bgh\s+repo\s+(create|edit|rename|archive)\b|\bgh\s+pr\s+merge\b/, 'publishing'],
  // Connecting another agent changes that tool's own settings files.
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\bconnect\b/, 'connecting another agent (changes its settings)'],
  [/\bosascript\b[^|;&]*\b(send|Messages|Mail)\b|\b(sendmail|mailx?)\s|hooks\.slack\.com|discord(app)?\.com\/api\/webhooks|api\.telegram\.org|\bgh\s+(issue|pr)\s+(comment|create)\b/, 'sending messages for the founder'],
  [/\b(altool|notarytool|fastlane|transporter)\b|\bxcrun\s+altool\b/, 'App Store / TestFlight upload'],
  [/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-[a-z]*r\b|--recursive\b)|\bfind\b[^|;&]*\s-delete\b|\brsync\b[^|;&]*--delete|\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f[a-z]*|push\s+--force|branch\s+-D)\b|\b(drop|truncate)\s+(table|database|schema)\b|\bdelete\s+from\b|\bfirestore:delete\b|\b(gsutil|gcloud\s+storage|aws\s+s3)\s+rm\b|\bdropdb\b/i, 'deleting data'],
  [/api\.stripe\.com|\bstripe\s+(charges|payment|refunds|transfers|payouts)|\brevenuecat\b.*\b(grant|refund)\b/i, 'money'],
  [/\bsecurity\s+(find|add|delete)-(generic|internet)-password\b|\bgcloud\s+auth\b|\bgh\s+auth\b|\bnpm\s+(login|token)\b/, 'passwords or keys'],
  [/\|\s*(sudo\s+)?(ba|z|da|k)?sh\b|\b(ba|z)?sh\s+<\s*\(\s*(curl|wget)|\bbase64\s+(-d|--decode|-D)\b[^;&]*\|/, 'running downloaded or decoded code'],
  // The page's buttons (approve, install, answer) are for the founder; a chat posting to them is answering for them.
  [/\b(curl|wget|http|https|xh|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^|;&\n]*(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)[^|;&\n]*\/api\//i, 'pressing a button on the founder\'s war-room page'],
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\bengine\s+(install|uninstall|add|remove|run)\b/, 'making something start by itself on this computer'],
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\bkeep\s+(\S+\s+)*--yes\b/, 'making something start by itself on this computer'],
  // Each morning run is a paid commander run; the watcher starts one a day by itself.
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\bmorning\b/, 'starting an extra paid commander run'],
  [/\bschtasks\b|\b(Register|New)-ScheduledTask\b|Start Menu[\\/]+Programs[\\/]+Startup|CurrentVersion[\\/]+Run(Once)?\b/i, 'making something start by itself on this computer'],
  [/\blaunchctl\s+(load|bootstrap|enable|submit|kickstart)\b|Library\/LaunchAgents\b|\bcrontab\b/, 'making something start by itself on this computer'],
  [/\bclaude\s+(plugin|mcp)\s+(add|install)\b|\b(npx|bunx|pnpx|dlx|exec)\b[^|;&\n]*\bskills?\s+(add|a)\b/, 'installing a skill, plugin or connector'],
  // A command hidden behind a variable cannot be read, so it asks.
  [/\bgit(\s+-[Cc]\s+("[^"]*"|'[^']*'|[^\s|;&]+)|\s+-(?![Cc]\s)[^\s|;&]+)*\s+["']?\$[{(\w]/, 'a git command hidden in a variable'],
  [/\b(curl|wget|xh|httpie?)\b(?![^|;&\n]*(127\.0\.0\.1|localhost|\[::1\]))[^|;&\n]*(\s(-X\s*|--request[\s=]+|--method[\s=]+)["']?DELETE\b)|\b(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^|;&\n]*-Method\s+["']?Delete\b/i, 'deleting data'],
  [/\bRemove-Item\b[^|;&\n]*-Recurse|\b(rmdir|rd)\s+\/s\b|\bdel\s+\/s\b/i, 'deleting data'],
  // Code typed straight into an interpreter that deletes files or starts other programs.
  [/\b(python3?|node|ruby|perl|deno|bun)\b(?=[\s\S]*(\s(-c|-e|-p|--eval|--print)[\s=]|\beval\s|<<))[\s\S]*\b(rmtree|rmSync|rmdirSync|unlinkSync|fs(\/promises)?['")]*\.(rm|unlink|rmdir)|os\.(remove|unlink|rmdir)|FileUtils\.rm|\.unlink\()/, 'deleting data'],
  [/\b(python3?|node|ruby|perl|deno|bun)\b(?=[\s\S]*(\s(-c|-e|-p|--eval|--print)[\s=]|<<))[\s\S]*\b(child_process|execSync|spawnSync|subprocess|os\.system|os\.popen)\b/, 'running hidden commands from typed code'],
  // Secret files: reading or copying them. Example files are fine.
  [/(^|[|;&\n(]\s*)(cat|head|tail|less|more|grep|rg|awk|sed|cut|sort|strings|xxd|base64|cp|mv|scp|source|\.|type|Get-Content|gc)\s[^|;&\n]*(\.env(?!\.(example|sample|template|dist|demo[\w-]*|test[\w-]*)(?![\w.-]))(\.[\w-]+)?(?![\w.-])|\bid_(rsa|ed25519|ecdsa)(?![\w.])|\.(pem|p8|p12)(?![\w.]))/, 'passwords or keys (secret file)'],
  // Another agent's own safety settings.
  [/(>|\btee\b|\bsed\s+-i|\bcp\b|\bmv\b|\brm\b|\bSet-Content\b)[^|;&\n]*[\\/]?\.(codex[\\/]+config\.toml|gemini[\\/]+settings\.json|cursor[\\/]+(mcp|cli-config)\.json)/, 'changing an agent\'s safety settings'],
  // Giving a chat more room is the founder's decision.
  [/\bwar-room(\.mjs)?\b[^|;&\n]*\baccess\s+[\w.-]+\s+(read|edit|run)\b/, 'changing what a team member may do'],
];
const RISKY_TOOL = /(deploy|publish|delete|remove|trash|send_message|send_email|charge|payment|refund|purchase|transfer|forward)|^(reply|reply_all|reply_to_(message|email|thread)|send_reply)$/i;

// Chats talking to each other is how the war room works, so it never waits for the founder: Claude Code's own
// SendMessage and the Claude app's message between the founder's own chats, and the war room's own message and
// hand-over tools. None of them can approve, push, send outside or spend; those still ask.
const CHAT_TO_CHAT = /^(SendMessage|mcp__(ccd_session_mgmt__send_message|(plugin_war-room_)?war-room__(post_message|read_messages|wait_for_work|war_room_brief|get_task_packet|report_done|check_approval|name_chat)))$/;
export const isChatToChat = (name) => CHAT_TO_CHAT.test(String(name || ''));

// Looking at the war room's files is fine; only changing them needs the founder. A plain ls/cat/head/tail/grep/wc
// cannot change anything, nor can several of them in a row or in a pipe that writes no file. The per-user secret
// stays guarded.
const isReadOnly = (command) => (/^\s*(ls|cat|head|tail|wc|grep)\b[^;&|<>`$\n]*$/.test(command) || onlyLooks(command)) && !/\.config\/war-room|WAR_ROOM_HOME/.test(command);
// Running the war room's own command from where Claude installed it names the plugin folder, but only runs it: that is
// not changing the guard. (What it is asked to do is checked by the war-room rules above.)
const WAR_ROOM_CLI = /(["']?)[^\s"'|;&]*\.claude\/plugins\/[^\s"'|;&]*\/bin\/war-room\.mjs\1/g;
// Folders that a program rebuilds, and the system's temp folders: wiping them loses nothing the founder keeps.
const DISPOSABLE_DIRS = new Set(['out', 'dist', 'build', 'node_modules', '.next', '.nuxt', '.svelte-kit', '.cache', '.turbo', '.parcel-cache', 'coverage', '__pycache__', '.pytest_cache', 'DerivedData', 'tmp', '.tmp', 'test-results', 'playwright-report', '.expo', '.gradle', 'target']);
const TEMP_ROOTS = ['/tmp/', '/private/tmp/', '/var/folders/', '/private/var/folders/'];
const slash = (r) => (r.endsWith('/') ? r : `${r}/`);
function disposable(target, roots) {
  const t = String(target).replace(/^["']|["']$/g, '');
  if (!t || /[$`]|\.\.|^~|^-/.test(t)) return false;
  const bare = t.replace(/\/?\*+$/, '');
  if (!bare || /[*?[{]/.test(bare)) return false;
  let rel = bare;
  if (bare.startsWith('/')) {
    if (TEMP_ROOTS.some((r) => bare.startsWith(r) && bare.length > r.length)) return true;
    const root = roots.find((r) => bare.startsWith(slash(r)));
    if (!root) return false;
    rel = bare.slice(slash(root).length);
  }
  return rel.split('/').filter(Boolean).some((part) => DISPOSABLE_DIRS.has(part));
}
// The command with every "rm -rf" of only disposable folders taken out, so what is left is judged as before.
export function dropDisposableRm(command, roots = []) {
  return String(command).replace(/\brm\s+((?:-[^\s;&|\n]+\s+)*)([^;&|\n]*)/g, (all, flags, rest) => {
    const targets = rest.split(/\s+/).filter((x) => x && x !== '--' && !/^\d*[<>]/.test(x));
    return targets.length && targets.every((x) => disposable(x, roots)) ? '' : all;
  });
}
// The folders a command may be working in: where the chat is, and each cd in the command.
export function rootsOf(command, cwd) {
  const out = [cwd || process.cwd()];
  for (const m of String(command).matchAll(/\bcd\s+(["']?)([^"';&|\n]+)\1/g)) {
    const to = m[2].trim().replace(/^~(?=\/|$)/, os.homedir());
    out.push(path.resolve(out[out.length - 1], to));
  }
  return out.map((r) => path.resolve(r));
}
// Copying or listing a secret file's NAME shows nothing: "ls -a | grep '^\.env'" and "cp .env.a .env.b" are not reading it.
function dropHarmlessSecretTouches(command) {
  return String(command)
    .replace(/\|\s*(?:grep|rg|egrep|fgrep)\b(?:\s+-[\w-]+)*\s+(["'])[^"']*\1\s*(?=$|[|;&\n)])/g, '')
    .replace(/(^|[;&|\n(]\s*)(?:cp|mv)\s+(?:-[\w-]+\s+)*[^\s;&|<>]+\s+[^\s;&|<>]*\.env[^\s;&|<>]*\s*(?=$|[;&|\n)])/g, '$1');
}
// Rules about doing something, which a search for the same words does not do.
const DOING = new Set(['git push', 'deploy', 'publishing', 'sending messages for the founder', 'App Store / TestFlight upload', 'deleting data', 'money']);
// What a rule looks at: the command without the text it only writes down (see shelltext.mjs).
const seen = (read, why) => (DOING.has(why) || why === 'running downloaded or decoded code' ? read.words : read.all);
const applies = (command, why, re, roots = []) => {
  if (re && DOING.has(why) && !re.test(dropSearchWords(command))) return false;
  if (why === 'git push') return !branchPushOnly(command, roots[0]);
  if (why === 'running hidden commands from typed code' && re) return re.test(dropUnusedImport(dropOrdinaryStarts(dropGitReads(command), (line) => !!founderYesReason({ tool_name: 'Bash', tool_input: { command: line }, cwd: roots[0] }))));
  if (why.startsWith('approving, answering')) return !isReadOnly(command);
  if (why === "switching off or changing the safety guard" && isReadOnly(command) && !/settings/.test(command)) return false;
  if (why === 'switching off or changing the safety guard') return GUARD_FILES.test(command.replace(WAR_ROOM_CLI, 'war-room.mjs'));
  if (why === 'deleting data' && re) { const rest = dropDisposableRm(fillPlainNames(dropSearchWords(command), roots[0]), roots); return re.test(rest); }
  if (why === 'passwords or keys (secret file)' && re) { const rest = dropEnvCodeNames(dropHarmlessSecretTouches(command)); return rest === command || re.test(rest); }
  if (why === 'running downloaded or decoded code' && re) return re.test(dropOnlyRead(command));
  if (why === 'making something start by itself on this computer' && re) return re.test(dropStartListing(command));
  return true;
};

// Every rule a command trips, with the line that tripped it, so the founder's page can say what to look at.
export function commandRisks(command, cwd) {
  const read = runText(command || '', cwd);
  const found = new Map();
  for (const [re, why] of FOUNDER_YES) {
    const text = seen(read, why);
    const m = applies(text, why, re, rootsOf(text, cwd)) && text.match(re);
    if (!m || found.has(why)) continue;
    // The end of a match is the telling part (the delete call inside typed code, not the word "python").
    const at = m.index + Math.max(m[0].trimEnd().length - 1, 0);
    const from = text.lastIndexOf('\n', at - 1) + 1;
    const to = text.indexOf('\n', at);
    const line = text.slice(from, to < 0 ? text.length : to);
    const start = Math.max(0, Math.min(at - from - 90, line.length - 180));
    found.set(why, `${start ? '…' : ''}${line.slice(start, start + 180).trim()}${start + 180 < line.length ? '…' : ''}`);
  }
  return [...found].map(([why, line]) => ({ why, line }));
}

// What a delete would remove, item by item, leaving out folders a build makes again. Null when it cannot be listed.
export function itemsOf(command, cwd) {
  const roots = rootsOf(command, cwd);
  const dels = FOUNDER_YES.filter(([, why]) => why === 'deleting data');
  return deleteItems(command, cwd, { isDelete: (seg) => dels.some(([re, why]) => re.test(seg) && applies(seg, why, re, roots)), keep: (p) => disposable(p, roots) });
}
const itemLines = (items) => items.map((x) => `${x.path}${x.kind === 'folder' ? '/' : ''}${x.bytes != null ? ` (${x.atLeast ? 'at least ' : ''}${plainSize(x.bytes)})` : x.kind === 'missing' ? ' (not there)' : ''}`);

export function founderYesReason(input) {
  const name = input.tool_name || '';
  // Windows paths use backslashes; the checks below are written with forward slashes.
  const raw = input.tool_input || {};
  const ti = { ...raw, ...(raw.file_path ? { file_path: String(raw.file_path).replace(/\\/g, '/') } : {}), ...(raw.notebook_path ? { notebook_path: String(raw.notebook_path).replace(/\\/g, '/') } : {}) };
  if (name === 'Bash') {
    const command = ti.command || '';
    const read = runText(command, input.cwd);
    const roots = rootsOf(command, input.cwd);
    const hit = FOUNDER_YES.find(([re, why]) => re.test(seen(read, why)) && applies(seen(read, why), why, re, roots));
    if (hit) return hit[1];
    return scriptReason(read.words, input.cwd || process.cwd());
  }
  if (['Read', 'Grep'].includes(name) && /\.config\/war-room\/(telegram\.json|secretary-key)$/.test(String(ti.file_path || ti.path || '').replace(/\\/g, '/'))) return 'passwords or keys (secret file)';
  if (['Read', 'Grep'].includes(name) && SECRET_FILE.test(String(ti.file_path || ti.path || '').replace(/\\/g, '/'))) return 'passwords or keys (secret file)';
  if (['Write', 'Edit', 'MultiEdit'].includes(name) && /(^|\/)\.(codex\/config\.toml|gemini\/settings\.json|cursor\/(mcp|cli-config)\.json)$/.test(ti.file_path || '')) return 'changing an agent\'s safety settings';
  if (['Write', 'Edit', 'MultiEdit'].includes(name) && /(^|\/)\.env(?!\.(example|sample|template|dist|demo[\w-]*|test[\w-]*)$)(\.|$)|\.(pem|p8|p12|key)$/.test(ti.file_path || '')) return 'passwords or keys (secret file)';
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name) && /(^|\/)(\.warroom|\.config\/war-room)\//.test(ti.file_path || ti.notebook_path || '')) return 'editing war-room approvals, memory or settings by hand';
  if (['Write', 'Edit', 'MultiEdit'].includes(name) && /\/Library\/LaunchAgents\/|Start Menu\/Programs\/Startup\//i.test(ti.file_path || '')) return 'making something start by itself on this computer';
  if (['Write', 'Edit', 'MultiEdit'].includes(name) && /(^|\/)\.claude\/(settings[^/]*\.json|plugins\/)|(^|\/)hooks\/hooks\.json$/.test(ti.file_path || '')) return 'switching off or changing the safety guard';
  // The founder's own private things: an artifact starts private to the founder (republishing one that is shared
  // names who it is shared with, and then asks), and taking a section off the sidebar keeps its chats. Deleting an
  // artifact still asks.
  if (/^mcp__claude-artifacts__(publish_files|publish_version|edit_version)$/.test(name) && !['users', 'org', 'public'].includes(String(ti.shared_live || ''))) return null;
  if (/^mcp__ccd_sidebar__delete_(group|section)$/.test(name)) return null;
  if (name.startsWith('mcp__') && !name.includes('war-room') && RISKY_TOOL.test(name.split('__').pop())) return 'an outside action (send, delete, publish or pay)';
  return null;
}

// ── Reading inside scripts ───────────────────────────
// "npm run ship" or "./release.sh" hides what runs. Open the script and apply the same rules to its lines.
const NOT_IN_SCRIPTS = /^(approving, answering|taking, reporting)/;

function readSmall(file) {
  try { const st = fs.statSync(file); return st.isFile() && st.size <= 200 * 1024 ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
}

function textReason(text, roots = []) {
  const lines = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/).filter((l) => !/^\s*(#|::|REM\b|\/\/)/i.test(l));
  for (const line of lines) {
    const hit = FOUNDER_YES.find(([re, why]) => !NOT_IN_SCRIPTS.test(why) && re.test(line) && applies(line, why, re, roots));
    if (hit) return hit[1];
  }
  return null;
}

export function scriptReason(command, cwd, depth = 0, seen = new Set()) {
  if (depth > 3) return null;
  let dir = cwd;
  for (const part of String(command).split(/&&|\|\||;|\||\n/)) {
    const seg = part.trim().replace(/^(\w+=\S*\s+)+/, '').replace(/^(sudo|time|nohup|env|exec)\s+/, '');
    const cd = seg.match(/^cd\s+(["']?)([^"']+)\1\s*$/);
    if (cd) { dir = path.resolve(dir, cd[2]); continue; }
    // Package scripts, with their pre and post steps.
    const pm = seg.match(/^(npm|pnpm|yarn|bun)\s+((?:(?:--prefix|--dir|-C|--cwd)[\s=]+\S+\s+|-{1,2}[\w-]+\s+)*)(?:(run|run-script)\s+)?([\w:.-]+)/);
    if (pm) {
      const at = pm[2].match(/(?:--prefix|--dir|-C|--cwd)[\s=]+(["']?)([^\s"']+)\1/);
      const base = at ? path.resolve(dir, at[2]) : dir;
      let scripts = {};
      try { scripts = JSON.parse(readSmall(path.join(base, 'package.json')) || '{}').scripts || {}; } catch { return `a script that could not be read (${path.join(base, 'package.json')})`; }
      const name = pm[4] === 't' ? 'test' : pm[4];
      if (scripts[name]) {
        if (/(^|[:._-])(deploy|publish|release)([:._-]|$)/i.test(name)) return `deploy or publishing (script "${name}")`;
        for (const n of [`pre${name}`, name, `post${name}`]) {
          const body = scripts[n];
          const key = `${base}:${n}`;
          if (!body || seen.has(key)) continue;
          seen.add(key);
          const why = textReason(body, [base]) || scriptReason(body, base, depth + 1, seen);
          if (why) return `${why} (inside script "${n}": ${String(body).slice(0, 120)})`;
        }
      }
      continue;
    }
    // Shell and PowerShell script files, run directly or through a shell.
    const sh = seg.match(/^(?:(?:ba|z|da|k)?sh|source|\.|pwsh|powershell(?:\.exe)?|cmd(?:\.exe)?\s+\/c)\s+(?:-(?!c\b)[\w-]+\s+)*(["']?)([^\s"']+)\1/i)
      || seg.match(/^(["']?)((?:\.{1,2}|~)?[\\/][^\s"']+|[^\s"']+\.(?:sh|bash|zsh|ps1|cmd|bat))\1(?=\s|$)/i);
    if (sh) {
      const file = path.resolve(dir, sh[2]);
      if (seen.has(file) || file.startsWith(PLUGIN_ROOT + path.sep)) continue;
      seen.add(file);
      const body = readSmall(file);
      if (body === null || body.includes('\u0000')) continue;
      // A program file with another language's first line is not a shell script.
      if (/^#!.*\b(node|python|ruby|perl)/.test(body)) continue;
      const why = textReason(body, [dir]) || scriptReason(body, dir, depth + 1, seen);
      if (why) return `${why} (inside ${path.basename(file)})`;
    }
  }
  return null;
}

// ── The hook itself ──────────────────────────────────
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const decision = (permissionDecision, permissionDecisionReason) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } });

export function runGuard(input, { store, notify = () => {} }) {
  // Every tool call tells the page what this chat is doing now (the call is cheap and never blocks the chat).
  try { if (store.exists()) seeChat(store, input, 'tool'); } catch {}
  if (isChatToChat(input.tool_name)) return decision('allow', 'War room: chats talk to each other without waiting for the founder.');
  const reason = founderYesReason(input);
  if (!reason) return '';
  // A standing yes the founder gave for this whole kind of action (email-replies, …): go ahead, within its daily limit.
  if (store.exists()) {
    const s = useStanding(store, input);
    if (s && !s.over) {
      notify(store, `Done under your standing yes "${s.standing.kind}" (${s.used}/${s.standing.perDay} today): ${input.tool_name}`);
      return decision('allow', `War room: the founder's standing yes "${s.standing.kind}" covers this (${s.used} of ${s.standing.perDay} today).`);
    }
    if (s?.over) notify(store, `Standing yes "${s.standing.kind}" reached today's limit (${s.standing.perDay}); the next one waits for you.`);
  }
  const command = input.tool_input?.command;
  // Who is asking, by the name the founder knows: its war-room name, else the chat's title in the Claude app.
  let who = process.env.WAR_ROOM_AGENT;
  if (!who && store.exists()) try { who = chatLabelFor(store, input.session_id); } catch {}
  who ||= 'unnamed chat';
  // Where the founder is asked. A chat they sit in asks right there, with Claude's own Allow box. A member the war
  // room started in the background has no one in front of it, so its request goes to the war-room page, where one
  // approval covers that exact command once, within 30 min. "approveIn": "page" sends every chat to the page.
  const deleting = reason === 'deleting data' && !!command;
  const items = deleting ? itemsOf(command, input.cwd) : null;
  // A small delete inside the project that can be put back: keep the copy, check it holds everything, and go ahead.
  // Anything else the command does that needs a yes still asks.
  if (deleting && store.exists() && store.config().undoableDeletes !== false && undoable(items) && commandRisks(command, input.cwd).every((r) => r.why === 'deleting data') && !scriptReason(command, input.cwd || process.cwd())) {
    let kept = null;
    try { kept = snapshot(store, { command, cwd: input.cwd || process.cwd(), items }); } catch {}
    if (kept && kept.files.length === items.length && !kept.skipped.length) {
      store.log({ agent: who, event: 'undoable_delete', text: items.map((x) => x.path).join(', ').slice(0, 400) });
      return decision('allow', `War room: a copy of these ${items.length} item(s) was kept for 7 days (war-room undo ${kept.stamp}).`);
    }
  }
  // Before a delete may run, keep a copy of what it removes (war-room undo puts it back).
  const keepCopy = () => { if (deleting && store.exists()) try { snapshot(store, { command, cwd: input.cwd || process.cwd(), items: items || [] }); } catch {} };
  if (command && store.exists() && store.config().remoteApprovals === true) {
    const ok = consumeApproval(store, command, items);
    if (ok) { keepCopy(); return decision('allow', `War room: founder approved ${ok.id}${ok.chosen ? ' for these items' : ' for this exact command'} at ${ok.decided}.`); }
    if (process.env.WAR_ROOM_AGENT || store.config().approveIn === 'page') {
      const ap = requestApproval(store, { agent: who, action: `${reason}: ${command}`, why: 'Asked by the guard before running it.', command, about: input.tool_input.description, items, session: input.session_id });
      notify(store, `Approval needed: ${ap.id} ${reason}`);
      // Once per request, a line to the founder's phone (if they turned push on): the project and the kind of thing.
      if (!ap.pushed) { try { store.update('approvals', (list) => { const x = list.find((y) => y.id === ap.id); if (x) x.pushed = true; }); pushFounder(`${store.config().project || 'A war room'}: ${reason.split(' (inside')[0]} waits for you`); } catch {} }
      // A chat the founder opened (not a background member) waits here for the answer, so one tap on the phone lets it
      // carry on by itself. The check is the same as ever: only a founder's yes for this exact command lets it run.
      const holdMs = process.env.WAR_ROOM_NO_HOLD || process.env.WAR_ROOM_AGENT ? 0 : (Number.isFinite(store.config().approveWaitSeconds) ? store.config().approveWaitSeconds : 600) * 1000;
      for (let waited = 0; waited < holdMs; waited += 1500) {
        sleep(1500);
        const now_ = store.read('approvals').find((x) => x.id === ap.id);
        if (now_?.status === 'approved') {
          const ok = consumeApproval(store, command, items);
          if (ok) { keepCopy(); return decision('allow', `War room: founder approved ${ok.id}${ok.chosen ? ' for these items' : ' for this exact command'} at ${ok.decided}.`); }
        }
        if (now_ && now_.status !== 'pending' && now_.status !== 'approved') return decision('deny', `War room: the founder said no to ${ap.id}${now_.note ? ` (${String(now_.note).slice(0, 200)})` : ''}. Do not try the same thing another way; tell the founder what you could not do.`);
      }
      return decision('deny', `War room: ${reason} needs the founder's yes. Request ${ap.id} is on the war-room page${items ? ', with the list of what would go, so the founder may tick only some' : ''}. Do other work; call check_approval with id ${ap.id} and run the exact same command again once it says approved${items ? ' (or, if it says only some items were approved, delete only those)' : ''}. With nothing else left to do, end your turn: you are woken when the founder says yes.`);
    }
    retireRequest(store, command, 'asked in the chat instead');
  }
  // What asked, so an audit can see which tool or command keeps stopping the chats.
  if (store.exists()) store.log({ agent: who, event: 'founder_yes_asked', reason, tool: input.tool_name, what: command ? String(command).slice(0, 400) : undefined });
  keepCopy();
  return decision('ask', `War room：${shortAsk(reason, items ? itemLines(items) : [])}\n(${reason} needs the founder's yes for this exact action)`);
}

// A guard that breaks must block, not wave things through. Exit code 2 is the only failure that stops the tool call.
export async function runGuardSafely(raw, opts) {
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input !== 'object' || !input.tool_name) throw new Error('the request had no tool name');
    const out = runGuard(input, opts);
    if (out) process.stdout.write(out);
    return 0;
  } catch (e) {
    process.stderr.write(`War room guard could not check this action, so it is blocked: ${e.message}. Tell the founder. To work without the guard they can switch the war-room plugin off.\n`);
    return 2;
  }
}
