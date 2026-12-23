// Loaded before every test file (npm test): the tests never read the Claude app's real chat list on this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Nor do they start a real coding agent: a task handed to a hired member would otherwise run the founder's own claude,
// on the founder's plan. A test that needs a pretend one puts its own before these.
if (process.platform !== 'win32') {
  const stubs = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-noagents-'));
  // Only the ones this computer really has: a test that counts the agents must not find one more.
  const real = (bin) => (process.env.PATH || '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, bin)));
  for (const bin of ['claude', 'codex', 'gemini', 'cursor-agent'].filter(real)) fs.writeFileSync(path.join(stubs, bin), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  process.env.PATH = `${stubs}${path.delimiter}${process.env.PATH}`;
}

if (!process.env.WAR_ROOM_APP_DIR) process.env.WAR_ROOM_APP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-noapp-'));
// Nor do they ever call a real model.
process.env.WAR_ROOM_SECRETARY = 'off';
// A chat waits for the founder's answer only where a test says so.
process.env.WAR_ROOM_NO_HOLD = '1';
// The Mac counts as unattended in tests, so messages are not held back.
process.env.WAR_ROOM_IDLE_SECONDS = '999999';
