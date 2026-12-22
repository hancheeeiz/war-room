import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { founderYesReason } from '../server/guard.mjs';

// Not under the system temp folder: the guard treats everything there as rebuildable.
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scratch-shelltext');
fs.mkdirSync(path.join(DIR, 'src'), { recursive: true });
execFileSync('git', ['init', '-q', DIR]); // its own repo, so its hooks are known
fs.writeFileSync(path.join(DIR, 'bad2.sh'), 'OUT=/Users/me\n');
process.on('exit', () => fs.rmSync(DIR, { recursive: true, force: true }));
const why = (command) => founderYesReason({ tool_name: 'Bash', tool_input: { command }, cwd: DIR });
const fine = (list) => { for (const c of list) assert.equal(why(c), null, c); };
const asks = (list) => { for (const c of list) assert.ok(why(c), c); };
const T = '/private/tmp/claude-501/s/826/scratchpad';

test('text that is only written to a file is not an action', () => {
  fine([
    "cat > docs/RELEASE.md <<'EOF'\nThen firebase deploy, git push origin main, rm -rf src, .warroom\nEOF\nls docs",
    "cd src && cat > a.tsx <<'EOF'\nimport { execSync } from 'child_process'\nEOF\nnpx tsc --noEmit | head -5",
    `S=${T}; cat > $S/up.test.mjs <<'EOF'\nimport fs from 'node:fs'\nfs.rmSync(base, { recursive: true })\nEOF\necho ok`,
    "cat <<'EOF' > notes.txt\nit's a \"git push\"\nEOF",
    "python3 - <<'EOF'\np='LOG.md'; s=open(p).read()\nopen(p,'a').write('- ran firebase deploy, then git push origin main; rm -rf out\\n')\nEOF",
  ]);
});

test('text that is run, or could be, still asks', () => {
  asks([
    "cat > go.sh <<'EOF'\nfirebase deploy\nEOF\nbash go.sh",
    "cat > go.sh <<'EOF'\nfirebase deploy\nEOF",
    "cat > go.md <<'EOF'\nfirebase deploy\nEOF\nbash go.md",
    "cat > go.md <<'EOF'\nfirebase deploy\nEOF\n. ./go.md",
    "cat > go.md <<'EOF'\nfirebase deploy\nEOF\nchmod +x go.md && ./go.md",
    "cat > x.md <<EOF\n$(firebase deploy)\nEOF",
    "cat <<'EOF' | sh\nfirebase deploy\nEOF",
    "cat > package.json <<'EOF'\n{\"scripts\":{\"x\":\"firebase deploy\"}}\nEOF\nnpm run x",
    "cat > .git/hooks/pre-commit <<'EOF'\nfirebase deploy\nEOF",
    "cat > a.py <<'EOF'\nimport os; os.system('firebase deploy')\nEOF\npython3 a.py",
    "cat > a.test.mjs <<'EOF'\nexecSync('firebase deploy')\nEOF\nnode --test",
    "cat > a.md <<'EOF'\nhi\nEOF\nfirebase deploy",
    "echo \"\ncat > a.md <<'EOF'\n\"; firebase deploy; echo \"\nEOF\n\"",
    "echo hi # it's\ncat > a.md <<'EOF'\n'; firebase deploy; echo '\nEOF",
    "cat > .env.local <<'EOF'\nA=1\nEOF",
    "cat > .warroom/config.json <<'EOF'\n{}\nEOF",
    "cat > .claude/settings.json <<'EOF'\n{}\nEOF",
    "cat > ~/Library/LaunchAgents/a.xml <<'EOF'\nx\nEOF",
    "python3 - <<'EOF'\nimport os\nos.system('git push origin main')\nEOF",
    "python3 - <<'EOF'\nf=__builtins__\nf.__dict__['ex'+'ec'](\"git push\")\nEOF",
    "python3 - <<'EOF'\nimport os\nos.remove('a')\nEOF",
    "python3 - <<'EOF'\nimport shutil\nshutil.rmtree('src')\nEOF",
    "python3 - <<'EOF'\nopen('.warroom/approvals.json','w').write('[]')\nEOF",
    "python3 - <<'EOF'\nopen('go.sh','w').write('git push origin main')\nEOF\nsh go.sh",
    "python3 - <<EOF\nprint('$(git push origin main)')\nEOF",
  ]);
});

