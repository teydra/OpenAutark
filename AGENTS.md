# Working in this repo

- **Find your way with `docs/map-areas/*.md`** instead of searching 480k lines: one hand-written line per
  code area, what it is for and what is worth a second look. A new area brings its line.
- With sizes and biggest files: `node scripts/map.mjs` in `apps/desktop` writes `docs/MAP.md` in a second.
  It stays out of git, because its numbers change with every pull request.
- A "worth a look" note is a lead, not a finding: check it in the code before you act on it.
- A change that gives people something new to use also brings its entry in `apps/desktop/resources/skills/tour`
  (what it does and how the AI shows it). One that takes something away removes it there.
- A change people notice brings its update note as a file of its own, `apps/desktop/resources/updates/<branch>.md`:
  one or more `- ` lines, no heading. The personal manager acts on it: what changed and, for what an older version may
  have left on a PC, how it shows, how to check and how to fix it. Such a leftover needs a note even if nobody sees the
  change. The release joins them into `updates.md`; written there directly, two open
  pull requests clash.
- **Before a new test: which fault would a person feel, and does no test there catch it yet?** The area's test files show
  it. A bug mostly slipped past a test that already stands there, so its fix sharpens that one. One test of what a thing
  does, seen from outside, says more than one per branch of the code, per layer or per incident, and it survives the
  next rebuild. The test of something removed goes with it.
- Simple beats clever: fewer lines, one place per job, one source of truth per fact.
