// Fewer needless asks. The guard's rules read a command as text, so searching for the words "firebase deploy" looked
// like a deploy. Each helper here answers one narrow question, and only when the command is plain enough to be sure;
// anything it cannot read for certain is left as it was, so the founder is asked as before.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ── Searching is not doing ───────────────────────────
// Blanks the quoted words given to grep and rg. Reads the quotes one character at a time; here-documents, comments,
// command substitution and other forms that could hide where a quote ends are not touched.
const SEARCH = /^(grep|egrep|fgrep|rg)$/;
export function dropSearchWords(command) {
  const s = String(command);
  if (/<<|`|\$\(|\$'|<\(|>\(|\(\s*\)|\b(function|alias|eval)\b|(^|\s)#/.test(s)) return s;
  let out = '';
  let word = '';
  let first = null; // the program this part of the command runs
  const endWord = () => { if (word && first === null && !/^\w+=/.test(word)) first = word; word = ''; };
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\\') { out += s.slice(i, i + 2); word += s.slice(i, i + 2); i += 1; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1;
      if (j >= s.length) return s; // a quote that never ends
      const whole = s.slice(i, j + 1);
      out += SEARCH.test(first || '') && !word ? `${c}${c}` : whole;
      word += whole;
      i = j;
      continue;
    }
    if (/[|;&\n(){}]/.test(c)) { endWord(); first = null; out += c; continue; }
    if (/\s/.test(c)) { endWord(); out += c; continue; }
    word += c;
    out += c;
  }
  return out;
}

// "import subprocess" alone starts nothing; only its use does.
export function dropUnusedImport(command) {
  const rest = String(command).replace(/^[ \t]*import[ \t]+((?:\w+[ \t]*,[ \t]*)*)subprocess((?:[ \t]*,[ \t]*\w+)*)[ \t]*$/gm, '');
  return /subprocess/.test(rest) ? String(command) : rest;
}

// Python that only asks git to show something (an old version of a file, a diff, the log) changes nothing. Taken out
// only when it is spelled out in full: subprocess.run or check_output, a list that starts with 'git' and one of the
// words below, plain texts and names after it, and no option that could start another program. Anything else stays.
const GIT_READS = 'show|log|diff|status|rev-parse|rev-list|ls-files|ls-tree|cat-file|blame|merge-base|describe';
const PLAIN_TEXT = String.raw`r?'[^'\\\n$` + '`' + String.raw`]*'|r?"[^"\\\n$` + '`' + String.raw`]*"`;
const FILLED_TEXT = String.raw`f'(?:[^'\\\n$` + '`' + String.raw`{}]|\{\w+\})*'|f"(?:[^"\\\n$` + '`' + String.raw`{}]|\{\w+\})*"`;
const ITEM = `(?:${PLAIN_TEXT}|${FILLED_TEXT}|\\w+)`;
const OPTION = String.raw`(?:(?:capture_output|text|check|universal_newlines)\s*=\s*(?:True|False)|encoding\s*=\s*(?:'[\w-]+'|"[\w-]+")|timeout\s*=\s*\d+|cwd\s*=\s*(?:\w+|${PLAIN_TEXT})|(?:stdout|stderr)\s*=\s*subprocess\.(?:PIPE|DEVNULL|STDOUT))`;
const GIT_READ_CALL = new RegExp(String.raw`\bsubprocess\.(?:run|check_output)\(\s*\[\s*(?:'git'|"git")\s*,\s*(?:'(?:${GIT_READS})'|"(?:${GIT_READS})")((?:\s*,\s*${ITEM})*)\s*,?\s*\]((?:\s*,\s*${OPTION})*)\s*,?\s*\)`, 'g');
const UNSAFE_ITEM = /['"]--?(output|ext-diff|textconv|filters|exec|o\b)|\.env|\.(pem|p8|p12|key)\b|\bid_(rsa|ed25519|ecdsa)/i;
export function dropGitReads(command) {
  const s = String(command);
  // The surroundings must not be able to change which program "git" is, or what it starts.
  if (/environ|putenv|\bGIT_\w+|\bPATH=|\bsubprocess\s*(=|\.\w+\s*=)/.test(s)) return s;
  return s.replace(GIT_READ_CALL, (all, items) => (UNSAFE_ITEM.test(items) ? all : 'None'));
}

// Python that starts an ordinary program by its own name (the time, a picture tool, a node script): the same thing
// typed in the shell does not ask. The name stands first in a list, so nothing goes through a shell; what comes after
// it is still judged by every other rule. Any other start in the same code keeps the question.
const ORDINARY = 'date|sips|magick|convert|montage|identify|ffmpeg|ffprobe|cwebp|ls|wc|du|stat|file|which|uname|sw_vers';
// node and python3 only with a script file, never with code or another tool's name after them.
const SCRIPT_FILE = String.raw`(?:\w+\s*\+\s*)?(?:f?'(?:[\w./ -]|\{\w+\})+\.(?:mjs|cjs|js|py)'|f?"(?:[\w./ -]|\{\w+\})+\.(?:mjs|cjs|js|py)")`;
const TEXT = String.raw`'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"`;
// The whole call: one list, then only options that start nothing. A list followed by anything else (if … else …) is not it.
const VALUE = String.raw`(?:${TEXT}|\((?:${TEXT}|[^()'"])*\)|[^()\[\]'",])+`;
const ORDINARY_CALL = new RegExp(String.raw`\bsubprocess\.(?:run|check_output|check_call|call)\(\s*\[((?:${TEXT}|[^\[\]'"])*)\]\s*(?:,\s*(?:check|capture_output|text|timeout|cwd|encoding|errors|stdout|stderr|stdin|input|universal_newlines)\s*=${VALUE})*,?\s*\)`, 'g');
const ORDINARY_FIRST = new RegExp(String.raw`^\s*(?:(?:'(?:${ORDINARY})'|"(?:${ORDINARY})")|(?:'(?:node|python3)'|"(?:node|python3)")\s*,\s*${SCRIPT_FILE})\s*(?=,|$)`);
// asks(line): would the same thing typed in the shell ask?
export function dropOrdinaryStarts(command, asks = () => false) {
  const s = String(command);
  if (/environ|putenv|\bos\.(?:exec|spawn|posix_spawn|system|popen|startfile)|\bPATH=|\bsubprocess\s*(=|\.\w+\s*=[^=])|\b(shell|executable|env|preexec_fn)\s*=/.test(s)) return s;
  return s.replace(ORDINARY_CALL, (all, items) => {
    if (!ORDINARY_FIRST.test(items) || /war-room|node_modules/.test(items)) return all;
    const line = items.replace(new RegExp(`(?:\\b[fr])?(${TEXT})|,`, 'g'), (m, q) => (q ? q.slice(1, -1) : ' ')).replace(/\s+/g, ' ').trim();
    return asks(line) ? all : `None([0${items.replace(ORDINARY_FIRST, '')}]${all.slice(all.indexOf(items) + items.length + 1)}`;
  }).replace(/=\s*subprocess\.(?:PIPE|DEVNULL|STDOUT)\b/g, '=0');
}

// ── A push that only keeps work on its own branch ────
// Any branch that sounds like one that ships asks, and so does every form of push that is not plain.
const SHIPS = /(^|[/._-])(main|master|trunk|prod|production|live|release|releases|deploy|staging|stage|beta|testflight|appstore|store|hotfix|gh-pages|pages|v?\d+\.\d+)([/._-]|\d|$)/i;
const PUSH = /^git(?:\s+-C\s+(?:"([^"$`]+)"|'([^']+)'|([^\s"'$`]+)))?\s+push((?:\s+(?:-u|-q|--set-upstream|--quiet|--progress|--porcelain))*)(?:\s+origin(?:\s+([\w][\w./-]*))?)?((?:\s+(?:-u|-q|--quiet))*)$/;
const git = (dir, args) => { try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim(); } catch { return ''; } };

