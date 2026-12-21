// A line to the founder's phone through ntfy (the free app), only for "something waits on you", and never with a
// command or a project's words: just the project's name and the kind of thing. It is the founder's own setup
// (`war-room phone --push`) in the user folder, so a downloaded project cannot turn it on. Kept apart from the phone
// page so the guard, which runs on every tool call, loads only this.
import { spawn } from 'node:child_process';
import { userConfig } from './store.mjs';

export function pushFounder(text) {
  const cfg = userConfig().push;
  if (!cfg?.ntfy || !/^[\w-]{8,64}$/.test(cfg.ntfy)) return false;
  const server = /^https:\/\/[\w.-]+(:\d+)?$/.test(cfg.server || '') ? cfg.server : 'https://ntfy.sh';
  if (process.env.WAR_ROOM_NO_PUSH) return true;
  try {
    spawn('curl', ['-s', '-m', '8', '-H', 'Title: War Room', '-H', 'Priority: high', '-d', String(text).slice(0, 200), `${server}/${cfg.ntfy}`], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch { return false; }
}
