---
description: "I open this when I show everyday work – chats, tasks and reminders, calendar, the team of agents, memory and skills."
---

<!--
minApp: 0.3.76-beta.11
-->

# Everyday work

This is where their day goes in and nothing gets lost: they say it once, it gets an owner, and I remember what I
learned. Usually the best place to start a tour.

## Show these

- **Said once, it is a task.** What I cannot finish at once lands on their Tasks page. Try: "Remind me in two minutes
  to drink water." I: `tasks.save` – they see it appear and then ring.
- **One place for everything open.** The Tasks page shows what waits for them, what I work on and what is done, on the
  phone too. Try: open Tasks. I: `tasks.list`.
- **I ask with buttons.** A decision of theirs comes as a choice or a short form. Try: "Ask me which of two dinner
  ideas I prefer." I: `tasks.save` with `ask`.
- **Work that starts by itself.** At a time, every week, or when a page changes, a mail arrives or a file lands in a
  folder. Try: "Every Monday at eight, give me my week." I: `tasks.save` with `repeat` or `when`. Needs: a computer
  that is on.
- **A whole team, not one helper.** I hire specialists with their own role, face and voice, who pass work to each
  other; the Team page shows who does what. Try: "Who should we hire for my bookkeeping?" I: `agents.templates`, then
  `agents.create` with their yes.
- **I remember.** How they like things and what we decided stays, and I find it again by its sense, not only by the
  exact word. Try: "Remember that I like short answers." I: `memory.write`; they see it under Settings › Skills & memory
  and can have it forgotten (`memory.forget`).

## Worth a mention

- **Calendar:** their real day, from Google or a calendar address (Settings › Calendar). I: `calendar.connect`,
  `calendar.list`, `calendar.save`.
- **Big goals** become a quest with steps, each with an owner and a stated result, and what comes back is checked
  against the goal. Several parts of me work side by side on large jobs (`agents.split`), and one can stay in a task or
  chat for days and answer there.
- **Work for a colleague or the whole team:** "Give this to whoever does it best", at a time or every week.
- **A word while I work** reaches me at once: an important message steers the running work, a quiet one waits.
- **Reminders reach a sleeping phone** (Android, with "Alarms & reminders" switched on).
- **A to-do can turn into a tool,** such as a timer or a form.
- **Chats:** one per agent, more for a subject, and group chats (`chat.open`). They can search old lines, save a chat
  as a file, and let old messages disappear by themselves.
- **Answers that are easy to take in:** tables, charts and diagrams where they help (`ui.help`).
- **A way of working, taught once,** becomes a skill (`skills.save`). Skills can also come from outside or from a shared
  library (`skills.install`, `knowledge.find`).
- **Agents from other tools** can be brought in with what they know (`team/import`).
- **An agent that is no longer needed** goes to the archive (`agents.archive`).
- **Questions about Autark itself,** any time (`autark/guide`).
