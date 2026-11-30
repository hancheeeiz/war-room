import test from 'node:test';
import assert from 'node:assert/strict';
import { commandRisks, founderYesReason } from '../server/guard.mjs';
import { explainApproval } from '../server/explain.mjs';

const guardAsk = (command, about) => {
  const reason = founderYesReason({ tool_name: 'Bash', tool_input: { command }, cwd: '/nowhere' });
  return { action: `${reason}: ${command}`, why: 'Asked by the guard before running it.', command, about };
};

test('a long command is titled in plain words, with the line that made the guard ask', () => {
  const command = 'cd "/a/b"\nS=/tmp/x; rm -rf "$S/frames"\nnode render.mjs\ngit push origin main';
  const e = explainApproval(guardAsk(command, 'Rebuild the demo and upload it'));
  assert.equal(e.title, 'Upload code to GitHub + Delete files or data');
  assert.equal(e.says, 'Rebuild the demo and upload it');
  assert.equal(e.risks[0].line, 'git push origin main');
  assert.match(e.risks[1].line, /rm -rf "\$S\/frames"/);
});

test('every rule that matches is listed, and a very long line is cut around the match', () => {
  const risks = commandRisks(`${'x'.repeat(400)} && npm publish && ${'y'.repeat(400)}`);
  assert.deepEqual(risks.map((r) => r.why), ['publishing']);
  assert.ok(risks[0].line.includes('npm publish') && risks[0].line.length <= 182);
});

test('a chat\'s own request keeps its words but still shows what the command really does', () => {
  const e = explainApproval({ action: 'Tidy up', why: 'cleaning', command: 'rm -rf build' });
  assert.equal(e.title, 'Tidy up');
  assert.equal(e.says, 'cleaning');
  assert.equal(e.risks[0].title, 'Delete files or data');
});

test('reading war-room files is still not flagged', () => {
  assert.deepEqual(commandRisks('cat .warroom/tasks.json'), []);
});

test('every guard reason has plain words', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../server/guard.mjs', import.meta.url), 'utf8');
  const rules = src.slice(src.indexOf('const FOUNDER_YES'), src.indexOf('const RISKY_TOOL'));
  const reasons = [...rules.matchAll(/\/[a-z]*, '((?:[^'\\]|\\.)*)'\],/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.ok(reasons.length > 20);
  for (const why of reasons) assert.notEqual(explainApproval({ action: `${why}: zzz`, command: 'zzz' }).title, why, why);
});
