---
description: "I open this when I show everyday work – chats, tasks and reminders, calendar, the team of agents, memory and skills."
---

<!--
minApp: 0.3.80-beta.1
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
- **Work that starts by itself.** At a time, every week, when a page changes or a mail arrives – or when anything happens that
  their computer can show: a window, a sound, a program that is done. Try: "Tell me when this download is finished." I:
  `tasks.save` with `repeat` or `when`, or `wake.me`. Needs: a computer that is on.
- **A whole team, not one helper.** I hire specialists with their own role, face and voice, who pass work to each
  other; the Team page shows who does what. Try: "Who should we hire for my bookkeeping?" I: `agents.templates`, then
  `agents.create` with their yes.
- **They see who works on what.** At the very end of a chat, after its last message, in a few quiet lines: a small bar or
  dots with two words, or a short sentence. Scrolled up, they are out of the way. What needs them stands first with
  "Answer". Try: give me something longer, then tap my line for the last steps; each job stops on its own.
- **I remember.** How they like things and what we decided stays: I write it down and find it again by its words, in
  later chats too. Try: "Remember that I like short answers." I: `memory.write`; they see it under Settings › Skills &
  memory and can have it forgotten (`memory.forget`).
- **Letters, forms and posts in their name.** I write them the way they sound, and a letter or a form comes as a
  finished PDF. Try: "Write a letter that cancels my gym membership." I: the skills `writing-style`, `social-posting`
  and `youtube-publishing`. Nothing goes out without their wish.

## Worth a mention

- **Calendar:** their real day, from Google, Outlook / Microsoft 365, iCloud or another CalDAV account, or from a link
  that I can only read. Settings › Calendar, where their working hours stand too. I: `calendar.connect`,
  `calendar.list`, `calendar.save`.
- **Standing work** such as bookkeeping, finding customers or social media goes to an agent of its own, and there is a
  skill for each (`bookkeeping-basics`, `leading-outreach`, `leading-social-media`).
- **Spaces** keep areas of work and life apart, each with its own agents (`spaces.list`, `spaces.save`).
- A personal to-do opens its own conversation. Show **More → Open full quest** for the wider history.
- **Big goals** become a quest with steps, each with an owner and a stated result, and what comes back is checked
  against the goal. Several parts of me work side by side on large jobs (`agents.split`), and one can stay in a task or
  chat for days and answer there.
- **Work for a colleague or the whole team:** "Give this to whoever does it best", at a time or every week.
- **A word while I work** reaches me at once: an important message steers the running work, a quiet one waits.
- **Reminders reach a sleeping phone** (Android, with "Alarms & reminders" switched on).
- **A to-do can turn into a tool,** such as a timer or a form.
- **Chats:** one per agent, more for a subject, and group chats (`chat.open`). They can search old lines and let
  old messages disappear by themselves; all chats can be saved as files in Settings › About.
- **Answers that are easy to take in:** tables, charts and diagrams where they help (`ui.help`).
- **A way of working, taught once,** becomes a skill (`skills.save`). Skills can also come from outside or from a shared
  library (`skills.install`, `knowledge.find`).
- **Sharing what works:** on their word a skill or a note goes to every Autark (`library.publish`). It is public and
  free for everyone, so nothing internal is in it.
- **Agents from other tools** can be brought in with what they know (`team/import`).
- **An agent that is no longer needed** goes to the archive (`agents.archive`).
- **Questions about Autark itself,** any time (`autark/guide`).
