# Tasks – their own place, apart from chats

**Status 02.12.2026: built.** P1–P8 are merged into round Schlank (f6537565): a task's room is found by its task (P1),
tasks never enter chats and a colleague reads a task by being in it (P2+P3, migration 117), one log per task (P4), the
Tasks page as the work surface – one field through `tasks.addLine`, the assistant by default, Needs you · Yours ·
Working · Waiting · Done today, one `TaskView.tsx` (P5), a live chip instead of a card and no message threads (P6,
migration 119), every door names its origin (P7), paused as a wait, the ring stored once, one repeat form (P8,
migration 118). `tasks.quickCreate` is no RPC door (the one intake is `tasks.addLine`). The rest of this file is the
design as written on 29.11.2026; §1 describes the code before the rebuild.

Design plan, 29.11.2026. Paths are under `apps/desktop/src` unless they say otherwise.

The owner, condensed: a task is like "new chat" in Claude Code or Codex – you go in and give a job. Chats are where you
talk with people and agents; a task is where you give work. Often you want nothing back, you do not want to switch
between agents, you work in one text field; when the AI needs you, you pick that task and it comes to you. Tasks are
not really tied to chats (the same agents work in both). Tasks need an ID system like the chats'. Today's design and the
way you work in it "is not good". Message threads were built on request and never used. A to-do sent from the phone
bubble lands in a chat today – "those are tasks, not chats".

---

## 1. Today in brief

**The row.** `shared/model/tasks.ts`: one row per task, kind `quest` (a goal that holds to-dos, one level) or `todo`.
Stored states `open · waiting · done · dropped`; "working" is a live run (`TaskView.running`, never stored). Id
`task_` + 8 random characters (`shared/ids.ts`), the same form as a chat's `ch_…`. Writes: `runtime/tasks/service.ts`;
creation `tasks/create.ts`; giving `tasks/give.ts`; owner moves and pause `tasks/owners.ts`; who hears what
`tasks/lifecycle.ts`; the agent's four commands `runtime/tools/builtin/tasks*.ts`.

**Five ties between a task and chats:**

| # | Tie | Where | What it does |
|---|---|---|---|
| 1 | `tasks.conversation_id`, the hand-over chat | `tasks/create.ts:66-75` (inherited from the quest), `tools/builtin/util.ts:104` (an agent's `tasks.add` in a chat turn takes that chat), `agents/turn-prepare.ts:131` (the owner's turn runs in that chat), `people/access.ts:135-160` (a colleague reads the task through that chat) | the work happens "in" some chat |
| 2 | Anchor message of kind `task` + `tasks.message_id` | `tasks/create.ts:144, 152-172` – posted after the insert; when the post fails the row is deleted again; `tasks/lifecycle.ts:168-172` (tombstone line on removal); `ui/tasks/TaskMessage.tsx` (the card) | a card in the chat |
| 3 | The task thread: a conversation whose id is the task id | `tasks/thread.ts`; the prefix check `isTaskThread` (27 hits in 13 files), `LIKE 'task\_%'` in `chat/conversation-repo.ts:87` and `tasks/thread.ts:158`; `chat/delivery-route.ts:137, 223` | every quest and every to-do has its own history |
| 4 | `ledger.givenIn` | `tasks/create.ts:118`, `tasks/give.ts:159-161`, `tasks/lifecycle.ts:145-150`, `tools/builtin/tasks.ts:189, 293` | a third chat where the giver hears the end |
| 5 | The work room | `chat/direct.ts:129-135 workRoomFor`; `tasks/owners.ts` `joinChat` 46-57, `moveTaskChat` 109-125, `routeOwner` 132-146, `successorRoom` 153-166; `tasks/create.ts:77-83, 112` | agent work moves into the giver's 1:1 with the receiver; agent–agent 1:1s appear; schedules move along |