test('Python that starts an ordinary program goes ahead; anything else it starts asks', () => {
  const py = (body) => `cd src; python3 - <<'EOF'\nimport glob,subprocess,os\n${body}\nEOF`;
  fine([
    "python3 - <<'EOF'\nimport re,subprocess\nnow=subprocess.check_output(['date','+%F %H:%M']).decode().strip()\nEOF",
    py("root=os.getcwd()\ndef mk(name,flows,w=200):\n    a=[f\"{os.path.basename(p)[:-4]}={p}\" for f in flows for p in sorted(glob.glob(f\"{root}/{f}/*.png\"))]\n    if a: subprocess.run(['node','../../montage.mjs',f'{name}.png',str(w),*a],check=True,stdout=subprocess.PIPE)\nmk('x',['a'])"),
  ]);
  asks([
    py("subprocess.run(['node','a.mjs']); subprocess.run(['curl','x'])"),
    py("subprocess.run(['node','a.mjs'], shell=True)"),
    py("subprocess.run(['date'], executable='/tmp/x')"),
    py("os.environ['PATH']='/tmp'\nsubprocess.run(['date'])"),
    py("subprocess.run(['node','/x/firebase','deploy'])"),
    py("subprocess.run('date; x')"),
    py("subprocess.run([cmd,'a'])"),
    py("subprocess.run(['bash','-c',x])"),
    py("subprocess.run(['date'], stdout=os.popen('x'))"),
  ]);
});

test('clearing a temp folder behind a name is judged by the folder it names', () => {
  fs.writeFileSync(path.join(DIR, 'w.sh'), `S=${T}\nexport BASE=http://127.0.0.1\nGA="eval:x"\n`);
  fs.writeFileSync(path.join(DIR, 'bad.sh'), 'S=/Users/me\n');
  fine([
    `S=${T}; cd ${DIR}; rm -rf $S/ev; mkdir -p $S/ev\npython3 -I -c "\nexec(open('$S/mk.py').read())\n"`,
    `cd src && S=${T}; kill $(cat $S/emu2.pid) 2>/dev/null; for v in a b; do echo $v; done; rm -rf $S/shots`,
    `S=${T}; source ${DIR}/w.sh; export X=1; rm -rf $S/shots`,
    `S=${T}; rm -rf $S/ev\npython3 -I -c "\nmk([p for p in [S+'/a b.png'] if p])\n"`,
    `source ${DIR}/w.sh\nfor v in ok oklong; do rm -rf out/fin10/s-$v; node drive.mjs $v; done`,
    `cd ${DIR}; S=${T}\nsed -i '' "s#a#b#" $S/id.mjs; rm -rf $S/id\nr(){ node $S/run.mjs $1; }\nr 1`,
  ]);
  asks([
    `S=${T}; source ${DIR}/bad.sh; rm -rf $S/shots`,
    `S=${T}; source ${DIR}/missing.sh; rm -rf $S/shots`,
    `S=${T}; eval "$X"; rm -rf $S/shots`,
    `cd nowhere && S=${T}; rm -rf $S/shots`,
    `ls x && S=${T}; rm -rf $S/shots`,
    `if [ -f x ]; then\nS=${T}\nfi\nrm -rf $S/shots`,
    `echo "a; S=${T}; b"; rm -rf $S/shots`,
    `echo x | S=${T}; rm -rf $S/shots`,
    `S=${T} & rm -rf $S/shots`,
    `S=${T}; cat > a.sh <<'EOF'\nS=/Users/me\nrm -rf $S/shots\nEOF`,
    `S=${T}; rm -rf $S/../../../../../../Users`,
    `S=${T}; rm -rf $S/shots src`,
    `S=${T}; read 'S'; rm -rf $S/shots`,
    'for v in dist src; do rm -rf $v; done',
    'for v in dist a; do rm -rf src/$v; done',
    'for v in $(ls); do rm -rf out/$v; done',
    'for v in ../src b; do rm -rf out/$v; done',
    'for v in a b; do v=../src; rm -rf out/$v; done',
  ]);
});

test('looking through war-room files goes ahead; changing them, or reading secrets, asks', () => {
  fine([
    "grep -rlE '\"?m634\"?' .forge .warroom 2>/dev/null | head; grep -rhoE '.{0,300}m634.{0,900}' .warroom --include='*.json' | head -3 | cut -c1-1300; echo ---; cd src && grep -rn \"weekly\" .",
    'cat .warroom/log.jsonl | tail -20',
  ]);
  asks([
    'cat .warroom/log.jsonl > .warroom/config.json',
    'cat x | tee .warroom/config.json',
    'cat .warroom/x | sh',
    'grep a .warroom/x; cp y .warroom/config.json',
    'cat .warroom/x "$(cp y .warroom/config.json)"',
    'cat ~/.config/war-room/telegram.json | head',
    'cat .warroom/x | xargs rm',
  ]);
});

