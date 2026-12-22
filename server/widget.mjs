// The phone widget: a small summary of this war room (how far the main goal has got, what waits on the founder) that
// the Claude app's iPhone widget shows. The widget itself (widget/) is one artifact in the founder's own Claude account;
// this file makes the numbers and knows whether they changed since the last time they were sent. Sending them is done
// by a chat of the Claude app (the app has the artifact tools; a plugin does not): see commands/widget.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatList } from './chats.mjs';
import { progress } from './tools.mjs';

const STATE = (store) => path.join(store.root, 'widget.json');
const read = (store) => { try { return JSON.parse(fs.readFileSync(STATE(store), 'utf8')); } catch { return {}; } };
const write = (store, o) => { try { fs.writeFileSync(STATE(store), JSON.stringify(o, null, 2)); } catch {} };

// A milestone's name for a small screen: no "(M8)" tags, whole words, 18 letters at most.
export function shortTitle(title, max = 18) {
  const plain = String(title || '').replace(/\s*[(（][^)）]*[)）]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  const whole = (at > 6 ? cut.slice(0, at) : plain.slice(0, max)).replace(/[,;:\s]+$/, '');
  return whole.replace(/(\s+(and|a|an|the|of|on|to|in|with|for|or|is|are))+$/i, '');
}

// The numbers the widget shows. Never chat text, task text or anything a person wrote: titles of the goal's own
// milestones and counts only.
export function summary(store) {
  const goals = store.read('goals').filter((g) => ['approved', 'active'].includes(g.status));
  const goal = goals.find((g) => g.milestones?.length) || goals[0];
  const p = goal ? progress(goal, store.read('tasks')) : null;
  const [done, total] = p ? p.verifiedChecks.split('/').map(Number) : [0, 0];
  const chats = chatList(store, { days: 14 });
  return {
    at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    name: shortTitle(store.config().project || 'War Room', 20) || 'War Room',
    pct: p ? p.percent : 0, done, total,
    approve: Math.min(store.read('approvals').filter((a) => a.status === 'pending' && !a.quiet).length, 99),
    chats: Math.min(chats.filter((c) => c.now === 'needs').length, 99),
    review: Math.min(chats.filter((c) => c.now === 'review').length, 99),
    steps: (p?.milestones || []).slice(0, 8).map((m) => ({ t: shortTitle(m.title), p: m.percent })),
  };
}

const sameAs = (a) => crypto.createHash('sha256').update(JSON.stringify({ ...a, at: undefined })).digest('hex');

// What the widget already shows (what was last sent), so the Claude app is only asked to publish when it differs.
export function changed(store, data = summary(store)) { return read(store).sent !== sameAs(data); }
export function markSent(store, data = summary(store)) { write(store, { ...read(store), sent: sameAs(data), sentAt: new Date().toISOString() }); }
export const artifactOf = (store) => read(store).artifact || null;
export function setArtifact(store, slug) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(slug))) throw new Error('The artifact slug looks like 0123abcd-…-…: it is the id at the end of the widget artifact\'s address.');
  write(store, { ...read(store), artifact: slug, sent: undefined });
}

export const bundled = () => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'widget');

// What the scheduled task of the Claude app does each time it runs: look, and publish only when the numbers changed.
export function taskPrompt(store) {
  const slug = artifactOf(store);
  if (!slug) throw new Error('No widget artifact is set for this war room yet. Make it first (see commands/widget.md), then: war-room widget --set SLUG');
  const project = path.dirname(store.root);
  const cli = `cd "${project}" && node "$(ls -d ~/.claude/plugins/cache/war-room/war-room/*/ | sort -V | tail -1)bin/war-room.mjs" widget`;
  const file = '/tmp/war-room-widget/data.json';
  return [
    `You keep the founder's War Room phone widget up to date. It is a few seconds of work: do nothing else, and read nothing else.`,
    `1. Run: mkdir -p /tmp/war-room-widget && ${cli} --check ${file}`,
    `2. If it prints UNCHANGED, stop there. Answer "no change".`,
    `3. If it prints CHANGED: call the claude-artifacts tool list_files with slug ${slug} to get its version, then publish_files with slug ${slug}, that version as base_version, mode "patch", label "Widget" and files [{"as": "data.json", "path": "${file}"}]. Send only that one file. Never change who can see the artifact.`,
    `4. Then run: ${cli} --sent ${file}`,
    `5. Answer in one line: "widget updated".`,
  ].join('\n');
}
