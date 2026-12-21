// An approval in plain words: what it does, what a yes means, and which line made the guard ask.
// The words come from the guard's own rules, never from the chat asking, so a chat cannot soften them.
import { commandRisks } from './guard.mjs';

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
};
export function shortWhat(reason) {
  const key = Object.keys(SHORT).filter((k) => String(reason).startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return SHORT[key] || String(reason);
}
export function shortAsk(reason, names = []) {
  const what = shortWhat(reason);
  if (!names.length) return `${what}。准唔准？`;
  return `${what}：${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 樣` : ''}。會先留副本。准唔准？`;
}

export function explainApproval(ap) {
  const risks = commandRisks(ap.command).map(({ why, line }) => ({ title: lookUp(why)?.[0] || why, meaning: lookUp(why)?.[1] || '', line }));
  // The guard's own requests are titled "reason: command"; a chat's requests are titled in its own words.
  const suffix = `: ${ap.command}`;
  const reason = ap.command && ap.action.endsWith(suffix) ? ap.action.slice(0, -suffix.length) : null;
  if (reason && !risks.length) risks.push({ title: lookUp(reason)?.[0] || reason, meaning: lookUp(reason)?.[1] || '', line: reason.includes(' (inside ') ? reason.slice(reason.indexOf(' (inside ') + 2, -1) : '' });
  return {
    title: reason ? risks.map((r) => r.title).join(' + ') : ap.action,
    says: reason ? ap.about || '' : ap.why || '',
    fromGuard: !!reason,
    risks,
  };
}
