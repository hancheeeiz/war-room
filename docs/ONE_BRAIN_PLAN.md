# One brain: the plan

War Room today is one war room per project: each has its own memory, commander and page, and nothing knows the
founder across projects. This plan turns it into one brain that runs every project, the way a personal assistant
would, in six steps. Each step is one branch and one pull request, and each is useful on its own.

This file is the brief for whoever builds a step. Read it whole before starting one. It was agreed with the
founder on 2026-12-21. Where it says "open", the founder has not decided yet: ask, do not guess.

## Where it stands (v0.36.0, 2026-12-22)

The sections after this one are the plan as it was agreed. This one says what became of it. How each thing works and
how to switch it off is in the README under "New in v0.36".

| Step | Built | Left out or different, and why |
|---|---|---|
| 1. Quieter | The four cases, the delete chooser, a copy before a delete with `war-room undo`, one ask with a count, a push before a request expires, the phone page, and (v0.36) a request that names everything it does. | The Allow box in a chat still names only the first thing a command does. "A week of normal work" was never measured. |
| 2. Clear to read | Today and Projects with live numbers, one line on what each chat does, chats under their milestone, late dates of every goal, updates without a reload. | The sentence on top of Today is counted, not written by a model: it is always true and costs nothing. A chat is tied to a milestone only by the task it holds; no model guesses one. |
| 3. One brain | One folder with the profile, shared memory, rules for all projects, a card for each project, ways of working and models; memory found across folders and projects; files that survive a cut-off write. | Priorities are what the founder writes in the profile, not a list of their own. The ask policy lives in the guard's code and not in the folder, where a chat could change it. |
| 4. Talk | One thread on the page, in Telegram and on the project's own page; one message sorted into several things; answers and buttons that go to the chat that asked; pictures and files both ways; reminders said in words. | The page only shows files, it takes none. Telegram's voice notes are not listened to. Repeating reminders are not built: only the next one is set. |
| 5. Works by itself | Work from the phone runs until it is tested; a second pair of eyes; stop after three failed tries; strong model for the third try; the commander and named chats wake for the team; the morning brief with dates, stuck tasks and failing jobs; word of turns that broke off. | A failing scheduled job is told, never started again: War Room only reads the Claude app's list of jobs. War Room sees that a second pair of eyes ran, not that its verdict was passed on truthfully. |
| 6. Learns | Ways of working, each with the founder's yes; memory that can be seen, corrected and taken out; old entries archived, a cap on what is shared. | The usage log is written, but nothing reads it yet, so no cheaper model is ever proposed. |

Decided along the way:

- **The top model is never used by itself, and nothing asks for it.** The plan had a task that fails at strong ask
  once for the top tier. The third failed try stops the work and tells the founder instead, which is one question less.
- **A plain push of a work branch to `origin` does not ask** (v0.32). A push to the default branch, or to one whose
  name sounds like it ships, still does. Folders a build makes again do not count as deleting.

Known, and not solved:

- Waking a chat, after a yes, an answer or a broken turn, needs the Claude app open with that chat loaded. Waking one
  after a usage limit has not been proven in the real app.
- v0.36 was built and tested without a real Telegram bot, phone or model run.
- The project's own page (port 4818) has no key for programs on this Mac. The phone page has one.
- A chat that stops still sends its line each time. It makes no sound, but there are as many as before.

Not started: life features (calendar, email), the move to the cloud and the phone app.

## Words

- **Brain**: one per founder, on their Mac. It holds what is true across projects: who the founder is, every
  project and its dates, priorities, the rules on what to ask, which model does which work, and ways of working it
  has learned. It is data in one folder plus the always-on engine; when it has to think, it starts a Claude run.
- **Entrance**: a way to reach the brain. The page (phone and desktop), Telegram, any Claude chat, the widget and
  push notices. No entrance holds state of its own.
- **Hands**: each project's commander and worker chats. They do the work. The brain routes to them and reads back
  from them.
- **Capability**: something the brain can do that is off until a project needs it (deadline tracking, reminders,
  a morning briefing, watching a scheduled job). A goal with dates switches deadline tracking on; nothing is
  always on.

## What the founder decided

- Projects first. Life features (calendar, email) come later and ask once, because they connect accounts.
- The brain runs on the Mac first and will move to the cloud. So all of its data stays in one folder that can be
  copied elsewhere, and nothing in it holds an absolute path it cannot re-derive.
- The founder talks to it through the page and Telegram first. A phone app comes with the cloud move.
- Map first, build second. No step starts before its part of this file is agreed.

## The ask policy

A needless "approve" prompt is a bug. The guard asks in four cases and in no other:

| Case | Rule |
|---|---|
| The action leaves the computer | Ask. Push, deploy, publish, send a message or email, a write to a host that is not local. A standing yes may cover a named kind (`war-room allow`). |
| Deleting | Ask, and list the items so the founder ticks which ones go. |
| Passwords and keys | Always ask. Never through Telegram. |
| Money | Always ask. Never through Telegram. |

Everything else that stays on the computer runs without asking, and the brain takes a snapshot first when the
action cannot be undone by git, so the founder can roll it back.

Open when this was written; what the guard does now is under "Where it stands":

1. Folders that a build makes again (`out`, `dist`, `node_modules`, temp folders) do not count as deleting.
2. `git push` to the founder's own repository counts as leaving the computer: it asks unless a standing yes
   covers it.

## The page

Three tabs. Each answers one question, and every section heading is that question.

| Tab | Question | Holds |
|---|---|---|
| Today | How are things, and what do I do next? | One sentence written by the brain. Then the next thing that needs the founder, one at a time: what it is, why it needs them, what happens after the tap. Then who is working on what right now. |
| Projects | How far is each project? | A list of projects. Inside one: its goal, percent, and milestones grouped as *working on*, *late*, *next*, *done*, with the chats working under each. The full chat list lives one level deeper, never on the first screen. |
| Talk | I want to tell it something | One thread with the brain. The founder writes or speaks; the brain says which project and which chat it handed the words to, and reports back. Approvals, briefings and files arrive in the same thread. Telegram shows the same thread. |

Rules for all three:

- The same thing asked many times is one item with a count. A scheduled job that asks the same question on every
  run is one item.
- A chat that is idle is not "waiting for you". Only a chat whose last turn ended with a question to the founder
  is.
- Runs of scheduled jobs are folded away by default.
- The page never reloads whole. The server pushes changes and the page patches the part that changed.
- Numbers come from what chats actually did, never from a plan nobody keeps up to date.

## Which model does which work

The founder pays for every run, so the brain picks the cheapest model that does the job well and moves up only
when it has to. Four tiers, named by job, mapped to model ids in one place (`models.json` in the brain folder),
so a new model is a one-line change:

| Tier | Default model | Relative price | Used for |
|---|---|---|---|
| small | `claude-haiku-5-5` | about 1/80 | Sorting a message to a project, one-line "doing what now" summaries, the Today sentence, the morning briefing, merging repeated asks, watching a job, the widget |
| standard | `claude-sonnet-5-5` | 1/4 | Most building from a clear task: features, tests, pages, docs, routine fixes |
| strong | `claude-opus-5-5` | 1/2 | The commander's planning, hard bugs, work across many files, checking risky work |
| top | `claude-fable-5-2` | 1 | Mapping a large design, and work that failed at strong |

Relative price is the list price of the model against the top tier, as of December 2026.

Rules:

1. **Start low, move up on failure.** A task starts at the tier its kind maps to. After two failed checks at one
   tier it moves up one, and the page says so. It never moves up silently past strong: reaching top asks the
   founder once per task, because that is the costly one.
2. **Floors.** Some work never runs below strong, whatever it looks like: anything that changes the guard or the
   ask policy, anything that handles secrets or money, and deciding what a delete list contains.
3. **The checker is not the doer.** Work is checked by a different run, and for floor work by strong at least.
4. **Write it down.** Every run the brain starts adds a line to `usage.jsonl`: task, kind, tier, model, passed or
   failed, moved up or not. Step 6 reads this to learn which kinds can start lower.
5. **The founder can pin.** A project, a role or one task can be pinned to a tier, and a pin beats the table.

What this can and cannot reach:

