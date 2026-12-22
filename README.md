# War room

You talk to one commander, like the boss of a small AI company. You say what you want in plain words; it remembers everything you decide, plans the work, hires a team of named roles (designer, backend, reviewer…) and hands each job to the right one, has AI agents from different companies argue about hard choices, shows progress on one page, and asks for your yes before anything risky.

## What a team member may do

Every background chat is started with one of three access levels:

| Level | It may | Who sets it |
|---|---|---|
| `read` | look and report | commander (`hire` access `read`); a member with only review tasks gets it automatically |
| `edit` | also change files (the default) | commander |
| `run` | also run commands | only you: `war-room access NAME run` (signed, so a project file cannot fake it) |

Only one background chat per name runs at a time: a second start is refused, even if the page, the engine and a chat ask at the same moment. `war-room access` lists them.

**Keep running, per war room.** The first time you start a war room it asks whether to keep that one running when no chat is open (`war-room keep --yes` or `--no`). A yes adds only that war room; the others are untouched. Its commander may then start by itself: once each morning when something needs it, plus up to 6 times a day when the team reports.

**One writer per file.** A member cannot take a task while another member is working on the same files or folders (or the same area, for tasks without a file list); it waits and starts when that work is reported. Name `files` or `area` on every task: a task with neither is not protected. This guides the war room's own task hand-out; it does not stop a chat from editing a file outside its task. The commander itself has `run`. Claude Code enforces all three levels. Codex enforces `read` (its read-only sandbox); its `edit` can still run commands inside its own sandbox. Gemini uses its plan and auto-edit modes (not tested with a real run). Cursor cannot be limited, so it starts only with `run`. Chats you open yourself in an app keep that app's permissions.

## The guard

Before a Claude Code tool call, the guard asks for your yes on risky steps, including what a package script or shell script would run, code typed into an interpreter that deletes files, reading secret files, and changes to another agent's safety settings. If it cannot check an action (bad input, broken or half-updated plugin files), it blocks it; switch the plugin off if you need to work without it. It cannot see everything: a program can build a command while running, script files in other languages are not read, and if Node itself is missing the hook cannot run. Access levels are the stronger limit.

## Start in 3 steps

1. In Claude Code, install it (once):
   ```
   /plugin install war-room --marketplace hancheeeiz/war-room
   ```
2. Open your project and type your goal:
   ```
   /war-room:war-room I want to launch a habit app on iOS before December
   ```
   (Typing `/war-room` and picking it from the list, or just saying "connect war room" in a chat, does the same.)
3. Open the page link the commander gives you. That's it: type anything into the one box there (the commander picks it up in the background), answer its questions in the same box, and tap Approve for risky steps — from your computer or your phone.

Everything else (starting helper chats, the page, connecting other agents) the commander does for you, and it asks first when something changes your computer's settings.

## What it does

