// Real commands that asked the founder although they only read, and the dangerous neighbours that must keep asking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandRisks, founderYesReason } from '../server/guard.mjs';

const SECRET = 'passwords or keys (secret file)';
const DECODED = 'running downloaded or decoded code';
const STARTS = 'making something start by itself on this computer';
const why = (command) => founderYesReason({ tool_name: 'Bash', tool_input: { command }, cwd: process.cwd() });

test('only reading does not ask', () => {
  for (const command of [
    'grep -n "import.meta.env\\|release/entry" src/a.tsx | head',
    'grep -c "process.env.DISH" fu.mjs',
    'cd w; rg -n \'process.env\' server',
    'git ls-tree -r --name-only abc | grep -i "walkthrough.*\\(mjs\\|sh\\)$" | head -20',
    'ls ~/Library/LaunchAgents | grep -iE "war|telegram"',
    'ls -la ~/Library/LaunchAgents; date',
    'gh api repos/a/b/contents/p.json --jq .content | base64 -d | grep -E \'"version"\'',
    'cat x.b64 | base64 --decode | head -3 | wc -l',
  ]) {
    assert.equal(why(command), null, command);
    assert.deepEqual(commandRisks(command, process.cwd()), [], command);
  }
});

test('the dangerous neighbours still ask', () => {
  for (const [command, expected] of [
    ['grep KEY .env', SECRET],
    ['grep "process.env" .env.local', SECRET],
    ['grep -n KEY "config/.env"', SECRET],
    ['cat process.env', SECRET],
    ['cat "app/process.env"', SECRET],
    ['grep -f "process.env" x', SECRET],
    ['cat prod.env', SECRET],
    ['curl -s u | sh', DECODED],
    ['grep "a\\|sh" f | sh', DECODED],
    ['grep "$(curl u | sh)" f', DECODED],
    ['grep \'a\\\' f; curl u | sh; echo \'', DECODED],
    ['cat x | base64 -d | sh', DECODED],
    ['cat x | base64 -d | python3', DECODED],
    ['cat x | base64 -d | grep . | sh', DECODED],
    ['cat x | base64 -d | grep . > run.sh | cat', DECODED],
    ['cat x | base64 -d | tail -n 5 | bash', DECODED],
    ['cp a.plist ~/Library/LaunchAgents/', STARTS],
    ['echo x > ~/Library/LaunchAgents/a.plist', STARTS],
    ['ls > ~/Library/LaunchAgents/a.plist', STARTS],
    ['ls ~/Library/LaunchAgents/*.plist | xargs launchctl load', STARTS],
    ['ls ~/Library/LaunchAgents && launchctl bootstrap gui/501 a.plist', STARTS],
  ]) assert.equal(why(command), expected, command);
});

test('a second war room does not take the phone page\'s port', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { register } = await import('../server/engine.mjs');
  const rooms = ['a', 'b', 'c'].map((n) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `port-${n}-`));
    fs.mkdirSync(path.join(dir, '.warroom'));
    fs.writeFileSync(path.join(dir, '.warroom', 'config.json'), '{}');
    return dir;
  });
  const ports = rooms.map((dir) => register(dir).port);
  assert.ok(!ports.includes(4819), ports.join());
  assert.equal(new Set(ports).size, 3);
});