- Runs the plugin starts itself (worker chats, debates, the brain's own thinking) take the model it passes. Today
  `create_task` carries a hint ("strong" or "cheap") and `hire` stores a model per role; the tiers replace both
  and keep reading the old values ("cheap" reads as standard).
- A chat the founder opened in the Claude app runs on the model picked there. The plugin cannot change it. The
  page shows each chat's model and flags a chat doing small work on the top tier, so the founder can switch.

## The steps

Order matters: quiet first, because every later step adds things that could ask.

### Step 1. Quieter

Fewer asks, and the ones that remain reach the founder's phone.

- Guard follows the ask policy above. Work parked on `feat/v0.22-quiet-phone` already removes the common false
  alarms (rebuildable folders, listing or copying env files, demo and test env files) and fixes a missed
  `git clean -fdx`.
- Delete chooser. A delete request carries its items (path, kind, size). The page lists them with ticks. The chat
  is told which were approved and deletes those; the guard checks each delete against the approved list.
- Snapshot before acting. Before a local change git cannot undo, keep a copy: for tracked files a commit object
  under `refs/warroom/snap/<time>` (made with `git stash create`, the tree is not touched); for other files a
  copy under `.warroom/snapshots/<time>/`, skipped with a log line above 200 MB. Kept 7 days. `war-room undo`
  lists and restores.
- One ask, once. The same reason from the same source is one request with a count.
- Do not let a request die unseen. Push once shortly before it expires; an expired request stays listed as
  missed.
- The "needs you" part of the Today tab, served to the phone behind a private link (the parked `hub.mjs`,
  reshaped to the page design above). Tap twice to approve.
- Tests for the phone page and the `phone` command, which have none yet.

Done when: a week of normal work in a real project shows asks only from the four cases, and every one of them
appeared on the phone.

### Step 2. Clear to read

The Today and Projects tabs, with live numbers.

- Each chat reports one line on what it is doing, taken from its own hooks (prompt, tool use, stop). No model run
  is needed for the line itself; the small tier shortens it only when it is long.
- A chat is tied to a milestone by the commander's assignment when there is one, else by the small tier sorting
  it, shown as a guess the founder can correct.
- Percent stays "checks verified". Next to it the page shows activity, so a project with real work and no
  verified checks does not read as dead.
- Server-sent events from the page server; the page patches sections. No polling reload.
- The Today sentence is written by the small tier and written again only when the facts under it change. With no
  model run available it falls back to a plain template.

Done when: the founder opens the page and can say what is happening and what they must do, without scrolling a
chat list.

### Step 3. One brain

- The brain folder: profile of the founder (capped in size), cross-project memory, the project list, priorities,
  the ask policy, `models.json`, `usage.jsonl`. One folder, movable.
- Every `.warroom/` registers itself with the brain when a chat starts there. Nothing moves out of the projects:
  their memory, goals and approval history stay where they are and the brain indexes them.
- The page gets the project picker and an "all projects" view. The phone page of step 1 becomes this page.
- Model tiers, first slice: `models.json`, the tier table, tiers used for every run the plugin starts, each
  chat's model shown on the page.

Done when: two projects show on one page, and a fact told to the brain in one project is known in the other.

### Step 4. Talk

- One inbox thread in the brain folder. The Talk tab reads and writes it.
- Telegram bot, run from the Mac by long polling. Only the founder's own chat id is answered. The bot token is a
  key: stored outside the repo with owner-only access, set up by the founder. Message content passes Telegram's
  servers, so passwords and money never go through it.
- Routing. The small tier sorts each message: which project, and whether it is a question, an instruction, a note
  or an answer to an ask. Questions are answered from memory. Instructions go to that project's commander, and
  the reply comes back to the thread when the commander reports.
- Approvals can be answered in the thread, except the two that never go through Telegram.
- Files (reports, screenshots) are delivered into the thread.

Done when: from the phone, away from the Mac's network, the founder tells one project to do something and gets
the result back in the same thread.

### Step 5. Works by itself

- Morning briefing across projects, small tier.
- Self-checking: every finished task is checked by a different run before it counts, per the model rules.
- Stop after repeated failure: three failed tries at the same task stops it and tells the founder, instead of
  looping.
- Capabilities switch on from need: dates on a goal start deadline tracking; a scheduled job failing twice starts
  a watch on it.
- Model tiers, second slice: moving up after failed checks, and the usage log.

Done when: a task that fails is caught by the check, retried one tier up, and the founder reads about it in the
briefing rather than discovering it.

### Step 6. Learns

- A way of working that succeeded can be saved as a procedure, only with the founder's yes.
- Memory is tidied: entries go active, stale, archived; each store has a cap.
- Model tiers, third slice: the usage log proposes which kinds of task can start a tier lower. The founder
  approves the change.

### Later

Move the brain folder to the cloud so it works with the Mac off; the Mac becomes one of its hands. A phone app
replaces the private link.

## How a step gets built

- One step, one branch, one pull request. `npm test` green before the pull request. The founder says when to
  merge.
- The builder reads this file and the step's section, then builds. If the section turns out wrong, stop and say
  so before working around it.
- Suggested model for building War Room itself:

| Step | Build with | Check with |
|---|---|---|
| 1 | strong for the guard, the delete chooser and snapshots; standard for the page and tests | strong, a fresh chat |
| 2 | standard | standard |
| 3 | standard | strong for the registry and anything that reads project data |
| 4 | standard | strong for the Telegram side |
| 5 | strong for checking and stopping; standard for the rest | strong |
| 6 | standard | strong |

The top tier is for remapping a step whose design proved wrong, not for building.
