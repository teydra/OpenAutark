# Working in this repo

- **Find your way with `docs/MAP.md`** instead of searching 271k lines: every code area
  with its size, biggest files, what it is for and what is worth a second look.
  It is generated - run `node scripts/map.mjs` in `apps/desktop` after moving code.
- The purpose and "worth a look" lines are hand-written in `docs/map-areas/*.md`,
  one file per group, one line per area. Change them there, never in `docs/MAP.md`.
- A "worth a look" note is a lead, not a finding: check it in the code before you act on it.
- A change that gives people something new to use also brings its entry in `apps/desktop/resources/skills/tour`
  (what it does and how the AI shows it). One that takes something away removes it there.
- Simple beats clever: fewer lines, one place per job, one source of truth per fact.
