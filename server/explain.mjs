// An approval in plain words: what it does, what a yes means, and which line made the guard ask.
// The words come from the guard's own rules, never from the chat asking, so a chat cannot soften them.
import fs from 'node:fs';
import path from 'node:path';
import { commandRisks, rootsOf, scriptReason } from './guard.mjs';
import { runText } from './shelltext.mjs';

const PLAIN = {
  'git push': ['Upload code to GitHub', 'The saved changes leave this computer. Others with access can see them.'],
  'switching off or changing the safety guard': ['Change or switch off the safety guard', 'Later actions may no longer ask you. Say no unless you asked for this.'],
  'approving, answering for the founder, or changing war-room files': ['Touch the war room\'s own records', 'This could change approvals, memory or settings. Say no if a chat is answering for you.'],
  'taking, reporting or checking a task from the shell (each role works in its own chat)': ['Act on a task under another name', 'One chat could take or check work as another. Usually say no.'],
  deploy: ['Put something live', 'Real users may see the change right away.'],
  'connecting another agent (changes its settings)': ['Connect another AI tool', 'That tool\'s settings on this computer are changed.'],
  publishing: ['Publish something', 'It becomes visible to others and can be hard to take back.'],
  'sending messages for the founder': ['Send a message as you', 'Someone receives it. It cannot be unsent.'],
  'App Store / TestFlight upload': ['Upload the app to Apple', 'A build is sent to App Store Connect.'],
  'deleting data': ['Delete files or data', 'What is deleted may not come back. Check what the line below removes.'],
  money: ['Do something with money', 'A charge, refund or payment setting may change.'],
  'passwords or keys': ['Use sign-ins or keys', 'The command works with your saved sign-in or password.'],
  'passwords or keys (secret file)': ['Open a file that holds secrets', 'Keys or passwords in that file may be read or copied.'],
  'running downloaded or decoded code': ['Run code from the internet or hidden code', 'Nobody has read it first. Say no unless you trust the source.'],
  'pressing a button on the founder\'s war-room page': ['Press a button on your page', 'A chat would be answering for you. Say no.'],
  'making something start by itself on this computer': ['Make something start by itself', 'It keeps running later without anyone opening it.'],
  'starting an extra paid commander run': ['Start an extra commander run', 'It uses more of your plan.'],
  'installing a skill, plugin or connector': ['Install an add-on', 'New code gets to work with your chats.'],
  'a git command hidden in a variable': ['Run a git command that cannot be read', 'The guard cannot tell what it does.'],
  'running hidden commands from typed code': ['Run code that starts other programs', 'The guard cannot see everything it will do.'],
  'changing an agent\'s safety settings': ['Change an AI tool\'s safety settings', 'That tool may be able to do more without asking.'],
  'changing what a team member may do': ['Change what a team member may do', 'That member may get more freedom.'],
};

const lookUp = (reason) => PLAIN[Object.keys(PLAIN).filter((k) => String(reason).startsWith(k)).sort((a, b) => b.length - a.length)[0]];

