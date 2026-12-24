// Rules every war room starts with, so a new user does not have to write them first.
// They live in the plugin's code, not in a project, so a downloaded project cannot change them.
// The user can switch one off for their own computer: war-room rules --off s3 --yes.
import { userConfig } from './store.mjs';

export const STARTER_RULES = [
  { id: 's1', kind: 'rule', text: "Money: anything that spends, charges, sets a price, refunds or moves money needs the founder's yes for that exact action." },
  { id: 's2', kind: 'rule', text: "Anything that is hard to undo or reaches other people needs the founder's yes at that step: deploying or releasing, git push, uploading or submitting to a store, publishing or posting anything public, sending messages on the founder's behalf, deleting data, and using or changing passwords or keys. One yes covers only the action it was given for." },
  { id: 's3', kind: 'rule', text: 'Check before you report: re-run the command, read the file or test it yourself before you tell the founder a result or mark a check verified. If you could not check it, say "not checked".' },
  { id: 's4', kind: 'rule', text: "Keep the founder's memory: whenever the founder states a preference, a decision, a key fact, a new idea or something that needs doing, store it straight away with remember (pref, decision, fact, idea or todo), in one plain sentence with who said it. Key points only, and with feature when it is about one, so it goes on that feature's card. Before you build, change or explain a feature, look at its card. Before you ask the founder anything, recall the memory; never ask what it already answers, apply the answer." },
  { id: 's5', kind: 'rule', text: 'Ask the founder in plain words: one decision per question, with a suggested answer. Do not post an explanation or a status note as a question.' },
  { id: 's6', kind: 'rule', text: 'Take dates and times from the system clock, never from memory or from a note.' },
  { id: 's7', kind: 'rule', text: 'Work only on your task and its files. If you need a change somewhere else, post a message to its owner instead of doing it yourself.' },
  { id: 's10', kind: 'rule', text: 'Keep temporary files, screenshots and experiments in your scratchpad, not in the project, so nothing there has to be deleted later. When several things must be deleted, do it in one command.' },
  { id: 's11', kind: 'rule', text: 'To get the time inside a script, use the language itself (Python datetime) or the shell date command; do not start another program from code for it.' },
  { id: 's12', kind: 'rule', text: 'To look at war-room files or the installed plugin, use your file reading tool, not a shell command.' },
  { id: 's13', kind: 'rule', text: 'Test with test or demo env files only (.env.test…, .env.demo-…). Never read, change or copy into .env.local or a production env file for a test.' },
  { id: 's14', kind: 'rule', text: 'Releasing: run the tests, then commit and push, then deploy that same version; stop at the first failure. Unfinished work is pushed to a branch only, never deployed. Before changing live rules or server functions, say in a sentence or two what it affects and how to roll it back. When the founder asked for both push and deploy, run them as one command joined with && so one yes covers that order. A native app needs its own build; deploying the backend does not update it.' },
  { id: 's8', kind: 'never', text: 'Do not ask a question with several parts and read a bare "yes" as covering all of them.' },
  { id: 's9', kind: 'never', text: 'Do not store passwords, keys or card numbers anywhere in the war room.' },
];

export function starterRules({ includeOff = false } = {}) {
  const off = new Set(userConfig().startersOff || []);
  return STARTER_RULES.map((r) => ({ ...r, off: off.has(r.id) })).filter((r) => includeOff || !r.off);
}
