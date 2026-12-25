// What War Room proposes by itself to help the founder reach a goal: a feature it could build for them (a lesson page, a
// tracker), beside the skills it found (skills.mjs). Nothing is built or installed before the founder says yes in the
// app. What they turned down is not proposed again.
import { nextId, now, sameTopic } from './store.mjs';

export const IDEAS_MOST = 3; // waiting at a time: more is noise
const LOOK_AGAIN = 14 * 86400e3; // needs change, so a goal is looked at again
const time = (date) => Date.parse(String(date || '').replace(' ', 'T')) || 0;

export const newIdeas = (store) => store.read('ideas').filter((i) => i.status === 'new');
export const newSkills = (store) => store.read('skills').filter((s) => s.status === 'suggested');

// The goals under way that nobody has looked at lately with "what would help the founder get there?".
export function helpDue(store, nowMs = Date.now()) {
  if (newIdeas(store).length >= IDEAS_MOST) return [];
  return store.read('goals').filter((g) => ['approved', 'active'].includes(g.status) && nowMs - time(g.helpAt) > LOOK_AGAIN);
}
export function looked(store, goalId) {
  store.update('goals', (goals) => { const g = goals.find((x) => x.id === goalId); if (g) g.helpAt = now(); });
}

// Returns { idea } or { refused }.
export function addIdea(store, { title, why, goalId, agent }) {
  return store.update('ideas', (ideas) => {
    const same = ideas.find((i) => i.title.trim().toLowerCase() === title.trim().toLowerCase() || sameTopic(i.title, title));
    if (same) return { refused: `Already proposed (${same.id} "${same.title}"): ${{ new: 'it waits for the founder', wanted: 'the founder said yes, so build it', declined: 'the founder said no, so do not propose it again' }[same.status]}.` };
    if (ideas.filter((i) => i.status === 'new').length >= IDEAS_MOST) return { refused: `${IDEAS_MOST} ideas already wait for the founder. Wait for their choice.` };
    const idea = { id: nextId(ideas, 'i'), title: title.trim(), why: why.trim(), goalId, by: agent, status: 'new', at: now() };
    ideas.push(idea);
    store.log({ agent, event: 'idea', id: idea.id, text: idea.title });
    return { idea };
  });
}

// The founder's choice, once. The app only.
export function chooseIdea(store, id, yes) {
  return store.update('ideas', (ideas) => {
    const i = ideas.find((x) => x.id === id);
    if (!i) throw new Error('搵唔到呢個建議。');
    if (i.status !== 'new') throw new Error('呢個建議已經揀咗。');
    Object.assign(i, { status: yes ? 'wanted' : 'declined', decided: now() });
    store.log({ agent: 'founder', event: yes ? 'idea_wanted' : 'idea_declined', id, text: i.title });
    return { ...i };
  });
}