// The ask a chat shows the founder: one short line in their language, readable in a few seconds. What will happen,
// then the one risk. The app already shows the whole command underneath, so nothing else is repeated here.
const SHORT = {
  'git push': '上載 code 去 GitHub',
  'switching off or changing the safety guard': '改安全防護。你冇叫過就撳拒絕',
  'approving, answering': '改 War Room 紀錄。chat 想代你答就拒絕',
  'taking, reporting': '用第二個名做工作。通常拒絕',
  deploy: '上線。用戶即刻見到',
  'connecting another agent': '接另一個 AI 工具',
  publishing: '公開發佈。好難收返',
  'sending messages': '用你名寄訊息。寄咗收唔返',
  'App Store': '上載 app 俾 Apple',
  'deleting data': '刪嘢',
  money: '掂到錢',
  'passwords or keys (secret file)': '打開密碼檔',
  'passwords or keys': '用你嘅登入或密碼',
  'running downloaded or decoded code': '跑未睇過嘅 code。唔信就拒絕',
  'pressing a button': 'chat 想代你撳掣。拒絕',
  'making something start by itself': '設定自動啟動',
  'starting an extra paid commander': '多開一個收費嘅 chat',
  'installing a skill': '裝外掛',
  'a git command hidden': '跑睇唔到內容嘅 git 指令',
  'running hidden commands': '跑會叫其他程式嘅 code',
  'changing an agent': '改 AI 工具嘅安全設定',
  'changing what a team member': '改 chat 嘅權限',
  'an outside action': '對外動作（寄出、刪除、發佈或者付款）',
  'editing war-room': '改 War Room 紀錄。你冇叫過就拒絕',
  'a script that could not be read': '有段 script 讀唔到',
  'money (by its words)': '可能掂到錢',
  'passwords or keys (by its words)': '可能用到密碼或者 key',
};
const shortKey = (reason) => Object.keys(SHORT).filter((k) => String(reason).startsWith(k)).sort((a, b) => b.length - a.length)[0];
export const shortWhat = (reason) => SHORT[shortKey(reason)] || String(reason);
export const shortWhatAll = (reasons) => [...new Set(reasons.map(shortWhat))].join(' ＋ ');
// reason: one, or the list of everything it does.
export function shortAsk(reason, names = []) {
  const what = shortWhatAll([reason].flat());
  if (!names.length) return `${what}。准唔准？`;
  return `${what}：${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 樣` : ''}。會先留副本。准唔准？`;
}

// ── Everything one request does ──────────────────────
// The guard asks at the first rule that matches and files that one reason. A yes covers the whole command, so the
// founder is shown every rule it matches, also inside the scripts it runs. This only adds to the guard's reason.
const NOT_IN_SCRIPTS = /^(approving, answering|taking, reporting)/;
const COMMENT = /^\s*(#|::|REM\b|\/\/)/i;

// What scriptReason opened: a script file, or "<folder>:<name>" for a script in that folder's package.json.
function openedText(key, dir) {
  try {
    const text = fs.statSync(key).size > 200 * 1024 ? '' : fs.readFileSync(key, 'utf8');
    return [/^#!.*\b(node|python|ruby|perl)|\0/.test(text) ? '' : text, dir]; // not a shell script: the guard skips it too
  } catch {}
  for (let i = key.indexOf(':'); i > 0; i = key.indexOf(':', i + 1)) {
    try {
      const body = JSON.parse(fs.readFileSync(path.join(key.slice(0, i), 'package.json'), 'utf8')).scripts[key.slice(i + 1)];
      if (body) return [String(body), key.slice(0, i)];
    } catch {}
  }
  return ['', dir];
}

function inScripts(command, dir, seen = new Set()) {
  const out = [];
  const cds = [];
  for (const part of String(command).split(/&&|\|\||;|\||\n/)) {
    if (/^\s*cd\s/.test(part)) { cds.push(part.trim()); continue; }
    const here = [...cds, part].join('\n');
    const before = new Set(seen);
    let hit = false;
    // It returns at the first script with a reason; asked again it goes on with those it has not opened yet.
    for (let n = -1; n !== seen.size;) {
      n = seen.size;
      const why = scriptReason(here, dir, 0, seen);
      if (!why) continue;
      hit = true;
      out.push(why);
      // A script it judges by its name alone ("deploy") is not opened: open it here.
      const name = why.match(/^deploy or publishing \(script "(.+)"\)/)?.[1];
      const at = part.match(/(?:--prefix|--dir|-C|--cwd)[\s=]+["']?([^\s"']+)/)?.[1] || '.';
      if (name) for (const s of [`pre${name}`, name, `post${name}`]) seen.add(`${path.resolve(rootsOf(here, dir).at(-1), at)}:${s}`);
    }
    if (!hit) continue;
    for (const key of [...seen].filter((k) => !before.has(k))) {
      const [text, base] = openedText(key, rootsOf(here, dir).at(-1));
      const body = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/).filter((l) => !COMMENT.test(l));
      out.push(...body.flatMap((l) => commandRisks(l, base)).map((r) => r.why).filter((why) => !NOT_IN_SCRIPTS.test(why)), ...inScripts(body.join('\n'), base, seen));
    }
  }
  return out;
}

// A chat's own request with no rule behind it: its words are all there is to go by.
const MONEY_WORDS = /\bpa(y(s|ing|ments?|outs?)?|id)\b|\bcharg(e[sd]?|ing)\b|\brefund|[£$€¥]|付款|俾錢|畀錢|收費|扣錢|退款|過數|轉[賬帳]/i;
const KEY_WORDS = /\bpasswords?\b|\bpasscodes?\b|\bapi[ _-]?keys?\b|\bcredentials?\b|密碼|金鑰/i;

function allReasons(ap, dir) {
  const command = ap.command ? String(ap.command) : '';
  const own = guardReason(ap);
  const found = [...(own ? [own] : []), ...commandRisks(command, dir).map((r) => r.why)];
  try { found.push(...inScripts(runText(command, dir).words, dir)); } catch { found.push('a script that could not be read'); }
  if (!found.some(shortKey)) {
    const said = `${ap.action} ${ap.why || ''}`;
    if (MONEY_WORDS.test(said)) found.push('money (by its words)');
    if (KEY_WORDS.test(said)) found.push('passwords or keys (by its words)');
  }
  const once = found.filter((why, i) => found.findIndex((x) => shortWhat(x) === shortWhat(why)) === i);
  const first = (why) => /^(money|passwords or keys)/.test(why);
  return [...once.filter(first), ...once.filter((why) => !first(why))];
}

// The page looks every few seconds, and a rule may ask git each time: what was found holds for 10 seconds.
const known = new Map();
export function reasonsOf(ap, dir = process.cwd()) {
  if (ap.type === 'rule') return [];
  const key = JSON.stringify([dir, ap.action, ap.why, ap.command]);
  const had = known.get(key);
  if (had && Date.now() - had.at < 10e3) return had.reasons;
  for (const [k, v] of known) if (Date.now() - v.at >= 10e3) known.delete(k);
  const reasons = allReasons(ap, dir);
  known.set(key, { at: Date.now(), reasons });
  return reasons;
}

// The guard's own requests are titled "reason: command"; a chat's requests are titled in its own words.
function guardReason(ap) {
  const suffix = `: ${ap.command}`;
  return ap.command && String(ap.action).endsWith(suffix) ? ap.action.slice(0, -suffix.length) : null;
}

export function explainApproval(ap) {
  const risks = commandRisks(ap.command).map(({ why, line }) => ({ title: lookUp(why)?.[0] || why, meaning: lookUp(why)?.[1] || '', line }));
  const reason = guardReason(ap);
  if (reason && !risks.length) risks.push({ title: lookUp(reason)?.[0] || reason, meaning: lookUp(reason)?.[1] || '', line: reason.includes(' (inside ') ? reason.slice(reason.indexOf(' (inside ') + 2, -1) : '' });
  return {
    title: reason ? risks.map((r) => r.title).join(' + ') : ap.action,
    says: reason ? ap.about || '' : ap.why || '',
    fromGuard: !!reason,
    risks,
  };
}
