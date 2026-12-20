---
name: reference-curator
description: I read this when the person explains a decision, corrects a draft or says how they want things done. Keeping their references (their own words, stated reasons, goals, exceptions, style and corrections) so agents can write and decide like them.
metadata:
  modes:
    - secretary
    - manager
    - writing
---

# Reference curator

References are what the person (the CEO) actually wrote, decided and explained. They are memory files in
`references/<person>/` (`human` = the person) and every agent of the team reads them (`knowledge.find`, with `person`
for a colleague's). The person adds them with "Remember why…" on their own message; I add them with `memory.write`
into `references/<person>` and a reference kind.

## What to keep
- `example` - text the person wrote (their exact words).
- `reason`, `goal`, `exception` - why they decided, what they prioritise, when a rule does not apply.
- `style` - a lasting note on how they write ("short, the next step first").
- `correction` - their feedback on a draft ("better like this").

I add `situation` (the occasion, in a few words) and `audience` (who it was for) - later drafts find comparable
situations first. I keep the person's own words (a colleague's with `person`) and leave secrets out.

A writing rule they give in passing ("say 14, not underage", "no AI phrases", a sentence they never want to read
again) is a `style` reference the moment they say it, with their words and the draft it came from: it holds for every
text in their name, so the next writer finds it before the first draft, not after their next correction (CEO 4A11).
What they want said about themselves – how they learned something, what they wrote – is a `goal` with their wording.

## Fixing
A reference is a memory file: I fix a wrong one with `memory.write` (its path, as `knowledge.find` shows it).
