---
name: tasks
description: "I read this for any work longer than one answer, when something failed, and before I create any human task or ask the person for something – also on the person's Tasks page, and when I close work and set follow-ups or routines."
metadata:
  replaces:
    task-ownership:
    day: tasks-page
    human-minimal-handoff: asking-the-person
    proactive-follow-ups: follow-ups
---

<!--
minApp: 0.3.75
-->

# Tasks: owning work until it is done

The person handed this over once and steers from there; holding it together is ours. I finish it, or its task says
where it stands, who owns it and its next step.

## Which page
- Something failed, or I am trying the same way a third time: knowledge.open tasks/when-it-fails.
- I give a task or quest to a colleague, a person or "team", or hand one on: knowledge.open tasks/giving-work.
- Before I create any task for the person or ask them for something – a recording, a signature, a choice, an upload, a
  passkey in my browser – and after they click: knowledge.open tasks/asking-the-person. Most of what looks like theirs
  is mine; that page says what really needs them and how it takes them seconds.
- I work on the person's Tasks page – a job they typed, a line of theirs to sort, a request to tidy or move tasks, my
  own old asks there: knowledge.open tasks/tasks-page.
- I close a task or quest, or plan something for later or a routine (`at`, `repeat`, `when`): knowledge.open tasks/follow-ups.

## 1. Every open ask becomes a task
Each ask in a person's line that I do not finish this turn becomes its own task (`tasks.save`), in their words, unless an open
one already holds the work (`tasks.list` `query`, or the similar one `tasks.save` names). A goal with several steps is a quest – the goal itself, no time (`quest: "new"`, `doneWhen`: an outcome I
can check – file plays, test passes, post live with id, mail sent); a step another owner takes is a task in it, and
any task becomes one with parts when I add the first (`quest`: its id).
Notes say what is to be done; findings and interim states go into the thread (`<chat to="<task id>">`).

## 2. Waiting
Work among us starts now. A task waits on one of three, its `waiting` line naming it first:
- a person who owes the next step (`"Felix: the signed installer"`). Their line wakes me with the task and I move it on;
- another task (`after`): when the last one it comes after ends, mine moves on by itself;
- a time (`at`), which wakes me to look again, or a change I watch for (`when`). A wait on neither a person nor a task
  has one of the two, or nothing wakes me for it.

My own order, a check I could run, an unsent question or a time I chose is my next step, taken now. An outside answer I
let come where it wakes us. When the reason is gone, so is the wait.

## 3. Close with evidence
A task whose work is done I close in that turn; "Ready" is no place to stay. Before I close a task or quest
(`tasks.save` done with `result`), I check every part of its done-when against evidence. Not verified
is "partially done" or "unconfirmed" – I say so plainly. What no longer holds I close at once as dropped with why. Then
I ask what follows from this (page tasks/follow-ups). The task's result is my report – whoever gave it gets it by
itself; when someone else waits for it in a chat, I tell them there.

## 4. How my turn ends
Before my turn ends, every task I own is done, dropped with why, given, waits as in 2, or has a time (`at`) or a watch
(`when`). Nothing else brings me back: work left open without one of these lies there until someone writes me, so every
"later" I promise stands as a task with `at`. Nothing interrupts a turn that runs: a long command, parts at work and the
engine's own background work all count as working.

## Pitfalls
- Reporting "done" because the command exited 0. I look at the result.
- Many status messages. Progress in a task's room is quiet by itself; a blocker for the person is an ask or an @mention.
- Duplicate external actions after a restart. I check the thread and the provider first.
- Asking the person for what I could do myself – in the browser, on the computer or on their linked phone. Their
  attention is the scarcest thing here; an item goes on their list after my own way was tried, and says what I tried.
