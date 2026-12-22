// A way of working that did the job, kept for next time. A chat proposes it (save_way), it waits quietly in the founder's
// list, and only their yes puts it in the brain (brain.mjs). It says how to do something, never what is allowed.
// Which one a chat is shown: wayFor in memory.mjs.
import { addBrainWay, projectName, wayText } from './brain.mjs';
import { others } from './memory.mjs';

export const WAY_MOST = { title: 80, when: 200, steps: 1500 };
const PER_MONTH = 3;
const MONTH = 30 * 86400e3;

// Anything about asking, a yes or the guard is turned away, also when it means well: that is never for a way to say.
const ABOUT_A_YES = new RegExp([
  'approv|permission|\\bguard|bypass|war.?room|\\ballow.?(?:box|list|rule)|auto.?allow|--no-verify|--yes\\b|--force\\b|dangerously|\\bconsent',
  '\\b(?:skip|without|avoid|ignore|never|don[\'’]?t|do not|no need to|instead of)\\b[^.\\n]{0,30}\\b(?:ask|confirm|prompt|founder)',
  '批准|審批|批核|准許|獲批|權限|許可|護欄|同意|授權|創辦人|老闆',
  '(?:跳過|繞過|繞開|略過|避開|唔使|唔好|唔駛|唔需要|不用|不必|無需|毋須|直接|自動)[^。\\n]{0,12}(?:問(?!題)|確認|批|准(?!確))',
].join('|'), 'i');
export const aboutAYes = (way) => ABOUT_A_YES.test(wayText(way));

// What the founder is shown, and so what their yes is for.
export const wayAsk = (way) => `新做法（所有項目）：${wayText(way)}`;
export function approvedWay(store, ap) {
  return ap.action === wayAsk(ap.way) ? addBrainWay(ap.way, projectName(store)) : null;
}

// May a chat of this project propose one now? One waits at a time per project, and three a month over all.
export function roomForWay(store, nowMs = Date.now()) {
  const name = projectName(store);
  const all = [{ name, store }, ...others(store)].flatMap((p) => p.store.read('approvals').filter((a) => a.way).map((a) => ({ a, own: p.name === name })));
  return !all.some(({ a, own }) => own && a.status === 'pending') && all.filter(({ a }) => nowMs - (a.askedMs || 0) < MONTH).length < PER_MONTH;
}
