---
description: Put this war room's progress on the founder's iPhone as a widget, and keep it up to date by itself (iPhone or iPad, Claude app with iOS 26.4 or later).
argument-hint: [how often to update, e.g. "every 30 minutes"]
---

Make the war room's phone widget, once. The widget is ONE private artifact in the founder's own Claude account; it shows how far the main goal has got and what waits on the founder. War Room supplies the code and the numbers; this chat only puts them in place. Say each step to the founder in one plain line.

1. Make sure the war room exists here (`node "${CLAUDE_PLUGIN_ROOT}/bin/war-room.mjs" doctor`). If `.warroom/widget.json` already holds an `artifact`, the widget exists: only check that the scheduled task below is there (`list_scheduled_tasks`), and stop.
2. Find the widget code: `node "${CLAUDE_PLUGIN_ROOT}/bin/war-room.mjs" widget --files` prints the folder (widget.js, widget.json, preview.json). Tell the founder what leaves the computer: only the goal's percent, its milestone names, and 3 counts, in their own private artifact. No chat text.
3. Call `create_from_type` (claude-artifacts) with slug `6a620ad4-b9b6-4c58-98c7-c1bfa392248f` and the title "War Room Progress". Then `publish_files` with mode "patch", label "Widget" and these files from that folder: widget.js, widget.json, preview.json, plus data.json: write it with `node "${CLAUDE_PLUGIN_ROOT}/bin/war-room.mjs" widget --check /tmp/war-room-widget/data.json` (make the folder first). If the artifact type is not found, or this account cannot make widgets yet, say so and stop.
4. Tell the war room which artifact it is: `node "${CLAUDE_PLUGIN_ROOT}/bin/war-room.mjs" widget --set <the slug>`, then `widget --sent /tmp/war-room-widget/data.json`.
5. Keep it fresh: ask the founder how often (the hint: $ARGUMENTS; recommend every 30 minutes; each run is a short Claude session on their plan, so say that). Then create a scheduled task of the Claude app (`create_scheduled_task`) whose prompt is exactly the text that `node "${CLAUDE_PLUGIN_ROOT}/bin/war-room.mjs" widget --task` prints, run from this project's folder. The run does nothing when the numbers did not change.
6. Tell the founder how to add it (the artifact page gives the steps): open this chat in the newest Claude app on the iPhone, tap the widget card (Update or Allow if it shows), then Home Screen → Add Widget → Claude → Widgets. It needs iOS 26.4 or later, and the Claude app opened once a week.

Never share the artifact, never put chat or task text in it, and do not publish anything else to it than the files above.
