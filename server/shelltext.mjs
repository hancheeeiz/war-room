// Reads a shell command well enough to tell what is RUN from what is only TEXT: the steps it is made of, and the
// here-documents in it. The guard's rules read a command as words, so writing a note that says "firebase deploy" used
// to look like a deploy. When any part is not plain enough to be sure, the answer is null and the caller judges the
// whole command as before.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// { steps: [{ text, before, after, end, deep }], docs: [{ step, start, end, quoted }], singles, loud }: before and after
// are the signs around a step (';' '\n' '|' '&' '&&' '||' or ''); deep: it stands inside ( ) or { }; start and end of a
// here-document are where its own lines stand; singles are the '…' texts; loud: something is redirected, grouped or
// filled in by the shell.
export function readShell(command) {
  const s = String(command);
  if (s.includes('\r')) return null; // a Windows line end is part of the end mark
  const steps = [];
  const docs = [];
  const singles = [];
  let loud = false;
  const open = []; // the ( and { that are not closed yet
  const notes = []; // comments, which are no part of a step
  let deepHere = false;
  let waiting = []; // here-documents whose lines start after this line
  let from = 0;
  let before = '';
  let wordStart = true;
  const words = (a, b) => notes.filter(([x]) => x >= a && x < b).reverse().reduce((t, [x, y]) => t.slice(0, x - a) + t.slice(y - a), s.slice(a, b));
  const close = (at, sign) => { steps.push({ text: words(from, at), before, after: sign, end: at, deep: deepHere }); before = sign; deepHere = open.length > 0; };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\') { i += 2; wordStart = false; continue; }
    if (c === '`' || (c === '$' && s[i + 1] === "'")) return null;
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) return null; singles.push([i, j + 1]); i = j + 1; wordStart = false; continue; }
    if (c === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== '"'; j += 1) {
        if (s[j] === '\\') { j += 1; continue; }
        if (s[j] === '$') loud = true;
        // A command inside a string has quotes of its own.
        if (s[j] === '`' || (s[j] === '$' && (s[j + 1] === '(' || s[j + 1] === '{') && /^\$[({][^)}\n]*["'`]/.test(s.slice(j)))) return null;
      }
      if (j >= s.length) return null;
      i = j + 1; wordStart = false; continue;
    }
    if (c === '#' && wordStart) {
      let j = s.indexOf('\n', i); if (j < 0) j = s.length;
      if (/["'`\\]|<</.test(s.slice(i, j))) return null;
      notes.push([i, j]);
      i = j; continue;
    }
    if (c === '<' && s[i + 1] === '<') {
      loud = true;
      if (s[i + 2] === '<') { i += 3; continue; }
      const m = s.slice(i).match(/^<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|([\w.-]+))(?=[\s;|&)<>]|$)/);
      if (!m) return null;
      waiting.push({ step: steps.length, tabs: !!m[1], mark: m[2] || m[3] || m[4], quoted: !m[4] });
      i += m[0].length; wordStart = false; continue;
    }
    if (c === '\n') {
      // After && || or | the command goes on in the next line.
      const goesOn = ['&&', '||', '|'].includes(before) && !words(from, i).trim();
      if (!goesOn) close(i, '\n');
      i += 1;
      for (const d of waiting) {
        const start = i;
        for (;;) {
          if (i >= s.length) return null; // never closed
          let j = s.indexOf('\n', i); if (j < 0) j = s.length;
          const line = s.slice(i, j);
          const end = i;
          i = j + 1;
          if (!d.quoted && line.endsWith('\\')) return null; // joined with the next line, the end mark too
          if ((d.tabs ? line.replace(/^\t+/, '') : line) === d.mark) { docs.push({ step: d.step, start, end, quoted: d.quoted }); break; }
        }
      }
      waiting = [];
      from = Math.min(i, s.length); wordStart = true; continue;
    }
    // ">&2", "2>&1" and "&>" are where output goes, not the end of a step.
    if (c === '&' && (s[i - 1] === '>' || s[i - 1] === '<' || s[i + 1] === '>')) { i += 1; continue; }
    if (c === ';' || c === '|' || c === '&') {
      const two = (s[i + 1] === c && c !== ';') || (c === '|' && s[i + 1] === '&'); // |& is a pipe too
      close(i, two && s[i + 1] === c ? c + c : c);
      i += two ? 2 : 1;
      from = i; wordStart = true; continue;
    }
    if (/[<>(){}$]/.test(c)) loud = true;
    if (c === '(' || (c === '{' && /\s/.test(s[i + 1] || ' '))) open.push(c);
    // One that closes nothing (a case pattern, a bare } as a word) means the reading is not sure.
    if ((c === ')' || (c === '}' && wordStart)) && open.pop() !== (c === ')' ? '(' : '{')) return null;
    wordStart = /[\s()]/.test(c);
    i += 1;
  }
  if (waiting.length || open.length) return null;
  close(s.length, '');
  return { steps, docs, singles, loud };
}

