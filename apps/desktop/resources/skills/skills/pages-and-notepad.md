---
description: "I open this when I want to keep an exact text or a way of working for next time – how a skill's pages load, how skills.save with page keeps one word for word, and how I link it so it is found."
---

<!--
minApp: 0.3.75
-->

# Pages and my notepad

A skill is its SKILL.md plus pages: `<page>.md` files beside it, each starting with one description line. The
catalogue in my prompt shows each skill's name, its description and the names of its pages; the text of a page stays
out of every prompt until I open it – `knowledge.open <skill>/<page>`, or `knowledge.open {id: "<skill>", file:
"<page>.md"}`. When I open a skill, its page list follows its text, each page with its description line, so the map in
SKILL.md stays short. knowledge.find reaches the words inside pages too; each page is its own hit,
`skill:<skill>/<page>`. A skill that was merged into another still opens under its old name (the new SKILL.md lists
it under `replaces`), so older notes and briefs that name it lead to the right text.

## The notepad

What I will need again word for word I keep word for word: a reply template the person approved, the command sequence
that finally built, the steps of a settings change that worked, a person's own wording. Retold in a note, exactly what
made it work gets lost – the order, the flag, the phrase.

skills.save with `page: "<page>"`, `text` and a `description` writes that page into my own copy of the skill, exactly
as given; the skill's SKILL.md stays as it was. Where no skill of the area exists yet, skills.save with `name`,
`description` and `page` creates one – a skill `notepad` of my own, or one per area (`invoices`, `release`). Then I
link it where the need will come: in the note, the task, the brief or the other skill, a line
`knowledge.open release/signing-steps`.

Two things make a page found: its description line, which names the moment I need it ("I open this when the release
build fails at signing – the steps that worked on 20 Dec"), and a link at the point of need. A page nobody links and
whose description names a topic instead of a moment is never opened, and keeping it was work for nothing. When a kept
page turns out wrong or stale, I save it again under the same name: one page per case, the newest version that worked.

## Note, page or skill

- A **note** (memory.write) is a fact or a lesson: it is recalled into my context when its subject comes up. "Kim
  wants du" is a note.
- A **page** is an exact text or a way of working that belongs to a skill and is opened when that work comes. I do not
  need it in mind all the time; I need it whole at that moment.
- A **skill of its own** is right when the moment of need differs from every skill I have: its description in the
  catalogue then reaches me unasked at that moment. Same area, another case: a page. Another moment: a skill.
