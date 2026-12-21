// Loaded before every test file (npm test): the tests never read the Claude app's real chat list on this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (!process.env.WAR_ROOM_APP_DIR) process.env.WAR_ROOM_APP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'war-room-noapp-'));
// Nor do they ever call a real model.
process.env.WAR_ROOM_SECRETARY = 'off';
// A chat waits for the founder's answer only where a test says so.
process.env.WAR_ROOM_NO_HOLD = '1';
// And no test starts a real commander.
process.env.WAR_ROOM_NO_BACKGROUND = '1';
// The Mac counts as unattended in tests, so messages are not held back.
process.env.WAR_ROOM_IDLE_SECONDS = '999999';