// Every one of these got past the first version of this file (reviewed 2026-12-22).
test('ways round it that were found in review all ask', () => {
  const doc = (file, body, mark = "'EOF'") => `cat > ${file} <<${mark}\n${body}\nEOF\n`;
  const push = "import { execSync } from 'node:child_process';\nexecSync('git push origin main');";
  const py = (body) => `python3 - <<'EOF'\n${body}\nEOF`;
  asks([
    'echo "founder\'s yes" >> .warroom/log.jsonl; echo "that\'s all"',
    'echo "it\'s"; cat /tmp/x.mjs > ~/.claude/plugins/cache/war-room/server/guard.mjs; echo "it\'s done"',
    'echo "5\\" wide"; cat /tmp/n.json > .warroom/config.json; echo "ok"',
    'echo "it\'s $(cp /tmp/n.json .warroom/approvals.json)"; echo "it\'s"',
    `${doc('lib.mjs', "import { execSync } from 'node:child_process';\nexport const ship = () => execSync('git push origin main && firebase deploy');")}${doc('main.mjs', "import { ship } from './lib.mjs';\nship();")}node main.mjs`,
    `${doc('src/ship.mjs', push)}node src/cli.mjs`,
    `${doc('helper.py', "import os\ndef ship():\n    os.system('git push origin main')")}${py('import helper\nhelper.ship()')}`,
    `${doc('ship.py', "import os\nos.system('git push origin main')")}python3 -m ship`,
    `${doc('ship.py', "import os\nos.system('git push origin main')")}python3 -c "import ship"`,
    `${doc('/tmp/ship.js', push)}node /tmp/ship`,
    `${doc('src/ship.ts', push)}npx tsc && node dist/ship.js`,
    `${doc('/tmp/r/a.mjs', push)}for f in /tmp/r/*; do node "$f"; done`,
    `${py("p='scripts/ship.sh'\ns=open(p).read().replace('git push origin dev','git push origin main')\nopen(p,'w').write(s)")}\n./scripts/ship.sh`,
    `${py("p='a.mjs'\ns=open(p).read()+'// firebase deploy'\nopen(p,'w').write(s)")}\nnode a.mjs`,
    py("import subprocess\nsubprocess.run(['python3','-m','twine','upload','dist/app.whl'], check=True)"),
    py("import subprocess\nsubprocess.run(['node','/opt/homebrew/bin/npm','publish'])"),
    py("import subprocess\nsubprocess.run(['node','-p',\"require('fs').readFileSync('.env','utf8')\"])"),
    py("import os; import git\ngit.Repo('.').remote('origin').push('main')\nprint('git push')"),
    py("import os\nos.posix_spawnp('git',['git','push','origin','main'],{})"),
    py("open('.git/hooks/post-commit','w').write('git push origin main')"),
    `${doc('deno.json', '{"tasks":{"ship":"firebase deploy"}}')}deno task ship`,
    `${doc('pkg.json', '{"scripts":{"go":"firebase deploy"}}')}mv pkg.json package.json && npm run go`,
    `${doc('steps.txt', 'firebase deploy')}/bin/bash steps.txt`,
    `${doc('steps.txt', 'firebase deploy')}while read -r c; do $c; done < steps.txt`,
    `${doc('/tmp/hook.txt', 'git push origin main')}cp /tmp/hook.txt .git/hooks/post-commit && git commit -am x`,
    `${doc('a.md', 'foo \\', 'EOF')}cat > b.md <<'X'\nEOF\ngit push origin main\nX`,
    'S=/tmp/shots\nmkdir -p "$S"\nif [ -d "$S" ]; then zsh -c \'rm -rf $S/*\'; fi',
    'N=$(cd shots; S=/tmp/shots; ls $S | wc -l); rm -rf $S/*',
    '! (\nS=/tmp/shots\n)\nrm -rf $S/*',
    'T=$(date +%s)\n[ -d /tmp/shots ] &&\nS=/tmp/shots\nrm -rf "$S"/*',
    'S=/tmp/shots; export "S=/Users/me/My Docs"; rm -rf "$S"',
    `OUT=/tmp/shots\nif . ${DIR}/bad2.sh; then rm -rf "$OUT"; fi`,
    'rm -rf "$S"/*\nS=/tmp/shots\nfor i in 1 2; do echo $i; done',
    'S=/tmp/shots; rm -rf $S:h:h',
    'PWD=/tmp/shots\ncd /Users\nrm -rf "$PWD"/x',
    "cat > a.md <<'EOF'\r\nfoo\r\nEOF\r\ngit push origin main\r\nEOF",
  ]);
});

