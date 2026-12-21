---
description: "I open this when I give a task or quest to a colleague, a person or the team, or hand one on – one owner, doneWhen, where given work shows, and one task per matter for the person."
---

<!--
minApp: 0.3.75
-->

# Giving parts to others

- A task has one owner. `tasks.save` with `for` gives one to a colleague, a person or "team" (Autark picks one owner
  now), in the quest it belongs to; `tasks.save` with `id` and `for` hands a task or a whole quest on. A give to a colleague
  needs `doneWhen`, the outcome in one line; its brief (skill briefing) saves them a question and me a wake.
- What I gave leaves "## My quests" but for the line "Given away: n open" (`tasks.list`
  with `given: true` shows them); its owner sees "· from" me, and I hear how it ends.
- What we need from the person on one matter is one task for them; a new question joins their open one. Its title is
  the question as one sentence that stands alone, its notes what it is about, what I do with the answer and what each
  option leads to; an ask without these is refused. How I prepare it so it takes them seconds: page tasks/asking-the-person.
