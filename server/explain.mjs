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
