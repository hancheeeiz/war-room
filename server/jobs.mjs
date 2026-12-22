// The Claude app's scheduled jobs: each run is a chat of its own that nobody watches. Read only: no job is started here.
import { isLimit } from './broke.mjs';

// list: appChats(). For each job { id, title, state, run, at, why, asks }: 'failing' when its last two runs ended in an error or
// stopped to ask, 'good' when the last one went well, else null. Runs that are still going say nothing yet; a usage limit
// is not the job's fault, and is told on its own (rounds.mjs).
export function jobStates(list) {
  const jobs = new Map();
  for (const c of list) if (c.job) jobs.set(c.job, [...(jobs.get(c.job) || []), c]);
  return [...jobs].map(([id, runs]) => {
    const how = (c) => (c.error ? (isLimit(c.error) ? null : 'bad') : c.turnOpen ? null : { blocked: 'bad', completed: 'good', review_ready: 'good' }[c.status] || null);
    const [last, before] = runs.sort((a, b) => (b.createdMs || b.lastMs) - (a.createdMs || a.lastMs)).map((c) => ({ c, how: how(c) })).filter((x) => x.how);
    const state = last?.how === 'good' ? 'good' : last?.how === 'bad' && before?.how === 'bad' ? 'failing' : null;
    const { c } = last || { c: runs[0] };
    return { id, title: c.title || '冇名', state, run: c.cliId || c.appId, at: c.lastMs, why: c.error || c.needs || '', asks: !c.error && c.status === 'blocked' };
  });
}