Smaller followers of the hand-over chat: `tasks/owners.ts:238-255 onPersonLine`, `tasks/transitions.ts:78`,
`tools/builtin/chat-update.ts:67`, `people/task-rules.ts` rule 1 (a colleague's work moves into a 1:1).

**State quirks.**
- Paused is a magic string: `status 'waiting'` + `waitingOn {on: 'who', why: 'Paused by you'}`
  (`shared/model/tasks.ts:179-183`; 39 reads in 15 files go through `isPaused`).
- The ring is recorded twice: the kv mark `tasks/ringsTo` per PC and `ledger.ringedAt` on the synced row
  (`tasks/watch.ts:42, 197-209`).
- Three repeat forms: a schedule's `ScheduleSpec` (cron, every, times, days – `shared/model/tasks.ts:191`), a timer
  widget's `repeat: daily · weekdays · weekly` (`TODO_REPEATS` `tasks.ts:167`, `shared/blocks/catalog.ts:125`), and
  `tasks.remind`'s repeat words (`tools/builtin/tasks-remind.ts`, `schedules/when.ts specFromWhen`).

**How the person works today.**
- The Tasks page (`ui/tasks/TasksPage.tsx`): day line, the input line, "For you" (own to-dos), "Done today", "At work"
  (all agent work in one closed line), the calendar or a detail on the right, quests in the sidebar (`QuestNav.tsx`).
- The input line (`TaskInput.tsx` → `tasks.quickCreate`, `runtime/tasks/quick.ts:51-71`) makes the person's **own**
  to-do first and then wakes their assistant to sort it. Handing a job to an agent is `+` › Send to… (`RecipientMenu.tsx`).
- A detail (`TodoDetail.tsx`, `QuestDetail.tsx`) shows the thread at its bottom in a small box (`ui/chat/TaskThread.tsx`,
  "Write to <lead> about this…"). Each to-do in a quest has a separate thread of its own.
- Work given in chats shows as cards there (`TaskMessage.tsx`) and often runs in an agent–agent 1:1 the person never opens.
- The phone bubble posts a line into the chat used last (`apps/android/.../phoneuse/BubbleChat.java`, `messages.send`):
  no task. The float bar and the chat's `/todo` make the person's own to-do.

**Why it feels wrong.**
- A job has no single home: its card in one chat, the work in a 1:1 between agents, its history in a thread, the
  giver's report in a third chat.
- Typing a job makes a to-do for yourself; giving it to someone is an extra menu.
- To follow work you open agents' chats one by one; the task's own log is a small box under a detail.
- Code branches on the id's prefix (`task_`): a second meaning of the id, and in the way of the short ids.

---

## 2. Target model

### 2.1 What a task is

**A task is a job given to someone, with its own place.** Chats are where people and agents talk; tasks are where work
is given and done. The same agents work in both.

A task has: its id, a title, a brief (notes), an owner (an agent, the person or a colleague), who gave it, a state, at
most one level of parts, one log (the lines of the person and the agents, quiet event lines, asks) and a result.

- A task never lives in a chat and never moves into one: no card is posted, nobody is seated in a chat, no 1:1 is made
  for work. The five ties of §1 go; the log (tie 3) stays and becomes the task's one place.
- **One log per task.** The top task's room holds every line of the job; a part writes into it (its lines show the
  part's title). A part has no room of its own.
- Where a task came from is its `origin` (typed, phone, chat `<id>`, mail, schedule – `shared/model/origin.ts`, a new
  keyed source `chat:<id>`): a fact, never a place.
- An agent's turn on a task runs in the task's room: it reads the room's new lines, its live bar shows there, and its
  `<chat to="<task id>">` lines land there.
- In code, `quest` and `todo` stay for now; the person sees "task" and "parts" (Q4).

### 2.2 IDs

- A task's id is the id every new thing gets. Today `task_` + 8 characters; with step 2 of the simplify plan
  (`.local/einfach-20261129/PLAN.md` §3) it becomes `user.device.counter`, e.g. `1.3.58` = user 1 (the CEO) on device 3
  (his phone), his 58th entry there. Two offline devices never collide. An id never changes: old `task_…` ids stay valid
  forever, nothing is renumbered, no mapping table.
- The room has the task's id (as today): one id, no second. Its lines have ordinary line ids.
- Parts are tasks with their own ids and `parentId`.
- Nothing branches on the id's form: "is this a task's room?" means "is there a task with this id?" (P1). That lets
  the short ids arrive later without touching tasks again.
- The AI reads each id once in its task lists and uses it as-is: `tasks.update {id}`, `<chat to="…">`, `tasks.list {id}`.

### 2.3 States

| The person sees | Stored | Who moves it |
|---|---|---|
| Working | `open` + a live run (`TaskView.running`, never stored) | the dispatcher |
| Needs you | a wait on the person, or an open part of the person that is due – one rule, `shared/model/todo-later.ts needsYou`, for badge, list and push | the owner asks; the person answers |
| Waiting | `waiting` + `waitingOn {on: who · task · outside, why}` | the owner |
| Paused | `waiting` + `waitingOn {on: 'paused', who}` – a kind of wait, no magic string | the person's Stop and Resume |
| Open | `open`, nothing running | – |
| Done · Dropped | `done` · `dropped` + result | the owner, the person, the verifier |

### 2.4 Giving a task

- **One field** at the top of the Tasks page (computer, side pane, phone): "What should be done?" Typed or dictated,
  files and screenshots, time phrases marked as today (`shared/text/when.ts findTimes`).
- **One chip says who gets it.** Default: the person's assistant (`day/assistant.ts`), which does the job or splits and
  hands it on (Q1). The chip offers an agent, a team, a colleague, or "Only me" (the person's own to-do, as today).
- Enter: the task stands at once (a retry with the same `clientId` answers the first), its first log line is the
  person's words with the files, and the receiver is woken once. The person goes on with their day.
- **Every door is the same intake** (`tasks.quickCreate`): the Tasks field, the phone bubble, the float bar, a calendar
  slot, the chat's `/todo`, and "New task from this message" in a chat message's menu.

### 2.5 Working in a task

- **The list:** Needs you (count and push), Working, Waiting and Paused, Done today. The person's own to-dos with a time
  stay on the calendar as today.
- **A task opens** in place of the calendar (on a phone as its own view): its head (title, owner, state, done-when,
  n of m parts), its parts with owners and waits, the log, and at the bottom **the same field**, now "Write in this
  task…". A line there goes to the task's owner (`chat/delivery-route.ts` already routes a task room's line to its
  owner); `@name` reaches anyone else in it. The person never picks an agent to talk to.
- **Quiet by default:** an agent's progress line in a task is silent for the person (no dot, no push) unless it asks,
  `@`mentions them or is marked `push` (Q5). The end tells whoever gave the task, once.
- Stop, Resume, Give to, Done, Drop stay in the head's menu (`ui/tasks/task-menu.ts`).

### 2.6 Getting asked

- An agent that needs the person adds a part for them – `tasks.add` with `ask`, or an ask block in its line in the
  room. The widget shows in the log where it was asked, the task moves to Needs you, the person gets one push.
- The person picks the task from Needs you; it opens at the question; they click the widget or type in the one field.
  The answer is their line in the room and the asker is woken (`tasks/answer-receipt.ts`, now aimed at the room).
- An ask written in a chat stays in that chat – that is talking. An important one still becomes the person's to-do; it
  points to its message by `message_id` alone (the chat is the message's own).

### 2.7 How agents pass it on

- **Give** = `tasks.update {for}`: the owner changes, one event line ("Max → Ida") in the room, the new owner joins the
  room as lead and is woken on the task, the giver hears how it ends. Nobody gets a 1:1; no schedule moves.
- **Split** = `tasks.add {quest: <task>, for, after}`: a part with its own owner and order (`tasks/depends.ts`). Each
  part's owner is woken on its part and writes into the task's room; the last part ending wakes the task's owner
  (`tasks/transitions.ts`, as today).
- **"team"** = `pickOwner` (`tasks/give.ts`), unchanged. An archived owner's work goes to its successor
  (`owners.ts handOver`) without the 1:1 move.
- **A task started from a chat:** an agent that starts a task because of a person's chat line records that person as
  its giver (`assignedBy`): the task is in their list, its first log line quotes the chat line (`keepPersonLine`, with
  `LINE_ELSEWHERE` for people who do not read that chat), and they hear its end. The agent says in the chat, in its own
  words, which task it started; the UI draws a task id in a line as a live chip (title, state).

### 2.8 Walk-through A – a quick to-do from the phone bubble

1. The person reads a supplier's page on the phone, holds the bubble and says: "Order the 40 mm screws, and check
   whether another shop has them cheaper." Lifting the finger takes the screenshot and ends the recording.
2. The phone hears the words (`voice.transcribe` as today) and sends `tasks.quickCreate {text, attachments: [shot],
   clientId, origin: phone}` – no target, so it goes to the assistant. Offline, the post waits in the outbox under its
   client id and goes out later; a resend answers the first task.
3. Task `1.3.58` "Order the 40 mm screws…" stands, owner Mia (the assistant). Its first log line is the person's words
   with the screenshot. The bubble shows "✓ Task 58 → Mia" and folds back to the dot.
4. Mia's turn runs in the room. She splits it: part "Order the 40 mm screws" for the person ("Only me": paying is
   theirs), and part "Compare prices for 40 mm screws" for herself. One event line each.
5. Mia finishes her part: her result line in the room says the cheapest offer and where. That makes the person's part
   due: the task moves to **Needs you**, the phone gets one push "Order the 40 mm screws – cheapest at …".
6. The person opens the Tasks tab, taps the task, reads Mia's line, orders, taps Done. The task ends; nothing ever
   appeared in a chat.

### 2.9 Walk-through B – a bigger job to the manager, split into parts

1. At the computer the person types into the field: "Get Windows code signing done: buy a certificate, sign the build,
   test the installer on a clean VM." Chip: Max (Manager). Enter → task `1.1.204`, owner Max, state Working.
2. Max writes the plan (`tasks.update {plan}`) and makes three parts: "Pick and buy the certificate" for the person
   (a choice ask with two offers), "Sign the build" for Ida (DevOps) after part 1, "Test the installer on a clean VM"
   for Tom (QA) after part 2. Three event lines; no chat, no 1:1 between Max and Ida.
3. The task shows under Needs you: "Pick the certificate: A (…) or B (…)". The person opens it, picks B in the log.
   Part 1 ends; Ida is woken on her part (`depends.ts`).
4. Ida works; her lines land in the task's room. She needs the certificate's password: she adds a part for the person
   with a secret form. Needs you again, one push. The person fills it in the log; the value goes into the secrets
   catalog as today; Ida goes on.
5. Ida hands her part to Leo because the build server is his (`tasks.update {for: Leo}`): one line "Ida → Leo"; Max,
   who gave it, will hear how it ends.
6. Tom tests and finishes his part with evidence. The last part ending wakes Max; Max checks the done-when, the
   verifier runs once, Max closes the task with its result. The person gets one notice: "Done: Windows code signing".
7. All the way through, the person typed in one field, never switched agents, and read progress only when they opened
   the task.

---

## 3. Message threads: remove

**Today.** A message thread is an ordinary conversation with `settings.anchorId` + `settings.parentId`
(`runtime/chat/children.ts` `threadOf` 27, `keepThreadOf` 79, `openThread` 90-112). It starts from "Start thread" /
"Open thread" in a message's menu (`ui/chat/MessageActions.tsx:70-74`; on the phone behind the message's ⋯ button),
opens in the chat's side panel (`ui/chat/ChatSidePanel.tsx`, the `'thread'` panel in `ui/lib/shell-state.ts:11-57`; a
bottom sheet on the phone), shows "n replies" under the message (`MessageItem.tsx ThreadLink`, `chat/summary.ts:42`,
`message-repo.ts:183-191`), and has an agent tool `chat.thread` (`tools/builtin/chat-tree.ts`) plus two rules in
`resources/skills/team-coordination/SKILL.md`. About 220 production lines and 80 test lines exist only for it.

