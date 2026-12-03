#!/usr/bin/env node
// The safety hook's entry point. It loads the rest inside try, so broken or half-updated plugin files block the
// action instead of letting it through.
import fs from 'node:fs';

try {
  const raw = fs.readFileSync(0, 'utf8');
  const [{ runGuardSafely }, { Store }, { notify }] = await Promise.all([import('../server/guard.mjs'), import('../server/store.mjs'), import('../server/notify.mjs')]);
  // The chat's war room: its folder's, or the one it joined (opened by a war-room chat), so the founder's rules apply.
  let store = new Store();
  let chats = null;
  try { chats = await import('../server/chats.mjs'); store = chats.roomFor(JSON.parse(raw), store); } catch {}
  process.exitCode = await runGuardSafely(raw, { store, notify });
  // After the decision is out: note that this chat is working, for the founder's page. Never changes the decision.
  try { if (chats && store.exists()) chats.seeChat(store, JSON.parse(raw), 'tool'); } catch {}
} catch (e) {
  process.stderr.write(`War room guard failed to start, so this action is blocked: ${e.message}. Tell the founder.\n`);
  process.exitCode = 2;
}
