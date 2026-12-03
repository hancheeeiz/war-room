// Standing yeses: the founder says yes once to a whole kind of action, so chats can carry on while they are away.
// Each kind is defined here, in the plugin's code, so a project cannot invent a wider one. A standing yes is signed
// with this computer's key (only the founder's terminal or page can make one), has a daily limit, and every use is
// logged and sent to the founder's notifier. Over the limit, or for anything outside the kind, the guard asks as usual.
import { nextId, now, sign, verify } from './store.mjs';

const filled = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '');

export const STANDING_KINDS = {
  'email-replies': {
    title: 'Reply to people who emailed first',
    meaning: 'Chats may answer an email someone sent you, in the same thread, to that sender only. New emails, forwards, reply-all, changed recipients and attachments still ask you.',
    defaultPerDay: 50,
    // A reply tool from any mail connector (Gmail and others), answering the sender of an existing message. Changing
    // the recipients or adding files would let a chat (or a planted email talking to it) send anything to anyone.
    matches: (name, input = {}) => /^(reply|reply_to_(message|email|thread)|send_reply)$/i.test(name)
      && !['to', 'cc', 'bcc', 'attachments'].some((k) => filled(input[k]))
      && input.replyAll !== true && input.reply_all !== true,
  },
};

const payload = (s) => `standing|${s.id}|${s.kind}|${s.perDay}|${s.status}|${s.decidedMs}`;
export const standingSign = (s) => sign(payload(s));
export const standingInForce = (s) => s?.type === 'standing' && s.status === 'approved' && STANDING_KINDS[s.kind] && verify(payload(s), s.standingSig);

function needKind(kind) {
  if (!STANDING_KINDS[kind]) throw new Error(`No standing yes called "${kind}". Known: ${Object.keys(STANDING_KINDS).join(', ')}.`);
  return STANDING_KINDS[kind];
}

// Founder only (the terminal and the page call this; no MCP tool does). Replaces any earlier one of the same kind.
export function grantStanding(store, { kind, perDay, by = 'founder (cli)' }) {
  const k = needKind(kind);
  const limit = Number.isInteger(perDay) && perDay > 0 ? perDay : k.defaultPerDay;
  return store.update('approvals', (approvals) => {
    for (const old of approvals.filter((x) => x.type === 'standing' && x.kind === kind && x.status === 'approved')) Object.assign(old, { status: 'revoked', revoked: now() });
    const s = { id: nextId(approvals, 'a'), type: 'standing', kind, perDay: limit, action: `Standing yes: ${k.title} (up to ${limit} a day)`, agent: by, status: 'approved', by, asked: now(), decided: now(), decidedMs: Date.now() };
    s.standingSig = standingSign(s);
    approvals.push(s);
    store.log({ agent: by, event: 'standing_yes_granted', id: s.id, text: s.action });
    return s;
  });
}

export function revokeStanding(store, { kind, by = 'founder (cli)' }) {
  needKind(kind);
  return store.update('approvals', (approvals) => {
    const live = approvals.filter((x) => x.type === 'standing' && x.kind === kind && x.status === 'approved');
    for (const s of live) Object.assign(s, { status: 'revoked', revoked: now() });
    if (live.length) store.log({ agent: by, event: 'standing_yes_revoked', text: kind });
    return live.length;
  });
}

export function standingList(store) {
  return store.read('approvals').filter(standingInForce).map((s) => ({ ...s, usedToday: usedToday(store, s.kind), title: STANDING_KINDS[s.kind].title, meaning: STANDING_KINDS[s.kind].meaning }));
}

function usedToday(store, kind) {
  const day = now().slice(0, 10);
  return store.readLog(5000).filter((e) => e.event === 'standing_yes_used' && e.kind === kind && String(e.at).startsWith(day)).length;
}

// Called by the guard for a tool call that would otherwise ask. Returns the standing yes that covers it (and records
// the use), { over } when the day's limit is reached, or null when no standing yes covers it.
export function useStanding(store, input) {
  const name = String(input.tool_name || '');
  if (!name.startsWith('mcp__')) return null;
  const tool = name.split('__').pop();
  for (const s of store.read('approvals').filter(standingInForce)) {
    if (!STANDING_KINDS[s.kind].matches(tool, input.tool_input || {})) continue;
    const used = usedToday(store, s.kind);
    if (used >= s.perDay) return { over: true, standing: s, used };
    store.log({ agent: process.env.WAR_ROOM_AGENT || 'unnamed chat', event: 'standing_yes_used', kind: s.kind, id: s.id, text: name });
    return { standing: s, used: used + 1 };
  }
  return null;
}