**Recommendation: remove it.**
1. The owner never used it.
2. A side topic that needs work is now a task ("New task from this message" takes the message's place in that menu);
   a side talk is a reply or a sub-chat ("Put under…", which stays).
3. It shares `parentId`, `isThread` and the thread panel with sub-chats and task rooms – three meanings on the same
   fields. Without it each field has one meaning.
4. Agents lose one tool and one rule.

**What stays:** sub-chats (`parentId` alone, `children.ts setParent`), the panel component as the task-room view
(`ui/chat/ThreadPanel.tsx` without its anchor quote), `chats.thread {taskId}`, `threadNews`.

**Data:** every existing thread becomes a plain sub-chat under its parent by dropping `anchorId` – exactly what
`keepThreadOf` does today when an anchor message is deleted. Members and lines stay. Stored `'thread'` panel values in
the browser drop out once the validator stops accepting them. Exported `chat.json` files keep a harmless `anchorId`.

---

## 4. Migration

- **Ids:** none are rewritten. New ids follow the global switch to short ids (simplify plan step 2) when it lands.
- **Hand-over chat → origin:** a task with `conversation_id` and no origin gets `origin {source: 'chat:<id>'}` and loses
  `conversation_id` – except a to-do made from an ask block (`client_id 'blk:…'`) until P6 finds those by `message_id`
  alone. A row from an older PC that still carries `conversation_id` is read as its origin (one helper, `originOf`).
  The column itself goes with the sync rebuild (simplify plan step 3).
- **Cards already in chats** stay as history and draw as the task chip (they already read the live task). No new card
  is made; the removal tombstone goes.
- **Task threads:** a top task's thread is its room – nothing to do. A former to-do thread (the id of a part) stays
  readable: the part's detail shows "Earlier lines" from it; new lines go to the task's room. No line is moved, so seq
  numbers and sync stay untouched.
- **Work rooms:** the 1:1s the work room made stay ordinary chats. A one-time list for the owner names the agent–agent
  1:1s that hold only task cards and status lines, so they can be archived; nothing is deleted.
- **`ledger.givenIn`:** no longer read or written; it drops off a row at its next save.
- **Paused:** rows waiting with why "Paused by you" get `waitingOn.on 'paused'`; `isPaused` also reads the old form
  for rows an older PC still sends.
- **Message threads:** `anchorId` dropped (§3).
- **Numbers:** one migration per package that needs one (P2, P6, P8), each the next free number (116 at the branch
  base). Parallel branches may collide; the integrator renumbers.
- **Devices:** all PCs of a company update together; the old-form reads above cover a PC that lags a day.

---

## 5. Implementation packages, in order

Rough sizes are production lines changed (tests extra). "Collides" names files on the current do-not-edit list.

**P1 – A task's room is found by its task, not by its prefix.**
Goal: one function `isTaskRoom(id)` = "a task with this id exists" (runtime: `tasks.get`; UI: the task cache, plus a
computed `task: true` on chat summaries). Replace the `isTaskThread` prefix check (27 hits) and the two
`LIKE 'task\_%'` queries by a join with `tasks`. Files: `shared/model/chat.ts`, `runtime/chat/{conversation-repo,delivery-route,delivery,
titles}.ts`, `runtime/agents/chat-out.ts`, `runtime/context/split-section.ts`, `runtime/pwa/person-push.ts`,
`runtime/tasks/thread.ts`, `runtime/tools/builtin/tasks-util.ts`, `shared/text/manager-chat.ts`, `ui/chat/{threads.ts,
MessageItem.tsx}`, `ui/lib/{chat-naming,router}.ts`. Size: ~15 files, +60/−40. Risk: low. Removes: the id-form
dependency. Collides: none.

**P2 – Tasks never enter chats** (ships together with P3).
Goal: ties 1, 2, 4, 5 go; a task turn runs in the task's room; origin records the chat. Files: `runtime/tasks/{create,
give,owners,lifecycle,transitions,service,space,views}.ts`, `runtime/chat/direct.ts` (`workRoomFor`), `runtime/agents/
turn-prepare.ts`, `runtime/tools/builtin/{tasks,tasks-util,util,chat-update}.ts`, `runtime/context/{quest-text,
task-text}.ts`, `shared/model/{tasks,origin}.ts`, migration (next free number). Tests: `test/unit/tasks/work-room.test.ts`
goes; `chat/work-follows-task`, `chat/live-handed`, `tasks/card-level`, `tasks/give-watch` are rewritten. Size: ~20
files, −450/+150. Risk: high – delivery, agent context, the person's notices; prove it with the two walk-throughs as
tests. Removes: `anchorTask` and its compensating delete, `chatFor`, `workRoom`, `joinChat`, `mayBringIn`,
`moveTaskChat`, `routeOwner`'s move, `successorRoom`, `workRoomFor`, `givenIn`, the removal tombstone. Collides:
`runtime/tasks/watch.ts` passes `task.conversationId` to `tell` – needs change in `tasks/watch.ts`: drop that argument.

**P3 – A colleague reads a task by being in it.**
Goal: a colleague reads a task when they are a party or a member of its room – no longer through a hand-over chat; a
colleague's work no longer moves into a 1:1. Files: `runtime/people/{access,task-rules,rpc-tasks}.ts`,
`runtime/tasks/thread.ts`, `runtime/tasks/quick.ts` (Send to a person without `directChat`). Size: ~5 files, ±120.
Risk: medium-high (who sees what) – tests per rule. Removes: rule 1 of `task-rules.ts`, the chat branch of
`readsTask` / `readableTasksSql`. Collides: none.

**P4 – One log per task.**
Goal: a part's lines, events and asks go into its top task's room; `<chat to="<part id>">` lands there too; a part
shows "Earlier lines" from an old thread of its own. Files: `runtime/tasks/thread.ts` (room = `parentId ?? id`),
`runtime/agents/chat-out.ts`, `runtime/tasks/service.ts line()`, `runtime/context/quest-text.ts questSnapshot`,
`ui/tasks/TodoDetail.tsx`. Size: ~6 files, +80/−60. Risk: medium. Removes: per-part threads. Collides: none.

**P5 – The Tasks page as the work surface.**
Goal: §2.4–2.6 on screen: the one field (new task, or a line into the open task), the receiver chip with the assistant
as default, the lists Needs you · Working · Waiting · Done today, the task view (head, parts, log with asks in place,
the same field at the bottom), agents' progress quiet for the person. Files: `ui/tasks/{TasksPage,TaskInput,
LineExtras,RecipientMenu,ForYou,AtWork,page-model,page-state,page-actions,input-model}.ts(x)`; `TodoDetail.tsx` and
`QuestDetail.tsx` merge into one `TaskView.tsx`; `ui/chat/TaskThread.tsx` becomes the room view; `runtime/tasks/quick.ts`
(default receiver); `runtime/agents/chat-out.ts` (an agent's line into a task room is posted quiet unless it asks,
`@`mentions a person or says `push`). Size: ~15 files,
+600/−700. Risk: medium (how it feels) – show the owner a build before polishing. Removes: "For you" vs "At work" split,
the small thread box, two detail views. Collides: `ui/chat/ThreadPanel.tsx`, `ui/styles/chat.css`, `ui/pwa/*` (the
phone's Tasks tab), `ui/main.tsx` – do those parts after that session commits; `ui/lib/store.ts` only if the task store
must change (avoid: `ui/tasks/task-cache.ts` is separate).

**P6 – The chat side: a chip instead of a card, and no message threads.**
Goal: a task id in a line draws as a live chip; old cards draw as the chip; "Start thread" becomes "New task from this
message"; message threads go (§3); block to-dos are found by `message_id` alone. Files: `ui/tasks/{TaskMessage.tsx →
TaskChip.tsx, compact-task.ts}`, `ui/chat/{MessageActions,MessageItem,ChatSidePanel,ChatHeader,threads}.ts(x)`,
`ui/lib/shell-state.ts`, `ui/styles/chat-tree.css`, `runtime/chat/{children,summary,message-repo,service}.ts`,
`runtime/tools/builtin/{chat-tree,chat,index}.ts`, `runtime/tasks/block-todo.ts`, `runtime/chat/lifecycle.ts:172`,
`resources/skills/team-coordination/SKILL.md`, migration (drop `anchorId`). Tests: `chat/children`, `tools/chat-tree`,
`test/ui/references-window`, `test/ui/reply-edit-window`. Size: ~20 files, −350/+120. Risk: low-medium. Removes: the
card, `chat.thread`, `ThreadLink`, the `'thread'` panel, reply counts. Collides: `ui/chat/ThreadPanel.tsx` (its anchor
quote) – needs change in `ThreadPanel.tsx`: drop the quote. The message-thread removal can run in parallel with P2–P5.

**P7 – The phone bubble and the float bar give tasks.**
Goal: walk-through A. Runtime: `tasks.quickCreate` takes `origin: phone | float` and puts the shots on the task's
first line (`runtime/tasks/quick.ts`, `runtime/rpc/handlers/task-center.ts`, `shared/model/task-center.ts`). Size:
runtime ~3 files, +40. Risk: low. Removes: the bubble's dependence on "the chat used last". Collides: all of the client
side – needs change in `apps/android/.../phoneuse/BubbleChat.java` and `TodoButton.java:1042` (send
`tasks.quickCreate` instead of `messages.send`; toast "Task <n> → <name>"), `TodoPost.java` (its client id becomes the
task's), and `main/float-bar.ts` (no target → the assistant).

**P8 – State without quirks.**
Goal: paused as a kind of wait (`waitingOn.on 'paused'`, migration); the ring stored once (`ledger.ringedAt` on the
row; the kv mark goes – due rings are "`at` reached and not yet rung", armed on the shared waiting blocks, no timer
of its own); one repeat
form (a task's repeat is a `ScheduleSpec`; daily · weekdays · weekly are presets that write one; `tasks.remind`'s words
produce the same). Files: `shared/model/tasks.ts`, `runtime/tasks/{owners,human,timers}.ts`, `shared/blocks/catalog.ts`,
`runtime/schedules/when.ts`, `ui/tasks/{todo-menu,schedules,repeats-title}.ts`. Size: ~10 files, ±200. Risk: medium
(rings must not fire twice or be lost). Removes: `PAUSED_REASON` as a rule, `RINGS_KV`, `TODO_REPEATS` as a stored form.
Collides: `runtime/tasks/watch.ts` (the ring) – the ring part waits for that session; the paused and repeat parts do not.

**Order:** P1 → P2 + P3 (one release) → P4 → P5 → P6 → P7 → P8. The message-thread half of P6 and the paused half of
P8 can run at any time in parallel. Each package keeps `npm run typecheck`, `npm run boundaries` and its tests green.

---

## 6. Open questions for the owner

**Owner's answers, 29./30.11.2026:** 1 yes (the assistant gets a typed job by default; "Only me" makes it the person's own
to-do). 2 decided 29.11.: the bubble sends exactly what the Tasks page's input line sends – one door, `tasks.addLine`
(Einfach-Runde; it already does). 3 yes (message threads go). 4 yes ("task" and "parts" on screen). 5 yes (quiet).
Note since this plan: the one intake is `tasks.addLine` (one task per line, times found, files on the first) – P7's
`tasks.quickCreate {origin}` means that door, not a second one; migrations take the next free number (117 at the
30.11. base, `db/migrate.ts`).

1. **Who gets a typed job by default** (Tasks field, bubble, float bar)? *Recommended: your assistant.* It does it or
   splits and hands it on; "Only me" makes it your own to-do. Today the line first becomes your own to-do.
2. **The phone bubble: a task, or a line in the chat used last?** *Recommended: a task to your assistant, with the
   screenshot as its first line.* Your 26.11. complaint was a bare to-do for you without the picture; this one goes to
   an agent and keeps the picture, and the answer stands in the task. A call from the bubble stays a call in a chat.
3. **Message threads: remove?** *Recommended: yes.* Existing ones become ordinary sub-chats; nothing is lost. "Start
   thread" becomes "New task from this message".
4. **Words: "task" and "parts" instead of "quest" and "to-do"?** *Recommended: yes, on screen;* the code keeps its
   names until a quiet moment. One word for "a job you give" matches how you describe it.
5. **How loud is progress?** *Recommended: quiet.* Agents' progress lines in a task make no dot and no push; you hear
   when a task needs you and once when it ends. Today every unread line puts a dot on the task.
