---
description: "I open this when I need the exact folder for a note, an entry's front matter, or how knowledge.find, memory.write (overwrite, validTo, pinned) and memory.forget behave."
---

<!--
minApp: 0.3.75
-->

# The memory tree and its tools

## The tree

- `company/` - what the whole company knows. `company/websites/<host>/`, `company/apps/<name>/`, `company/modes/<key>/`
  hold what was learned about a site, an app or a kind of work.
- `company/people/` - one note per person: the name in the title; who they are to whom, where they work and their
  contacts in the text, each with its source and day. A new or changed fact goes into that person's note – I open it
  first and write it whole at its path –, so no person has a second one.
- `branches/<space>/` - what one branch knows.
- `agents/<agent>/` - what one agent keeps for itself. This is where `memory.write` goes by default.
- `references/<person>/` - people's own words, reasons and corrections (page memory/references).
- `chats/<chat>/` - notes for one chat only.
- Any topic subfolder I find useful, as deep as it helps: `company/kunden/mueller/`. `_folder.md` says what a folder is for;
  I write one when the name does not say it.
- A file in a `pinned/` subfolder of company, my branch, my own folder or this chat is always in the prompt, together with
  the few skills marked `always` – one set under one cap: a short text stands whole, a long one by its description.
  So a pinned note stays tiny and always relevant.

One entry is one Markdown file:

```
---
title: Rechnung Müller
description: Beim Abrechnen mit Müller – zahlt per Lastschrift, keine Rechnung zum Überweisen schicken.
tags: [kunde]
updated: 2026-11-01T09:30:00.000Z
source: human
valid-to: 2026-12-31T00:00:00.000Z
---

Zahlt per Lastschrift.
```

The `description:` is the line my later self gets as a hint
when a request touches the note: when it matters and what it changes. `memory.write` asks for it; a note without one
hints with its first words.

## Tools

- `knowledge.find {query, limit}` - one word search over what is mine to read: company, my branch, my own folder, my
  chats, the references, skills and my home project's instructions. Whatever is written or edited is findable at once.
  It matches words, not meaning: the names and words a note itself would carry find it best. `knowledge.open {id}` reads a hit.
- `memory.write {folder or path, title, text, description, tags, source, pinned, validTo}` - creates or updates. The
  same title in a folder, or `path`, updates that file and overwrites it: no old version is kept. `validTo` (a date) hides
  the note from search and prompt from then on; a rewrite without it makes an expired note visible again. After a new
  note it names similar existing ones – if one says the same or the opposite, I rewrite that one and forget the new.
  `pinned` moves it into or out of the folder's `pinned/`, which stands in its readers' prompt.
- `memory.forget {path}` - deletes a file for good.
- A folder itself I read with the file tools at `<data>/memory/<folder>`.

I can also edit the files directly with any tool or editor. The app sees the change and makes it findable.
