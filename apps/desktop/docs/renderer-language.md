# Renderer language (redesign PR 3)

The app reads the person's `profile.language`; Settings › General edits that same field. The team's `ai.language` is separate and is not changed here. The runtime default stays English (owner, 18 November 2026: “Generell nichts in der App … standardmäßig nirgendwo”). DESIGN §4 is narrowed to **the OS preselects the chooser**: the About-you card previews its unsaved choice; Start confirms it, and Back does not save it. A known profile in a repeated setup keeps its current choice. The shared `WELCOME_LANGUAGES` still offers the four existing greeting languages; French and Spanish keep their greeting and use English for app controls.

## Coverage

| Area | Paired keys | Main entry points |
|---|---:|---|
| Setup and model connection | 85 | First-run cards, account connection controls, sign-in sheet, plan buttons |
| General and Settings navigation | 95 | Language, General rows, page names, settings search |
| Shell / main destinations | 71 | Rail and phone tabs, header and palette, notifications and updates |
| Chat | 132 | List, message controls, composer, attachments menu, working bar |
| Tasks | 77 | Page, task entry and detail controls, calendar and waiting cards |
| Calls | 113 | Calls page, chooser and call controls, voice labels and settings |
| **Total** | **573** | **573/573 catalog keys have both German and English** |

The 100% figure covers the catalog, **not all of the app**. Some migrated screens still have English, including technical and server-supplied status/errors, portions of pairing, the setup tour, attachment/voice menus, call history events, and deeper account and task dialogs. Team details, other Settings bodies, workspace/browser, feedback, repair, system/tray and native chrome are not fully localized. Chat content, user/agent names and externally supplied text are not translated by this layer. The full 25-shot English-free design target is not met.

Call `t(key)` from render or a view-model function, not a module initializer. Named slots use `t(key, { name })` and reorder naturally per language; the catalog test requires both forms to have the same slots. The renderer sets the document language, and its common date/time formatters follow the UI language; German uses 24-hour time. Free voice wording uses the shared `free-voice.ts` constants and translates the offered voice by its stable ID, including offers from older runtimes.

The companion renderer window test checks a fresh profile's saved English default, German setup preview with no write before Start, live German→English→German switching, finding “Sprache”, key controls at 1.4×, and sampled text contrast. It uses an isolated demo profile, no account sign-in, and captures screenshots when `SCREENSHOTS` is set.