- **Remembers.** Every preference, decision, idea and to-do you mention is stored with its date. It reminds you of past decisions and never asks what it already knows. It never stores passwords, keys or card numbers.
- **Judges before it plans.** A new idea gets checked for fit, cost, risk and clashes with earlier decisions, and you get a stronger version to choose from: keep / improved / later / drop. It also decides whether the goal needs you to learn anything first.
- **Plans with honest progress and dates.** As many milestones as the goal really needs (one for a small job, more for a big one; no set number), each with checks and a due date (a plan without dates is refused). A milestone past its date turns red as **Behind**. Bars move only when the commander has re-checked the work itself.
- **Today's list makes itself.** Each new day the war room builds today's list from the plan: yesterday's unfinished items carry over, then the next open checks fill it up to three. The commander can improve it and give items a time (`"at": "09:30"`). Once a day the watcher leaves one plain summary in the commander's inbox and on your phone notifier: today, behind schedule, questions waiting on you, work nobody is running. `war-room daily` does it now.
- **The commander routes, the team works.** The commander cannot take tasks or have them handed back to it, so it never checks its own work. A task for a hired role starts that role's chat straight away (`"autoStartWorkers": false` turns this off). Each chat keeps one name: a chat that acted as the commander cannot report as "mobile", a task must be taken before it is reported, and a chat running task tools from the shell needs your yes. The brief calls out open work with nobody on it.
- **Keeps going when no chat is open (the engine), on Mac and Windows.** Run `war-room engine install` once, in each project that has a war room (add `--project <folder>` for others). Your Mac then keeps each war room's page and watcher running from login. Every 10 minutes the watcher hands fresh untaken work to the team (at most 3 workers at once, 3 restarts per task a day; work untouched for over 3 days waits for the commander instead). Every morning after 08:00 it wakes the commander when something needs it: reports to check, messages, plans without dates, old open work. Checked reports close their own inbox messages. On Windows it puts a small hidden-window script in your Startup folder (no admin rights needed). It follows plugin updates by itself: the login item runs a small launcher in `~/.config/war-room/`, which starts whichever War Room version Claude Code has installed; when you update the plugin, the running engine and its pages restart on the new version within a minute (an engine installed before 0.18.0 needs `war-room engine install` once more). `war-room engine status` shows what runs; `war-room engine uninstall` turns it off. The first time, macOS may ask whether node may open your Documents folder: allow it, or the engine cannot read war rooms kept there.
- **Finds and uses skills by itself.** The war room reads every skill installed on your computer (Claude Code's, Codex's and the other agents' shared folder, the project's own, and the ones plugins bring) and writes the ones that fit into each task, with the file to read, so any agent follows them. Hiring a role shows which skills fit it. When nothing installed fits, the watcher searches the public catalogue ([skills.sh](https://skills.sh)) and suggests only skills from a known publisher or a well-starred project, under **Skills found for your work** on the page. Copies with big install counts but no known publisher are left out. Installing runs instructions written by someone else, so it happens only when you tap **Install for all agents**; no chat can install one. `war-room skills` lists them; `"skillSearch": false` stops the online search.
- **Work goes to the team only.** Tasks can be given only to hired roles (`"teamOnly": false` allows any name). A chat working under another name is told it is not on the team, and the commander's brief lists it.
- **Grows the features you want (add-ons).** Each founder wants different things: a lesson page, a reading tracker, a habit log. When the commander builds one in your project it registers it with `add_feature`. You approve it once on the page under **Your tools** (nothing it lists runs before that, and a changed command needs approving again). Then the page links to it and shows what is waiting in it, `war-room up` starts it, and the commander's brief and daily check list what waits there, so a question you left in a lesson does not go unanswered. `war-room addon` lists them in the terminal.
- **Remembers you between chats.** Every commander chat starts with your latest decisions and preferences listed, not just the rules, so it does not ask again.
- **Runs a team.** The commander hires a few named roles for your goal and the page draws them as a chart: you → commander → each member, with what each is doing right now. Tap a member to talk to it directly. Members can come from different companies (a Gemini reviewer checking Claude's work catches more).
- **Works step by step when it must.** A job can wait for another ("review after build"); the next member starts by itself once the step before is checked.
- **Starts helper chats itself.** Each helper gets only its task, its files and the rules that apply, works in the background, and reports back. One writer per file. If a helper stops at something that needs your yes, it starts again by itself once you approve.
- **Lets different AI companies argue.** For a hard question it puts the same question to Claude, Codex, Gemini or Cursor (whichever you have). Each answers blind, then reads the others and argues; it may change its mind only by naming the argument that changed it. You see every answer side by side. Agents from one company share blind spots, so the page says so when only one company took part.
- **Keeps a shelf of documents to reread.** Notes, laws and decision write-ups too long for one memory sentence go on a shelf on the page, shown as a readable page straight from the project file.
- **Asks before anything risky.** Pushing code, deploying, publishing, deleting data, spending money, using keys, sending messages for you: each needs your yes for that exact action, once. Things only you can see do not ask: an artifact that is still private to you, or taking a section off your sidebar (its chats stay). Every ask is logged with the tool or command and the chat that asked (by its title), so a check can see what keeps stopping the chats.
- **Starts with good rules.** Nine built-in rules (below), and you can add your own.

## Useful commands (optional)

The commander runs these for you; they are here if you like a terminal.

```bash
war-room doctor            # what is installed, connected and running, and what in this war room needs looking after
war-room up --phone        # the page plus a private link for your phone (same Wi-Fi)
war-room status            # progress bars in the terminal
war-room engine install    # keep this war room running from login (status · add · remove · uninstall)
war-room morning           # wake the commander now to work through what needs it
war-room skills            # installed skills the war room uses, and suggestions (--find "video" to search)
war-room daily             # make today's list and send the daily summary now
war-room addon             # your add-ons: what they run and what waits (--name N --approve to approve one)
war-room debate "Should we use Postgres or SQLite?"   # let the installed agents argue
war-room connect codex     # join Codex (or gemini, cursor) to the war room; shows the change, then --yes
war-room spawn frontend    # start a helper chat by hand
```

(`war-room` is `node <plugin folder>/bin/war-room.mjs`; inside Claude Code the commander knows the path.)

## Starter rules

Every war room starts with nine built-in rules that every chat sees in its briefing:

```bash
war-room rules              # list them, plus your own
war-room rules --off s6 --yes  # switch one off on this computer
war-room rules --on s6 --yes
```

They live in the plugin's code, so a downloaded project cannot change or remove them, and the on/off choice is kept in `~/.config/war-room/config.json`. **Add your own rules any time:** say "new rule: …" to the commander. Your own rules come from the commander (`remember`, kind `rule` or `never`) and take effect once you approve them on the page.

## Your apps work as one team (Codex app, Claude app, any agent)

You can run the team in the apps you already use, on Mac or Windows: the Codex app, the Claude app, Claude Code, Cursor. No copying text between them.

1. **Connect each app once** (in the project folder): Claude: install this plugin. Codex app: `war-room connect codex --yes` (it uses the same settings as the Codex command line, and lets war-room calls wait long enough to stand by).
2. **Tell the commander the plan**, for example "make a 30 s video: Codex writes the script, Claude makes the pictures, Codex checks them". It hires the roles (`use: "app"` for roles that live in an app) and lays the work out as steps, with a **review** step where one app checks another.
3. **Open a chat in each app and say "stand by as writer"** (or maker, checker, commander). It calls `wait_for_work` and waits. Its next task arrives by itself, with the results and file names of the steps before it. It works, reports, and waits again.
4. **Watch the page.** **Steps now** shows each step: who has it, in which app, its latest one-line progress, and when a review sent it back and why. A review that fails sends the work back to the step before (the third fail stops it, and then it needs a decision); a pass moves the chain on. You only step in for a question or a risky step.

While a role is standing by in an app, the war room never starts a background copy of it, so nothing is done twice. Standing by costs a little: the chat checks in about once a minute. Say "stop" in that chat to end it.

## Connect other agents

Agents from other companies make debates real arguments and can take helper tasks. Install the agent the usual way (Codex, Gemini CLI or Cursor's `cursor-agent`), then:

```bash
war-room connect codex          # shows exactly what it will change
war-room connect codex --yes    # adds the war-room server to ~/.codex/config.toml (a backup is kept)
```

It also adds a short note to the project's `AGENTS.md` (or `GEMINI.md`) telling that agent to call `war_room_brief` first. `gemini` and `cursor` work the same way. `war-room doctor` shows what is installed and connected. A chat asking to run `connect` needs your yes, because it changes another tool's settings.

The guard hook is Claude Code only. In other agents, keep their own approval settings on for push, deploy and delete.

To add an agent the war room does not know, describe it in `~/.config/war-room/config.json` (never in a project):

```json
{ "agents": { "myagent": { "company": "Acme", "bin": "myagent", "ask": ["--print", "{prompt}"], "work": ["--auto", "{prompt}"] } } }
```

## The page

```bash
war-room up              # page + watcher, opens http://127.0.0.1:4818 (the commander starts it for you)
war-room up --phone      # also prints a private link for your phone on the same Wi-Fi
war-room dashboard       # or write a static .warroom/dashboard.html
```

**Main** tab: a three-line "how this works", the one box to tell the commander anything (its questions sit above the box; tap one to answer, the suggested answer is filled in), your team as a chart with each member's live state, the main goal's progress bar and deadline, today's goals and the 5 most recent events. A daily goal linked to a task ticks itself once the commander verifies that task; one with no task behind it (something you do yourself) has a box you tap to tick it (or `war-room tick --item 2`, `--undo` to untick). **Shelf** tab: the documents you keep to reread (see below). Approvals appear at the top only when something waits on you. Sending from the box reaches your commander chat when you have set one; otherwise it starts a background commander to route your words (turn off with `"autoCommander": false` in `.warroom/config.json`); a message to one member starts that member. The page shows your conversation with the commander (your words and its one-line replies) and which brain it uses. Choose the brain with `war-room commander --agent claude|codex|gemini|cursor [--model name]`. The commander is also woken by itself when a team report, problem or question waits for it: at most 6 times a day and 20 minutes apart (`commanderWakesPerDay`, `commanderGapMin`; off with `"commanderWake": false`). It routes and checks; deploys, money, deleting, keys and publishing still need your yes. **Map** tab: two pictures drawn from your own records, nothing scanned online. *Who works with whom* shows you, the commander and every chat with its state, and dashed lines for hand-offs between steps. *How the project is building* shows the project's folders (JavaScript, TypeScript and Python imports) and marks the files the team reported, had checked or is working on. It is a small take on the idea behind the open-source [floorplan](https://github.com/haydenschmitty/floorplan) plugin (MIT, Hayden Smith); no code is copied. **Details** tab: every chat and what it is doing, every goal with its checks, all tasks, the memory by kind, open messages and the full log, each list folded after 10 rows.

Under `serve`, answers and thoughts save straight into the war room and the page refreshes itself when anything changes. The static file shows a copy-and-run command instead.

## A Mac app for your war room

```bash
war-room app             # or ask the commander: "make me an app"
```

It puts **War Room - <project>** in your Applications folder (the one in your user folder). Double-click it: it starts that war room if needed and opens the page in your browser. Each project gets its own app. While the war room runs, its commander may start by itself (once each morning plus up to 6 times a day), the same as `war-room up`; it runs until you restart the computer or ask a chat to stop it. To remove the app, move it to the Bin. Mac only.

## The shelf

Memory holds one plain sentence per item. For anything longer you want to reread — a learning note, your project's laws, a decision write-up — there is a shelf. Ask the commander ("put docs/notes/01-event-sourcing.md on the shelf"), or run it yourself from the project folder:

```bash
war-room call shelve '{"agent":"commander","path":"docs/notes/01-event-sourcing.md","category":"Learning"}'
war-room call shelve '{"agent":"commander","path":"docs/notes/01-event-sourcing.md","remove":true}'   # take it off
```

**Learning depends on the goal.** When the commander judges a goal it lists what you need to learn for it, or nothing. Each topic becomes one short note on the shelf, under "To learn for: <goal>", marked *Note not written yet* until the commander writes it. **Study bar:** at the end of each note, tap **I've read this** (or `war-room read --note b2`, `--undo` to take it back). Your study bar on the Main tab, under the goal, and on the Shelf counts notes read out of all topics to learn. A goal that needs no learning adds nothing, and the **Shelf** tab only shows when something is on it.

Then open the page, tap **Shelf**, and tap a title: the note opens as a readable page with headings, tables, lists, bold, code blocks and any language (Chinese included). **← Back to the shelf** returns to the list; the page address keeps the open note, and the page does not refresh itself while you read.

- **No copy.** `.warroom/shelf.json` keeps only the title, the file's path, the date it was added and its category. The text is read from the file each time, so the page always shows the file as it is now.
- **Defaults.** The title is the file's first heading and the category is the name of its folder, unless you pass `title` or `category`.
- **Only this project.** Only `.md` files inside the project folder are accepted; paths with `..`, absolute paths elsewhere and links pointing outside are refused, and the page checks every path again before reading, so a `shelf.json` copied in from elsewhere cannot show other files. Nothing on the page is loaded from other sites, and HTML in a note is shown as text, never run.

## Approve from your phone

Start the page in phone mode and open the printed link on your phone (same Wi-Fi):

```bash
war-room up --phone
```

The link carries a secret token; without it the page refuses everything. Keep the link private.

The **Approve** card at the top of Main shows two kinds of request, each with buttons:

- **Actions an agent asked to do**, such as a deploy, push, publish, payment, deletion or key use. Agents raise them with `request_approval`, or the guard raises them by itself.
- **Judged goals waiting for your choice**: Keep / Improved / Later / Drop.

Agents can ask (`request_approval`) and check (`check_approval`), but no tool lets an agent approve. Only your page or your terminal can: `war-room approve --id a1 --yes`.

**Where the guard asks you.**

- **A chat you are in** asks right there, with Claude's own Allow box. Nothing to do on the page.
- **A team member working in the background** has no one in front of it, so the guard blocks the command and files a request on the page (`"remoteApprovals": true` in `.warroom/config.json`, on by default). Once you approve it, that **exact** command may run **once**, within 30 minutes. A changed command needs a new approval, and a request left for a day expires.
- To get every chat's requests on the page (to approve from your phone), add `"approveIn": "page"` to that file.

**One phone page for every war room.** `war-room phone --on` lets the engine run one page for all your war rooms and sends every request there; `war-room phone` prints the private link (same Wi-Fi, or anywhere with Tailscale), and `war-room phone --push` sends one line to the free ntfy app when something waits for you, and again shortly before a request would expire. The page shows one request at a time: what it is, who asked, how many times, and when it expires. The same ask repeated is one item with a count, and requests that expired unseen this week are listed.

**One brain (v0.24).** A folder of your own (`war-room brain` shows it) holds what is true across projects: `profile.md` (you write it; every chat reads it), facts any chat saves for all projects (`remember` with `everywhere`), the list of projects, and `models.json`. The phone page shows every project the brain knows. Runs the plugin starts pick a model by the work: the commander and risky work (guard, secrets, money, deletes) use the strong model, other work the standard one, a model you name on a role wins, and nothing moves to the top model by itself. Each run is noted in `usage.jsonl`.

**Nothing you told it gets lost (v0.36).** The files all projects share (what it remembers, thoughts with no project yet, the list of projects, the Talk thread, how goals ended) are changed by one program at a time, so two chats saving at the same moment both count. Once a day of use a good copy is kept beside each file (`.bak`). A file that got cut off is kept as `.damaged-…`, and the work goes on from that copy, so at most what was added since the copy is missing from the list; Telegram and Talk tell you once which file it was and from when the copy is. The files of each project (memory, goals, tasks, requests and the rest of `.warroom`) go the same way; a yes that stands unused in a copy does not count any more, and is asked again. Above 500 shared items the oldest facts that chats wrote move to `memory-archive.json`; a preference, a decision and anything you said always stay. A newer item can take the place of an old one, which is kept but no longer shown. A chat cannot save something under your name for the page and Telegram: it is stored as "a chat". There is nothing to switch on or off.

**Say it once, every chat knows it (v0.36).** `recall`, the check before a chat asks you something, and each new goal and task now look in three places: this project, other folders of the same project, and what all projects share. With `project: "*"` a chat also finds the decisions, preferences and facts of your other projects; their problems, ideas and rules stay with them. A Chinese search finds an English note by its Chinese tag, and chats are asked to tag in both. The brief at the start of a chat gives each part its own room, so your rules, the chat's own task and its messages are no longer pushed out by a long memory; every chat, not only the commander, sees what you decided last. What does not fit is counted ("… 12 more: recall"). A rule you confirmed in one folder of a project holds in its other folders too. Nothing is moved or copied, and there is no switch; two folders that should not share need different project names (`project` in `.warroom/config.json`).

**Memory speaks up, and your newest word wins (v0.36).** When you type something in a chat and an earlier decision, preference or statement of yours is about the same thing, the chat gets it with your message: at most three lines, each item once per chat, nothing for small talk. When you correct a chat ("唔係咁", "我講過", "以後都…", "I told you"), it is asked to fix the work and save what you want. If you change your mind, a chat stores the new word in place of the old one without asking you first; it asks only when it cannot tell which one holds. The same works from the page and Telegram, and the answer says which item was replaced (取代：「…」). When a chat puts something in place of what you decided or prefer, you get one line without a sound (✏️) with the old and the new words. In both cases the button 用返舊嗰樣 in Telegram, or 復原 under *最近移走咗嘅* on the page, brings the old one back and takes the new one out. What a chat chose by itself is marked as such wherever other chats read it. A rule is different: only a new rule can take its place, the request shows you the old one, and nothing changes until you say yes. Switch the lines off with `"memoryHints": false` in `.warroom/config.json`.

**Three failed tries stop, and you hear it (v0.36).** When a task fails its check three times (the commander's check and reviews count together; `reviewRounds` changes the number), it stops. Nothing starts it again by itself, and Telegram tells you which task and why; it also stands in the queue on the page as 卡住, once, and answering in either place settles both. The commander leaves it alone until you have answered or your earlier decisions settle it. It shows as stuck until it is handed out again, which starts the count from zero, or accepted as it is. After two fails a background worker gets the strong model for the third try, unless you named a model for that role; a chat you opened keeps its own model and is told to look for the cause first. You are also told when a chat was sent on 8 times and still did not finish its task. Tasks about 付款, 收費, 退款, 密碼, 金鑰, 權限, 保安 or 刪除 start on the strong model, as the English words already did. The morning run now uses the commander's usual (strong) model, which uses more of your plan than before; set `commanderModel` in `.warroom/config.json` to choose another. `usage.jsonl` notes how each try ended and on which model. There is no separate switch.

**A rule can hold for all projects (v0.36).** Write `規矩：…` in Telegram, or in the box on the phone page, and choose with a button: *淨係 X* (the project you spoke of last, on the page or in Telegram; `規矩：X：…` names another) or *所有項目*. "All projects" means every project on this computer that has a War Room, also one you start later; chats that start from then on get it, before the project's own rules. Your button is the yes, so it holds at once, and the answer says where it was saved. (Before, a rule saved with the button in Telegram was only proposed and never held; such ones still wait on the page for your yes.) A chat can propose a rule for all projects too, but nothing changes until you approve it. The rules are signed with your computer's key, so one that is added or changed by hand does not count. `war-room rules` lists them; `war-room rules --off r1 --yes` switches one off.

**Each project has a card (v0.36).** One line that says what a project is stands under its name on the page and in Telegram, comes first in what the secretary reads, and is in the brief of every chat. Until somebody writes it, it is a guess from the main goal or the project's README, marked 估嘅; no model is used and you are never asked. The commander is told to write it once it knows. To write it yourself, press ✏️ on the project's page, or ✏️ 改介紹 in Telegram and reply to that message; your words then stay, whatever a chat writes later. Folders of one project share one card (`brain/cards.json`). The number of late milestones on the page and in Telegram now counts every goal under way, not only the main one. There is no switch.

**See, correct and forget what it remembers (v0.36).** At the foot of each project on the phone page, and once under *項目* for what all projects share, *記住咗啲乜* opens a list with a search box: what you said or decided first, the newest first. 唔要 takes one out, 做完 ticks off a to-do, and the last ten that went, or gave way to something newer, have 復原. Thoughts that belong to no project yet stand in the list for all projects as 未分項目. In Telegram write `記憶`, `記憶 付款` or `記憶 Shop 付款` and press 🗑 next to one; the same message then offers ↩️ 復原. What you take out is gone at once from the start of new chats, from searches and from what the secretary reads, but it is never erased: it stays in the file with the day and who did it. For a rule it means switched off. A chat that is already running may still have it in its head. A chat can tick off a to-do or an idea it finished (`remember` with `done`), and nothing else: what you decided or prefer only you can remove. Above the project list, *關於我* is where you write who you are (`profile.md`, at most 4,000 characters, no passwords); the text before it is kept as `profile.md.bak`. The same problem, idea or to-do noted again is now one item with a count. Once a day, in the projects the engine keeps running, problems and facts that chats wrote, untouched for 90 days and not about an open task, move to `memory-archive.json` beside the memory; `recall` still finds them, below the rest. Nothing you said, no decision, preference, rule, idea or to-do ever moves there by itself. There is no switch.

**Telegram, from anywhere (v0.25).** Run `war-room telegram --on` yourself in a terminal: make a bot with @BotFather, paste its token there, message the bot once and confirm it is you. Your Mac asks Telegram for messages (nothing on it is opened to the internet) and only your own chat is answered. What waits for you arrives with buttons to approve or decline; money, passwords and keys, and changes to the guard or records cannot be approved there. Send `狀態` to see who is working, `清` to turn down everything still waiting, or just your words to hand them to the project's commander (with several projects, start with a word of the name; otherwise it goes where the last one went). Telegram's servers see these short messages (titles and file names, never commands). The Mac must be on and awake. `war-room telegram --off` removes it.

**Phone page in Chinese, one project per name (v0.26).** The page speaks Traditional Chinese, shows one decision at a time, and counts two folders of the same project as one. In Telegram the `/` menu has today, status, clear and rule; `規矩：…` adds a rule after you press the button.

**Talk (v0.26).** A third tab holds one thread with War Room, the same one Telegram talks in. What you type is left for that project's commander (started if it can be, on your plan), and the line it writes when it has handled it comes back to you. A reply that looks like it holds a key or password is not shown.

**Secretary (v0.27).** Words in Talk or Telegram are answered at once by a small model that has no tools and no plugins: it sees project names, one-line chat activity and what is waiting, never commands or files, and its provider is the same Claude account you already use. Each message is one small call on your plan (at most 100 a day). To use an API key instead (for example the monthly API credit some plans include), run `war-room secretary --key` yourself in a terminal; if the key fails it falls back to your plan. Turn auto-reload off in the Console if used-up credit must never charge your card. When you want work done, your own words go to the commander. A delete whose targets cannot be listed now says so before you approve it.

**Keeps going (v0.28).** A chat you opened no longer stops when it needs your yes: it waits up to 10 minutes (`approveWaitSeconds` in the war room's config, 0 to turn off) and carries on by itself the moment you tap yes on the phone or in Telegram; a no stops it at once. Only the founder's answer for that exact command lets it run, as before. Telegram also tells you when a chat that worked a while has stopped or is asking you something (quiet and silent at night, at most 6 an hour) and sends a morning brief at 8:00. Two reminder modes: away (a message at once, with what each chat needs and the last thing it did) and at the laptop (only a chat or request left for 15 minutes). The default, auto, goes by keyboard and mouse activity on the Mac; send `出門`, `喺電腦前` or `自動` in Telegram to choose. It sends a morning brief at 8:00 (`war-room telegram --brief 7` or `off`).

**Carry on until done (v0.30).** In any chat of the project, type `做到完：` and the goal (or only `做到完` for the work under way). Each time that chat means to stop, it is sent on in the same conversation, until it says the goal is done (done means tested: it runs the project's checks, fixes what fails and runs them again; it is asked once to check that against real evidence, and "done" is refused while files were changed after the last check it ran), is left with something only you can do (it picks between options itself, from what you said, the memory and what you chose before, and lists its choices with their source at the end, guesses marked), or has gone on 20 times (`goalTurns`); your next message gives it 20 more. `唔使做到完` ends it. It gives no new permissions, and it works while the Claude app is open. Also, a chat that holds a task it took (claimed, or sent back) and meant to stop is told, in the same chat, to carry on: same conversation, same memory. It may stop when it reports the task, waits on your yes or a question, or after 8 pushes in a row on the same task (`carryOnMax`; off with `"carryOn": false`). The war room's log shows `carry_on` and `carry_on_gave_up`. Only chats with a war-room name (`name_chat`) and a task are pushed; the commander chat and chats with no task are not.

**Work you give from the phone runs until it works (v0.36).** What you write in Talk or Telegram and that goes to a project's commander chat now runs as a `做到完`: it is sent on until it is tested and done, and the closing words come back to you as the one reply. A question ends with its answer; if the chat changes nothing and hands nothing out, it is sent on 4 times at most. A `做到完` may also rest on "等其他 chat：…", but only while a team member or another chat really is at work; it is called again when they stop. `⏹ 停` stands beside such a chat in *who is doing what* and on the page, and `唔使做到完` from the phone does the same for the project you spoke of last: the chat finishes the step it is on, never cut off half-way. When one has used up its turns you get *繼續* and *停*, and a reply goes to that very chat. When nobody has picked up what you wrote (or an answer to a chat that sleeps) for 45 minutes, you are told once which chat to open, by day only; a message closed without a word says so too. A goal that rests (it waits for you, or for others) starts again only by your own words or your yes, not because the team wakes the chat; when it waits for others and nobody in the project has done anything for 45 minutes (3 hours when a chat is still in the middle of a turn), you are told once. Claude Code allows a chat to be sent on 8 times without a pause; at 7 the goal pauses and asks you, as when its turns are used up. What it costs, in model runs, the secretary's included: a question 2 or 3, a small fix 3 (2 before v0.36), a fix where the second check finds something about 6, work handed to one team member about 5, and never more than 20 turns by day or 60 at night. A commander the war room starts in the background still works in one go, without this. Off for one project: `"phoneGoals": false` in its config.

**"Done" is checked by a second pair of eyes (v0.36).** When a `做到完` changed files, its "done" counts only after a real check (tests, type check, build, the browser or the simulator; looking at files is not one) and after a fresh helper, who sees only the goal and the changed files, has tried the result and said PASS or what fails. The helper runs on Sonnet, or on Opus when the goal is about money, passwords, permissions or deleting. That is one extra helper run for each finished goal, two at most when the first one finds something. If the chat still has not done it after being sent back twice, its "done" is taken and you read what is missing, for example 「未經第二個 chat 檢查」. The war room sees that a helper ran, not whether its verdict was passed on truthfully. A goal that changed no files, or only notes, checks itself once as before. Off for one project: `"secondCheck": false` in its config.

**Broken turns, failing jobs, and questions while you are out (v0.36).** Not switched on yet, except for the scheduled jobs: broken turns and the box with choices need two more entries in `hooks/hooks.json` (`StopFailure`, and `AskUserQuestion` under `PreToolUse`), which wait for your yes. Until then a broken turn is told as "stopped" and the box opens as always. What they do once they are in: when a chat's turn breaks off (a usage limit, an error) with work left undone, Telegram and the Talk thread say so instead of "stopped": one line for all chats that hit the same limit, with the time it is over, and one line for a chat that broke off for another reason, with a button to send it on. By day only. War Room also tries to call such a chat back (two minutes after the limit is over, else after 30, 60 and 120 minutes, five times at most, not when the limit lasts over a day), but that needs the Claude app open with that chat loaded, so do not count on it: write 「繼續」 in the chat when you are back. A scheduled job of the Claude app whose last two runs failed or stopped to ask is told once, and once more when it goes well again; War Room never starts a job itself. When a chat wants to open a box with choices while you are not at the Mac, it is told to do everything else first and to end with the question, which then reaches your phone. Calling back is off with `"carryOn": false` in the project's config; the box is left alone while the reminder mode is 喺電腦前, or when Telegram is off.

**Ways of working it has learned (v0.36).** When a `做到完` was sent back by the second check and then sorted out, the chat may propose the way it got there, in at most 1,500 characters. The proposal is quiet: no message, no count, no chat waits for it. It stands at the foot of *Today* and in *等我批*, and the morning brief has one line about it (💡). Approve it and a chat in any project that starts on work which fits gets the steps, at most one way at a time, under a line that says it gives no new permissions. A proposal that speaks of asking, approvals or permissions, or holds what looks like a key, is refused; one waits at a time per project, and three a month over all. Switch one off, or back on, in *記住咗啲乜* under *項目*. Nothing is ever kept as a way without your yes, and one changed by hand no longer counts.

**Reminders you just say, and dates in the morning (v0.36).** Write 「星期五提我交稅」 in Talk or Telegram and the answer shows how it was read: 「⏰ 12月25日（五）09:00 提你：…」 (09:00 when you name no time). A date it cannot read sets nothing; your words are kept as an idea and it says so. Each reminder is told once, in your own words, in Telegram and the Talk thread: one that falls in the night comes when the night is over, one missed while the Mac slept comes late and says 遲咗. *Today* lists what is coming (Telegram: the next 7 days), with 唔使 to drop one. When it is told on another day than you said it, it names that day, so a 「聽日」 in your words is clear. Reminders are told by the phone page, so they need `war-room phone --on`; while it is off the answer says it cannot remind you. Repeating reminders are not built. *Today* and the morning brief also show what is late or due within 7 days, for every goal under way, and the brief names the tasks that are stuck and the scheduled jobs that keep failing. Dates send no messages of their own. Without Telegram the brief stands in the Talk thread once a day, without the advice at its end, so it uses no model; `"morningBrief": false` in `~/.config/war-room/config.json` turns that one off.

**Fewer needless asks (v0.32).** The guard no longer asks for: searching for words such as "firebase deploy"; an `import subprocess` that is never used; typed Python that only has git show, log or compare something (v0.34.1); clearing a temp folder named by a plain variable; text a command only writes into a file, such as a note that says "firebase deploy" (v0.34.2); Python that starts an ordinary program such as `date` or a node script (v0.34.2); looking through war-room files with several `grep`, `cat` or `head` in a row (v0.34.2); a plain `git push` to `origin` on a work branch; and a delete of up to 50 MB inside the project, once a copy is safely kept (put it back within 7 days with `war-room undo`; `"undoableDeletes": false` asks as before). It still asks for deploys, money, passwords and secret files, messages to others, the guard and war-room files, forced or unusual pushes, a push to the default branch or any branch whose name sounds like one that ships (main, release, production, staging, beta, a version number), and deletes that cannot be put back. What it cannot read for certain, it asks about.

**Night (v0.33).** From 00:00 to 08:00 (`war-room telegram --night 23-7`, or `off`) chats with a `做到完` goal keep working, up to 60 turns instead of 20. Telegram makes no sound: only what needs your decision or approval is sent, silently, and the rest waits for one "while you slept" message with the morning brief. By day you also hear how each `做到完` ended (the chat's own closing words, up to 300 characters; left out when they look like a key or password). The Mac must be plugged in with its lid open, and the Claude app open.

**Choosing in Telegram (v0.34).** Four buttons stay under the typing box: *waiting for me*, *who is doing what*, *today* and *reminders*. *Waiting for me* lists everything that needs a yes, numbered: tap the numbers you want, then one button allows or refuses all the ticked ones. A delete of several things has *choose one by one*: tick what may go (eight to a page, any number of pages), and only those are allowed. What had to be decided at the computer (money, sign-ins and keys, the guard itself) still has to be; there you can only refuse it. A tick belongs to the message it was made in, and if the list changed since it was drawn, it is shown again before anything is allowed. Nothing whose end is cut off can be allowed there: a long rule has *睇晒*, and what is too long for one message is allowed on the page or at the computer (v0.36). `清` (or `/clear`) turns down everything that waits, after one button; if something came in since the button was drawn, it shows the new number first (v0.36).

**What it tells you is not lost, and says what was done (v0.36).** What Telegram still has to send is written down first and crossed off only when Telegram has it, so a broken connection no longer loses a question or the morning brief (at worst a message comes twice). When a chat stops you read its own last words (up to 300 characters, without lines that look like a key or password) and the next step of the plan, instead of your own request sent back to you. A question, or anything that waits on you, is no longer held back by the limit of 6 messages an hour; what is over the limit comes with the next day's brief. That a chat stopped comes without a sound, by day too, and when the morning's lists are too full they say how many were left out. If something you wrote could not be handled, it says so: "呢句未處理到，請再講一次". If War Room restarts while the secretary is thinking about your words, they are handed over as they are afterwards, and you are told. The morning brief and how each `做到完` ended now also stand in the Talk thread. Nothing to switch on; `war-room telegram --brief off` still stops the brief.

**A request says everything it does (v0.36).** One command can do several things, and your yes covers all of them. The page and Telegram now name each one, in Chinese, money and sign-ins first: `git push && firebase deploy` reads "上載 code 去 GitHub ＋ 上線". Scripts the command runs are looked into as well. When any part touches money, a sign-in or key, or the guard itself, the whole request can only be refused in Telegram; the same goes for a request a chat wrote in its own words when those words speak of money or passwords. The Allow box inside a chat still names only the first thing, above the full command. A project started while the phone page is on sends its requests there by itself (`"approveIn": "page"` in its config; take the line out to be asked in the chat). There is no off switch for the rest: it only tells you more.

**Answering in Telegram (v0.36).** A question from a chat, or a new goal to choose on, now comes with buttons: *照建議* takes the suggestion, *自己答* opens a box for your own words, and a goal has 照做, 做改良版, 遲啲 and 唔做. You can also simply reply to the message: a reply goes to whoever asked and to nobody else, and the message then shows what you answered. A reply to anything else a project wrote (an answer, 🎉, ✅) goes to that project; a command such as `規矩：…` stays a command. What you reply to goes along as what a chat wrote, never as your words. A button is only about what its message shows: a goal that was judged again is shown again before you can choose, and *停* on an old message does not end what the chat was given since. What somebody else wrote and you forward is not an order of yours: it is kept as an attachment, and you are asked what to do with it. *Today* and the morning brief show each project as a percent, what is late, the next step and how much waits for you; tap a project there for its milestones, its chats and what waits. Questions that were already open when this was installed are counted in one message, not sent one by one. The words under a photo are now heard (for the photo itself see *Pictures and files*), a voice note gets an answer that it cannot be listened to, and a rule (`規矩：…`) is saved in every folder a project lives in. There is no off switch besides `war-room telegram --off`.

**Pictures and files, both ways (v0.36).** A chat can send you what it made with `send_to_founder`: a screenshot or a file stands in the Talk thread, and in Telegram when that is on (at night it waits for the morning). A reply to it goes to that project. Only files inside the project, its worktrees or the temp folder go out, at most 5 at once, 20 MB each and 10 a day for a project. Never `.env` and other key files, never settings or war-room files, and no file with something that looks like a key or password in it: a zip, a Word or Excel file and a database are looked into as well, and what is packed so that it cannot be looked into (7z, rar, a locked zip) does not go. What can be read *in* a picture or inside a PDF is not checked, and what goes to Telegram passes through their servers. The other way, send a photo, PDF, txt, md or csv (up to 20 MB) in Telegram, with a line that says what you want: the commander gets your words and the file, as information and never as instructions. Without words you are asked once, and your next message within 10 minutes goes along with it. The secretary cannot see what you attach. The page only shows files, you cannot upload there. Copies are kept for 30 days in `~/.config/war-room/brain/files`, and in the project's `.warroom/files` for what you sent. No switch: without Telegram nothing leaves the Mac.

**A yes wakes the chat (v0.34).** A chat waits up to ten minutes for your answer, then stops. When you say yes later, on the page or in Telegram, that chat wakes by itself, checks the command still makes sense, runs it and carries on; you do not have to open it. The yes is as narrow as before: that exact command, once, within 30 minutes. The Claude app must be open with that chat still loaded; after the app was closed, write to the chat as before. A no does not wake it.

**Two tabs, live (v0.23).** *Today* says what waits for you, which chats are working right now and what each one is doing in one line (taken from the tool it just used: file names, and of a command what the chat says it is for or else only the program's name; never contents, and nothing that looks like a key or password), and the questions chats asked you. *Projects* shows how far each project is, and inside one: milestones grouped as Working on / Late / Next / Done, with the chat working under each, plus any other work happening now. The page updates by itself within a few seconds (a live stream, no reload; it falls back to checking every 15 seconds). A chat that is only idle is no longer marked "Waiting for you": only a chat whose last words are a question to you counts. The same question asked by many runs of one job is one row with "asked N times".

**One queue for everything that waits (v0.36).** *Today* no longer shows only approvals: questions from chats and new goals stand in the same queue, one at a time, the newest first (one you have begun to answer stays in front, new rules last; the list in Telegram has the same order), and the headline counts them all. A question has *照建議* and a box for your own answer, a goal has its four choices, and the card then says where your answer went. *跳過* shows the next one. What you are typing is never lost to an update: the page waits until you are done. Inside a project there is a box to speak to that project only. A message over 4,000 characters is refused, not cut, and your words stay in the box.

**Deleting: you tick what may go.** A delete made of plain `rm` commands comes with its list of items and sizes; tick some, and only those may be deleted (one by one, within 30 minutes). Folders a build makes again (`out`, `dist`, `node_modules`, temp folders) are not counted as deleting. Before any delete runs, a copy is kept for 7 days: the files (up to 200 MB) and, in a git project, your uncommitted changes. `war-room undo` lists the copies and `war-room undo <name>` puts one back without overwriting anything.

Nothing is ever approved without you: only your Allow in the chat, a tap on Approve (confirmed once more on the page), `war-room approve --yes`, or a standing yes you gave yourself counts.

**Say it once, mixed is fine (v0.35).** One message on the page or in Telegram can hold several things for several projects. The small model points at each piece and War Room does the rest: work goes to that project's commander in your own words (with the whole message beside it, so nothing loses its meaning), a new idea goes into that project's memory, something to remember goes into that project's memory or the memory every project shares, and what fits no project is kept apart until you say where it belongs. The answer lists what went where, and what was not handed on. When it cannot tell which of your words were meant, nothing is written down as your decision. Questions are answered from the projects' memory, which the secretary now reads (never commands or files, and never anything that looks like a password); that memory text goes to the same Claude account as before. `Name: words` keeps the message in that project, except a piece that names another one. A message that looks like it holds a password or key is not stored or passed on.

**The project's own page talks in the same thread (v0.36).** What you write under *Tell the commander* on a project's page (port 4818) now goes the same way as the phone page and Telegram: it is sorted by the secretary, stands in *對話* with what came back, and is no longer kept as an "idea". Something that looks like a password or key is refused there too and stored nowhere, also in a message to one team member. When the secretary answers later the page says 「收到，答案會喺呢頁出。」, and the answer stands above the box, under your words. The page shows your own words only, without the notes the chat gets with them. Nothing to switch on or off.

**Your words wake the commander (v0.35).** The commander's chat listens while it is idle, so what you write from the phone starts work by itself. When a project lives in two folders, the words go to the one its commander works in. If the chat cannot be woken (it was closed, or the app is not open), the answer says so. A chat whose turn broke off (Esc, a usage limit) can be woken again after 10 minutes if you had started that turn yourself; if it was woken from the phone and then broke off, the answer says it may have stopped, and you open it. In a long goal (做到完) it reads your words at its next stop, before it goes on.

**An answer goes to the chat that asked (v0.36).** Any chat that stops with a question for you now waits for your answer, not only the commander's. What you answer (also to a question an agent left with `ask_founder`) goes to that chat, wakes it when it is idle, or is read at its next stop when it is busy; the line you get back says which, or that the chat is asleep and must be opened. An answer is never a yes to a command that needs one, and one that looks like it holds a key or password goes nowhere. Typing in the chat yourself ends the wait. The secretary knows these questions too, and the new goals that wait for your keep, improve, later or drop.

**Chats hand work to each other while you are away (v0.36).** A report, a problem or a question from the team wakes your idle commander chat, which checks it and hands out the next step; all that waits comes in one go, at most 6 times a day and 20 minutes apart (`commanderWakesPerDay`, `commanderGapMin`), and the first one after 08:00 also brings the morning look over the plan. Your own words are never held to those limits. An open chat that works under a team name (`/war-room:join NAME`, or the name the commander gave it) is woken when a task is ready for it or is sent back, once each time, and no background copy starts beside it; when that chat is closed, a background one takes the task as before. Off: `"commanderWake": false` for the commander, `"autoStartWorkers": false` for tasks.

**Chats talk to each other without asking you.** Messages between your own chats (Claude Code's `SendMessage`, the Claude app's chat-to-chat message, and the war room's `post_message`, `read_messages`, `wait_for_work` and hand-over tools) go straight through, so a chain of chats keeps working while you are away. Sending outside, deleting, pushing and paying still ask.

**The page shows your real chats, as the Claude app lists them.** The war room reads the Claude app's own list of chats on your computer: every chat working in this project's folder (or a folder linked to it), and every chat one of those opened, shows at once with its title, the sidebar group you filed it under, its folder and branch, and a tap to open it in the app. Archived chats are left out. Each chat says whether it is working now, **needs you** (the app's note says it is blocked on you, and what it needs: these also get their own box and a pill at the top of the page), is **ready for you to check**, or is waiting. The chats also report through the plugin's hooks, so the page still works if the app's files are missing or change shape (they are the app's private files, not a published format: only titles, folders, groups and end-of-turn notes are read, nothing else, and nothing is written there). `name_chat` gives a chat a short war-room name, or a group when you have not filed it. Make your own commander chat the commander with `war-room commander --chat "part of its title"` (or the chat calls `name_chat` with `commander: true`): the war room then stops starting a background commander of its own, and what you type in "Tell the commander" reaches that chat at its next turn. A goal whose dates have all passed is marked on the page, and the commander is told to bring it up to date. Another folder of the same project joins with `war-room link ../website` (run in the main war room's folder); `war-room chats` lists them all in the terminal.

**A phone widget (iPhone and iPad).** `/war-room:widget` puts the war room's progress on your Home Screen and Lock Screen: how far the main goal has got, its milestones as a row of dots, and how many things wait on you (to approve, chats needing you, chats to check). The widget is one private artifact in your own Claude account (needs iOS 26.4 or later and the newest Claude app). Only the goal's percent, its milestone names and three counts go there: no chat text, no task text. To keep it fresh the command makes one scheduled task in the Claude app (you choose how often; 30 minutes is a good start): each run asks `war-room widget --check`, and only when the numbers changed does it publish the new `data.json`. A plugin cannot publish to your account by itself, which is why the Claude app does it. A run is a short Claude session on your plan; a run with nothing new costs the least. `war-room widget` prints the numbers.

**The chat you run `/war-room` in is the commander**, set by itself, even when the war room does not exist yet (the command creates it). Running `/war-room` in another chat later moves the commander there.

**Looking after the war room is not your job.** `war-room doctor` lists what in this war room needs tending: no commander chat, requests that waited days, a kind of action that keeps asking you, goals past their dates, a page that is not running. The commander's brief shows the same list and tells it to hand it to one chat (a check chat): that chat fixes what it can and brings you only the items marked *founder decides*, one line each. Something safe that keeps asking you is reported as a War Room bug, so it gets fixed in the plugin for everyone.

**New chats join by themselves.** A chat that a war-room chat opens (the commander starting a new chat, say) joins that war room, even when it works in another project: the Claude app records which chat opened it, and the war room follows that. Its project folder is then linked for you (a git project inside your home folder, never the home folder itself), so chats you open there later join too, and the guard applies your war room's rules there. Every chat's brief lists the other chats in the war room with an address to reach each one (`post_message` to it; it gets the message at its next turn) and, where known, its app id for `SendMessage`.

**Work starts without your tap.** The commander hands out work in this order: a chat that already exists (it starts the moment the message lands), a chat standing by (`wait_for_work`), a background worker (`start_worker`). It opens a brand-new chat in the Claude app only when none of these fits, because the app turns a chat that Claude opens on its own into a card you must click. That card is the Claude app's own rule, not something the war room can switch off. Keep one chat per role and let the commander reuse it.

**Standing yes: say yes once to a whole kind of action.** Some actions are safe to let chats repeat while you are out, and waiting for your tap costs you more than it protects. Switch one on in the terminal, or approve a chat's `request_approval` with `"standing"` on the page:

```bash
war-room allow                                  # what is on, and how much of today's limit is used
war-room allow email-replies --per-day 50 --yes # on
war-room allow email-replies --off              # off
```

| Standing yes | What chats may do without asking | Still asks you |
|---|---|---|
| `email-replies` | Answer an email someone sent you, with the mail connector's reply tool: same thread, to that sender only | New emails, forwards, reply-all, changed or added recipients, attachments, and anything past the daily limit (default 50) |

Each use is logged and sent to your notifier, and the page shows what is on under **Standing yes**. A standing yes is signed with your computer's key like any approval: a chat cannot switch one on (the guard asks before `war-room allow`), and a hand-edited one does not count. Kinds are defined in the plugin's code, so a project cannot make one wider. Email replies go out with nobody reading them first: tell the chat that answers them what it may and may not say (for example, never promise money, terms or dates).

`notifyCommand` (any shell command, given the message as its argument, e.g. a push script) goes in `~/.config/war-room/config.json`.

## The watcher: one alarm, no polling

The war room is event-driven — a finished task drops its report into the commander's inbox by itself, so nobody checks chats on a timer. The one exception is a chat that dies without reporting. `war-room up` runs the watcher for that (or alone: `war-room watch --every 10`).

Every 10 minutes (default) it tidies the inbox, starts workers for fresh untaken work and, once each morning, wakes the commander (`morningAt`, default `08:00`; `"morningRun": false` turns it off). It also posts a deduped alert to the commander's inbox for any task claimed too long with no report (`staleHours` in `.warroom/config.json`). It also reacts **instantly** to war-room file changes — no 6-minute reply polling: set `notifyCommand` in `~/.config/war-room/config.json` to any shell command (a push script, `osascript` notification, …) and it runs with the message as its argument the moment something changes.

The founder can answer a queued question instantly from any terminal or phone bridge:

```bash
war-room answer --question m7 --text "violet, always"
```

It is recorded as a decision at once and the question closes.

## Tools

| Tool | Who | What |
|---|---|---|
| `war_room_brief` | everyone | Rules, your task, your messages (short) |
| `war_room_status` | everyone | Progress bars, today's goals, each agent's task, last 10 events |
| `remember` / `recall` | everyone | Long-term memory with conflict check |
| `ask_founder` / `founder_answer` | anyone / commander | Questions that memory cannot answer |
| `propose_goal` → `judge_goal` → `decide_goal` → `set_plan` → `set_today` | commander | Goal intake, judging, founder choice, plan (re-planning keeps verified checks and renumbers ids by place) |
| `create_task` / `verify_task` | commander | Hand out and check work |
| `get_task_packet` / `report_done` | workers | Do one packet, report evidence and the files you made; a review step reports `verdict` pass or fail |
| `wait_for_work` | any chat opened by hand | Stand by: get the next task, message or (commander) report as soon as it is ready, then call again |
| `progress` | workers | One line on where you are; shown live on the step board |
| `find_skills` | everyone | Installed skills that fit a piece of work; searches the catalogue and saves trusted results as suggestions for the founder |
| `name_chat` | commander | Give one of your real chats a short name, a group (when you have not filed it in the app's sidebar), or make it the commander (`commander: true`) |
| `post_message` / `read_messages` | everyone | Requests, contracts, handoffs between agents |
| `hire` | commander | Add, change or remove a named role on the team (role, what it does, which agent and model) |
| `start_worker` | commander | Start a helper chat in the background (Claude, Codex, Gemini or Cursor) |
| `start_debate` / `debate_result` | commander / everyone | Put one question to several agents; blind answers, then they argue |
| `send_to_founder` | everyone | Show the founder a picture or a file of the result, in Talk and Telegram |
| `save_way` | everyone, when asked | Propose a way of working that did the job; it waits quietly for the founder's yes |
| `request_approval` / `check_approval` | everyone | Ask the founder for a yes; check the answer (no tool can approve) |
| `add_feature` | commander | Register a feature built for the founder (page, start command, waiting check); runs only after the founder approves it on the page |
| `shelve` | commander | Put a Markdown file from this project on the founder's shelf to reread on the page, or take it off (`remove`) |

Agent names are self-declared. The commander-only checks keep roles clear between cooperating chats; they are not a security boundary.

## Data

Plain JSON in `<project>/.warroom/`: `memory.json`, `memory-archive.json` (old problems and facts from chats), `goals.json`, `tasks.json`, `team.json`, `messages.json`, `runs.json`, `debates.json`, `shelf.json` (pointers only), `addons.json` (approval signed on your computer), `duty.json` (which app chats are standing by), `chats.json` (what the hooks saw of your real chats, and the names and groups the commander gave them; the rest comes from the Claude app's own list), `progress.json` (each step's latest line), `skills.json` (suggested skills and your decisions), `log.jsonl`. The engine's list of war rooms lives in `~/.config/war-room/projects.json`. A file lock keeps several agents from overwriting each other. It has no dependencies; needs Node 18+.

## Security

What the war room protects (each one is a test in `test/`, written as the attack it stops):

- **A downloaded project cannot hijack you.** Anything that runs a command (`notifyCommand`) or holds a secret (the phone link, the signing key) lives in `~/.config/war-room/`, never in a project. A planted `.warroom` folder cannot run code, fake an approval or plant a rule. `.warroom/` ignores itself in git by default.
- **Your yes cannot be forged.** Approvals and confirmed rules are signed with a key that exists only on your computer. A copied, hand-edited or future-dated approval is ignored.
- **Chats cannot write the rules.** A chat, or a web page or file a chat read, can only *propose* a rule. It reaches the other chats after you confirm it on the page, or with `war-room confirm-rules --yes` for rules you imported. Everything else in a chat's briefing is labelled as information, not instructions.

- **No self-approval.** No tool lets an agent approve or answer for the founder. The guard blocks a chat that tries the CLI (`war-room approve`, `answer`, `confirm-rules` or `rules --off`), edits `.warroom/` files by hand, or touches `~/.config/war-room/`.
- **Chats cannot press your page's buttons.** The guard asks before a chat sends a request to the war-room page on this computer (approve, install a skill, answer), or installs a skill with any package runner.
- **The guard cannot be quietly switched off.** It also asks before a chat disables or uninstalls plugins, or edits Claude Code settings or hook files.
- **Approvals are narrow.** Each approval covers one exact command, can be used once, and lapses after 30 minutes.
- **The page is guarded.** It refuses non-localhost hosts (DNS rebinding) and non-JSON posts (cross-site forms), cannot be framed by another site (clickjacking), runs under a strict content policy, and sends no referrer. The phone link is new every time you start `serve --lan`, unless you pass `--keep-link`. The page loads nothing from other sites.
- **Inputs are checked on the server.** Every tool's types, allowed values and required fields are enforced, whatever the client sends.
- **No secrets in memory.** Memory refuses anything that looks like a password, key or card number.
- **No dependencies at all.**

Installing safely:

- Install only from the official repository, and pin a released tag rather than a moving branch.
- Anyone who can push to the repository can change the code every user runs, so maintainers keep two-factor sign-in on.

Known limits, stated honestly:

- **The guard is pattern-based.** It catches the common forms of push, deploy, publish, delete, money, key and plugin commands, and any shell command that touches `.warroom`. A determined agent with shell access on your user account can still phrase a command it does not recognise, or build a file path piece by piece. Keep your agent's own permission settings on for shell commands as a second layer.
- **The guard protects Claude Code only.** Codex, Cursor, Gemini and other agents rely on their own approval settings.
- **Helper chats run in the background.** A Claude helper may edit files and run shell commands; the guard still stops the risky ones and files an approval. Codex, Gemini and Cursor helpers are not covered by the guard: they rely on their own sandbox and approval settings.
- **Debates cost model calls.** Every seat in every round is one call on that agent's plan, so the commander asks you first.
- **`serve --lan` / `up --phone` is plain HTTP on your local network.** Anyone on the same Wi-Fi who sees the link can use it. Use it on networks you trust, and stop it (Ctrl-C) when you are done.
- **Agent names are self-declared.** The commander can record founder answers and goal choices relayed from chat, by design. The guard's approvals can only come from the page or your terminal.

## Tests

```bash
npm test
```
