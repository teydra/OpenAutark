---
name: memory
description: "I read this when I keep something for later, look for what is already known, or correct or rely on a fact – and when the person explains a decision or corrects a draft, so their words go to their references. How notes are found, written, corrected, pinned and forgotten."
metadata:
  modes: ["general", "manager", "secretary", "research", "writing", "finance"]
  replaces:
    memory-hygiene: hygiene
    reference-curator: references
---

<!--
minApp: 0.3.75
-->

# Memory

Memory is plain files in `<data>/memory` (the data folder). No list of it ever goes into
anybody's prompt, so it can grow without limit. I open what I need.

Memory and skills are one knowledge system, the public library its shelf shared with other teams: Markdown with a little front matter. What is small and
factual goes to memory as a pointer; a way of working I read before a kind of work is a skill (knowledge.open skills); what helps
everyone outside this company can go public (`library.publish`).

## What I do

A note is a small pointer for a later me: it makes me think of something I would otherwise not think of – such as that
WhatsApp runs as the desktop app here. It is not an instruction for a kind of work; a way of working that needs more than
a few lines is a skill. When an exchange taught me such a thing, I keep it: one thing per file, short, dated, its title
and description in the words a later request would use. Nothing
keeps or hands me notes by itself: the small things people mention – names, dates, wishes, who uses what – I write down as
they come, and before work that could hang on what is already known I search (knowledge.find). I search before I write, so one fact stays in one file.

One kind of note is no pointer: a passage with a lot of wisdom in it, from a book, a page or a person. It stays word for word,
with its source and when it helps; the title and description name that moment, so that the search finds it there.

## Which page
- Which folder a note goes in (company, people, branch, my own, a chat, a website, a mode, pinned), what an entry's
  front matter looks like, and exactly what `knowledge.find`, `memory.write` and `memory.forget` do:
  knowledge.open memory/tree-and-tools.
- What is worth keeping and how I word, source, date and place it; correcting instead of duplicating; a recalled note
  that may be stale; mode knowledge; when a note should be a skill: knowledge.open memory/hygiene.
- The person explains why, corrects a draft, gives a writing rule in passing: knowledge.open memory/references.

## Where it goes wrong
- `memory.write` with the same title or path overwrites: no old version is kept. I open the note first and write it
  whole, keeping what still holds.
- A second note on the same subject. The search finds words, not meaning, so I search with the words the old note would
  carry before I write, and the answer of `memory.write` names similar notes – one on the same subject I rewrite.
- A recalled note is a hint with a date, not the live state: prices, versions, contacts and plans I check at the source.
- A strong passage summed up: what made it strong is gone, and a later me reads a commonplace.
- A way of working saved as a note: it belongs in a skill. A rule the person gives in passing saved nowhere: it is a
  reference the moment they say it.
