// The list of what War Room says by itself, read by Telegram and by the Talk thread. night.mjs has tell() and the words
// for each entry; this part stands apart so that shared.mjs can use it too.
// kind: done | waiting | paused (how a 做到完 ended), line (words that are sent as they are), file (pictures or files from
// a chat: files is [{ id, name }], see files.mjs), or silent (it stopped, but there is nothing to tell: the founder has
// the answer already, or it waits for another chat).
import { readShared, updateShared } from './shared.mjs';

export const NEWS = 'goal-news.json';
const SAID_FOR = 14 * 86400e3;

// Returns false when an entry with this key was added within 14 days: then nothing is added.
export function addGoalNews(entry) {
  return updateShared(NEWS, [], (list) => {
    const recent = (x) => x.key && Date.now() - (x.at || 0) < SAID_FOR;
    if (entry.key && list.some((x) => recent(x) && x.key === entry.key)) return false;
    const id = list.reduce((n, x) => Math.max(n, x.id || 0), 0) + 1;
    list.push({ id, at: Date.now(), ...entry });
    // The newest 100, and those whose key must still be known.
    list.splice(0, list.length, ...list.filter((x, i) => i >= list.length - 100 || recent(x)).slice(-500));
    return true;
  });
}
export const goalNews = () => readShared(NEWS, []);