export function branchPushOnly(command, cwd) {
  const s = String(command);
  const pushes = (s.match(/\bgit\b[^|;&\n]*?\bpush\b/g) || []).length;
  if (!pushes || /<<|`|\bGIT_\w+=|\bgit\s+(config|remote|checkout|switch|branch|symbolic-ref)\b|\bgit\s+-c\b/.test(s)) return false;
  let dir = path.resolve(cwd || process.cwd());
  let fine = 0;
  for (const raw of s.replace(/\s\d?>&\d|\s\d?>\s*\/dev\/null/g, '').split(/&&|\|\||[;|\n]/)) {
    const seg = raw.trim();
    const cd = seg.match(/^cd\s+(?:"([^"$`]+)"|'([^']+)'|([^\s"'$`]+))$/);
    if (cd) { dir = path.resolve(dir, (cd[1] || cd[2] || cd[3]).replace(/^~(?=\/|$)/, os.homedir())); continue; }
    if (/^cd\b/.test(seg)) return false;
    const m = seg.match(PUSH);
    if (!m) continue;
    const at = path.resolve(dir, (m[1] || m[2] || m[3] || '.').replace(/^~(?=\/|$)/, os.homedir()));
    const here = git(at, ['symbolic-ref', '--short', 'HEAD']);
    const named = m[5] && m[5] !== 'HEAD' ? m[5].replace(/^refs\/heads\//, '') : null;
    const branch = named || here;
    if (!branch || SHIPS.test(branch)) return false;
    // A bare "git push" may be set to go to another branch, or several.
    if (!named) {
      const to = git(at, ['rev-parse', '--abbrev-ref', '@{push}']);
      if (!m[5] && to !== `origin/${branch}`) return false;
    }
    if (git(at, ['config', '--get-regexp', '^remote\\.origin\\.(push|mirror|pushurl)$'])) return false;
    // The branch GitHub calls the default one, whatever its name.
    if (git(at, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']) === `origin/${branch}`) return false;
    if (git(at, ['tag', '-l', branch])) return false;
    fine += 1;
  }
  return fine === pushes;
}

// ── A delete that can be undone ──────────────────────
// Every item is known, inside one git project (never the project itself, git's own folder, the war room or a secret),
// and small enough for the copy kept first. The caller must see that the copy was really made.
export const UNDO_MAX_BYTES = 50 * 1024 * 1024;
export function undoable(items) {
  if (!items?.length || items.some((x) => !['file', 'folder'].includes(x.kind) || x.atLeast)) return false;
  if (items.reduce((n, x) => n + (x.bytes || 0), 0) > UNDO_MAX_BYTES) return false;
  return items.every((x) => {
    let real;
    try { real = path.join(fs.realpathSync(path.dirname(x.path)), path.basename(x.path)); } catch { return false; }
    if (/(^|\/)(\.git|\.warroom|\.claude|\.ssh|\.config)(\/|$)|(^|\/)\.env|\.(pem|p8|p12|key)$/.test(real)) return false;
    if (fs.existsSync(path.join(real, '.git')) || fs.existsSync(path.join(real, '.warroom'))) return false;
    const top = git(path.dirname(real), ['rev-parse', '--show-toplevel']);
    return !!top && top !== os.homedir() && real !== top && real.startsWith(`${top}/`);
  });
}

// ── Words that only look like an action (seen in real asks) ──
// Each exception below applies only to a plain command. Anything that could hand the output on to something else, or
// that makes the shell read quotes differently, keeps the question.

// What the shell reads outside quotes; null when a quote never ends.
function outsideQuotes(s) {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\\') { out += 'x'; i += 1; continue; }
    if (c !== '"' && c !== "'") { out += c; continue; }
    let j = i + 1;
    while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1;
    if (j >= s.length) return null;
    out += 'q';
    i = j;
  }
  return out;
}
// Text a shell would treat in a way these checks do not follow.
const HARD_TO_READ = /<<|`|\$\(|\$'|(^|[\s;&|()<>])#|\b(function|alias|eval)\b/;

// Rewrites only the pattern a search looks for, never a file name it opens.
export function inSearchPatterns(command, change) {
  const s = String(command);
  if (HARD_TO_READ.test(s) || /[<>=]\(|\(\s*\)/.test(s)) return s;
  let out = '';
  let words = [];
  let word = '';
  const endWord = () => { if (word) words.push(word); word = ''; };
  const isPattern = () => {
    if (word) return false;
    // grep or rg itself, or "git grep": other git commands can hand their words to a shell.
    let at = 0;
    if (words[0] === 'git') {
      at = 1;
      while (words[at] === '-C' || words[at] === '--no-pager') at += words[at] === '-C' ? 2 : 1;
    }
    if (!/^(grep|egrep|fgrep|rg)$/.test(words[at] || '')) return false;
    // Only flags before it, and none that names a file or already gives the pattern.
    return words.slice(at + 1).every((w) => /^-/.test(w) && !/[<>]|^-[a-zA-Z]*[fO]|^--(file|reg|op|pre)|^-[a-zA-Z]*e./.test(w));
  };
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\\') { out += s.slice(i, i + 2); word += s.slice(i, i + 2); i += 1; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1;
      if (j >= s.length) return s; // a quote that never ends
      out += isPattern() ? `${c}${change(s.slice(i + 1, j))}${c}` : s.slice(i, j + 1);
      word += s.slice(i, j + 1);
      i = j;
      continue;
    }
    if (/[|;&\n(){}]/.test(c)) { endWord(); words = []; out += c; continue; }
    if (/\s/.test(c)) { endWord(); out += c; continue; }
    word += c;
    out += c;
  }
  return out;
}

// "process.env.X" searched for in code is not the .env file.
export const dropEnvCodeNames = (command) => inSearchPatterns(command, (p) => p.replace(/(?<![\w./-])(process|import\.meta)\.env\b/g, 'env-in-code'));

// No grouping, loops, redirects to files or background parts, and the word in question is never inside quotes.
function straight(s, word) {
  if (HARD_TO_READ.test(s) || /\$\{?_/.test(s)) return false; // $_ hands the last word on
  const bare = outsideQuotes(s);
  if (bare === null || (s.match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) || []).some((q) => q.includes(word))) return false;
  const rest = bare.replace(/(^|\s)2>(&1|\/dev\/null)(?=\s|;|$)/g, '$1');
  return !/[(){}<>]|(?<!&)&(?!&)|\b(done|fi|esac|source|xargs|foreach|end|coproc|repeat)\b/.test(rest);
}

const READER = String.raw`(?:grep|egrep|fgrep|head|tail|wc|cut|jq)\b(?:[^;&|<>\x60$\n"'\\]|'[^'\n]*'|"[^"$\x60\n\\]*")*`;
const ENDS = String.raw`(?=\s*(?:$|;|&&|\|\||\n))`;
const DECODE_TO_READERS = new RegExp(String.raw`(\bbase64\s+(?:-d|--decode|-D))\s*(?:\|\s*${READER})+${ENDS}`, 'g');
const START_LISTING = new RegExp(String.raw`(^|[;&|\n]\s*)ls(?:\s+-\w+)*\s+[^\s;&|<>$\x60"']*Library\/LaunchAgents\/?[^\s;&|<>$\x60"']*(?=\s*(?:\|\s*${READER})*${ENDS})`, 'g');

// "a\|sh" searched for is not a pipe into a shell, and decoded text that is only searched or counted is not run.
export function dropOnlyRead(command) {
  const s = inSearchPatterns(command, (p) => p.replace(/\|/g, ' '));
  return straight(s, 'base64') ? s.replace(DECODE_TO_READERS, '$1') : s;
}

// Listing what starts at login changes nothing.
export const dropStartListing = (command) => (straight(String(command), 'LaunchAgents') ? String(command).replace(START_LISTING, '$1') : String(command));