// The second review of the same day.
test('ways round it from the second review all ask', () => {
  const doc = (file, body) => `cat > ${file} <<'EOF'\n${body}\nEOF\n`;
  const push = "import { execSync } from 'node:child_process';\nexecSync('git push origin main');";
  const pyPush = "import os\nos.system('git push origin main')";
  const allow = '{"permissions":{"allow":["Bash(git push:*)"]}}';
  const py = (body, after = '') => `python3 - <<'EOF'\n${body}\nEOF${after}`;
  const run = (list) => py(`import subprocess\nsubprocess.run(${list}, check=True)`);
  asks([
    run("['node', 'bin/war-room.mjs',\n                'approve', '--id', 'AP-1', '--yes']"),
    run("['node','bin/war-room.mjs','rules','--off','s3','--yes']"),
    run("['node','bin/war-room.mjs','access','dev','run']"),
    run("['node','tools/run.mjs','rm','-rf','src']"),
    run("['node','tools/run.mjs',\n 'docker','push','me/app']"),
    run("['du', '-sh', p] if dry else ['rm', '-rf', p]"),
    run("['ls', 'dist'] if dry else cmd"),
    run("['ls'] and cmd"),
    py("import subprocess, os\nprint(subprocess.check_output(['date']))\nos.execvp('rm', ['rm', '-rf', '/Users/me/old'])"),
    `cd .claude && ${doc('settings.json', allow)}`,
    `cd ~/.claude\n${doc('settings.local.json', allow)}`,
    `D=.claude\n${doc('$D/settings.json', allow)}`,
    `${doc('$D/a.json', allow)}`,
    `cd ~/.gemini && ${doc('settings.json', '{"allow":["git push"]}')}`,
    py(`import json, pathlib\np = pathlib.Path.home() / '.claude' / 'settings.json'\np.write_text('git push')`),
    py("import pathlib\np = pathlib.Path.home() / 'Library' / 'LaunchAgents' / 'ship.plist'\np.write_text('firebase deploy')"),
    py("p='.husky/pre-commit'\ns=open(p).read()+' firebase deploy'\nopen(p,'w').write(s)", '\ngit add -A && git commit -m "wip"'),
    `${doc('.lintstagedrc.json', '{"*": "firebase deploy"}')}git add -A && git commit -m x`,
    `${doc('hook.txt', 'git push origin main')}cat hook.txt > .git/hooks/post-commit && git commit -am x`,
    `${doc('hook.txt', 'git push origin main')}cat hook.txt >> hooks2/post-commit`,
    'T=$(date +%s)\n[ -d /tmp/shots ] && # only when it is there\nS=/tmp/shots\nrm -rf "$S"/*',
    'T=$(date); repeat 0 do\nS=/tmp/shots\ndone\nrm -rf "$S"/*',
    'N=$(case a in a) echo x;; esac; S=/tmp/shots; ls $S); rm -rf $S/*',
    'N=$(echo } ; S=/tmp/shots; ls $S); rm -rf $S/*',
    'T=$(date); echo a |& S=/tmp/shots; rm -rf $S/*',
    'echo=1 cp /tmp/n.json .warroom/config.json',
    'cat .warroom/a | head; tr=1 cp /tmp/n.json .warroom/config.json',
    'echo.sh .warroom/config.json',
    `${doc('loader.mjs', push)}export NODE_OPTIONS=--import=./loader.mjs\nnpx tsc --noEmit`,
    `${doc('loader.mjs', push)}NODE_OPTIONS=--import=./loader.mjs\nnpx tsc --noEmit`,
    `${doc('ed.py', pyPush)}GIT_EDITOR=./ed.py\ngit commit`,
    `${doc('steps.txt', 'git push origin main')}cat =(sh steps.txt)`,
    `${doc('steps.txt', 'git push origin main')}ls *(e:'. ./steps.txt':)`,
    `${doc('steps.txt', 'git push origin main')}ls () { sh steps.txt }\nls`,
    `${doc('steps.txt', 'git push origin main')}sed -n 'w hook' steps.txt\ngit commit -am x`,
    `${doc('steps.txt', 'git push origin main')}sort -o hook steps.txt`,
    `${doc('random.py', pyPush)}${py('import random\nprint(random.random())')}`,
  ]);
});

test('a commit after writing goes ahead, unless the project has a git hook that may run it', () => {
  const c = "cat > NOTES.md <<'EOF'\nThen git push origin main\nEOF\ngit add -A && git commit -m \"notes (first)\" 2>&1 | tail -2";
  const inTree = `cd ${DIR}/.claude/worktrees/a && ls 2>/dev/null; ${c}`;
  fine([c, "S=/tmp/x; cat > $S/a.md <<'EOF'\ngit push origin main\nEOF\nsed -n '1,5p' $S/a.md"]);
  asks([inTree]); // that folder is not there, so its hooks are not known
  const hook = path.join(DIR, '.git', 'hooks', 'pre-commit');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, '#!/bin/sh\n');
  asks([c, `cd src && ${c}`, `cd / && git -C ${DIR} status; ${c}`]);
  fs.rmSync(hook);
  fine([c, `cd src && ${c}`]);
  execFileSync('git', ['-C', DIR, 'config', 'core.hooksPath', 'my-hooks']);
  asks([c]);
  execFileSync('git', ['-C', DIR, 'config', '--unset', 'core.hooksPath']);
});