const blank = (s, docs) => docs.slice().sort((a, b) => b.start - a.start).reduce((t, d) => t.slice(0, d.start) + t.slice(d.end), s);

// ── Text that is only written to a file ──────────────
const TO_FILE = /^\s*cat\s+(?:>>?\s*("[^"\n]+"|'[^'\n]+'|[^\s"'<>|;&()]+)\s*<<-?\s*\S+|<<-?\s*\S+\s*>>?\s*("[^"\n]+"|'[^'\n]+'|[^\s"'<>|;&()]+))\s*$/;
// Never run by themselves. (What a package.json holds is run, and so is a file without an ending such as a git hook.)
const NOTES = /\.(md|txt|csv|tsv|json|jsonc|html|css|scss|svg|xml|log)$/i;
const CODE = /\.(m?[jt]s|c[jt]s|[jt]sx|py|swift|kt|java|go|rs|vue|svelte)$/i;
// Steps that run nothing a command could have written a moment before. Any other step keeps the whole text judged.
const QUIET = /^\s*(?:$|(?:ls|cat|echo|printf|cd|mkdir|pwd|head|tail|wc|grep|cut|sort|uniq|tr|diff|date|touch|sleep|true)(?=\s|$)|sed\s+-n\s+(['"]?)[\d,$]+p\1(?:\s+[^\s-]\S*)*\s*$|git(?:\s+-C\s+[^\s$;]+)?\s+(?:add|commit|status|diff|log|show|rev-parse)(?=\s|$)|npx\s+(?:--no-install\s+)?tsc\s(?=[^;|&]*--noEmit\b)|node\s+--check\s|[A-Za-z_]\w*=[^\s$()`]*\s*$)/;
// Names that programs read to find what else to start.
const STEERS = /^\s*(?:GIT_|NODE_|PYTHON|LD_|DYLD_|BASH|ZDOTDIR|npm_|\w*(?:PATH|EDITOR|PAGER|SHELL|ENV)=|f?path=)/i;
const HARMLESS_OUTPUT = /\s(?:[12]?>\s*\/dev\/null|2>&1)(?=\s|$)/g;
const outsideQuotes = (t) => t.replace(/\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, '""');
function quiet(text) {
  if (!QUIET.test(text) || STEERS.test(text)) return false;
  // Nothing written on the way, and none of the ways zsh has to run something in ( ).
  return !/[<>()]|\s(?:-o|--output|--ext-diff|--textconv)\b/.test(outsideQuotes(text.replace(HARMLESS_OUTPUT, ' ')));
}
// A commit starts the project's git hooks, and a hook may run what was just written.
const COMMIT = /^\s*git(?:\s+-C\s+(\S+))?\s+commit\b/;
function noHooks(dir) {
  try {
    const ask = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
    const hooks = path.resolve(dir, ask('rev-parse', '--git-path', 'hooks'));
    if (!fs.existsSync(hooks)) return path.dirname(hooks) === path.resolve(dir, ask('rev-parse', '--git-common-dir'));
    return fs.readdirSync(hooks).every((f) => f.endsWith('.sample') || f.startsWith('.DS_'));
  } catch { return false; }
}
// Folders and files with a name that starts with a dot hold settings and hooks. (A worktree's own folder does not.)
const HIDDEN = /(^|[\s\/"'=~])\.[A-Za-z*?[]/;
const SETTINGS = /^(settings.*|hooks|mcp|package|deno|lerna|nx|turbo|project)\.jsonc?$/i;
const noTree = (t) => t.replace(/\.claude\/worktrees\/[\w.-]+/g, 'tree');

// Python that can only read and write text: nothing in it can start a program, delete, load other code or go online.
const PYTHON_STDIN = /^\s*python3?(?:\s+-[IuBEs]+)*\s+-(?:\s+[^\s<>|;&]+)*\s*<<-?\s*\S+\s*$/;
const NOT_JUST_TEXT = /\.(?:claude|codex|gemini|cursor|husky|warroom|config|ssh|vscode|zsh\w*|bash\w*|z?profile|npmrc|gitconfig|lintstagedrc\w*)\b|LaunchAgents|settings[\w.]*\.json|popen|system|spawn|exec|fork|hooks|\.git\b|\b(subprocess|eval|compile|__\w+__|importlib|runpy|pty|ctypes|cffi|getattr|globals|locals|vars|builtins|pickle|marshal|shutil|remove\w*|unlink|rmdir|rmtree|rename|send2trash|socket|urllib\w*|requests|http\w*|aiohttp|smtplib|ftplib|asyncio|multiprocessing|startfile|chmod)\b/i;
const PLAIN_IMPORTS = new Set(['re', 'json', 'sys', 'os', 'glob', 'math', 'datetime', 'time', 'collections', 'itertools', 'pathlib', 'csv', 'random', 'textwrap', 'string', 'html', 'unicodedata', 'statistics', 'difflib', 'io', 'typing', 'dataclasses', 'functools', 'hashlib', 'struct', 'copy']);
function onlyText(body) {
  if (NOT_JUST_TEXT.test(body.replace(/\bre\.compile\b/g, ''))) return false;
  // Every import, wherever it stands; one in a text counts too, which only means the question stays.
  for (const m of body.matchAll(/\b(?:from\s+([\w.]+)\s+import|import\s+([^\n#;]+))/g)) {
    const names = m[1] ? [m[1]] : m[2].split(',');
    if (!names.every((n) => PLAIN_IMPORTS.has(n.trim().split(/[.\s]/)[0]))) return false;
  }
  return true;
}

// The command without the text it only writes down. all: for every rule. words: also without Python that only handles
// text, for the rules about shell words (a push, a deploy) that such Python cannot run.
export function runText(command, cwd = process.cwd()) {
  const s = String(command);
  if (!s.includes('<<')) return { all: s, words: s };
  const read = readShell(s);
  if (!read) return { all: s, words: s };
  const written = [];
  const python = [];
  const modules = [];
  const same = { all: s, words: s };
  const own = new Set();
  for (const d of read.docs) {
    const step = read.steps[d.step];
    const body = s.slice(d.start, d.end);
    // Without quotes around its mark, the shell runs what stands in $( ) or ` ` inside it.
    if (step.after === '|' || step.before === '|' || (!d.quoted && /\$\(|`/.test(body))) return same;
    const to = step.text.match(TO_FILE);
    if (to) {
      const file = (to[1] || to[2]).replace(/^["']|["']$/g, '');
      const name = path.basename(file);
      // A folder behind a name must be set in plain words in this very command.
      const names = [...file.matchAll(/\$(?:\{(\w+)\}|(\w+))?/g)].map((m) => m[1] || m[2]);
      if (names.some((n) => !n || read.steps.filter((x) => x.text.match(ASSIGN)?.[1] === n).length !== 1)) return same;
      if (!name || /[$*?{]/.test(name) || SETTINGS.test(name) || body.startsWith('#!') || !(NOTES.test(name) || CODE.test(name))) return same;
      written.push(d);
      if (/\.py$/i.test(name)) modules.push(name.slice(0, -3));
    } else if (PYTHON_STDIN.test(step.text) && d.quoted && onlyText(body)) python.push(d);
    else return same;
    own.add(d.step);
  }
  // Python takes a file of the same name in the folder before its own.
  if (python.length && modules.some((n) => PLAIN_IMPORTS.has(n))) return same;
  // Nothing else in the command may run what was written, now or through a $( ).
  const shell = blank(s, read.docs);
  if (/\$\(|<\(|>\(/.test(shell) || HIDDEN.test(noTree(shell)) || HIDDEN.test(noTree(path.resolve(cwd)))) return same;
  if (read.steps.some((x, i) => x.deep || (!own.has(i) && !quiet(x.text)))) return same;
  const dirs = [path.resolve(cwd)];
  for (const x of read.steps) {
    const cd = x.text.match(/^\s*cd\s+(.*?)\s*$/);
    if (cd) {
      const to = cd[1].replace(/^(["'])(.*)\1$/, '$2');
      if (!to || /["'*?[]|^-/.test(to)) return same;
      dirs.push(/\$/.test(to) ? null : path.resolve(dirs.at(-1) || '/', home(to)));
    }
    const commit = x.text.match(COMMIT);
    if (!commit) continue;
    if (/["'$]/.test(commit[1] || '') || !dirs.at(-1) || !noHooks(path.resolve(dirs.at(-1), home(commit[1] || '.')))) return same;
  }
  return { all: blank(s, written), words: blank(s, [...written, ...python]) };
}

// ── A folder behind a plain name ─────────────────────
// S=/private/tmp/x; rm -rf $S/shots → the folder is known, so it can be judged. Only a name set once, to plain words,
// by a step that surely runs, before anything conditional, and that no loaded script sets again. Names inside
// here-documents belong to another program and are left alone. The word a loop goes through (for v in a b) is filled
// in too, but only inside a longer path and by a word that stands for no folder a build makes.
const ANY_WORD = 'one-of-the-loop';
const ASSIGN = /^\s*([A-Za-z_]\w*)=(?:"([\w./@-]+)"|'([\w./@-]+)'|([\w./@-]+))\s*$/;
const BRANCHES = /^\s*(if|then|else|elif|for|while|until|repeat|case|select|function|return|exit|break|continue|trap|set|exec|eval|alias|shopt|setopt)\b|^\s*[({]|\(\s*\)|^\s*\[\[/;
const OWN_NAMES = /^(PWD|OLDPWD|HOME|TMPDIR|RANDOM|SECONDS|LINENO|IFS|PATH|path|_)$/; // the shell changes these itself
const home = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

export function fillPlainNames(command, cwd = process.cwd()) {
  const s = String(command);
  if (!/\$/.test(s)) return s;
  const read = readShell(s);
  if (!read) return s;
  const shell = blank(s, read.docs);
  if (/\beval\s|\balias\s/.test(shell)) return s;
  // How often the shell itself may set a name. A quoted text of several words is not such a place, unless it says NAME=.
  const bare = (text, name) => (text.replace(/'[^']*\s[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, (q) => (/\s/.test(q) && !new RegExp(`\\b${name}=`).test(q) ? '""' : q)).match(new RegExp(`(?<![\\w$])(?<!\\$\\{)${name}(?![\\w-])`, 'g')) || []).length;
  const known = new Map(); // name → { value, from: where in the command it starts to hold }
  const loops = new Map();
  for (const step of read.steps) {
    const m = step.text.match(/^\s*for\s+([A-Za-z_]\w*)\s+in((?:\s+[\w-]+)+)\s*$/);
    if (m && bare(shell, m[1]) === 1) loops.set(m[1], { value: ANY_WORD, from: step.end });
  }
  let surely = true;
  let dir = cwd;
  for (const step of read.steps) {
    if (!step.text.trim()) continue;
    if (BRANCHES.test(step.text) || step.before === '||') break;
    if (step.before !== '&&') surely = step.before !== '|';
    const m = step.text.match(ASSIGN);
    const cd = step.text.match(/^\s*cd\s+(?:"([^"$]+)"|'([^']+)'|([^\s"'$]+))\s*$/);
    if (m) {
      if (surely && !step.deep && !OWN_NAMES.test(m[1]) && !['|', '&'].includes(step.after) && bare(shell, m[1]) === 1) known.set(m[1], { value: m[2] ?? m[3] ?? m[4], from: step.end });
    } else if (cd && !step.deep) {
      const to = path.resolve(dir, home(cd[1] || cd[2] || cd[3]));
      if (fs.existsSync(to)) dir = to; else surely = false;
    } else surely = false; // it may fail, so what follows it with && may not run
  }
  if (!known.size && !loops.size) return s;
  // A script loaded into this shell may set the same name.
  for (const m of shell.matchAll(/(?:^|[;&|\n(){}]|(?:^|\s)(?:do|then|else|if|elif|while|until|!|builtin|command|time))\s*(?:source|\.)\s+("[^"\n]+"|'[^'\n]+'|[^\s;&|]+)/g)) {
    let text;
    const file = m[1].replace(/^["']|["']$/g, '').replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, x, y) => known.get(x || y)?.value ?? all);
    try { text = fs.readFileSync(path.resolve(dir, home(file)), 'utf8'); } catch { return s; }
    if (/\beval\s|(^|[\s;&])(source|\.)\s/.test(text)) return s;
    for (const [name, { value }] of known) {
      const same = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}=(["']?)${value.replace(/[.\\]/g, '\\$&')}\\1[ \\t]*$`, 'gm');
      if (bare(text.replace(same, ''), name)) known.delete(name);
    }
    for (const name of [...loops.keys()]) if (bare(text, name)) loops.delete(name);
  }
  // Inside '…' and here-documents another program reads the name, where it may be empty.
  const apart = [...read.singles, ...read.docs.map((d) => [d.start, d.end])];
  return s.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, x, y, at) => {
    // zsh reads $S:h as "the folder above".
    if (s[at - 1] === '\\' || s[at + all.length] === ':' || apart.some(([from, to]) => at >= from && at < to)) return all;
    const k = known.get(x || y);
    if (k && at >= k.from) return k.value;
    const l = loops.get(x || y);
    return l && at >= l.from && /[\w/-]/.test(s[at - 1] || '') ? l.value : all;
  });
}

// ── Only looking ─────────────────────────────────────
// Every step only shows something, and nothing is written, so the war room's files cannot change.
const LOOKS = /^\s*(ls|cat|head|tail|wc|grep|cut|tr|echo|cd|pwd)(?=\s|$)/;
export function onlyLooks(command) {
  const s = String(command).replace(/\s(?:2>\s*\/dev\/null|2>&1)(?=[\s;|&)]|$)/g, ' ');
  const read = readShell(s);
  if (!read || read.docs.length || read.loud) return false;
  return read.steps.every((x) => !x.text.trim() || LOOKS.test(x.text)) && read.steps.every((x) => x.after !== '&');
}
