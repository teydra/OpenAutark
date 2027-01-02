# Architecture – Autark

> The map of the code as it is now – for every human and agent that works on it: layers, modules, data, flows and the
> rules each part owns. The product is Autark; the code still says `workforce`. Build history: BUILD_LOG (internal).
>
> **Status 02.12.2026:** the identity/sync rebuild (P1–P9, `docs/plans/identity-sync.md`) and the tasks rebuild (P1–P8,
> `docs/plans/tasks.md`) are built: users and devices by number (`runtime/numbers`), one pairing flow with the Company
> ID and My ID (`runtime/remote`, `runtime/company`), one version-vector sync for every unit (`devices/sync`, units and
> `kinds/*`), a phone's link with the one frame set (`devices/phones`, `shared/link/frames.ts`), tasks in their own place
> (`runtime/tasks`, `ui/tasks/TaskChat.tsx`, `TaskLists.tsx`). Where a section below still names the roster, the 2-minute
> catch-up, phone tokens, the browser pairing, task threads in chats or "For you"/"At work", the plans and the code win.

## 1. The product in one paragraph

Windows desktop broker installation: `resources/broker/install.ps1` stages the shipped image into `%ProgramFiles%/AutarkDesktopBroker/<SHA256>/AutarkDesktopBroker.exe`, verifies owners, write ACLs and reparse-free ancestors before switching LocalSystem service configuration with elevation. Existing pipe SID and key are preserved; rollback targets must pass the same image/path checks. The new NSIS setup embeds `preflight.ps1` and refuses legacy/unknown service paths before replacing app files. Silent protected app updates do not update/restart the privileged broker, and an install for the current user leaves it to the app: a start with a window runs the read-only `install.ps1 -Check` (not key-existence detection), and with migration, changed bits or repair due Autark first explains the broker in its own dialog ("Set up now" / "Later") and has Windows ask only after "Set up now" (section on the desktop broker below). The prompt names the signed Autark.exe, which runs the shipped script elevated. An elevated all-users install puts changed bits in place itself. A --background start asks nothing; one company of the PC asks at a time (0.3.28). Uninstall (0.3.28): `resources/broker/uninstall-plan.ps1` decides read-only – the service is removed with elevation (retaining protected versions/data) only when it serves this Windows user and no other user profile has Autark; a broker of another user (`sc query` error 5, another SID), another profile with Autark or anything unclear keeps the broker and its firewall rule, removes the app and says so in one line. A silent uninstall that would have to remove the service aborts. These are source contracts, not yet installed/live-verified behavior.


Android updates: there is one Android app. `UpdateCheck` reads `latest-android.json`. A release carries the same APK a second time as `autark-android-lite.apk` with `latest-android-lite.json` (`channel: lite`), the only names the ended Lite app takes an update from. Google Play installs still update through Play only. Phone use needs Autark Control (module `hand`), a small add-on that is signed and published once (tag `autark-control-N`) and never with a release; the app fetches it and checks it against `hand/release.json`. Signed build records are emitted by `apps/android/build.ps1`; real-device installation is a separate check.

One person runs an AI company on their PC: a manager, teams of specialist agents (video, web, research, social,
finance …) and a private secretary, across company, personal brand and private life. The person talks to agents
in **chats** (a chat is a place, not an agent), gives **tasks** (quests – goals with an end – holding to-dos; whoever
owns one works on it until it is done or it waits on something real), and looks at one **Tasks** page: their own
to-dos, the quests, what the agents and colleagues work on, and their calendar. Agents are trusted like senior employees: they act on the whole PC without
asking, hire and archive colleagues (themselves included), split work into parallel parts (Ultra), use any model
(Codex, Claude Code, ACP plan CLIs, API keys, local servers) and work on linked PCs and Android phones. The
system behind it is deliberately small: **a SQLite store plus a few plain files and skills**. Anything without a
screen of its own (connectors, look, settings, devices) the AI changes by editing those files – the person just
tells the AI.

## 2. Process model

```
┌──────────── Electron main (src/main) ─────────────────────┐
│ window · tray · updates · launcher · protocols · IPC      │
│ the person's browser (native tabs + side driver)          │
│ media analyzer window · capture · Host services           │
└──────┬───────────────────────────────┬────────────────────┘
       │ utilityProcess + MessagePort   │ MessagePort (handed over by the preload)
┌──────▼───────────────────┐    ┌──────▼──────────────────┐
│ Runtime (src/runtime)    │◄──►│ UI renderer (src/ui)    │
│ pure Node, no electron   │RPC │ Preact + signals        │
│ SQLite · agents · tools  │    └─────────────────────────┘
│ engines · MCP hub        │◄── WebSocket /ws ─────── PWA on phone/browser (same src/ui), wf CLI
│ HTTP :47811              │◄── POST /rpc + bearer ── scripts and agents (token in runtime.json)
│ peer listener :47812     │◄── pinned-key channel ── linked PCs (same runtime) · meeting server
└──────┬───────────────────┘◄── MCP over HTTP ─────── Codex / Claude Code / ACP CLI processes
       │ child processes as leases: codex app-server per account, claude -p per turn, ACP CLIs,
       │ PowerShell UIA helper, adb, stdio MCP servers, Playwright browsers of agents
```

* **Runtime** (`src/runtime`) owns all state and behaviour and never imports `electron`. The few things only the
  host can do (OS keychain encrypt/decrypt, screenshots, notifications, power events, the person's browser,
  the media analyzer, restart) it asks through `Host` (`runtime/host.ts`; `host-electron.ts` over the host bridge,
  `host-node.ts` headless). Entry points: `entry-electron.ts` (the utility process, bundled to `app/runtime.mjs`)
  and `cli.ts` (headless, `app/runtime-cli.mjs --data <dir>`, used on worker PCs and in tests; inside the Android app without a PC: first stage, [PHONE_RUNTIME.md](PHONE_RUNTIME.md)). The composition
  root is `runtime/main.ts`: `compose/services.ts` builds every service, `compose/network.ts` everything that
  serves clients, `compose/lifecycle.ts` holds the restore-before-open and the ordered stop steps.
* **Repair runtime**: `repair/boot.ts` asks the start guard (`<data>/boot.json`); after repeated start crashes or
  a failed upgrade the utility process runs `repair/server.ts` instead, and the UI shows `ui/repair/RepairScreen.tsx`
  (Retry, put back the pre-update copy, diagnostics export).
* **Main** (`src/main`) is thin: `index.ts` (pre-ready: single instance, schemes), `desktop.ts` (composition),
  `runtime-host.ts` (fork, launch-token handshake, restart with backoff), `runtime-link.ts`/`renderer-link.ts`,
  `window.ts` (hardened window, hidden title bar), `window-recovery.ts` (a renderer crash reloads; more than two
  in a minute show "Try again"), `tray.ts` (Open, Quit, "Stop all agent work"), `work-stop.ts` (global shortcut),
  `companies.ts` (several companies per installation, §3; leaving or deleting one: `company-remove.ts`),
  `host-services.ts` (notifications with their sound, §4.2),
  `updates/*` (electron-updater state machine, one for all companies of the PC, §3: `update-share.ts`; on macOS, where
  Squirrel.Mac refuses an ad-hoc signed app, an own self-update `updates/mac-self-update.ts`; a Linux `.deb` install –
  `host/package-format.ts` – only offers the new `.deb` as a download; `linux-package.ts` – a `.deb` not older than the
  running app moves the terminal installer's `~/.local/share/applications/autark.desktop` aside (only a file exactly as
  that script wrote it), so the menu and the
  sign-in start mean the package), `keyring-name.ts` (a data folder moved from the old name keeps that name
  for the OS keyring in `<data>/keyring-name` until `ready`; the folder itself is moved by an older release – data still
  in the old folder gets the 0.3.14 advice, §3 Database), `linux-keyring.ts` (outside KDE a start asks the Secret
  Service also on a desktop Chromium does not know), `app-relaunch.ts` (opening Autark again after a quit; Linux through
  its own `sh`, because Electron's relaunch passes "no new privileges" on and an AppImage cannot mount), `linux-service.ts` (what
  outlives an app that runs as a systemd service gets a service of its own), `launcher*.ts` ("Start with Windows" = keep agents running:
  one per-user Task Scheduler task, `run-state.json`, `next-due.json`), `protocols/*` (`app://`, `wf-sandbox://`,
  `wf-file://`), `session-guards.ts` (microphone only for our page while armed), `workspace-*.ts` and `side-driver/`
  (§10), `media-analyzer*.ts` and `media-preview*.ts` (keyframes, audio decode, image prep, video previews – two
  instances of the one hidden-window runner `hidden-jobs.ts`, each with its own session and queue), `title-bar.ts`
  (§11). Closing the window always keeps the agents running in the tray; the tray's Quit quits (Quests-Runde 20.11.2026:
  no `closeToTray` setting).
* **Preload** (`src/preload`) exposes `window.workforce` (`shared/api/desktop.ts`) over IPC; `main-world.ts` guards
  the runtime port. `ipc.ts` accepts only our window's main frame; `ipc-args.ts` checks every argument.
* **UI** (`src/ui`) is one Preact app for the desktop window *and* the PWA served by the runtime. It only talks
  RPC (`ui/lib/rpc.ts`: MessagePort on desktop, WebSocket elsewhere). Layouts: desktop columns and the phone stack.
* **Shared** (`src/shared`): pure types, the RPC contract (`shared/api`), models (`shared/model`), the generative-UI
  block catalog (`shared/blocks`), text and voice helpers. No Node, DOM or Electron imports.
* **Who calls** (`shared/api/protocol.ts` `ClientScope`, decided by the transport, never by the client): `owner`
  (desktop window, local CLI, bearer token from `runtime.json`), `device` (a paired phone/browser of the PC's own user),
  `person` (a device of an employee or a co-CEO – the scope carries the person's `role`, §8), `peer` (a linked PC
  runtime), `agent` (an MCP lease of a running turn). `rpc/server.ts` dispatches, `rpc/scopes.ts` filters pushed
  events, the handler table (`rpc/handlers/*`) decides which scope may call what.
* **HTTP server** (`runtime/http/server.ts`, port 47811 or the next free one): static UI and service worker for the
  PWA, `/ws` RPC, `POST /rpc` (a bearer token for programs; the tokenless pairing exchange is gone, P5),
  `/mcp` (the MCP hub, loopback only), `/files/<sha256>`,
  `/sandbox/app` (mini-tools for the PWA). `http/peer-server.ts` is the separate peer listener (47812) other PCs
  dial, and the Android app at `/peer/phone` (§8); it is open only while a PC or an Android phone is linked. It holds at
  most 4 unfinished handshakes per address (503 beyond, `MAX_HANDSHAKES_PER_ADDRESS`) and waits 2 s for a refused
  socket's close (`PEER_CLOSE_WAIT_MS`). Host allowlist, Origin check and the bind gate are in `http/security.ts`.

## 3. Data: a SQLite store plus a few files

**The system is a few files plus skills.** Everything a person or an AI is meant to change lives as a plain file
in the data folder; the database holds what the app writes (chats, tasks, runs, knowledge). There is no data-folder
guard: agents read and write these files like any other.

`<data>` = Electron userData (headless: `--data`, tests: `WORKFORCE_TEST_DATA`). Layout: `runtime/root/layout.ts`;
paths: `runtime/system/paths.ts`.

**Companies** (`main/companies.ts`, `runtime/root/companies.ts`, `shared/model/companies.ts`): a company is one data
folder. The first is `<appData>/Autark`, every other one `<appData>/Autark Companies/<id>` (id `[a-z0-9][a-z0-9-]{0,39}`,
new ones `company-2`, `company-3` …; the folders are the list). `main/index.ts` reads `--company=<id>` and sets userData
before the single-instance lock, so each company is its own process with its own lock, runtime, database,
`settings.json`, tray, window, company key (so its own Company ID) and "Keep agents running" launcher (task, LaunchAgent or unit named with its id);
the workspace of every company but the first is `<data>/workspace`, and `AUTARK_DATA=<data>` points its agents' `wf`
at its own runtime. `logins` is a reserved name: `<appData>/Autark Companies/logins` is the PC's one folder of plan
logins that all its companies share (§6). Every `CompanyEntry` carries its `folder` (`first` or the id, shared
`folderOf`), so two companies of the same name are told apart. The profile menu (`ui/shell/ProfileMenu.tsx`, desktop)
lists this PC's users, each with their companies under their name (`user-groups.ts`; the label from the profile's company or
name; two of the same name get no folder or number, their logos tell them apart), also a user without a company; its plus
(`AddMenu.tsx`) offers "New company" (the form asks for whom), "New user", "Connect my other device" (My ID), "Connect to an
existing company" and "Import a company"; a user's own window opens through `profiles.open`, `companies.open` (host op `company.open`) starts the target
detached or shows it if it runs, and the asking window hides to its tray while its agents keep working; a new company's
first window runs the normal first run. **Delete from this device, export, import** (16.11.2026; 17.12.2026: the profile menu's ⋯ alone,
`ui/shell/ProfileMenu.tsx`, desktop window only, facts from `companies.list {facts: true}`; other devices keep it): `companies.remove
{id|null}` → host op `company.remove` → `main/company-remove.ts` writes the mark `company-removed.json` first (from then
the company is never listed, opened, woken or started; `--company=` of a removed or missing folder quits), a running
company quits on a loopback request, and the sweep – after its runtime ended – takes its start at sign-in off and moves
the folder to the recycle bin (never a hard delete; the first company's entries go via `<Autark Companies>/first –
removed <time>`, and a plain start then opens the next company; after their last one the person is back in a home with the
same My ID, made before the mark: `main/company-remove.ts`, `main/companies.ts settleRemovals`); `~/Workforce` and `logins`
are never touched. Leave asks once (an employee company or one with linked PCs), Delete twice with the name typed.
**Delete from this device** also takes the device off the company's list (2.1.181, `runtime/company/gone.ts`): it signs a
goodbye for its own row, hands it to a linked PC, and with none online leaves it as a parcel beside the companies; a goodbye
ends only the row it names, never a person, and one that comes late never meets the row of a device added again.
**Remove <person> from <company>** (2.1.118, `runtime/company/leave.ts`, `leaving.ts`): the person's signed leave names their
devices from before it and goes on by links and by parcels beside the companies (`parcels.ts`, `rendezvous/courier.ts`),
so a PC that was off goes when it hears it. A PC the leave does not list acts only once a linked CEO's PC that has the
leave gave it its lists (`devices/sync/lists.ts`): it may have been given to another person while it was off, whose
company must stay. Without such a PC it keeps the company. `companies.export {id?, dir}` writes '<name> <time>' with a backup plus `secrets.csv`; `companies.import {path}`
and Settings › About › Restore (`system.restore {path}`) open that backup as a new company in the next free folder
(`portability/company.ts`, §3 Backup and restore). All companies of a PC
share one updater (18.12.2026, `updates/update-share.ts` over the local socket of `updates/update-link.ts`): the first
company that gets the socket checks, downloads and installs, the others show its state and hand their clicks on, and
when it quits or dies the next one takes over with the finished or half download (`updates/resume-download.ts`); macOS
has no such socket yet, so there every company runs its own. It checks at start, when a company's window gains focus (at
most every 15 min), 30 s after a wake and every 6 h in the background, every hour with beta versions on (failed checks back
off to 30 min and log once per streak; `updates/update-service.ts`, 30.11.2026); also while an update is ready, and once more
right before the automatic restart, so a newer version takes its place. That restart (`updates/restart-gate.ts`, 23.12.2026)
waits for the person as long as they use the PC, are in a call or type on any device (`compose/restart-readiness.ts`), and for
agents at work at most 15 min: then their turns end cleanly and go on after the start; a broken download goes on by itself, after a pressed Update in 5 s up
to 1 min. Beta versions (19.12.2026, X.Y.Z-beta.N, a GitHub
prerelease): `preferences.betaVersions` is the person's setting (scope `user`), so it holds in all their companies and on
their linked PCs. The PC's one install has one channel: betas when any running company wants them, so the checking company
does not decide it alone (21.12.2026; each company tells the checking one on connecting and when its switch changes,
`UpdateShare.betas`); off, the updater asks for the official version only and refuses a beta already found, on, for the newest
of both (a pushed tag whose files are not public yet is passed over: the PC takes the official version, the phone the
next version below); an official version ranks above its betas, and switching off never goes back to an older version
(`updates/release.ts`, `channelChanged`). macOS gets official versions only and shows no switch (`shared/model/autark-releases.ts`
`offersBetas`); the Android app gets the value from the page over its port (`ui/lib/beta.ts`). Publishing one:
`.github/release-ci/README.md`. Before an install every company stops its work; when one cannot, all go on and the text names it; when the person quits one meanwhile, the others go on. One install
runs at a time per PC (`updates/install-helper.ts`:
the lock folder `%TEMP%\autark-install.lock`; a company that asks while it is held installs nothing, waits and restarts
with `--updated --company=<id>`; on macOS the swap script restarts the company with `open -n … --args`); after an update
it starts every other company whose run-state was running, the first included (`wakeCompanies`), once its own runtime is up, at the latest after 60 s or when it quits first (`wakeWhenUp`, 20.12.2026). A linked own PC's
newer version (`device.upserted` caps `version`) triggers one throttled update check (`updates-wiring.ts`
`siblingUpdates`); a version whose install did not land is not downloaded again by itself and its notice stays until
dismissed (About shows it). The tray's "Stop all agent work" and the global
shortcut stop every company on this PC (`work.stop` over loopback `/rpc` with each one's token from its `runtime.json`;
a company whose shortcut registration failed retries while its agents work); the window's own stop and Resume act on
its own company. The uninstaller removes the other companies' launcher tasks too (`assets/installer.nsh`).

| Entry | What it is | Owner (code) |
|---|---|---|
| `README.md` | Generated map: every entry, what editing it does, how to call the running app | `root/readme.ts` |
| `settings.json` | **The only settings store**, written whole: JSON with comments (profile, preferences, notifications, voice, routing = "Models", onboarding, feedback, pwa, devices, day, calendar). Every key is present with its current value and a comment line above it naming its purpose, options or range and default; `null` means the default | `settings/schema.ts` (the one table), `read.ts`, `service.ts`, `validate.ts`, `defaults.ts` |
| `settings.schema.json` | JSON Schema (draft-07) of the same table for editors and scripts: enums, ranges, patterns, defaults, descriptions; written by the app once per start – never edit | `settings/schema.ts` (`schemaText()`), `settings/service.ts` |
| `theme.css` | The app's look: CSS applied live on top of the shipped styles (tokens such as `--surface`, `--text`; dark mode `:root[data-theme=dark]`). Delete it to go back | `root/theme.ts` |
| `STATUS.md` | How the system is now: one line per part (`ok` / `fallback` / `waits` / `needs you`) and the last 20 warnings and errors; written by the app, an edit is overwritten (§13) | `root/status.ts` |
| `agents/<id>/` | `SYSTEM.md` (the agent's instructions – authoritative), `skills/<name>/SKILL.md` (its Main Skills), `agent.json`, `avatar.png/jpg` copy; `agents/README.md` says who is who | `agent-core/*` |
| `memory/` | **The memory tree** (§5.2): one Markdown file per entry in folders by who it is for – `company/`, `branches/<space>/`, `agents/<id>/`, `references/<person>/`, `chats/<chat>/` and any topic subfolder (`_folder.md` describes a folder). The files are the truth; anyone may edit them; writing or changing one makes it findable with `knowledge.find` (by words and tags, §5.3) | `knowledge/memory-*.ts`, `tools/builtin/memory.ts` |
| `prompts/` | Own versions of the shipped prompts (the names in `context/templates.ts`) and the company's page `company-how.md` – a file here replaces the shipped one | `context/templates.ts` |
| `modes/` | Own modes (`<key>.md`), replacing a shipped mode of the same key | `modes/service.ts` |
| `secrets/` | The secrets catalog: one `<route>.md` per route listing entries (id, name, kind, tags, description) – never a value | `secrets/files.ts` |
| `connectors/` | `mcp.json` (MCP servers, the usual `mcpServers` map), `mail.json` (mailboxes), `status.json` (written by the app) | `apps/connectors.ts`, `apps/service.ts` |
| `side-tabs.json` | The browser tabs per space: `global` (the person's pane), `chat:<id>` (a chat's area), `agent:<id>` (an agent's own area, kept by that agent); the window follows an edit within a second (§10) | `root/side-tabs.ts`, `main/workspace-tabs.ts` |

App-managed (never reported by the watcher): `workforce.db` (+ WAL), `blobs/ab/cd/<sha256>` (content-addressed
files, `files/store.ts`; the layout, the HTTP Range rule and the content types are one rule for runtime and main in
`shared/files/serving.ts` and `shared/files/mime.ts`, Quests-Runde 20.11.2026), `accounts/<provider>/<id>/` (isolated CLI homes headless and in tests; the desktop app
keeps them in the PC's shared `<Autark Companies>/logins/<provider>/<folder>`, §6), `browser-profiles/<agentId>/`, `logs/`,
`tmp/`, `backups/`, `exports/`, `engine-cwd/` (empty folder CLI engines start in), `engine-prompts/`,
`models/speech/` (local speech models), `engine-transcripts/` (rebuilt Claude Code sessions, §5.5), `runtime.json` ({port, token} while the app runs), `boot.json`,
`run-state.json`, `work-state.json`, `next-due.json`, `relay-address.json` (the meeting server's last working addresses), `window-state.json`, `bin/` (the agents' `wf` shim, below). The workspace for projects
and artifacts is `<home>/Workforce` (`downloads/`, `inbox/`, shared skills in `skills/<name>/SKILL.md`); another
company's is `<data>/workspace`.

**One watcher** (`root/watcher.ts`) watches `<data>` by OS events (no polling). Each entry has one owner that
registers with it; the app's own writes are recognised (`root/marks.ts`) and not reported back. Text files the app
writes and others may edit at the same time go through `root/text-doc.ts` (atomic writes; an unusable edit is kept
as `<name>.rejected.md` with a quiet notice, `root/notice.ts`). A file the app reads as a value – `connectors/mcp.json`
and `mail.json`, `theme.css`, `pages/*`, own `prompts/*.md` – is an `OpenFile` (`root/open-file.ts`, Einfach-Runde 2):
an edit that breaks it keeps its last good value in use, and STATUS.md names the file and the problem until it passes
again (settings.json, SYSTEM.md and the security texts keep their own last good state, see below).

**settings.json rules** (`settings/schema.ts`, `read.ts`, `service.ts`): one table (`schema.ts`) lists every section and
key – purpose, options or range, pattern, default – and everything else is built from it: the file text
(`settingsText()`, a header, `"$schema": "./settings.schema.json"`, one comment line per section and key such as
`// Colour scheme of the window. Options: system | light | dark. Default: system`), `settings.schema.json`
(`schemaText()`), the defaults (`defaults.ts`), the checks (`validate.ts`) and the reader (`parseText()`/`stripJsonc()`:
`//` and `/* */` comments outside strings and trailing commas are accepted, no dependency). Reading (`read.ts`): defaults
⊕ file; each section is validated on its own; an invalid section keeps its last good value and shows a quiet notice;
`null` or a missing key means the default (in a `settings.update` too since 16.11.: `validate.ts` `deepMerge` puts a
key's default in place of `null`); `"$schema"` is skipped; unknown keys are dropped. Writing: the app writes
the **whole** file after every update and after every read whose text differs from the whole current text – that keeps
the comments current, turns an old file of differences into the whole file once (every value the person set stays) and
leaves an invalid value as written with a `// Not applied (<reason>) …` line above it. Never overwritten: a file that
is not JSON at all (copied to
`settings.rejected.json` before the app writes again), and a file whose sections only fail together. A deleted file is
written again from the current values (write `{}` to reset). A valid edit applies within a second. Consequences:
a default changed in a later version does not reach existing installs for keys already in the file; a script reading
the file must strip the comments (`parseText(text).data`, never plain `JSON.parse`); editors need `allowComments`
(the schema sets it; a strict ajv needs `strict: false`). The cost journal has `spend` settings including monthly reporting keys; there is no enforced monthly budget. The skill `app-settings` is one short paragraph (open the file, every key has its options above it, change
the value, save) plus pointers to what is not in the file. The old `settings` table is no longer read (its move into
the file ran up to 0.3.3; Quests-Runde 20.11.2026). Without a data folder (tests) settings live in memory.

**Settings for agents** (2.1.35): `shared/model/settings-pages.ts` says once which page has which key and which RPC method;
the Settings window takes title, scope and file from it, and the tools `settings.open` / `settings.change`
(`settings/pages-tool.ts`) read and change by it. Both call the RPC methods of the pages as the calling agent, so
`security/rpc-guard.ts` asks and refuses as everywhere; an agent of a linked PC or of another company on this PC is
marked `guest` in its scope and never counts as this company's own. `device` runs the call on another PC
(`tools/placement.ts`). What a screen keeps for itself (text sizes, phone audio, "Hey Autark":
`shared/model/screen-settings.ts`) is asked of it: `screen.ask` goes out with a number only, the page of the screen meant
takes it (`screen.take`), applies it and answers (`screen.answer`); a screen that is silent for 7 s gives a clear error
(`settings/screens.ts`). A new key or a new method of the Settings UI without a page fails
`test/unit/settings/settings-pages.test.ts`.

**theme.css**: `root/theme.ts` emits `theme.updated` {css} on every change; `ui/main.tsx` puts it into
`<style id="wf-theme-css">` as the last stylesheet and reloads it on reconnect; phones get it too (`theme.get`
for every scope). The skill `app-look` explains it.

**Controlling the running app from outside** (the user-facing guide: `docs/OPEN_API.md`) – everything the window can do, a program or an agent can do:
`wf call <method> [json]` (the `wf` terminal client, `runtime/wf-cli`, bundled to `app/wf.mjs`; it finds the app
through the data folder), or plain HTTP `POST http://127.0.0.1:<port>/rpc` with `Authorization: Bearer <token>` and
`{"id":1,"method":"…","params":{…}}`, port and token from `<data>/runtime.json`. Agents have `wf` on their PATH:
`engines/wf-shim.ts` writes `<data>/bin/wf` (sh, for Git Bash, macOS and Linux) and on Windows `wf.cmd`, which run
`app/wf.mjs` with the app binary as Node (`ELECTRON_RUN_AS_NODE=1` set only inside the shim; paths on the shim's own
drive are relative, so a non-ASCII user name never appears in them); written LF and only when changed. `agentEnv` puts
`<data>/bin` first on PATH and sets `AUTARK_DATA=<data>` for the CLI engines (`engines/registry.ts`) and for
`shell.exec`/`secrets.run` (`tools/builtin/command.ts`); `wf` looks at `AUTARK_DATA` first (`wf-cli/discover.ts`), so it
reaches its own company. In PowerShell JSON arguments lose their inner quotes; the stdin form
`'<json>' | wf call <method> -` works, and the skills show both forms. The README and the `app-settings` skill also
document the HTTP route.

**SQLite** (`runtime/db`): one database with WAL and a prepared-statement cache. Main tables: conversations,
members, messages (+FTS), tasks (+FTS; quests and to-dos, the person's included, are tasks, §4.3), runs and run_items
(the journal), wakes, schedules, knowledge (+FTS; only the older versions of memory files – the memory itself is the
files of §5.2), vector_files and
vector_chunks (unused since search by meaning went, §5.3), context_items (the transcript's items, §5.5), accounts, models, devices, tokens,
people, media (+FTS), files, split_groups and splits, calendar_events and calendar_sources, spend, kv.
A message's `meta` carries the values every device renders (B-075): `live` while a run's row streams, `ms` and `lines`
on its finished answer (§4.2), `call` on a call's own row and on each line said in it (§9).
Migrations (`db/migrate.ts`): a new database starts at the **baseline** `113-baseline.ts` – the
schema the old chain 001–113 left (fingerprint pinned in `test/unit/db/baseline.test.ts`). Existing data from
Autark 0.3.3, the first public release (schema 91), through 112 takes the shipped incremental steps to 113 instead
(`db/legacy-migrations.ts`; data below 102 also gets its task rows brought to the four states); both paths then
run `114…`. Before the settings store opens, old profile security rules go into the security settings and their
topic files (`settings/legacy-security.ts`). Data below 91 is
refused before migration or backup (`db/upgrade.ts`, `olderData`); the repair screen points to the intermediary
0.3.14, which has the full earlier chain. A first start in "Autark" while the old product-name folder still holds the
data is refused the same way (`olderFolder`) and makes no empty database: 0.3.14 moves that folder only while
"Autark" holds no database. The baseline keeps the table `settings` and the columns
`agents.budget`/`variant`/`based_on`, `secrets`/`secret_groups` `agents`/`domains` and `knowledge.embedding`/
`embedding_profile` that nothing reads, so a new and an updated database have one shape; dropping them is a step of
its own. Before migrating older data one pre-update copy is made (the database file itself, with the WAL emptied and the write lock held; `VACUUM INTO` when the WAL cannot be emptied). A file above 128 MB is not copied before the start: a read transaction holds it as it is, the migration and all writes stay in the WAL, and the copy is made beside the running app (`db/held-copy.ts`, `db/later-copy.ts`; `apps/desktop/docs/company-database-recovery.md`). Repositories live next to their service
(`tasks/repo.ts`, `chat/*-repo.ts`, …) or in `runtime/store`.

**Backup and restore** (`portability/backup.ts`, `restore.ts`): a backup is a copy of the data folder – the
database by `VACUUM INTO`, `settings.json`, `theme.css`, the data entries (not logins, logs, tmp, the old chat copy `chats/`,
`bin/`, a company's `workspace/` or older backups), the workspace skills and the agents' own skills of the workspace
(`<workspace>/agents/<slug>/skills` → `workspace-agent-skills/<slug>/`); never `runtime.json` (live port and owner
token) or a removal mark. Restore replaces nothing (24.12.2026): the backup opens as a new company beside the running one
(`portability/new-company.ts`). The new, empty folder gets the marker `restore-from.json` (`into: 'new'`), the desktop opens it,
and its first start puts the data in before the database opens, under the exclusive lease and only while no database is there.
The database goes in last as `workforce.db.part` and is renamed once it is checked; a start that died before begins again from
the backup, and one that cannot finish shows the start notice (`backup_not_opened`) instead of an empty company. The original
may run beside the copy, so the copy is cut loose from it (`machine-bound.ts detachCopy`: identity, device links, mail, app and
secret values, which are bound to the folder that wrote them) and begins with its agents' work stopped (`work/stop`, why
`restored`): scheduler and watches start only after the person pressed Start (`agents/work-stop.ts afterFirstStart`). A runtime
without `host.openCompany` (headless) refuses. Replacing a company in place stays closed on every platform
(`docs/company-database-recovery.md` in apps/desktop). `secrets.csv` never goes into a data folder.

## 4. How work flows

Event-driven everywhere: no polling loops. The exceptions are bounded and named (account limit reads §6, the
watcher's ring and morning-pass timers §4.3).

### 4.1 Wakes, the scheduler and the dispatcher

* **Wakes** (`wakes/queue.ts`): a durable queue of "agent X should look at Y". Event wakes are due now, retries
  later; wakes for the same agent and key coalesce into one. One rank (`wakes/rank.ts`) orders the groups and decides
  which reason a merged row keeps (lower runs first, a tie keeps the older). A kind of wake is a field, never its note's
  words: a quiet pickup carries the origin `quiet` (`chat/quiet-pickup.ts` `isQuietWake`; Einfach-Runde 2 point 25).
* **The idle mark and the check-in** (`runtime/idle/`, 04.12.2026): an agent that has nothing left to move ends its turn
  with `<idle/>` on a line of its own (`agents/chat-blocks.ts` reads it, `turn-finish.ts` puts it on the outcome; nobody
  reads the mark). The check-in is one calm last resort: ONE wake per agent (key `check-in`, origin `check-in`, labelled
  "my check-in"), armed at every end of a main-lane turn that leaves the agent not idle with nothing else to bring it
  back – a turn that ended without the mark, or with it over open work, and a failed, crashed or cut one included –, due
  30 minutes on, then 1 h, then 2 h (`againIn`, `PACE.quiet`; nothing pings inside a running turn – a long command,
  parts at work and the engine's background work all count as working). `dispatch-runs.ts` calls `idle/turn-end.ts
  turnEnded` from `finish`, after the turn's wakes are settled, with the one decision table: a split lane, a turn whose
  wake went back (`back`), a call turn or a skipped one decide nothing; the person's Stop, a pause, parts still at work
  or `<idle/>` with nothing open end it; three fruitless check-ins in a row, or twelve in a chain with no other wake, end
  them (`MAX_ASKS`, `MAX_CHAIN`; count in kv `idle/<agent>`). **Nobody is told**: no wake to the lead, no notice to the
  person – the agent shows as Stuck on Team, in its lead's "## My team now" and in STATUS.md, and a task of it that
  stands still a day goes to its lead by the standstill rule (`tasks/stuck-escalation.ts`). One exception: a person's
  line a turn left without any answer is looked at after one minute, once (`PERSON_WAIT_MS`). Resume arms one at once
  and the runtime's start arms one 30 minutes on for every agent with open loops and no queued wake (`armIfOpen`; it
  covers an app closed mid-turn). Presence – working, open, idle, paused – is derived each time, never stored
  (`idle/presence.ts`): `agents.list`, the team view, a lead's "## My team now" and STATUS.md read it. Its live block
  shows the check-in in **"## My calendar"** (`context/prompt-volatile.ts`: the check-in and its schedules ahead – time and
  what, a repeating one with its rule – at most 6 lines, '' when none).
* **The scheduler** (`schedules/scheduler.ts`) is the runtime's ONE timer: armed for the earliest of the next due
  schedule and the next future wake, re-armed on every change, on power resume and after clock jumps. It writes
  `next-due.json`, so the OS launcher can start a closed app for scheduled work.
* **The work state** (`wakes/work-state.ts`) keeps `work-state.json` true for the helper beside the closed app: is agent work
  open on this device, and when is the next time due. Written at start and on change, and once more before a stop cuts a turn.
  A part that rests in the chat or task where it stays (`splits/stays.ts`) is not open work until something is there for it.
* **Rest** (23.12.2026): a company that stands completely still ends itself, and the wake helper starts it again at its next due
  time, on a start from another device or for a call of another company on this PC (`root/companies.ts callResting`). A company
  without any linked device has the helper too, for its open and due work. Main looks once a minute (`main/company-rest.ts`), the runtime says what keeps it
  awake (`compose/rest-readiness.ts`, `system.restReadiness`), the rule is `shared/model/company-rest.ts`: 30 minutes without
  a break, the next due time more than an hour away, anything unproven counts as busy. **Whatever only a running company
  notices (a watcher, a hook, a listener) needs its word in `CHECKS` there**, or it is missed while the company rests. The end
  is planned: `run-state.json` says `by: "rest"`, linked PCs keep `away.rests` and start it when it has to act (`devices/rest-wake.ts`).
  A Linux PC without a screen never rests: its virtual screen may end with the app, and the helper would start it on none. The same holds for the screen of an SSH session.
  Nor does an AppImage: the wake helper is a file inside it and could not go on without the app.
* **The dispatcher** (`agents/dispatcher.ts` and `dispatch-*.ts`): pump(agent) claims due wakes, groups them by
  (chat, task), runs the most important group and releases the rest; after every turn the agent is pumped again. Since
  21.11.2026 other due groups that are plain chat groups woken only by agents' lines (no line or answer of a person, no
  task, no origin, no call) ride along in the same turn (`dispatch-groups.ts ridersOf`, `agents/turn-riders.ts`): their
  lines arrive under their own chat label, their cursors move and their wakes end only when the turn ends done. A person's
  line and a task group always keep a turn of their own, so each gets its answer in its own chat.
  At most one running turn per agent on its main lane and up to `PARTS_AT_ONCE` (100, no setting since 20.12.2026; `shared/model/splits.ts`) splits per agent;
  there is no fixed global slot count. A turn a person waits on never waits for memory. The dispatcher holds other additional
  main/split turns only while memory is critical: on Windows the commit still available below 1 GiB (`CRITICAL_BYTES`) or RAM
  below 512 MiB (`CRITICAL_RAM_BESIDE_COMMIT`), elsewhere available RAM below 1 GiB or the system's own critical signal (Linux
  PSI, macOS). A start counts until its engine has run 5 s, with what an engine takes (240 MiB of commit, 150 MiB of RAM – measured
  22.12.2026), commit and RAM each against its own reading. Held turns are re-checked every 3 s and start as soon as memory
  is back. One turn still starts when none runs, and a parent waiting for parts can start one needed part at a time under
  pressure. Every company on the PC has a gate of its own; they share a ledger, one small file per company in
  `<companies>/.memory` (`system/pc-memory.ts`): critical memory counts for the whole PC (another company's turns hold one of a
  company without any for a minute, then the held companies start a minute apart, each after five minutes at most), and relief
  one company asks for, every company gives.
  All of Autark has one memory budget per PC: half of the RAM, 3 GB at least; it is automatic, there is no setting for it.
  Over it, and only while memory is low too (RAM below 2 GiB, commit below 4 GiB: room for one heavy command), further splits nobody waits for are held, for ten
  minutes, then one a minute starts; a person's turn, an agent's own turn and an awaited split start; while parts are held, relief is asked for every five minutes. What Autark holds is measured along its process
  trees (`system/pc-usage.ts`) by one company at a time, at most twice a minute (every 10 s while memory is critical), and only while turns work and the PC uses more
  than the budget. No engine, no turn and no App's server is stopped for memory. Only a command that a turn's engine started in a
  shell, or the shell tool's own, goes when it holds a quarter of the budget (`heavyFrom`) while memory is critical: its turn
  hears it first, and 30 s to 2 min later it is ended if a fresh process list still shows it that big below this runtime; an older warning is given anew;
  below 512 MiB of commit (`SPENT_BYTES`) it ends at the first measurement, without that grace (`agents/runaway.ts`). Low disk space is information in the agent's
  volatile environment (`context/environment.ts`, below 2 GB), so it can keep working and make room. Actual write
  failures follow the normal error paths. An agent homed on another linked CEO PC runs its turns there: `pump()`/`idle()` skip it
  here, and its due wakes are handed to that PC (`devices/sync/home.ts`, §8).
* **Why a line waits, in its chat** (B-079, `agents/dispatch-wait-lines.ts`): a person's or colleague's line whose
  agent belongs on an unreachable home PC gets one status line per chat – "<Name> works on <PC>, and that PC can't be
  reached right now. Your message waits and goes to <Name> as soon as the PC is back." (no "this PC", no "offline": a phone
  reads the same chat, and "offline" is only the view of the PC that writes it). The open lines are kept in kv `away-lines`
  (agent:chat → message id) and marked `waiting.open`, so only they stay unfolded (`isWaitLine`, message-rows.ts). One rule
  ends them: `settleAway` re-checks every stored line (agent there and not archived, its PC in the agent row still the one
  named, that PC still out of reach) and removes or rewrites the rest – at the dispatcher's start and on every
  `agent.upserted` / `device.upserted`, and the pump of an agent whose PC is back. 3.1.185.
* **Steering**: an important message in the chat of a running turn steers it when the engine can
  (`dispatch-steer.ts`), else the turn is interrupted at its next tool boundary (`dispatch-boundary.ts` – a call in
  flight is never cut) and that chat runs next. A normal message is folded into the running turn when the engine
  can steer. Only the person's own Stop aborts at once. B-080 (owner 08.11.: "einfach ganz normal … wie bei Codex oder
  Claude Code … mittendrin … dann wird die Nachricht eingefügt"; live 05.–08.11. 0 of 18 lines that came while the agent
  worked were folded, same chat median 535 s): folds of one agent and chat run one after another, and a fold the engine
  refused because its turn had not started yet (a rebuild, a compaction) is tried again every 2 s while that turn runs
  (`agents/dispatch-fold.ts`); a line with files is folded with each file named and its place (only a recording to be heard
  and live speech wait for the next turn); a colleague's answer still streaming no longer stops the fold (it takes a new seq
  at its end); an important line from another chat is folded too instead of cutting the turn; a person's un-quiet line in a
  group reaches every member's running turn wherever it works (`dispatcher.hear`, `chat/delivery-route.ts` hearAll: a group
  frame, no waiting line, the pick still names who answers; a 'mentions' agent hears only its mentions); Claude Code takes a
  steered stdin line at its next request too (it is queued "next" and folded between tool calls), so a 'next' relay goes there.
* **A waiting split call in the dispatcher** (owner 29.11.2026: no fold turn any more – the agent folds its own context, §5.1): a
  person's line, an important line or a call voice's `now` relay ends the running turn's waiting `agents.split {wait: true}` call
  (`endWait`, §4.5), so the turn reaches its next step and reads it; a `next` relay does not.
* **The turn** (`agents/turn.ts`): `turn-prepare.ts` (mode: task → chat → agent; route; native session; prompt),
  `turn-attempt.ts` (engine run with our tools, every text the engine writes handed to the run's chat outbox, reasoning as
  run items, `stall-watch.ts` for a silent engine, `native-timeout.ts` for running native tools), `turn-finish.ts` (session,
  cursors, the end-of-turn posts, cost). Everything an agent did is in the run journal (`runs/journal.ts`).
* **One context per agent** (13.11.2026, `shared/model/origin.ts` threadKey): every turn of an agent runs in its main
  thread `'main'` – one native session (`agents/sessions.ts`), turn state, repair notes, volatile-delta record and context
  ledger (§ ledger, keyed by agent and thread; message items `m<n>` count the thread's messages, found by ref `msg:<id>`;
  the ledger window starts after the thread's last renewal, `context/ledger/window.ts` startWindow) – whatever chat, task
  or source woke it; only a split's part has `split:<id>`. The wake's chat only decides which lines the input carries
  (the delta from the agent's cursor there; a new session gets that chat's full projection). Lines of other chats reach a
  running turn as folds (`dispatch-steer.ts`); a done turn marks them seen. No per-chat catch-up any more.
* **Output only where addressed** (13.11.2026, `agents/chat-out.ts`): what an agent writes stays in its run log; a block
  `<chat to="ch_… [ch_…]" [push|quiet] [files="a, b"]>text</chat>` in any of its texts (a streamed segment, a Codex
  commentary, the final text) is posted into each named chat the moment its closing tag arrives (once per run; the final
  text's last open block closes at its end) – `push` = priority important (a push to persons; in a chat with other agents
  it reaches every agent's running turn, else wakes them), `quiet` = silent (no unread, wakes nobody; an @mention still
  reaches that member; a quiet line that names the person is posted as a normal line – `quietUnlessPerson`, B-092), none =
  normal; a `task_…` id writes into that task's thread and makes or joins it (§4.3). An agent's @mention of the person makes its line a `reply` notification; only `push` rings (B-092: 14 pushes in
  three days came only from an "@Name" salutation; a chat the person set to "Mentions and tasks" still hears a mention; an
  `@` inside an e-mail address names nobody). A block to a chat the agent is not in is not posted; the run log and the next
  turn's repair notes say so. One into a chat where a part of the agent stays is held (`chat-out-stay.ts`): the turn reads who
  answers there and may write it again; once it can no longer be told, that part gets the words. The block format is
  `chat-blocks.ts`. Ask blocks and ```app todo blocks in a posted text become to-dos. At the end
  (`turn-finish.ts`): a call turn's answer is spoken and posted in the call's chat – only while that call runs
  (`callState(record) === 'running'`, B-092; a call that ended during the turn gets what the turn addressed to its chat as
  a normal line, and the lines of an ended call read as said in a call that has ended); the one safety net – a person's line
  woke the turn and nothing was addressed – posts the text outside blocks into the chat of that person's newest line
  (`log.info('unaddressed answer posted')`). `runs.conversation_id` is the chat of the main wake (a split part's: its
  `chat`, migration 101), and every posted message carries its `runId` (a run with no chat of its own works for the chat
  it posted into last – `chat/live.ts`, §4.2).
* **Activity log** (13.11.2026; since 16.11. on the agent's Work page `#/team/<id>/work`, `ui/team/AgentWork.tsx`, which
  the profile's "Show work" opens – the profile itself has no log; above the log `WorkNow.tsx` shows the running work and
  the really active tasks – a turn runs on it or it moved within 24 h, `team/agent-work.ts` – with older open and waiting
  ones folded): `ui/team/AgentLog.tsx` shows the journal as one record in
  time order instead of a run list – per turn a muted system line (time, what started it, chat, model; Stop while it runs),
  its step lines (`run-steps.tsx`: tool calls opening to input/output, thoughts, the runtime's own notes as plain lines from
  `shared/text/run-notes.ts`), the agent's updates and answers as open words, a split as its "Split · 1 of 3 done" line open
  as columns (`ui/splits/SplitLanes.tsx`, rows by `split-lanes.ts`: one column per running part with its own steps, cut where
  a part comes back – "Done · … · back to <agent>" – so the rows below have a column less; starts within 2 s share a row;
  waiting parts in one muted line; the block scrolls sideways on narrow windows), and
  a closing line (status, duration, tokens, cost); day lines, "Show earlier" pages back, live over `runs:<agentId>`. Read
  by `agents.log` (RPC, `rpc/handlers/org.ts` → `runs/log.ts`, whole turns up to ~400 items a page) and by the
  agent tool `agents.log` (`tools/builtin/agents-log.ts`, any mode, found through `tools.find`, named in `agents.list`):
  any agent reads its own or a colleague's turns as lines, splits included. Nothing is written for it.
* **Outages** (`agents/outages.ts`): a usage limit, a signed-out account or a lost connection is not a failure –
  the work waits and continues when an account becomes usable. Einfach-Runde 2 point 3: one gate, one wait – before it
  claims, the dispatcher asks whether routing could take an account now (`agents/dispatch-gate.ts`,
  `accounts/failure.ts` `turnAccountUsable` with the catalog's models); no: nothing is claimed, the wakes stay due and
  the agent is held until an account or model event or one timer at the first account's free time hands it back (a
  split lane waits at the same gate). Owner 30.11.2026 ("the runtime does it when a subscription is used up, not the
  chats; it never really aborts"; since 22.12.2026 a person who waits in a chat reads it there once, `agents/held-line.ts`): a turn that still meets an account outage mid-way first fails over to another
  account inside the turn (`agents/turn.ts`); with none left its run ends 'interrupted', nothing goes to the chat (no
  failed bubble, no Paused line), and its own wake goes back with a restart line (after a tool with an unknown effect:
  "cut – I check what it already did") – due at once while the gate holds it, else after `againIn(attempts,
  PACE.work)` (`agents/dispatch-runs.ts`); a chat's, a task's and a chat-free run's alike. A chat-free run's wake goes
  back after any failure (it is the only record of its event). The wait shows as a status: STATUS.md's engine lines
  name the plan used up until when, "Work waiting to retry" how many wakes wait (`root/status.ts`).
* **Restart**: interrupted turns resume; work a cut-off run belonged to hears one "interrupted – check what was
  done, then continue" note (`tasks/recover-notes.ts`). Start order in `runtime/main.ts` (B-075): the device sync
  (`startSync`) attaches its listeners first, then the reconcile ends the rows still streaming – only those of runs in
  this PC's own journal (`MessageRepo.streaming()`; runs never sync, a synced row is its home PC's to end) – and
  `endCallsLeftOpen` ends the calls left open (§9), so both changes travel like any other; then runs and wakes.
  Right before an update stops the runtime, main calls `system.prepareRestart` – answered on main's own link only
  (16.11.2026; anyone else hears that `system.install` is its way): `compose/restart-pause.ts` stops the dispatcher,
  ends by itself after 2 min when no restart follows, and is closed as the first shutdown step, so a stopping runtime
  never starts work again.
* **Retry context** (`agents/interruption-context.ts`): a pause under 60 seconds with unchanged input adds no
  narrative. A longer pause or new messages, edits, scheduled events or task details surrounds the current input
  with timestamped **App system events**: interruption, intervening event references, retry now. Causes come from
  the existing run journal; after a crash the last recorded activity is named, without claiming to know the crash
  time. One small `kv/turnInput` marker per agent/thread holds the latest run id, input seq, task digest and note
  timestamp. Same-run failover/renewal carries its failed attempt explicitly. Wake notes retain their individual
  reasons; an app retry is never labelled as the AI's own note. Original messages and action recaps stay canonical.
* **Emergency stop** (`agents/work-stop.ts`; window, tray, global shortcut, phone): a stored latch, the dispatcher
  starts nothing, running turns and engine background commands stop, computer input is cut. "Resume" lifts it. The
  tray entry and the shortcut reach every company on this PC (§3).

### 4.2 Chats

* One conversation type for 1:1s, groups and agent-only rooms (`chat/service.ts`). Every pair has one default 1:1
  (`chat/direct.ts`); the owner always has a 1:1 with every agent.
* **A private agent's own chats** (`chat/agent-space.ts`): a chat with one agent only, in a private space, carries that space,
  also one from before the agent moved in. Nothing unmarks it. The live lists of what colleagues told a person and who
  works for one leave out such a space's chats for an agent outside it that is no member (`knowledge/acl.ts`).
* **Whose a CEO's 1:1 is** (`chat/own-pair.ts`, 25.12.2026): with several CEOs a row says `human` for whichever of them it means. A
  1:1 of a CEO and one agent therefore names its CEO by their users `ref` in `settings.ownOf` (`human` the first, `per_…` a later one),
  written once when it is made (`create.ts`, `direct.ts`) and never changed. One from before is placed by the device in its id and
  whose that device was then (`kinds/assigned.ts giftOf`, `givenAt`); what cannot be told stays every CEO's. Groups, people's chats,
  voice rooms, system chats and a task's room are nobody's own. Both CEOs' PCs hold every chat, because the agents on them work in it;
  what differs is what a person is shown: the lists, search and spoken targets (`rpc/actor.ts` `listed`), what an open window hears
  (`rpc/own-events.ts`), a CEO's phone (`devices/sync/phone-chats.ts`), and who a line rings (`delivery.ts`, `pwa/person-push.ts`).
  A page of `<data>/pages` finds and hears what the window it stands in does (`rpc/page-client.ts` `showsPerson`).
  The first CEO may read another's by its id (`readOnly`: no cursor, `mayAct` refuses every change), a later one gets `not_found`.
  The refusal sits at the RPC door alone, never in `ChatService.send`, so an agent on the other CEO's PC still answers there.
* **Who is woken** (`chat/delivery.ts`, `delivery-route.ts`): in a room of two, a message wakes the other member if
  it is an agent (agent ↔ agent too). In a group the rule is the same for every author (person, colleague, agent) and
  the author is never woken by its own line: @mentions wake the mentioned agents; an important line (a person's
  `/important`, an agent's push) wakes or steers every agent of the chat and rings every human member; a normal line
  that mentions nobody wakes the chat's top agents – the agent members whose manager is not a member, else the lead
  (`chat/group-wake.ts`, no model call) – with a note that nobody is obliged to answer; in a chat with one agent that
  agent is woken; a silent line wakes and rings nobody. Reply modes per agent and group: auto, mentions, all
  (`chat/reply-modes.ts`). Everyone else reads the message later through their read cursor (`context/delta.ts`) – no
  paid turn. Every human member (owner and people of the organisation, not the author) is notified by one rule
  (`delivery.ts` notifyHumans: the owner through the notification service, a person as a `person.notice` that
  `pwa/person-push.ts` sends to their devices). An @mention reaches exactly that member, from a quiet line too.
* **Levels**: in the app the person sends normal or important (`/important`), never silent. A silent line (an
  agent's, the system's, or a person's from `wf send --silent`) wakes nobody it does not @mention –
  `chat/quiet-pickup.ts` lets the agent pick a person's quiet line up when idle. Agents write `<chat>` blocks (§4.1
  "Output only where addressed"); an agent's quiet line is nobody's to pick up. There is no `chat.send` and no status
  line of an agent any more.
* **One id for a line on its way** (Schlank 26.11.2026): a Send puts the line into the page's chat outbox first
  (`ui/chat/pending-sends.ts` over the page's one outbox `ui/lib/outbox.ts`, IndexedDB – the feedback outbox and the
  held dictation pieces use it too) under a message id the page makes; the line is a normal `Message` of the chat's own list
  with state `sending` (drawn with the clock by `MessageItem.tsx`; no separate renderer, no filter of unsent lines), the
  field is free at once, and the outbox gives it to the connected PC again after every reconnect, oldest first, until a
  PC has it – its row with the same id then simply replaces the line (`putMessage`). The outbox entry is the composer's
  `Draft` that was sent (the same object plus id, time and what goes out); a field's own unanswered `ui.saveDraft` is
  this device's row `owner-draft:<chat>` (`ui/chat/composer/draft-rows.ts`), so after a reload nothing compares saved drafts with waiting
  lines: the lines show again as `sending` and the emptied field reaches the PC with them. A chat's draft lives only in
  its field's signal (Einfach-Runde 2, `ui/chat/composer/draft.ts`): the PC's saved drafts (ui.state) and this device's copy
  fill the fields nobody changed on the page (`seedDrafts`), and the chat list's "Draft: …" reads the field itself. A
  `messages.send` `clientId` names the message (`chat/message-repo.ts messageIdFor`: a message id is the id, any other
  key is hashed with the chat), so the same line given twice – to one PC, or to two that sync later – is one row; the same
  id in another chat or by another author is a conflict. Only a refusal gives the line back to the field. No answer is no
  failure (Einfach-Runde 29.11.2026: the phone said "not on a PC yet" for lines the PC had): the line keeps its clock and
  goes again after every reconnect and, while connected, after 5 s doubling to a minute – no warning, no "Send again".
* **A chat's lines on a device** (Einfach-Runde 29.11.2026, `ui/lib/store.ts`): one list per chat is the only place a view
  reads lines from, and every view of the chat – its row in the list and the open chat – is fed by the same events: the
  page holds the `chat:<id>` topics of every listed chat (newest first, at most 200; `rpc.subscribe` counts holders per
  topic), so a new line of any chat lands in its list, and a chat opens with it. A chat's summary carries its newest
  non-silent line whole (`ConversationSummary.last`, the row `messages.list` returns); the UI puts it into the chat's list
  (`upsertChat`) and keeps no copy in the conversations signal – every preview (chat row, its time, the Draft/You/name
  rule) is derived from the list (`newestLine`); `unread` stays the PC's count. The newest page comes when a chat opens
  and, after every (re)connect, for the open chat and up to 20 chats whose list lacks the `last` the PC names
  (two at a time, one request per chat; lines that arrive meanwhile win over the page). A list from an earlier
  connection (maybe another PC's seqs) is refreshed by its first new line; read marks go only from lines of this
  connection, and only while the person is at the device (`ui/lib/at-device.ts`: at a PC the window has the focus and had
  a hand on it within the last minute, on a phone the page is visible).
  On a phone or in a browser one module, `ui/pwa/device-copy.ts` (one IndexedDB record family and version,
  one restore at start, one keep-current watcher, one handler for 4403 = this device was removed → drop everything), keeps
  the app snapshot with the task details, and each chat's newest 60 lines (never a line on its way), and gives the
  snapshot and the 40 chats written last back at start, so a chat opens at once without its PC.
  In a phone app the page reads its own units instead (`ui/pwa/units.ts`, `local-page.ts`), and a start has two steps
  (24.12.2026): the first screen – the chat list and the newest 40 lines of the open or tapped chat, found by the small
  rows `first:list` and `first:chat/<id>` (`first-screen.ts`), whatever the phone holds – and then the whole store, read in
  parts beside the page and put in place in one step. `storeRead` (`ui/lib/local-store.ts`) says when that is done: until
  then no view shows a loading sign, calls something missing or asks a PC for it. The rows are only a hint: the store wins.
* **What an agent reads** (13.11.2026, `context/render.ts` lineLabel): every chat line it receives – delta, fold,
  chat.read (also with `query`), the ledger – carries `[ch_… "Title" · Author · HH:MM #seq]` (the owner "Name (CEO)", a quiet
  author "(quiet)", a system line without author); its volatile prompt has "## My chats" (`context/chat-overview.ts`:
  up to 40 chats, newest activity first, `ch_… · title · last author: last line…`, archived marked; B-092: a chat a person
  is in carries " · <Name> reads here"; task threads are left out – they stand in "## My quests") instead of the former
  "## This chat". **The person's line a turn answers arrives
  whole** (B-092: the owner's longest message had been cut before its ask): no `BODY_CAP` cut for it, and `chat.read {seq}`
  returns that one line alone and uncut by the output head cut – one bound for both, `WHOLE_CHARS` 100,000
  (`tools/outputs.ts`), past it the head and the tail with one line between naming the file that holds all of it.
* **The quiet path** (KI-Runde 17.11.2026, B-092; measured 15.–17.11.: 302 agent lines to the owner against his 121, 244
  of them task status lines): what reaches the person is a result, a question only they can answer, or something they must
  do. An agent's quiet line renders as a compact row "<Name>: <first sentence>" in the status burst
  (`ui/chat/message-rows.ts burstView`, `MessageItem.tsx` StatusGroup): one burst has one shape for one line and many –
  earlier lines fold into one "N earlier updates" row in their place, an opened line stays open and nothing above it moves
  when the next arrives; a line that carries files stays a bubble. A silent line does not move its chat in the list
  (`chat/service.ts nextSeq(…, { quiet })`; the sync intake passes `{ quiet: message.silent }`). The work view shows the
  agent's own sentence – the first sentence of its newest commentary note 'Update' (`chat/live.ts stepOf`), which stays the
  step until its next one – instead of its newest tool label.
* **Who is working: the running runs, one source** (`agents/dispatch-runs.ts` + `dispatch-live.ts`, `chat/live.ts`,
  `devices/sync/live.ts`, UI `lib/working.ts`): an agent works exactly while it has a running run. The dispatcher's
  running map holds a run from its start – before routing, the memory wait and the subconscious's look – to its end,
  whatever the end (done, failed, skipped, the person's Stop, the emergency stop, an urgent cut, a crash, a shutdown, a
  release after an ignored abort), and announces every change of it as `agent.activity`. Nothing about running work is
  stored: `agents.status` is only the person's pause ('paused' | 'idle'; a per-step value an older version left reads as
  'idle', `status_note` is unread), so no lost write can leave an agent "working"; after a crash or restart the map
  starts empty and the runs left 'running' end 'interrupted' (`runs/journal.ts reconcile`). `chat/live.ts` adds to each
  running run its `step` (its current step label from `run.item`, or the agent's own sentence – the first sentence of
  its newest working note 'Update', which holds against tool steps for SAID_HOLD_MS) and its `chats`, by one rule: its
  own chat (a split part's: its group's chat), a chat whose person's line was folded into it (`dispatch-steer.ts`), the
  chat its task was given in (`TaskLedger.givenIn`), and for a run with no chat of its own the chat it posted into last;
  a chat a run only posted into shows nothing. Windows and phones hear the list – this PC's runs and the person's other
  PCs' with their `deviceId` (`sync.live`, §8) – as `agent.activity`: `rpc/running-work.ts` maps the event through
  `allActivity`, `agents.activity` answers with it at every (re)connect, a person's device gets it narrowed to their
  chats (`people/events.ts personActivity`); a step or chat change without a new list from the dispatcher is announced
  by the same event (the first at once, further ones together after 500 ms). A page asks for it with `agents.follow`
  (24.12.2026, `rpc/follow-runs.ts`, UI `lib/follow-work.ts`): it gets the whole list once and then `activity.changed` –
  the changed runs, the ids of ended ones, `open` when it changed – with a number that rises by one each time, taken
  after the person's filter; a gap has it ask for the whole list again. It follows only while somebody sees the page or a
  call runs on it, says so again every 20 s (the PC stops after 90 s without a word) and then gets no `agent.activity`;
  a client that never asked (an older app, `wf events`) keeps getting the whole list. No chat summary carries it
  (`ConversationSummary` has no `live` or `working`). The UI derives every "working" from that one list
  (`ui/lib/working.ts` `runsIn(chatId)`, `workingIn`, `isWorking(agentId)`, `ownRun`) and says what a run does with one
  formatter (`chat/live-text.ts doingText`) – chat header, chat list row and its avatar ring, work view, members, Team,
  the Work page and a task bubble alike. `runs`/`run_items` stay this PC's journal (Team › Runs). A running split group
  shows as its parts' runs (`AgentActivity.split`); the header line folds a group into one entry ("2 of 5 parts working").
* **Loop guard** (`chat/loop-guard.ts`, B-080 `chat/delivery-route.ts`): agent-to-agent rate, ping-pong and circular discussions without a
  person's line, task progress or work between the lines pause agent-triggered wakes until a person's line, a task change or a line
  from a turn that did work (a task, schedule, hand-over or result run counts as work); an @mention always wakes and ends a
  back-and-forth pause, and the rate pause ends by itself once the minute has room; more than five important messages of one
  author in ten minutes count as normal.
* **Scheduled messages**: a scheduled post (`messages.schedule`, `schedules/post.ts`), set in the composer's schedule
  mode (§4.6, §11). Text only: the runtime keeps no attachments or secrets for a scheduled message.
* **Notes**: one shared Markdown text per chat (`notes/store.ts`, `chat_notes`), last write wins; agents use
  `chat.notes.read/append/write`, the person a Notes tab (§10).
* **Old messages go by themselves** (2.1.278, 25.12.2026; `chat/old-lines.ts`, `chat/keep.ts`): `settings.keep` of a chat says how
  long its messages stay (`week`, `month`, `year`, `always`). A new chat starts with a month; one from before has no `keep` and loses
  nothing until somebody sets it. Once a day every PC works out for itself what is old in a chat, as a time, because `messages.seq`
  differs per PC, and removes its own rows in portions of 500. Four things move that border back, and with it everything after them:
  the chat's time, the tenth newest message a person sees, the oldest one a person who reads on this PC has not read, and the oldest one
  an open question to a person hangs on. A task's room is made with `always` (`tasks/thread.ts`). The first removal comes a day after
  the last change of `keep` (`keepSince`), so setting it back within that day undoes it.
  Only the pair `keep` and `keepSince` travels, and of two PCs' pairs the later one stays; no PC tells another what it removed. The
  message's line in the change list stays without its row (`Feed.keptOld`, `h` = `old`, under the version it had, so that a Delete from another PC still wins), and `devices/sync/apply.ts` passes over a message
  known by such a line, so a PC that was off never brings it back. Expiry never queues files for removal: another PC may still have the
  message but not the bytes. What a removed message held is noted here under its id (kv `old_line_files`, `chat/reclaim.ts
  noteOldLines`), and the note keeps those files from every other clean-up (`files/references.ts firstUse`). It ends when that message is
  deleted on a PC that still has it, or its chat is; then what nothing else uses goes as usual.
  Pages hear `messages.oldRemoved` with the time before which lines are gone; a phone that was away asks `chats.oldRemoved` after its next
  successful pull (`ui/pwa/local-page.ts dropOld`).
  The person meets it in three places (`ui/chat/KeepMessages.tsx`): the orange bar in a chat without `keep` that holds at least 200
  messages older than a month, "Keep messages" in the chat's details under Advanced, and the line at the very top of a chat with a time.
  Agents set it with `keep` in `chat.update`, in a chat with a person only when that person asked. Who looks for a message that went reads
  that it is gone for good and that its number was right (`context/gone-lines.ts`).
* **Notifications** (`notify/service.ts`): the one path for "the person should know"; per-chat level; pushes by
  default for to-dos, blockers and important messages; web push to paired devices (§8). The desktop host
  (`main/host-services.ts`) plays a sound by default (`notifications.sound`): one per 3 s across all notifications, a
  beep while the window has focus (then no OS toast), else the OS notification's own sound; none for silent ones. In the
  window, toasts for to-dos and blockers stay (`ui/lib/toasts.ts`, ttl 0) until Open, Dismiss, the
  person reaching where Open leads (the chat, or the to-do on the Tasks page) or the task finishing
  (`ui/lib/store-events.ts`), and so does an install that did not land (`toastStartNotice`); an important message,
  mention or link line goes after 20 s (`NOTICE_ONLY_MS`, 16.11.), done and reply toasts after 6 s. Nothing toasts for
  what the person already looks at.
  **The owner's other PCs** (B-077, B-078 held push; `devices/sync/notify.ts`, `pwa/held.ts`): a notification that
  pushes gets an id and a tag. The PC that decides it pushes it itself – to its own subscriptions (`pwa/push.ts`) and to
  the owner's subscriptions of my other PCs, which sync brings with their VAPID keys (the old roster, `sync/roster.ts`,
  went with identity-sync P5; the devices list as a sync unit follows in P6) –, whether or not it has a phone itself.
  The old hand-over (mesh `notify.relay`) is gone (P2). The service worker shows a notification with the same tag
  and id only once within its origin and wakes the open page on every push; a phone with subscriptions in two origins
  (a browser paired by QR at two PCs' own addresses) is alerted once per origin – one pairing (a code typed in the
  iPhone or Android app) avoids it.

### 4.3 Quests and to-dos (Quests-Runde 20.11.2026)

* **One task model, two kinds** (`tasks/service.ts`, `shared/model/tasks.ts`): a task row has `kind` `'quest'` or
  `'todo'`. A **quest** is a goal with an end (`doneWhen`), owned by an agent or a person, and holds to-dos (their
  `parentId`); a **to-do** is one thing one owner (agent, colleague, the person = `human`) does, in a quest or not. One
  level only (`tasks/quests.ts`): a quest never sits in a quest, a to-do never holds to-dos – a to-do placed under a
  to-do goes into that to-do's quest, and a top-level to-do that gets one becomes a quest. Order inside a quest is
  `dependsOn` ("after", `tasks/depends.ts`; an end that opens several to-dos of one agent wakes it once). Closing a quest
  ends its open to-dos quietly ("Quest closed: <why>"); opening it again (reopen, undo) brings them back as they were
  (`quests.ts reopenTodos`); the last open to-do ending wakes the quest's agent owner once ("Every to-do of <quest> is
  done – it is done when …", `tasks/transitions.ts`). A wait is `status: 'waiting'` + `waitingOn {on, who|ids, why,
  since}`; notes say what is to be done now. A task may be chat-free. Rows, FTS and the atomic claim: `tasks/repo.ts`;
  optimistic concurrency by `rev`.
* **One "when"**: `at` (epoch ms) + `minutes` on a to-do – the person's time: drawn on their calendar, it rings and
  pushes them then. A day without a time is `at` at local midnight without `minutes` (`shared/model/day-settings.ts
  isDayOnly`; it rings at that day's work start, `ringAt`). **Agent work has no time – in code**: `at` on a to-do whose
  owner is or becomes an agent or "team" is refused (`tools/builtin/tasks-util.ts AGENT_TIME`), migration 110
  carries no agent's old due date over, Send to… an agent puts the person's
  time into its notes, and task lines an agent reads print no time on agent work (`VERGESSEN.md` in
  `.local/quests-20261119`: 62 % of agent tasks carried a date a median 41 h ahead, finished in 0.6 h).
* **Read rule**: every agent reads every task. **"Only me"** (`private` on the row) means the person does this one:
  the AI sees it, keeps it in view and helps around it (notes, a reminder, its quest, a time), but an agent never gives
  it to an agent or "team", never closes it, nor its quest while it holds one (`tasks/service.ts onlyMeLine`, `give`,
  `finish`; the tools refuse the same before any change). Nothing is hidden – it travels to every PC like any task, an
  employee's PC included (`devices/sync/employee.ts`).
* **A task's thread** (`tasks/thread.ts`; owner: "pro einzelnen Task einen Chat … also einen Verlauf"): the history of
  one quest or to-do is a conversation whose id IS the task id (tasks rebuild P1: found by its task, not by a prefix), made on
  demand – two PCs that make it write the same id; no table, no sync change. Members: the people the task concerns, its
  agent owner as lead, the agents that made or gave it; a person's to-do that names no agent has that person's assistant
  (`day/assistant.ts`) as lead; whoever joins later reads it whole (`history: 'full'`). It is in no chat list
  (`chat/conversation-repo.ts` list skips `task_…`; UI `ui/chat/threads.ts isThread`), is named by its task
  (`chat/titles.ts`), and a person's line there wakes the task's owner with the task (`chat/delivery-route.ts`). Event
  lines – given, waiting, done, quest closed, recording attached – are quiet status lines (`TaskService.line()` →
  `threadEvent`); unread is a dot on the row (`chats.threadNews`); `chats.thread {taskId}` opens it; an agent writes
  there with `<chat to="task_…">` (`agents/chat-out.ts` joins it); removing a task removes its thread (`dropThread`).
  **The person's line stays with the work**: a to-do made in a turn a person's line started gets that line whole as the
  first quoted entry of its thread (`tools/builtin/tasks-util.ts keepPersonLine`, drawn by `ui/chat/KeptLine.tsx`) – only
  when every person in the thread reads the chat it came from, else its link alone (`LINE_ELSEWHERE`; a later joiner gets
  the same, `keepQuotesFor`).
* **One task door** (Einfach-Runde 29.11.2026; owner: "die Blase … soll genau das machen, wie wenn der User in das
  Textfeld bei Task reingeht"): `tasks.addLine {text, clientId, attachments?, quest?, target?, private?, slotAt?,
  picked?, dropped?}` (`tasks/line.ts`) takes the line as the person typed or said it and does what the Tasks page's
  Enter does – the line rule of `shared/model/task-line.ts` (one to-do per line, the used time phrase out of the title),
  then each to-do through the intake below with the clientId `<clientId>:<n>` (a retried send makes nothing twice);
  files go on the first. The Tasks page, the PC's floating to-do button and the Android bubble over other apps all send
  through it, so any later change of the task system reaches every input by itself.
* **The one intake of a person's line** (`tasks/quick.ts quickCreate`, the function – Einfach-Runde 2 removed its own RPC;
  every input reaches it through `tasks.addLine`, the chat's `/todo` (`ui/chat/composer/slash.ts`) too, and a calendar
  slot through `calendar/add.ts`): `{text, at?, minutes?, quest?, private?, attachments?, clientId?, target?}`. The line stands at once as a chat-free to-do (title = first line, notes
  = the rest, a plain Done), in the picked quest, at the time they confirmed. A line that names nobody is stored as 'team'
  and placed by the router (`tasks/give.ts`); one with a confirmed time or "Only me" (default: `settings.day.aiHelps`
  off; the line's own choice wins) stays the person's and wakes nobody. `target` (Send to…) hands it
  straight to an agent, branch, team or colleague (`handOver`). A retry with the same `clientId` answers the first to-do.
  `day.add`, `todos.add` and the old quick routing are gone.
* **The agent's four task commands** (`tools/builtin/tasks.ts`, `tasks-list.ts`, `tasks-remind.ts`, `tasks-util.ts`; all
  four in the base core set; they replace twenty – `tasks.create/give/finish/get`, `todos.prepare`, `schedules.*` and the
  calendar's to-do tools; since 19.12.2026 `tasks.save` is what `tasks.add` and `tasks.update` were, both old names
  aliases of it): `tasks.save` without `id` and with `{title, for?, quest? ("new" with doneWhen), at?, minutes?, notes?,
  ask?, after?, doneWhen?, effort?, priority?}` – a to-do in a quest for me, a colleague, the person or "team", or a new
  quest (default: the quest of this turn's work); with `id` (or neither id nor title: this turn's task) only what it names
  changes – `title?, notes?, doneWhen?, for? (= give), at? ("" clears), minutes?, quest?, after?, status? (open · done ·
  dropped), waiting? (one line; "" ends it), result?, evidence?, effort?, priority?, quiet?, alsoHandled?` – done needs a
  result and runs the one verification; the follow-ups of a close are what this turn set up (new to-dos and reminders),
  listed by themselves; `tasks.list {id?, who?, query?, done?}` – my quests,
  or one quest or to-do whole with every owner's to-dos, waits, the ended ones and its thread; `tasks.remind` – my own note
  (§4.6). Times go through `parseWhen(value, now, profile zone)` (`tools/builtin/util.ts`, §4.7). A preparation for the
  person is a notes paragraph ("Prepared by <name>: …").
* **Per turn** (`context/quest-text.ts`, `context/prompt-volatile.ts`): `## My quests` – one line per open quest I own,
  hold an open to-do in or gave, no cap (`title · task_… · person: n open (next: …) · me: n · <colleague> n · next note
  <when>`), then `Other:` my lone to-dos; `## My calendar` – my check-in and my notes and posts ahead (§4.1,
  `context/prompt-volatile.ts`); the turn's own work as `## Current quest` or `## Current to-do` with the quest as
  it stands now (`questSnapshot`: done-when, every owner's open to-dos with waits and since when, the thread lines since my
  last line there); `## Related open work` when a person's new line is about others' open work (`relatedWork`, top 3). A
  hand-over of a `context.fold` is written by the agent itself (§5.1).
* **Across jobs** (`context/work-together.ts`): in Full Autark a lead sees which explicit waits share a person’s
  to-do, and an open item of their own to check while waiting. At most three waits, from already loaded work they own;
  no private, paused, future or watched tasks. The facts leave with the wait. No extra wake or message: the existing
  `agents/go-on.ts` line at a turn's end names open work that nothing will wake the lead for, and the lead decides. The shipped Thinking default
  distinguishes a thought from a request, and the reason for a correction from its scope. Leading adds pacing across jobs;
  greater capability does not change authority.
* **The watcher** (`tasks/watch.ts`; nothing in it wakes an agent on a timer of its own – `next_at`, the per-task looks,
  the stall pause and the 2-day nudges are gone): an owner for an ownerless row (`give.ts pickOwner`),
  an archived agent's work to its successor (`owners.ts`), the follow-up of an owner's turn (§4.4), recovery at start, and
  **the person's ring**: a to-do whose `at` is reached pushes once (kv `tasks/ringsTo`; on the CEO PC with the smallest
  id). **The morning pass** (`tasks/morning.ts`): at 07:00 profile time, once per agent and day (kv `tasks/morning:<id>`,
  a missed one a minute after the next start), an agent that owns open quests or holds open to-dos in them without an
  active reminder gets ONE wake listing them, each as `questSnapshot`.
* **Where handed work lands, and how loud** (KI-Runde 17.11.2026, B-092): a task carries an effort, never a model (a
  model is named where a context starts – `agents.split`, `agents.create`, `agents.update`, §6). Work handed from a chat
  the person is in to an agent who is not in it lands in the giver's 1:1 with the receiver; a task never adds anyone to
  the person's chat (`tasks/owners.ts`, `tasks/create.ts`). The card of a task an agent made for an agent is posted
  silent; the person's own hand-over card and a task for the person stay loud. A wait whose reason changed replaces the
  task's last wait line in its thread instead of adding one. A line of the one a task waits on, a person or a colleague,
  does not reopen it – it wakes the owner with the task, and the owner moves it (`chat/delivery-route.ts`). Progress goes
  into the thread.
* **To-dos with widgets**: an agent's ask block in a message, or `tasks.save` with `ask` for the person, becomes the
  person's to-do with a widget (confirm, choice, form, approve, checklist, timer, record, upload, review, or an
  agent-programmed ```app mini-tool; `tasks/block-todo.ts`, `tasks/widgets.ts`). `approve` is a plain question; its
  answer `{approved, note?}` binds nothing. "Later" moves its `at` (`todos.snooze`, undoable); "Repeat" is a timer widget
  with `repeat` daily · weekdays · weekly (`todos.changeWidget`): Done moves `at` to the next time, `todos.stopRepeating`
  ends it (`tasks/human.ts`).
* **A click is the person's line** (B-076, owner 05.11.: "das ist nicht eine Entscheidung, das ist einfach nur der
  Button-Klick"; `tasks/answer-receipt.ts`): an answer or a decline posts ONE message of the person in the chat (kind
  `answer`, idempotent per client id or block key) – their line (`shared/blocks/answer-text.ts`: the picked option in
  full, "Label: value" lines, "I can't do this: …"; a secret field shows only its `secret://` handle – the typed value
  is in the secrets catalog before the line is made) as a reply to the asking message,
  with the answer's files attached; `meta.answer` keeps the block key, the to-do, the one-line summary and what the
  block asked. The asking agent is woken as for a typed line (reason `message`, no note; on its quest when the to-do is
  in one, merging with that task's wake) and a turn running in that chat takes it in at its next step
  (`dispatcher.steer`); it reads "(answer to my ask "…")" before the line (`context/render.ts`). The line counts as a
  person's message for the loop guard (`chat/delivery.ts`). The to-do then ends quietly: no "Done:"/"Cancelled:" row,
  no `[ui-answer]` note (`tasks/lifecycle.ts`); a wait on the person ends with it (`tasks/transitions.ts endWaitOn` – the
  asker hears the person's own line). Exceptions: a chat-free to-do, or a line that cannot be posted (the person left
  the chat), wakes with reason `answer` and the line plus file paths as the note.
* **Finishing**: a result needs a summary; evidence is welcome, never required. With a done-condition and a
  connected verifier the result is checked once (`tasks/verification.ts`): verified, or one note and one wake to the
  owner; the person's own Done (an agent-led quest too) closes at once. Whoever created or gave the work hears once how
  it ended (`tasks/lifecycle.ts`, `transitions.ts endNote`); a quiet close tells nobody.
* **Transitions** (`tasks/transitions.ts`): work that waits on someone continues as soon as the wait ends (an answer,
  a message, a to-do it comes after).

### 4.4 After an owner's turn (Quests-Runde 20.11.2026)

**An owner keeps working on its task until it is done or it waits on something real**; nothing looks again by itself.
After each turn of the owner on its task (`tasks/watch.ts afterTurn`):

| Turn outcome | Next |
|---|---|
| The person's Stop | the task pauses until they resume it |
| Cut off (interrupted) | it goes on now |
| Usage limit or outage (no account or model) | one retry wake after `againIn(tries, PACE.work, retry-after)` – 1 min doubling to 30 min, counted per task (Einfach-Runde 29.11.2026) – brought forward when an account or model comes back or the host is online again; the restarted turn reads one line why (`agents/restart-note.ts`) |
| Done, failed or waiting | nothing – the awaited event wakes it; a later look is the agent's own reminder (`tasks.remind`, §4.6) |

`recover()` wakes the work a cut-off run belonged to once after a restart; the morning pass (§4.3) names the quests that
have no next note. The watcher never completes, blocks or escalates a task by itself.

### 4.5 Splits and Ultra

An agent can split itself into parallel parts and stay one being ("Ultra", `runtime/splits`, `contracts/splits.ts`;
B-083: the agent's own ability – the composer switch is gone, an older message's `meta.ultra` keeps its marker and a
short context note). The standing text carries the principle (`resources/prompts/work-handing-over.md`). `agents.split` (since
B-092 in the base core set beside `agents.split_tell`; 1–100 parts with title, brief – for whom and why, what good looks
like, what is known, how they check it, at most 12,000 characters –, optional `after`, and model, effort, temperature per
part: the model the hardest step of the piece needs; unset, a part runs on the origin's model, a fresh part on the strong
tier's best value when the origin is above it, `routing/router.ts`). Parts start when the splitting turn ends (the native
fork needs the finished turn) – **or at once with `wait: true`** (B-092, `splits/wait.ts`; measured: leads did their
finding-out by hand because a part only started when their turn ended, while 15 % of runs held 76 % of all tool calls at
340k–430k tokens per call): the call holds until every part ended, until `WAIT_MS` (a minute before the first of the hub's
`HUB_CALL_MS` and the stall watch's `STALL_TOOL_MS`, so 44 min) or until a line for that turn arrives (the dispatcher's
`endWait`, §4.1; the call then answers with what is there – `WaitEnd 'early'` – and the parts go on), and answers with the
"Split results" block the next turn would have read: each part's closing words, model · effort and state. While a wait is
open no part's end wakes the origin and a part's `agents.split_tell` note goes into that result; the results count as
gathered when the turn that read them ends done (a failed turn wakes the origin with what it did not read); the person's
Stop of that turn stops the waited group as a whole, as the person; a call that ends with its attempt (a failover) ends
'stopped', so its parts wake the origin. A part's own split does not wait. All parts run on their own dispatcher lanes (`<agentId>#<splitId>`, `agents/dispatch-lanes.ts`) from the origin's
context: a native fork (`claude --fork-session`, Codex `thread/fork`) or else a text checkpoint (`splits/fork.ts`).
A fork part starts lean (F26, 16.11.; owner 29.11.2026: the agent's own selection): the origin's record is copied into the part's
thread (`ledger.fork`), the items the origin left out for it – `hide`, or `hideBefore` + `keep`, the ids `context.list` shows – are
hidden in that copy once before the first start (`context/ledger/fold.ts foldCopy`; the part's selection is stored as `splits.pick`,
migration 115, only for a `fork` part; `context.restore` finds the originals in the copy), and the part starts from it as text
(`SplitFork` how `ledger`) – unless the native fork costs less: same engine, account and model, a warm cache,
and `(P − lean) × calls < writeInReads × lean` (B-092: `writeInReads` is the prior's cache-write price over its read price,
else the input price over a tenth of it, else 40 – `models/pricing.ts cachePrices`; sizes in the engine's own unit); a
brief part gets no copy. A native fork part starts from its parent session's start record (§5.1), so changed
stable sections reach it as was/now lines. A `fork` part its origin waits for inside the turn (`wait: true`) forks the
origin's running session on Claude Code only (`splits/fork.ts FORKS_IN_TURN`, measured 18.11.2026: 46,845 of 48,570 input
tokens read from the cache, 1.7k written; Codex `thread/fork` read 0 and 16,768 of 34,980, so such Codex parts keep the
condensed record or the text); a native fork's binding starts its own cost count at the origin's running total, which
Claude Code's fork carries (`agents/split-turn.ts seedSplit`).
A part is the agent: its section opens "I am <name> – this part of me takes …" (`context/split-section.ts`); it writes in
chats, switches its model inside its turn
(`models.set` → `dispatcher.continueNow` on its lane; it stores no next-step request) and a part's `agents.split` adds parts
to its own group (they start at once; depth 1, ≤ `SPLIT_LIMITS.partsPerCall` parts a call). `agents.split_tell` (`tools/builtin/agents-split-tell.ts`):
a part's note folds into the origin's running turn on the group's thread or wakes it there (`Dispatcher.tell` with
`onLost` → wake, never lost); the origin's note, model/effort/temperature change or stop reaches a working part
(`dispatch-lanes.ts` `tellRun`, `switchLane`). The origin sees "## My parts" (status, the model · effort · temperature
the part's turn runs on, last step, last note, first line of its result) and a working part's last steps through
`agents.split_results {steps}`. How many groups an agent has at work is not limited, only its running parts are
(`PARTS_AT_ONCE` over all groups); its prompt shows three groups with their parts and the others by one line each
(`context/split-section.ts`). In a git repository a part may get its own worktree (`git/split-worktree.ts`): 8 per repository
and 20 in all always, more while the disk keeps 10 GiB free (`shared/model/worktrees.ts`), else the part waits for one to
close; `shell.exec`
and `secrets.run` without `cwd` run in the part's folder (`ToolContext.split.cwd`, `tools/builtin/files.ts commandCwd`). A
part that hits a usage limit waits without using an attempt while no account can run it – at the dispatcher's account gate (`splits/holds.ts`). **Each part comes back on its own the moment it ended** (22.12.2026, `splits/gather.ts`; measured
before: 310 quiet results lay finished 58 min on average, hidden until their last sibling ended). Its result stands in the
"# Split results" block of the origin's next turn on that thread, whatever that turn is about, and a turn of the origin that
runs reads it at its next step (`gather.ts arrive` → `Dispatcher.tell` with `onTold`, noted as read only once a model
request has it), so no result is lost or given twice. How it comes back the part chooses as its last step:
`agents.split_tell {to: "origin", end, text}` keeps `text` as its result (its run's 'Answer' items with `data.closing`) and
ends its turn with the call where the engine can; `end: "wake"` wakes the origin while the siblings work, `"quiet"` waits for
its next step or turn. The choice is the row's `notify`, which starts as the origin's wish (`agents.split` `notify`), so it
survives a restart; plain last words follow that wish. A part that did not finish always wakes, and so does the group's last
end (one wake with the counts). The origin calls a working part back early with `agents.split_tell {to: n, end}`: the part
reads at its next step that it ends now with what it has. **A part's background command reports to that part**
(`splits/commands.ts`, 2.1.177), never to the agent's main turn: at work it reads the end at its next step; with its turn
over by plain last words it waits, queued with `COMMAND_WAIT` and without using an attempt, and goes on when the command
ends or a note reaches it; an end it waited for inside its turn (`wait`) is read there. A part that ended itself or was called back is finished: the command stands as a line under its
result, a later end as one quiet line for the origin, and a stopped part's commands end with it. One kv row per command
keeps this over a restart. A cloud job a part started has such a row too and the same rules; since it runs on while Autark is off, a restart
leaves the row as running and its real end comes later (`settle` compares rows and jobs once both are back). The merge answers whoever waited. `split_merge`, `split_stop` handle the rest; the person's Stop stops the groups that have not started.
UI: split rows in the team sidebar, in the chat and on a split page (`ui/splits`), menu Open · Stop.

### 4.6 Schedules

`runtime/schedules` (Quests-Runde 20.11.2026): two kinds (`fire.ts`) – **message** (the person's "Send later": a chat
post as if typed then, `post.ts`) and **reminder** (an agent's own first-person note at a time, once or repeating, about
a quest or to-do – `taskId`; it wakes the agent with the note, and the turn reads the quest as it stands, §4.3). The
reminder is an agent's only "look again later"; a repeat lives in its spec, a person's ring in the to-do's own `at` –
`routine` (tasks per fire, "Post as task") and `timer` are gone (migration 110 maps them: an agent's routine → a repeating reminder, a person's → a repeating message,
a timer → its to-do's `at`). A spec is `at`, `cron` (croner, IANA zone, DST-safe) or `every`, plus times, window,
exceptions and catch-up (`spec.ts`, zone math from `shared/text/when.ts`); an interval is stored anchored
(`anchoredSpec`), so every PC computes the same runs. Agents use `tasks.remind {text, at | repeat, about?, list?,
cancel?}` (`tools/builtin/tasks-remind.ts`; times through `when.ts`, words read in the person's zone) – their own time:
a note once is how an agent waits (it wakes with "I am awake again – at <set> I set this note for <time>: <note>",
`fire.ts reminderNote`); the check-in after a turn without `<idle/>` comes by itself (§4.1); each result echoes the next runs. A schedule another PC fires
shows its next run here too: `scheduler.ts` list/get fill a display `nextAt` (`firstFire`, never written), also in the
synced `schedule.upserted`. **The agent page** (`ui/team/AgentDetails.tsx`) holds an agent's own schedules: the next three
by next run, the rest (later ones, then the paused) under one "More (n)" fold, ended one-shots left off (one state rule
for every list, `ui/tasks/schedule-state.ts`), each with Edit (the Settings dialog) and the schedule menu; Chat details ›
Scheduled shows the two kinds (`ui/chat/details/Schedules.tsx`).
**On every PC of the person's** (owner 29.11.2026: no device is "the PC"): an agent's schedule fires where the agent runs,
the person's posts on every CEO PC that holds them (`devices/sync/home.ts scheduleFiresHere`, `tables.ts placeSchedules`)
– whichever is online sends. A post's message id comes from the schedule and its due time (`fire.ts postKey` → clientId
→ `chat/message-repo.ts messageIdFor`), so two PCs that send write one row after the sync; a PC that finds the post (or a
later one) already in the chat only moves on (`scheduler.ts posted`), and after a start, a resume or a clock jump the
person's posts wait `SETTLE_MS` (60 s) so the sync brings what another PC sent, paused or changed meanwhile. Schedules
travel to the person's other CEO PCs (`tables.ts` `schedules`, due times per PC); an employee's PC gets none.

**The person's side – the composer's schedule mode** (`ui/chat/composer/ScheduleBar.tsx`, `schedule-form.ts`,
`schedule-rule.ts`, `schedule-next.ts`, `schedule-mode.ts`; dates and zones through `shared/text/when.ts`; it replaced the "Send later" dialog and
needs no new runtime): "Schedule…" in the + menu or the Send button's right-click menu puts one block of settings above
the text inside the composer frame and lets the text area grow; nothing outside the frame moves. Rows: **Once | Repeat**;
Repeat has **Days** (weekday buttons at fixed times, stored as `times` plus `days`), **Interval** (every N minutes,
hours, days or weeks, anchored one interval from now or at *Starts*) and **Advanced** (a cron field); optional
*Starts*/*Ends* (`at`, `until`). Once offers date and time (an hour ahead by default) and chips (In 1 hour, Today
18:00, Tomorrow 09:00, Next Monday 09:00). One line in words shows the rule and the next run from `schedules.preview`
("Sends every Monday at 09:00, next: Mon 09:00"); bad input shows its reason there and keeps Schedule off, also for a cron
rule the runtime refuses. The Send button becomes a round clock button labelled "Schedule"; Esc or × leaves the mode and
keeps the text. A scheduled message carries no files or secrets (the mode says so and keeps Schedule off) and clears a reply
quote. Chat details › Scheduled lists a chat's schedules, repeating ones in words ("Every Monday
at 09:00"); the row menu offers Pause or Resume, Edit and Delete. Edit exists for the person's own message schedules
whose rule the form can show (not several times a day, a daily window, skipped dates or a run limit): it opens the
composer in schedule mode with the text and rule and saves through `schedules.update` (the rule only if it changed, so
an interval keeps its anchor; the Ultra switch is inert while editing, `schedules.update` has no Ultra field); the draft
that was in the field comes back afterwards.
**Settings › Scheduled** (owner 21.11.2026, `ui/settings/ScheduledPage.tsx` + `ScheduleDialog.tsx`, pure part
`ui/tasks/schedule-edit.ts`) lists the person's own schedules grouped by chat – an agent's stand on its page – (the shared
`schedules` signal, kept fresh by the schedule events): switch = pause/resume, Edit and Delete per row, "New message" = `messages.schedule`. The dialog
reuses the composer's `ScheduleBar` (props `form`/`onChange` now, no × there) and `schedule-form.ts`. `schedules.update`
takes `conversationId` (a message moves to a chat its author is in; `repo.save` writes `conversation_id`), and the person
rewords every scheduled message – an agent's too, still posted under its name – and an agent's reminder note (`post.ts`).

### 4.7 The Tasks page and the calendar (Quests-Runde 20.11.2026)

* **One page "Tasks"** instead of My day and Work (and their side-pane copies) – `ui/tasks/TasksPage.tsx`; routes
  `#/tasks[/<taskId>][?date=…&owner=…]`, also the default for any other address (`ui/lib/router.ts`; a
  chat route to a `task_…` id opens the task). One rail entry, one phone tab, one palette action and one side-pane tab
  "Tasks" (`ui/lib/vocab.ts`, `shell/Rail.tsx`, `shell/MobileShell.tsx`, `workspace/browser-model.ts` – a stored
  'activity', 'day' or 'work' tab reads as 'tasks'). Desktop: the quest column in the sidebar (`QuestNav.tsx`: "Quests" + `+`, with you
  · other · AI only, connected calendars on/off); the head ‹ › date · Day | Week · search (`task-search.ts`: a local stem
  match plus `tasks.list search`); the list – the input line, then the person's own tasks (`shared/model/person-lists.ts myLists`):
  to do, **Later**, **Done today**. Every task is the same row (30.12.2026, `TodoRow.tsx`): title, a line or two of text, who
  and when; a click opens its chat. Under it stands how it is answered: the question's buttons, one field to type, speak or
  attach (`blocks/ui/AnswerField.tsx`), "Done" without a question, "Open" where the answer needs more room. On the right the
  calendar; an open task's chat stands in its place, the list stays beside it (see "The detail" below). One column (a phone, the side pane, a narrow window): List | Calendar, quests as chips.
* **Each task once in the window** (Einfach-Runde 2, `ui/lib/task-map.ts`): one map by id holds every task the window knows
  – the open work, the to-dos, the finished window of today, tasks a view opened, every `task.upserted` – and nothing else is
  stored: a quest's steps are its rows by `parentId`; `tasks`, `todos`, Done today, the page's index and every detail or chat
  bubble are computed from it. Of two copies the newer `rev` wins; one handler (`lib/store-events.ts`), one reload
  (`store.loadAll` asks for the finished window with the snapshot).
* **The input line** (`TaskInput.tsx`, `input-model.ts`, `LineExtras.tsx`): typed or dictated (`use-dictation.ts`,
  the text field island `ui/lib/field/` – its height, file picker, mic cell and waveform are the composer's, the message
  edit's and the feedback form's too, Einfach-Runde 2); every time phrase is marked blue as it is typed (`findTimes`, below) – one phrase with a clock time is
  used at once (× drops it), a day alone or two or more phrases are offered outlined until one is clicked, otherwise the
  assistant decides; each non-empty line is its own to-do (dictation stays one line); text plus a click on a calendar
  slot = a to-do at that time. Its `+` is the Plus menu: Files…, Only me, Send to… (a colleague, agent or team –
  `target`). Enter → `tasks.addLine` (§4.3); the new rows read "<assistant> is sorting…" while it runs.
* **The detail** (04.12.2026: a task opens as the normal chat – `#/tasks/<id>` shows `ChatView` for the task's room in
  the main zone, a pushed screen on the phone, through `TaskChat` and `openTask(id)` in `ui/tasks/jump.ts`; the chat's own
  header, message list with the work view at its end, ask strip, composer and details panel). The start message (`TaskStart`) is drawn from
  the task's row, never stored a second time: the creator's avatar and name, the title, the notes as Markdown, "Done when",
  the task's files, and for the person's own open to-do its tool (`TodoWidget`: the ask widget, a mini-app, the recorder –
  its big teleprompter only while recording); none when an ask's own line stands in the room. Title and menu are the
  chat's header: Rename… opens the dialog, the menu holds the task's entries (`todo-menu.ts`: Later, Repeat › Daily ·
  Weekdays · Weekly, Show as, Can't do, Send to team, Only me, Important, Move to quest, Undo last change …;
  `task-menu.ts`: Rename, Give to, Done, Reopen, Drop, Delete) plus Mute, Mark read and Export. `TaskFacts` leads the
  panel "Task details": age, done-when, n of m done, "AI this week" (its agents' turn time since Monday,
  `quest-runs.ts`), the checklist, its parts (a part has no chat of its own – it opens its task's), the next note and the
  time chip (`TaskEdit.tsx`). The ask strip above the composer shows the oldest open ask of the task or its parts.
* **The calendar** (`TaskCalendar.tsx`, `calendar-model.ts`, data `ui/lib/day-store.ts`): a day grid and a week; the
  person's to-dos in their quest's colour (`--wf-c1…8`), dragged in 15-minute steps (`calendar.move` moves the to-do's
  `at`); connected calendars' events grey; done to-dos at the time they were done (a logbook); day-only to-dos in a strip
  above the hours; the AI lane – the agents' notes (`calendar/agent-runs.ts`) and their done to-dos, never open agent
  work – only while At work is open.
* **Runtime**: `calendar/service.ts` (appointments as stored rows; the to-dos with a time read from their tasks as rows of
  kind 'todo' – `calendar/repo.ts todoRow`, id = the task's, never stored: a person's open to-do at `at` for `minutes`, a
  done one at its end, a day-only one all-day; a move or removal changes the to-do's `at`), `calendar/add.ts` (a slot
  click: an appointment, or the person's line through `tasks/quick.ts quickCreate`), `calendar/rules.ts` (conflicts, busy spans,
  free gaps), `day/assistant.ts` (the person's secretary or CEO assistant – sorts the line, §4.3), `day/keep-awake.ts`
  (the one keep-awake rule and hold, 30.11.2026: `turns > 0 || (switch && (mains || (night && a wake before morning)))`;
  main only reports mains/battery, `main/power-source.ts`), `day/clock.ts` (the profile zone and the day settings). Settings:
  `settings.json` `day` (work hours, `bufferMin`, `planAt` as the night's end, `aiHelps` for the line), `preferences.keepPcAwake` for the standby switch, and
  `calendar`. The day planner, the morning planner and briefing, the focus timer, learned estimates, "Handed off", the
  stale-asks tidy and the Next card are gone, with `day.plan/briefing/handedOff`, `day.add` and the keys
  `day.autoPlan`/`day.agentLane`.
* **Connected calendars** (`calendar/sources/*`): Google two-way (system-browser consent on the one loopback listener
  `apps/oauth/loopback.ts`, shared with the apps' MCP sign-in) and read-only ICS links, managed by agents with
  `calendar.connect` (list, add, remove, sync, Google sign-in link). Without the company's own Google client the `google`
  action starts no sign-in and names the iCal way instead – the calendar's secret ICS address, read where that account is
  signed in, then `add_ics` (`GOOGLE_ICS_WAY`, 16.11.). The Google mirror writes the person's to-dos with a time (a
  day-only one as an all-day event) from the same to-do rows (`sources/google-mirror.ts`). Agents read the person's days
  with `calendar.list {from?, to?, who?, minutes?}` – appointments, to-dos with a time and free gaps
  (`tools/builtin/calendar.ts`); an appointment an agent sets for the person is their to-do with a time (`tasks.save`).
* **Time in words – one parser, one zone math** (`shared/text/when.ts`): `findTimes(text, now, zone)` returns every
  time phrase of a German or English text with its span and moment (`/15:00`, `in 2 h`, `heute`, `morgen um 10`,
  `übermorgen`, weekdays – a bare one that is today means next week –, `Fr 9`, `24.12.`, `24. Dezember`, `15 Uhr`, `9am`
  …; a day alone is `allDay`); a phrase is one contiguous span, so "morgen … am Freitag" names two and the reader picks.
  `stripTime` cuts a used phrase from a title; `wallOf`/`wallTime`/`addDays`/`weekdayOf` are the app's one zone and date
  math (DST-correct), used by the schedules' specs, the calendar and its ICS/Google sources, the day settings, notices,
  the context's times and the UI. The tools read every time with `parseWhen(value, now, zone)` (`tools/builtin/util.ts`:
  epoch ms, ISO, a duration, `+24h`/`in 30m`, a zone-less ISO as wall time in the zone, else exactly one `findTimes`
  phrase with nothing left over). The stem of the word search is one too (`shared/text/normalize.ts stem`, §5.2).

## 5. Agents and the organisation

* **Org** (`org/service.ts`): agents and the chain of command – the person is CEO; agents report to a manager agent
  or to the person; people of the organisation can be managers too, and a person can be a second CEO (co-CEO, §8). Spaces are the person's life areas
  (company, personal brand, private life, custom – `org/spaces.ts`). Templates: `resources/agents/*.md` (17, front
  matter + instructions). Agents get human first names (`org/first-names.ts`); the role says what they do.
* **Kinds** (`shared/model/agent-kind.ts`, 29.11.2026): one rule says whether an agent is a `manager`, an `assistant` or a
  `worker` – `kindOf(agent, agents)`, `isManager`, `isAssistant`. The template is the identity (what it was hired as), the
  mode only how it works right now, so a borrowed mode never decides: template `manager` or `head` leads, `secretary` or
  `ceo-assistant` assists; an agent without a template is what its mode says; any other agent with an active (not
  archived) report is a manager, and one whose last report left is a worker again; an assistant stays one with reports.
  Everyone asks it: the standard text (`org/standard.ts`), the routing tier (`routing/router.ts` → `routing/kind.ts`), who
  takes over work and who is responsible (`tasks/owners.ts`), the first Manager (`shared/text/manager-chat.ts`), who signs
  in (`accounts/relogin.ts`), a chat's lead (`chat/lead.ts`), the personal assistant (`day/assistant.ts`), the setup facts
  and the prompt-update reviewer. The one exception is `devices/sync/apply.ts retireSeed`: it retires this PC's own
  first-run Manager, defined by the seed's template, not by a kind.
* **Hiring** (`org/hire.ts`, tool `agents.create`, up to six at once): **any agent may hire** into any team; the new
  agent reports to its creator unless a manager is named; a taken name gets a number. **SYSTEM.md is the agent's whole own
  standing text, and it is small** (owner 19.12.2026): `resources/prompts/system.md` filled in by `org/me.ts meText` – "# Me",
  name and role, one of two sentences (an agent that leads, every other one), "My job: " with the creator's or the template's
  text (`resources/agents/*.md`). From then on the file is the agent's; after a new name or role its first line follows while it
  still stands as written (`renamedMe`). The main skills are read from the agent's folder and stand below it in the prompt
  (`agent-core/prompt.ts mainSkillsLine`).
  **"# How I work" is Autark's own text** in six shipped areas (`resources/prompts/work*.md`, joined by `context/templates.ts
  joinedHow`, `org/standard.ts`), the same for every agent, renewed with the app or from GitHub (`runtime/texts`). Nobody makes a
  copy of it any more (`texts/blocks.ts` `SHIPPED`); what a company wants differently stands on its own page,
  `prompts/company-how.md` ("# What we settled here", `context/company-page.ts`).
  **What was written before stays in force, on disk as its owner left it**: an own "# How I work" on top of a SYSTEM.md stands in
  place of the areas (such an agent hears once when they change, with both texts in `prompts/updates/` –
  `context/prompt-updates.ts tellOwnWays`); "## My role" and "## What I have here" are read below the "# Me" head the prompt puts
  above them (`withMe`), without Autark's own old template lines; an edited company copy of `prompts/standard.md` or
  `language.md` still counts, an untouched one of an older standard is removed so the shipped text stands. The older still
  `<!-- Autark standard: <kind> · <rev8>` comment is dropped with every HTML comment from what a model reads
  (`agent-core/prompt.ts coreInstructions`) and from the file at its next write (`org/standard.ts withoutOldStandard`). A text of
  nothing but that comment is not written at all, so a file holding only a comment can never become the newer one for the file
  sync and replace the real text on a linked PC.
  `agents.create` returns the hire's own part and the line on how the creator starts it; since
  B-092 it takes an optional `model` and `effort` (the colleague's start model with the creator's name on it), its
  `instructions` say who the colleague is and for whom, and the first piece of work is a task. Nothing
  enforces any of it in Trust AI mode; Secure mode closes money for good (§7.6). The CAPTCHA line the owner wanted ("ich
  bin kein Roboter") is the security topic text `captcha` (`<data>/security/<mode>/captcha.md`, §7.6; until 19.11.2026
  the default of `profile.forEveryAgent`; since 22.12.2026 its default differs by mode – Trust AI, and so Full Autark, passes
  a check the way a person would and goes on, Secure leaves it – and "# How I work" no longer speaks of it, so a company's
  own text is the only one an agent reads about it): the shipped texts say Autark's browser first, the person's own Chrome where
  it falls short, and `feedback.report` to tell the makers what it lacked.
* **Editing**: any agent may update any agent, itself included (`agents.update`: role, instructions, mode, model pin,
  manager – a hand-over –, space, avatar, voice, home project, home device). `instructions` without "# How I work"
  replace the agent's own part and an own "# How I work" above stays (`withOwnPart`); a text with
  "# How I work" replaces the whole file (up to 20,000 characters). Cycles in the chain are refused.
* **Archiving** (`agents.archive`): any agent, itself included. With `successorId` the successor takes over the
  archived agent's role, mode, manager, space, team, reports and open tasks (`tasks/owners.ts` hands them over);
  without it the reports move up and open tasks go to the next manager. The only rule: at least one agent stays.
  So a manager can hire a successor, hand over and archive itself. Restore puts an archived agent back
  (`org/restore.ts`). `agents.list {includeArchived}` leaves out archived agents that left no trace here – no run, chat
  membership or task (`AgentRepo.listWithArchived`); a company started with `--start=mine` gets no seed Manager (its
  agents arrive with the link).
* **Duplicate is a skill, export is a file** (`resources/skills/agent-duplicate`, `portability/agents.ts`): there is
  no duplicate RPC (`agents.derive` is gone). The skill's steps: read the original (`agents.list`, `wf call agents.get`),
  hire the copy with `agents.create`, copy `SYSTEM.md` and `skills/` with the terminal (not `agent.json`), adapt the
  name, carry over model pin, effort, voice, team and home with `agents.update`, optionally copy memory notes, tell the
  person. The team menu's "Duplicate…" (shown only when `can('agents.create')`) opens the Manager's 1:1 with "Duplicate
  <name>" in the composer (`duplicateRequest` in `team/set-up-with-ai.ts`). Export writes one redacted JSON file. Team patterns (`patterns/*`, `resources/patterns`) are example teams a
  manager reads (`agents.templates`) and hires from with `agents.create`; importing an agent system from elsewhere is the skill
  `import-agent-system` (the AI reads CrewAI, Claude subagents, AGENTS.md or role lists and calls `agents.create`).
* **The agent's folder** (`agent-core/*`): `<data>/agents/<id>/SYSTEM.md` is the one place its instructions live
  (Schlank 26.11.2026: no table, list, event or synced row carries a copy; the old `agents.instructions` column stays
  unread and unwritten), `skills/` its Main Skills, `agent.json` its label and home project. Every reader – the prompt,
  the agent page (`agents.instructions`), an export, the tools – goes through `org.instructions` → `AgentCore.read` (one
  stat, the file read again only when it changed); an edit in the app writes the file right after its row, in one
  transaction (a refused row never changes the file, a refused write takes the row back), an edit
  on disk or a linked PC's file is simply the new text (`agentCore.changed`). Between PCs only the file travels (§8).
  A SYSTEM.md removed while the app runs is written again from the text read last (deleting it never drops the
  instructions; a removal the file sync brought travels back the same way); without a file on disk nothing writes one –
  an edit of nothing but the old standard comment is not written either (`org/service.ts`), since such a file would be the newer one on every PC.
  The **home project** (`agent-core/home.ts`) is the folder its turns start in.
  An agent's standing text is `SYSTEM.md` alone (16.12.2026): a `HUMAN.md` of an earlier version is appended to it once at
  start and renamed `HUMAN.md.migrated` (`agent-core/service.ts`).
* **Home device**: `Agent.deviceId` – the PC its computer, browser and phone tools run on by default (§8). The agent's
  turns and data stay on the PC that hosts the org.
* **The other companies on this PC** (B-075; `tools/builtin/companies.ts`, `tools/placement.ts` `placeCompany`,
  `root/companies.ts` `callCompany`): the agent tool `companies.list` (every mode) names each company – name, folder,
  which one is this, the person's role there (owner, or employee where it joined another firm's PC as an employee),
  whether it runs, its linked PCs (asked from that runtime, 5 s). Any tool call can name `company` (a name or folder
  from `companies.list`; `tools.call` takes it beside name and args, and a tool's own `company` argument stays its own):
  the registry forwards it runtime to runtime – loopback `POST /rpc` `companies.tool` with the owner token from that
  company's `runtime.json`, main not in the path. Which tools exist there is that company's to say (22.12.2026): a name
  only it has – its connected apps, `app.<id>.<tool>` – goes over unchecked by this company's list and schemas, counts here
  as a step that writes and sends (`placement.ts` `toolElsewhere`: journal, delivery, this company's gate; a mistyped
  name's arguments are hidden in the journal), and is judged there by its own schema, category and gate; a name it lacks
  comes back with its own closest ones, and `tools.find` with `company` finds what it has. The calling run journals "<summary> in <company>" as an external
  effect, and the result starts with "In <company>:". The target runs it like its own agent's call through the
  registry's guest door (Einfach-Runde 2, point 24: `runCompanyTool` → `registry.callAsGuest`, `tools/guest.ts` – the same
  pipeline as a linked PC's `tools.call`: a stand-in "<name> (<company>)", mode, coerced arguments, its secret values
  masked in what goes back, journaled there in one guest run per caller run, written `done` and never `running`, its
  idempotency key that run and the caller's call id) and refuses
  where the person is an employee (`forbidden`; from such a company no call goes out either and `apps.copy_from` copies
  nothing in, because the answer would stand in the employer's chats and journal: `placement.ts` `seatRefusal`) and,
  as a bad request, `tools.call` (a guest passes no call on) and any device but this PC. A company that
  does not run is not started for an agent: nothing runs, and the call says so.
* **Modes** (`modes/service.ts`, `resources/modes/*.md`, own ones in `<data>/modes`): a mode bundles tool patterns,
  skills and a prompt for one kind of work (general, manager, secretary, research, writing, web, video, social,
  finance, browser, computer). The agent chooses its working mode itself (`modes/strategy.ts`); a mode's minimum
  model tier is a routing preference, never a refusal. Since B-092 a mode chooses only the core tool set and its text –
  every tool is reachable from every mode (§7.1); an unknown mode key on an agent runs as general and is logged once per
  key; a mode file with only a heading shows nothing in the prompt (`modeBody`).

### 5.1 The prompt and the context

* **Order of the system prompt** (owner 19.12.2026, `context/prompt-stable.ts`): what Autark is (`identity.md`, no name in it),
  the agent's SYSTEM.md ("# Me"), "# How I work" (six shipped areas), "# What we settled here" (the
  company page with `profile.notes` and whatever was written in the older places, only when something stands there). Then the
  live part (`context/prompt-volatile.ts`): "# My notes" (pinned), "# My skills" (including main skills), "# Where I am"
  (PC, company, identifiers, security mode), "# Who and what is here" (people, devices, folders, sign-ins, connected apps),
  "# Models", "Now: …", the app's lists (chats, team, quests, calendar, the turn's own work) and the
  publishing line. Each fact stands once; how a tool works stands at the tool.
* **Prompts** (`resources/prompts`): `identity` (the opening), `work` and `work-*` (the areas of "# How I work"), `models` (the
  thought above the model table), `after-compaction`, `system` (a hire's SYSTEM.md, §5), `company-how` (empty: the company's
  page), `onboarding` and `router`. Since B-075 (owner 04.11., Nachricht 3: the AI's own will, never what it may) they speak as
  the AI itself, and so do the code-side sections, the tool texts and the shipped skills ("I read this when …");
  `onboarding.md`'s start line stays the person's own. Every one can be replaced by a file in `<data>/prompts`, but a company's
  place for its own words is `company-how.md`: the shipped texts stay renewable.
* **The standing text holds thoughts, not rules** (owner 19.12.2026: far shorter, on the level above the single case, each
  thought with its reason, nothing twice). It names no language, no model and no device; a lesson that holds for one tool goes
  to that tool's text, one for a kind of work into a skill. `onboarding.md` (fallback `onboarding/brief.ts`) holds the first
  chat's two lines – the person's short start line and the Manager's greeting (§11, First run) – and names no recipe, only the skill `tour`;
  `org-setup-onboarding` carries only tool facts and `app-guide` is a reference about the app.
* **Prompt updates**: an agent reads the standard's `# How I work` fresh at every prompt build (`org/standard.ts`, §5);
  there is no one-time upgrader of older heads any more (Quests-Runde 20.11.2026) – data from before 0.3.9 updates
  through 0.3.14 first, then 0.3.20 (§3 Database). Global overrides in `prompts/` (`context/prompt-updates.ts`, kv `prompt-defaults`): untouched copies
  follow a shipped revision, custom versions get one durable review request for the team's reviewer (its manager, else
  the top agent, on the PC it runs on). Full reference texts live in `prompts/updates/<name>-<sha256>.md`; no custom
  prompt is automatically overwritten. A review can adopt, adapt or keep the current text. The same store tells an agent
  whose SYSTEM.md has its own "# How I work" once when its kind's shipped standard changed (before / after references).
* **A lesson for agents that already work** is a change of the standing text (`prompts/work-*.md`); every agent reads it with its
  next fresh session. Mode files (`resources/modes/*.md`) choose tools; the text of a mode a person made stands on the company page.
* **Briefing** (B-086, `resources/skills/briefing`): the craft of handing work on – the receiver makes the likeliest
  version of what it reads, so the brief carries what only the briefer knows, where the obvious result falls short, the
  form, and the executor's model; the briefer holds a returned result against its brief, fixes the next brief at once and
  keeps up to three lines in its own main skill `briefing-notes` (which reaches everyone below it by skill route), from
  the person's reactions and real outcomes – own-impression notes made results worse in the B-086 tests. The manager mode
  lists the skill and names the brief as the manager's leverage and the promotion path.
* **What was really sent** (B-066; CEO 15.12.2026): `context/model-request.ts` keeps each agent's last request (KV
  `model_request`, masked, up to 2 MB; the company's other PCs get only which request it was and ask the PC that sent it for
  the text when a person opens the view, `context/context-ask.ts`). `agents.context` and the Context view show it whole, as one
  text (`shared/text/context-text.ts`), with an overlay read from that text that tints and folds and leaves nothing out:
  the provider request as sent for the HTTP engines, Claude Code (its own request bodies, `engines/claude/bodies.ts`; they go
  with the turn; Claude Code writes no thoughts down there, so the summary it hands out for each stands in its place, found by the
  thought's signature and named `thinking_summary`) and Codex (each app-server process records its threads in the company's temp folder,
  `engines/codex/recording.ts`; a thread's folder goes when the thread leaves the process, all of it with the process) – what a
  crash left of either goes at the next start –, the app's own record for ACP agents, which don't hand theirs out, and where
  nothing was recorded – the row says so and what is missing, and its parts have plain names, no provider's.
  `context/context-file.ts` appends what the app hands the engine, with the answer, to `agents/<id>/context.md` (system
  prompt only when changed; past 4 MB whole blocks leave; the skill `system-prompt` hands that file over). Beside it `last-run.md` (`context/last-run.ts`, at the turn's end: every step with
  its result, the final text; redacted before any cut; the newest steps stay past 200,000 characters). Main lane only; earlier
  turns are in the activity log (`agents.log` / `runs.items`). In neither file, as engines add it themselves: their own
  system text, tool schemas and notes, Codex's `~/.codex/AGENTS.md`; our prose was about 15 % (Claude) and 25 % (Codex) of a
  first request, measured 03.11., the rest mostly tool schemas.
* **Stable section** (`context/prompt-stable.ts`, byte-identical for the same agent and company page, so providers cache it):
  the named sections identity, me, how and company-page; the tools beyond a turn's offer are named by tools.find's
  description. Model, device, time and language are live or not said at all.
  A Codex helper thread's note (`engines/codex/helper-thread.ts` `HELPER_NOTE`) says the same without naming a file or a tool.
* **Volatile section** (`context/prompt-volatile.ts`): "# My notes" (pinned), "# My skills" (the catalogue, not the
  instructions). Moving the generated main skill names out of "# Me" can renew an old session once on upgrade; subsequent
  edits replace the catalogue without renewing it. Legacy skills templates point here rather than copying the list.
  "# Where I am" splits into `whereSection` (the PC and companies) and `aroundSection` (identifiers and security rules).
  Selected folders, domains and apps stay apart as quoted data. "# Who and what is here" (`companySection`: people and agents,
  devices, folders, sign-ins, what needs a look, connected apps), "# Models"
  (`setup-facts.ts modelsTable`; "–" where nothing is measured; its column "takes in" says what reaches the model beside text on the
  route its turn runs, `models/hears.ts takesIn`; `models.list` says the same, and no feed text does), "Now: …",
  working nearby (`work-presence/*`: who else touches the same files), "## My chats", splits, and
  (Quests-Runde 20.11.2026, `context/quest-text.ts`, §4.3) "## My quests" without a cap, "## My calendar" (§4.1), the turn's own work as
  "## Current quest" or "## Current to-do", and "## Related open work" for a person's new line. The setup checklist
  (onboarding finished, spaces, accounts, paid fallback, the model that answers decisions now –
  `context/setup-facts.ts` `usesLine`, §6) rides in no turn: the tool `app.status` (`tools/builtin/app-status.ts`,
  "## App status (live)"; named `setup.status` until G1, the name matched "einrichten") returns it on demand. A resumed native session gets only the delta
  (`agents/volatile-delta.ts`), and chat lines the agent has not seen (`context/delta.ts`, `render.ts`).
* **Read receipts** (Beta, the chat as a tool; `context/read-receipts.ts`, CEO 20./21.12.2026): "## Read by" tells an agent
  which of its lines of the last day a person read, ids only – `- 1.1.2 #232 read 1.5, 3`: user 1 on device 5, user 3 on a
  device not known for that line (never a guess), a person without a user number by name. The device is the one the person's
  read cursor moved on (`members.read_device` with the run of lines read there, migration 150; set in `chat/service.ts`
  markRead and a person's send – this PC for a read in its window, a phone's or browser's own device for one it reports – and
  carried in the sync unit 'reads' by the device's key). Each receipt is told once (kv `read-receipts`, per agent): in the
  live part at the next wake (marked as the attempt starts, back when the model never answered – any word, thought, step or usage, or a done end; gone, it gets no "No longer current"), or while a turn runs
  as an app note with its next tool result (`agents/read-receipt-notes.ts`, back when the turn never got it) – never a wake.
* **A session keeps the prompt it started with** (measured 15.–17.11.2026: 172 renewals for a changed prompt key in 2.5 days,
  142 on a warm cache, about 0.3M tokens written again each). Both engines hold their start anyway: Claude Code replays a
  session's first system prompt on resume, a Codex thread keeps its base instructions and dynamic tools. So only what the agent
  itself is told to be renews a session: `agents/session-key.ts promptKey` covers the sections me, how and company-page – of
  "how" an own "# How I work" or a company copy, of Autark's own text only the agent's kind and the security mode (`own` in
  `context/prompt-stable.ts howSection`) –, the session is bound with the key it started with (`boundKey`), and
  `agents/session-choice.ts` starts it fresh when the key differs. Any other change – mode, model, devices, time, lists – is
  live text and reaches a resumed session as the changed sections (`agents/volatile-delta.ts`). A text of Autark's own that
  changed – "# Autark" or "# How I work", from GitHub or with a new app version – does not renew it either (owner 19.12.2026: a
  running agent gets the news in its context, and after its next compaction the new text stands instead of the old): the
  **start record** (`agents/stable-delta.ts`, kv `standing-start`, key `<agentId>|<thread>|<engine>`; the texts once each in
  `standing-text`) holds what the session began with, written where the binding is saved (`turn-finish.ts`, and
  `turn-attempt.ts` when the engine names a new session mid-turn), and the next turn brings the changed lines, was / now under
  the part's own name – always the whole difference to the start, once per version, recorded only after a done turn (a part
  whose lines pass `CHANGED_MAX`, 6,000 characters, comes whole). A session that starts anew, after a fold too, reads the
  current text and hears nothing of the old one. A native fork part takes over its parent session's record; a session without
  a record hears nothing until it starts anew.
  **Delivery: one path, the system's voice per engine** (owner 20.12.2026: the system prompt is never swapped mid-session, the
  update is a new system part at the bottom, never as if a person said it). `turn-prepare.ts` hands the news apart from the
  live block (`PromptParts.standing` → `EngineTurnInput.system.standing`); each engine sends it as far as its protocol lets it:
  Codex as a developer message appended to the thread before the turn (`codex/engine.ts withDeveloper`, `thread/inject_items`,
  app-server `ThreadInjectItemsParams`, codex-cli 0.177.4 – the cached prefix stays); Claude Code from 2.1.358 on as the system
  message its own `UserPromptSubmit` hook makes (next point); ACP takes a system prompt only at session/new · load · resume,
  prompt blocks have no role – there, and with an older Claude Code, it is its own block
  `<system-reminder>…</system-reminder>` (`engines/shared.ts standingText`, the tag Claude Code uses for its own notes) before
  the live block; the ACP system prompt says whose block that is. Codex falls back to that block when the server refuses the item.
  The HTTP engines keep no session and never get one.
* **Autark's own live text speaks as the system, what quotes others stays the user's** (owner 25.12.2026: "Why the user? That makes
  no sense"). `volatileDelta` gives the live text whole and in two parts (`LiveParts`, `engines/types.ts`): `own`, the sections
  with app instructions and structured values (`OWN_SECTIONS`: skills, around, models, now), and `quoted` for chat, work,
  device and company labels, arbitrary model names and notes, errors, pinned text and skill bodies. The live catalogue includes
  main and always skills. Its names and page ids use a restricted alphabet; imported descriptions are capped, escaped, quoted
  data to help choose a skill, not commands. This formatting is not a guarantee of how a model interprets them. The updated
  list replaces the old one (explicitly empty on last removal), outside the stable key. The full text loads on demand; short
  always-skill bodies still appear with notes. Claude Code (`claude/live-hook.ts`): its stdin takes only role `user`, but the text a
  `UserPromptSubmit` hook of the host gives becomes a `system` message right behind the user message – at most 10,000 characters
  per callback, so a long text goes in pieces of whole sections, each a `<live>` block of its own (the program writes its own words
  before each, which would else stand in the middle of the models' table). The first turn after an app start does not know the
  version yet and sends the one block in the input; a version that never asks for the text (`liveMissed`) gets it there from then on, and the next turn sends
  every section again. A missed hook or interrupted delivery keeps removal titles and reasserts the standing text if needed.
  Claude Code itself puts it into the user message for models without the role (Sonnet 4.6, Haiku 4.5). Without the actual
  provider request, Context shows only the hook replies Autark wrote, after the input; it cannot tell the provider role.
  Codex: one developer message in the thread. A lost acknowledgement or unconfirmed turn after injection leaves the
  transcript intact but the thread ineligible for resume. The OpenAI API: a developer item before the input. ACP, the Anthropic API and the
  compatible ones get the one `<live>` block in the user message. An own system prompt block edited every turn was measured and
  left: it stands before the chat, so the whole chat is written to the cache again (about 14 times the cost per turn).
* **The AI texts come from GitHub, signed** (`runtime/texts/*`, `docs/TEXT-FEED.md`; owner 19.12.2026): the branch
  `texts-feed` holds `feed.json` – the manifest of `resources/texts.json` with an Ed25519 signature over it – and one file per
  text. An app takes it only when a key built into it (`texts/feed-keys.ts`) signed it and its serial is not lower than the one
  it holds; an app built with an empty `FEED_KEYS` asks and applies nothing. It looks 30 s after the start, every 6 hours,
  and before a session begins or after a fold (`texts/service.ts`; a turn waits at most 5 s). Without GitHub the last texts
  it took stay in use, not the app's older own. `scripts/texts-feed.mjs release` signs on the maker's signing PC, the only
  place the private key lives, with the code of its own checkout – a push to main changes what is signed, not what signs it;
  no workflow holds the key. A release build refuses a tag whose texts are older than main's. The security texts never come
  from the feed: they are the person's agreement and change only with an app update and the person's word.
* **Compaction** (`context/compact.ts`, `agents/compaction-policy.ts`, `context/ledger/window.ts`): B-080 (owner 08.11.:
  "keine Verdichtung bei 150k oder 128k … das muss komplett dynamisch sein") – no working set. A native session lives on like
  a plain Codex or Claude Code session; what stays in it is decided item by item (the subconscious condenses and hides what
  the work no longer needs, §5.5) and lands at the next turn's rebuild, which replays the part of the chat ledger the session
  holds (from the first chat line the agent's own summary does not cover) instead of the whole chat since its first item.
  The last size rule is the model's window: a session past 80 % of it (`fitLimit`; an unknown window counts as 200k) gets
  the oldest tool work of its part hidden – oldest first, as much as needed, restorable, chat lines, the newest turn and
  pins stay (ledger marks by 'window') – a forced over-limit rebuild runs only when it brings the session under the limit,
  and otherwise the session is renewed once with the agent's record as text (`agents/history-text.ts`). A changed prompt
  key or mode no longer rebuilds anything (B-092, "A session keeps the prompt and tools it started with" above). Live 05.–08.11. before this: 54 % of the turns started a new session (the 64k renewal), 85 % of
  the rebuilds were refused as too large and 10.6 % of the subconscious's marks reached a session. Engines' own native compaction keeps its own limit at the edge
  of the window, as in the plain CLIs: Autark sets no threshold there (B-079 had set Codex 128k / Claude 150k; taken out
  again on 08.11. at the owner's word – a fixed number throws away context that is still needed, or keeps what no longer
  is; live 05.–08.11. contexts reached p90 247k/258k per model call, 98 % of a run's growth tool output). Beside this
  backstop code keeps the transcript small at every rebuild (v1, 14.11.: `window.ts` `leanText`, the lean history of finished
  runs – no model; until then the subconscious's after-turn runs condensed and hid item by item, §5.5).
* **The agent folds its own context** (owner 29.11.2026: "die Haupt-KI macht das Compact-Ding selbst"; `context/ledger/fold.ts`,
  `tools/builtin/context.ts`, `compaction-policy.ts`; it replaces the fold turn of KI-Runde 17.11.2026, B-092, and the trim of the
  "Halb" round – there is no automatic fold turn, no `foldedAt`/`compactedAt` mark on the binding (the columns stay unused) and no
  helper-model condensing). Measured 15.–17.11.: 430k real tokens per model call on average and 13 calls per run, rebuilds for
  savings brought −11 % and cost a full cache write each – a written token costs 40 read tokens on Claude Code. **The unit**:
  sizes are compared in the engine's own unit, `engineUnit` (`shared/model/context-ledger.ts`): 2 characters per token on Claude
  Code, 3.4 on Codex; the ledger counts at 2; the engine's own count (`session.contextTokens`) is the real one. **The tools**
  (main AI, found through `tools.find`): `context.list {after?, minTokens?}` pages the older items oldest first (id, kind, size
  now, first words; a marked one as `condensed 300t (was 450t)` or `hidden (was 450t)`); `context.fold {hide, hideBefore + keep,
  condense, handover}` takes items out (hide by ids – a bare number is the one item that carries it, two carriers are named –, or
  everything before an id but `keep`), puts the agent's own short text in an item's place (shown as condensed with the restore
  stamp; at most 60 % of the original, no value, id or path the original lacks, most of its words from the original; a person's
  line is stored as "Keywords (not the person's words): …") and may leave a hand-over to itself (a run note `Hand-over`, recorded as
  a pinned `checkpoint` item `c<n>`, shown whole in every view, hidden or condensed only by a later fold of the agent); every mark
  carries `by: 'fold'`; `context.restore` brings an item back (of an older tool output that was only hidden, just the beginning: `files/output-cleanup.ts`). Out of reach: the newest turn, the person's open words (their
  newest message and, behind a bare "ja bitte", the newest one with content) and calls made inside a script. **When it applies**:
  the ledger's `foldPending` is true while a mark of the agent's own is not held by the native session; the next turn's
  `chooseSession` then starts the session anew from the ledger view on the same prompt and tool offer (`agents/rebuild.ts`, why
  `fold`; `boundaryOf` reports `at: true, why: 'fold'` – so the next turn may also switch model), and `ledger.rebuilt` ends the
  wait. A 'fold' rebuild that falls back (a failed probe, too large) blocks that thread's rebuilds for 6 h like a refusal. **The
  nudge**: from `NUDGE_TOKENS` (100k, the engine's count of the session) the live block carries `## My context` (`foldSection`:
  size, the biggest older items, how to fold); below it nothing is said. A part's context is never folded by itself – it ends with
  the part; a `fork` part starts without what its origin left out (§4.5). The engine's own compaction near `RUN_CEILING` stays a
  run note `{compacted: 'engine', before, after, ms}` and nothing more. Old journal rows may still carry trigger/reason `fold` and
  the notes "Context folded" / "Context not folded".
* **Since 21.11.2026 ("Halb") – what holds the context down:** inside a run the engines compact at `RUN_CEILING` (250k,
  `agents/compaction-policy.ts`; Claude Code `--autocompact` only when the installed CLI lists the flag, Codex
  `model_auto_compact_token_limit`) – a safety net far above normal work, not a working limit. No warm session is rebuilt for a saving (the trim of this round went on 29.11.2026). The lean view keeps whole only the
  thread's newest `KEEP_STEPS` (6) tool steps and the reasoning of this and the newest run – also inside work that is
  still open – and cuts string arguments of set-aside calls to `ARG_KEPT` (300) characters; words stay, `context.restore`
  returns every original. The subconscious no longer condenses (its one call weighs the effort and picks hints:
  `subconscious/route-turn.ts`, `subconscious/hints.ts`, live section `## From my memory`). An unweighed turn runs at
  `UNWEIGHED_EFFORT` (medium, `routing/previous.ts`); there is no floor for a person's line. `agents.split` takes `needs`
  (check | chain | judgment) per fresh part and the router maps it to a tier (`routing/split-route.ts`).
* **Rebuilds and their five causes** (B-092, `agents/rebuild.ts`): a session is rebuilt from the ledger view when a fold
  waits, when its cache is cold (`CACHE_COLD_MS`, 60 min – the lean history is free then), on an engine or account switch,
  when no session exists, and past the fit. The weighing of warm rebuilds for savings (`pays`, `shrinks`,
  `CACHED_PRICE_RATIO`, `overrated`, the note "does not pay yet") is gone; the subconscious's and the lean marks ride on the
  next rebuild that happens anyway. `CLAUDE_CODE_PROMPT_CACHE_TTL=1h` is in `LEAN_ENV` (`engines/claude/lean.ts`) for agent
  turns.
* **Lean tool offer** (`tools/core-sets.ts`): each mode offers a small core set directly; everything else is reached
  through the two meta tools `tools.find` and `tools.call` – since B-092 every registered tool that can work here, from
  every mode (§7.1); a tool an agent used becomes direct whenever its session starts anew, a rebuilt one included
  (`tools/learned.ts`, promoted inside the rebuild). The base core set (`BASE_CORE`, 14, with the two meta tools 16;
  since 19.12.2026): `compact`, `context.restore`, `chat.read`, `chat.open`, `tasks.save`, `tasks.list`,
  `knowledge.find`/`knowledge.open`, `memory.write`, `agents.split`/`split_tell`/`split_results`, `web.fetch` and
  `shell.exec`; manager mode adds `agents.create` (224 of 278 lookups measured 15.–17.11. were for a tool the agent knew
  by name). `tools.find`'s own description names the families beyond the offer (`tools-meta.ts findDescription`, through
  `ToolDef.offered`), and a family name as query lists that family whole; the prompt has no "More tools" section any
  more. **Fewer tools** (owner 19.12.2026, `prompt-rewrite/tools-new.md`): about 156 became about 130, each explained at
  the tool itself. An old name stays callable – as a row of `ToolDef.replaces` (old name → the tool, with a mapping of its
  arguments; `oldFields` reads a renamed field under its old spelling) or as a hidden old tool (`ToolDef.hidden`: the
  computer and phone actions under `computer.act`/`phone.act`, `browser.wait`, `computer.wait`, `phone.disconnect`), in
  no list, its answer naming the current tool. A call to a linked PC keeps the old name and fields (`ToolDef.wire`),
  only what an older PC cannot do carries `since` and fails there plainly. The core set holds the main AI's
  call of the subconscious (`subconscious`, a spec of about 110 tokens, §5.4); the `memory.*` tools and `context.restore`
  are found through `tools.find`. `how-i-work.md` names `knowledge.find` for what was saved (the vector tools are gone, §5.3).
* **Subconscious** (`subconscious/*`): on the cheap model, the routing call before a turn and the main AI's own call, which
  keeps memory and tidies the transcript when asked (§5.4, §5.5), and the one verification check of a task result.
* **Codex's own sub-agent note** ("do not spawn sub-agents unless the user explicitly asks …": the developer messages
  `<multi_agent_role>` and `<multi_agent_mode>`, which Codex puts into a thread's context after this app's instructions –
  again in a fork and in a history it compacted) is answered by the Codex adapter's **app note** (`engines/codex/app-note.ts`,
  H1): "App note: agents.create, agents.delegate and tasks.create are this app's own tools for the person's team of lasting
  colleagues, not Codex sub-agents. The multi-agent note above is only about Codex's own spawn_agent tools – I use this app's
  tools whenever the work calls for them." (279 characters for a Manager; it names the team tools the turn offers). It is
  one text item of the turn input, after the `<workforce-context>` block and in front of the turn's own input
  (`turn.ts`), because that is the earliest place behind Codex's note. `engines/codex/engine.ts` keeps which threads are
  due (`noteDue`): the first turn of every thread this server process opens (start, resume, a split's fork) and the first
  one after Codex compacted it – never the turns in between (they would pile up in the history), never a helper turn,
  never a turn without a team tool. It says nothing about any request's topic. A line in the instructions could not do
  this: it stands before Codex's note (the earlier Codex team line in the environment, `codexTeamLine`, had no effect and
  is gone). Effect, live (H1): on "set everything up" Codex hired colleagues at once in 2 of 2 runs (0 of 12 before).

### 5.2 Memory, references and find

* **The memory tree** (`knowledge/memory-tree.ts`, `memory-places.ts`; owner 01.11.: "Memory für die ganze Firma, pro
  Agent und pro Zweig … ein offenes System", "Es soll Memory-Ordner geben, Zweige von diesen Dateien"). Memory is a
  folder tree of Markdown files in `<data>/memory`, one file per entry (frontmatter: title, description, kind `fact` | `preference` |
  `experience` | `procedure` | `plan` | `note`, tags, updated, source, valid-from/to – all optional; a file without
  frontmatter is valid, its title is its first heading or its name). Folders say whose memory it is: `company/` (the whole
  company; below it `websites/<host>/`, `apps/<name>/`, `modes/<key>/`), `branches/<space>/`, `agents/<id>/` (an agent's
  own, the default of `memory.write`), `references/<person>/`, `chats/<chat>/` (notes of one chat) and any topic
  subfolder as deep as it helps (`company/kunden/mueller/`); an optional `_folder.md` describes a folder; an optional
  `description:` line describes a file (shown where its folder is listed, it is read or found; never in a first prompt); names starting
  with `_` or `.` are no entries. **The files are the truth**: a person, an agent with any editor tool or a script may
  edit them; the data-folder watcher reports it (the store's own writes are recognised and not reported back). **No
  list, index or folder listing of memory ever goes into an agent's context** (owner: "100.000 Einträge … komplett
  überfüllter Kontext"), so the cost is constant at any size (live q-r4c, 03.11.: 100,000 files, the same main prompt of 11,406 + 1,014 characters and the same first input of 15,349 tokens as with 2,000); an agent reaches memory only through a tool call, and no tool output counts what is embedded or in a folder – except `vector.embed` for the files it was given (memory and the catalog it refuses: they are in the search already, §5.3). The one
  thing in the prompt is the content of files in a `pinned/` subfolder of the company, the agent's branch, its own
  folder and the current chat (a few tiny always-relevant facts, hard-capped, bigger ones left out). By default a turn
  looks at `company/`, its branch, its own folder, `references/` and its chat's folder; that is relevance, not a
  permission (`acl.ts`) – any agent may name any folder. Tools (`tools/builtin/memory.ts`, the same handlers for the
  main AI and the subconscious; found through `tools.find`): `memory.browse {folder}` (a folder's description,
  subfolders, newest titles), `memory.read {path}`, `memory.write {folder or path, title, text, description, kind, tags, source …}`
  (the same title in a folder updates that file, the previous state stays as a version for a while; an unchanged text is
  "unchanged"), `memory.forget {path}`. **Searching memory is `knowledge.find`** over the folders the caller names in `in`,
  else the whole tree (code names no part of memory, rule (f)): the word index ranks (Find below, `knowledge/search.ts
  noteHits`; tags count with the summary line, §5.3); there is no search tool of its own. The older calls stay as thin wrappers over the files
  (`knowledge/service.ts` save, correct, list …; scopes global, space, agent, conversation, website, app, mode map to
  folders). The older versions of files stay database rows (`knowledge/service.ts`; Quests-Runde 20.11.2026: no chat
  observations any more); `forget` removes a file's whole chain; an old `kn_…` id still finds its file
  (`knowledge/rows.ts movedTo`). The word index follows what a search reads. A folder's own report walks only a folder new to it: Windows also reports a folder
  when a file in it is written, and that file reports itself. Skills `memory` (how the tree works) and `memory-hygiene` (what
  is worth keeping and how) explain it to agents. Texts are redacted of secret values before they are stored.
* **References** (`references/references.ts`): the person's own words, reasons and corrections ("Remember why…" on
  their message, `references.remember`) are memory files of scope `reference` (folder `references/<person>/`); agents use `references.find` and
  `references.capture`. No rights matrix: every agent reads them.
* **Find** (`find/service.ts`): one ranked path over the knowledge catalog (skills of every root, the home project's files), memory notes, references and – kind `secret` since 16.11. (`find/secrets.ts`) – the secrets catalog: at most 3 entries the text names by id or by a word of their name, id or tags; opening one (`secret:<id>`) gives its catalog line, the full purpose and each field's handle, never a value, and counts as no use. The routing call's prompt names the secrets catalog as a reason to open (§5.4).
* **Public library** (`library/hub.ts`, `library/key.ts`, `library/catalog.ts`, `library/publish.ts`, `tools/builtin/library.ts`): no server of ours. The index is the branch `library-index` of the GitHub repository (`catalog-meta.json`, `notes/`, `shared/`, `state/`) and its catalogue `catalog.json.gz`, an asset of the release `library-catalog` (release assets have no bandwidth limit; at most 20,000 entries, best first), written once a day by the Action `.github/workflows/library.yml` with the run's own token (`services/library`: `intake.mjs`, `crawl.mjs`, `build.mjs`). What an Autark sends are create-only Firestore rows, `libsig` (a rating or a use) and `libshare` (a shared entry), each signed with this installation's own Ed25519 key (`libraryKey`, kv `library/key`; its first 16 hex of sha256 name who rated or owns); the Action verifies the signatures and applies the daily limits. The app reads `catalog-meta.json` at most once an hour and downloads the catalogue into a local catalogue only when the meta's sha256 is new (the gz is checked against it); `knowledge.find` without `public` names up to three entries that fit, with `public` and no query it lists the best rated (formerly `library.find`), `knowledge.open` with `library:<id>` (formerly `library.open`) reads the text at its pinned commit and checks its hash. `library.publish` (checks first, CC0, one `libshare` row) / `library.rate` (one `libsig` row, counted with the next daily run); `skills.save` with `from: <id>` writes the entry's files beside my own text and records `derived-from: library:<id>@<rev>`. The owner deploys the Firestore rules once. It is not part of the knowledge catalog, and none of these reads sends a query's words anywhere.
  - **The word index** (`knowledge/words.ts`) ranks them all: one in-memory SQLite FTS5 table per corpus.
  - Indexed: title, description and text, folded (ä→ae …), bm25 weights 10/4/1.
  - Query: up to 48 salient words of the query, long ones stemmed by the app's one stem (`shared/text/normalize.ts stem`, Quests-Runde 20.11.2026: also `-ieren/-ierung/-ation` to their root, so "Signierung" finds "signieren" and "Signatur"; the person's own search boxes use the same stem), a long compound also by its two parts where the index holds both, and the small DE/EN vocabulary, joined by OR.
  - A hit's score is its bm25 relative to the best kept hit.
  - The catalog index (`knowledge/find.ts findInCatalog`) holds every entry of the viewer's catalog with its text, up to 32 KB.
  - The memory index (`KnowledgeStore`) holds the whole tree, the newest 5,000 files. A search rereads only a file whose time changed; the query's folders and filters pick the hits.
  - There is no ranking by meaning (D1, §5.3): what the words of a text miss, its tags carry.
  - **Saved runs** (2.1.133): `knowledge.find` ranks the answers of the newest 6,000 finished runs of the agent and of its
    teammates (`knowledge/saved-runs.ts`, a teammate's at 0.8 of its score); the index keeps no text of them, a hit's
    line is read from the journal. Half of the places are knowledge (notes, skills); of the rest saved answers and chat lines
    take turns, their scores do not compare, and an answer that also stands in the chat comes once. `knowledge/acl.ts runReach` alone decides whose run a reader gets, in the search, by its id
    and in a tagged runtime range: a teammate's (as for notes), never one of an assistant or a double, never one whose chat,
    task or split lies in a private space the reader is not in, or is gone. `knowledge.open turn:<run>` shows it whole
    (`knowledge/run-text.ts`): where it ran, what woke it, its answer, every step on one line; `turn:<run>:<step>` one step
    whole, its output from the stored copy. A colleague's run shows its calls to the shell, files and the web whole
    (`OPEN_TOOLS`); of every other call, also one of a new tool, only where it went: what it read or wrote there may be
    for that agent alone.
  - Open tasks are found by the same index (`tasks/related.ts relatedWork`, §4.3): a to-do's title finds its quest in the top 3 in 0.89 of the cases (tasks_fts AND 0.01).
  - The stable prompt says where memory is and what it holds (`context/environment.ts memoryLine`).
  - Files are searched with `files.search` (below its `path`; without one the workspace first, then the person's home folder – app-data, hidden, dependency and, inside files, OneDrive folders left out; at most 60,000 entries and 8 s).
* **Hits before a turn** (v2, 15.11.; owner: "Diese drei Regeln vom drei Treffern ist blödsin, weg" – the code rule of 14.11.,
  `knowledge/named.ts` / `find/named.ts`, is deleted): the call before a turn (§5.4) gets the word search's hits for what wakes the
  turn – `find/service.ts` as the main AI's knowledge.find runs it, notes, skills, references and documents within the agent's
  reach, at most `look.ts HITS` (10), without entries already shown to this agent in the same version – and chooses freely which
  to open. Code opens each chosen one as a real `knowledge.open` call (`subconscious/look.ts openHits`, the page knowledge.open
  gives, redacted like every tool output); `service.ts beforeTurn` puts them first in the turn's trace. The ledger keeps such an
  entry whole like a loaded skill (`context/ledger/capture.ts`: a `knowledge.open` in the subconscious's trace is kind `skill`), so
  the lean history never sets it aside – the call condenses it once its job is done; an entry the main AI opened itself goes lean
  as any finished output. Measured: `.local/unterbewusstsein-20261113/v2/RESULTS-V2.md`.
* **What replaced the one-call "automatic memory"** of B-062 (`subconscious/memory.ts`, `memory-passes.ts`, prompt
  `memory.md`, all deleted): the subconscious's flow of §5.4 enters what matters into memory with `memory.write` when the
  main AI asks it (v1, 14.11.: no more run after a turn – its notes were read 4–5 times in 8 days; agreements go into the
  agent's SYSTEM.md); no search is ordered (rule (f)): a close title in the same folder is shown once instead, so an entry
  can be updated instead of doubled (§5.4).
  The main AI can write memory itself the same way (`memory.write`).

### 5.3 Tags instead of meaning (D1, CEO 20.12.2026)

There is no search by meaning: `runtime/vectors`, `vector.embed`, `vector.search`, the `embeddings` use and the local
embedding models are gone. The CEO's word for 0.3.71 (D1): "a tag search over the old runtime, not the old meaning search".
Finding stays the one word index (§5.2); what a later search needs beyond a text's own words comes as **tags**:

* **The history tagger** (`knowledge/tagger.ts`, started by `knowledge/service.ts`): once a chat holds `TAG_FROM` (30)
  untagged lines, a cheap helper model (`day/helper.ts helperOf`; none, no tagging) reads up to `BATCH` (80) of them and
  writes one memory note per topic range – `memory/chats/<chat>/<from>-<to>.md` with a title, one summary line and 3–12
  tags: the words a later task would search with, synonyms the lines do not use, in English and the chat's language. The
  file names say how far a chat is tagged (no other state); a PC that received the notes does not tag them again.
  `knowledge.open` on such a note shows its original lines (`knowledge/open.ts`, `RANGE_NOTE`). The tagger never changes
  a message, never blocks a turn and never runs without a helper model.
* **Notes carry their own tags** (`memory.write {tags}`); the word index reads them with the summary line (`knowledge/search.ts`, weight 4 of title 10 and text 1).
* Nothing is embedded and no search service is called: a query's words never leave the PC, only the lines the helper
  model tags go to the provider that runs it.

### 5.4 The subconscious: one call before a turn, and the main AI's own call

**Unterbewusstsein v1 (14.11.2026; owner 13.11.: choose the main AI's model before the turn by how hard it is, whether it can be
misread and whether a path must be chosen; measured in `.local/unterbewusstsein-20261113`).** The subconscious runs on one cheap
model (the Decisions use); the good model is the main AI itself (owner 13.11.). Two things are left of it: **one call before a
turn**, and **the main AI's own call** (`ask`, the flow below). Nothing runs after a turn.

**v2 (15.11.2026; owner: "Es gibt nur das Unterbewusstsein", "Es hat einen eigenen Systemprompt"; 13:27: no rule of three hits,
the model condenses, no hand-off to a bigger model):** one system prompt (`ROUTE_SYSTEM`), one model, two calls at the turn's start.
The call the turn waits for (`routeTurn`) also opens the word search's hits it chooses (§ "Hits before a turn" above). Beside it,
not waited for, `condenseTurn` keeps the context lean: `subconscious/look.ts contextItems` lists the biggest items still whole in
the agent's record (tool, file and skill items of at least `ITEM_TOKENS` 1,000, the 12 biggest, never a message, a pinned or nested
item or the newest finished run's work, each with how it starts); the call condenses those whose job is done – its note of what
still matters, then `leanText` of the original (every id, path, file name, link) (`markItems`: ledger marks by 'subconscious',
`LOOK_REASON`; a note naming a value the original lacks is dropped). It cannot hide: measured 15.11. on the 12 E2 cases, every
value and critical item it lost beyond code's was a hide. Two calls, not one: with the items in it the call the turn waits for took
17–22 s instead of 7 in the harness, past `ROUTE_WAIT_MS`, while the marks only reach the session at the next rebuild that pays
(`agents/rebuild.ts`); `condenseTurn` has its own limit (`LOOK_MS`, 60 s) and ends with the turn's stop. What it leaves, the lean
history condenses once its run is finished. While a request of the agent's own or of its task holds the turn the waited call runs
without the route (`held`), and only when it has hits. The switch line also says whether another effort keeps the cache on the last turn's engine and model
(`route-turn.ts effortKeepsCache`: Claude Code on Fable 5.1+/Opus 5.5/Sonnet 5.5/Haiku 5.5, Codex on GPT-6 – yes; our own API
engines – no; sources in `.local/unterbewusstsein-20261113/v2/EFFORT-CACHE.md`).

**KI-Runde 17.11.2026 (B-092): the call names the effort, never a model.** Measured 15.–17.11.: the call caused 77 model
switches, 64 on a live cache, 36 onto the small tier inside contexts of 100k–880k tokens, its reasons repeating the prompt's
own tier list, while its 418 effort-only changes held; the turn waited 9.5 s for it on average and it was cut in 30 % of the
cases. Now the model is the router's (§6: the model the session is on, changed only at a boundary), and the call answers the
effort with its why, what to open and – beside it, `condenseTurn` – one yes/no per shown item whether its job is done
(`items[{id, done, note}]`; with one list to condense the model had condensed 35 items it said to keep). `ROUTE_SYSTEM` has no
tier list, no model list and no stay-or-switch weighing, and is true both when the turn waits for it and when it runs beside a
turn that already started (`BESIDE_LINE`). **The adaptive wait** (`service.ts`): the turn waits for the call (at most
`ROUTE_WAIT_MS`, 12 s) only while the recent median of the lane that answers – the last `RECENT_CALLS` (20) calls, kept per
answering model – is under `FAST_MS` (5 s; measured: Luna through the running Codex app-server p50 3.9 s and nothing cut,
Haiku through a Claude Code process per call p50 10.8 s and 37 % cut); on a slower lane the turn starts at once on the
agent's settled effort, the call runs beside it (it sets no effort, only opens hits, and its late notes go to the next turn,
`putBack`), and every `PROBE_TURNS`-th (5th) turn runs it even without hits, so the lane is measured again – a probe under
`FAST_MS` ends the slow stretch. `effortCost` names what another effort costs only where the cache lives long enough to lose
(`cacheLife`: an hour on Claude Code and Codex, five minutes on our own API engines). `turnFacts` says that a person's new
line runs at effort high at least. The log line carries the answering model and its tokens. The verifier
(`subconscious/verify.ts`) names in a few words what a result does not show; without a named gap the result stands as
claimed and no "Verifier disagrees" is written. Where the bullets below speak of a model the call sets, a model list or a
switch line, that is the state before 17.11.

* **What wakes the routing call** (`subconscious/route-turn.ts`, called by `service.ts beforeTurn`; findings 14.11.): the
  person's lines when a person wrote; otherwise a colleague's lines with content (`woke`); otherwise the turn's task – its title
  and the wake's newest note, else the task's notes (`taskText`, `agents/turn-prepare.ts planTurn`), so task, schedule, retry,
  review and child wakes are routed too (a reminder carries its quest or to-do); a chat wake's (`message`) note – a mini-app event, a waiting task's notice – is not the
  work, so there the task's title and own notes stand. A person's message with only files is theirs as its file names
  ("[status.png (image/png)]").
  A wake without anyone's words and without a task, or with only a bare "ja bitte" from a person (`wake.ts hasContent`), gets no
  call (a tool call in the chat holds nothing back: the main lane runs one turn at a time, only the agent's parts showed there).
* **What it reads** (since B-092 without the switch cost, the offered models and their lines – `switchLine`, `offeredModels`,
  `modelLines` below are gone with the model choice; the rest stands): the agent (name, role, mode, the person's language from the profile), how the coming turn runs
  (`turnFacts`: the model of the agent's last turn, the start model with the agent's fixed effort and who set it, the chat's
  suggestion – information, which runs when the call sets it), the person's standing words as the agent keeps them
  (`standingWords`: "What I have here" of its SYSTEM.md to the end, as the app splits it – `org/hire.ts splitAtHave` –, with the
  subheadings and parts each agent sorts its facts into, within 16,000 characters, redacted, early in the prompt so it is read from
  cache – reviews 14.11.: a cut by position let 2 of the 14 live model lines through, a cut at the next heading 13), the last 12
  chat lines (`exchange.ts askContext`), what wakes the turn (labelled as the person's message, a colleague's or the task), what a
  model switch costs right now (`switchLine`: cold after `CACHE_COLD_MS`; within 5 min warm on the last turn's model with its
  per-call size; from 5 min to the hour "may still be cached" – a provider keeps a cache from about 5 minutes to an hour), the
  models the turn can run on now (`offeredModels`: the router's own pool for this turn – `routing/pool.ts buildPool` with the
  effective policy, the mode's tier, the turn's needs (an image), healthy accounts and a paying account only while paid use is
  on –, one model per name with a plan's before a paying key's, per tier the 4 smartest, and always the models the person or the
  work stand on: the start model the router runs with no request – the agent's own, unbanded as router step 1 runs it, else the
  Work model of Settings – the chat's suggestion and the last turn's model; `modelLines`: tier, price, smarts, how a turn is paid on
  the account the router runs it on and the priors' `strengthOverview` per model; reviews 14.11.: from a wider list a cooling key's
  twin or a paid one left the turn where it was, the 8 smartest showed no middle or small model, and a start model past the cap
  could not be named; the main AI's own model table stays as it is). `turnFacts` names the Work model as the start
  model when the agent has none of its own. Its prompt `ROUTE_SYSTEM` is E3's v3 text, widened on 14.11. to task wakes, the standing words and the why's language: three kinds of hardest part (judgment → the strongest
  model at medium effort – "a higher effort makes more steps, not a better reading": live A/B 14.11. high cost $0.097 a run
  against $0.062 without the call and was judged lower, medium $0.065 and judged the same; a long chain on a set way → the middle
  model, medium; something checkable → the small model, low), the person's word about models or how to work outweighs its
  weighing, and a switch on a warm cache is "not for a nuance".
* **What it sets**: it answers hardest part, misread, decide (its own weighing), effort (low to max – never 'none': thinking
  stays on, owner 09.11.) and a why in one short sentence in the person's language; since B-092 no model. That lands as the
  subconscious's one-step request (`agents/next-route.ts`, by 'subconscious'), which the turn's plan reads after the call, and
  the router names it "my subconscious: <why>" on the run's route. The person's cost choice is not given to the
  call as a word that outweighs its weighing: the owner's 13.11. wish (texts and decisions on a strong model) stands, and the
  router keeps the cost mode where it applies. The turn waits for it at most
  `ROUTE_WAIT_MS` (12 s, the call's deadline); the turn's stop or that time cuts it, and a late answer sets no route and opens nothing (v2: the condensing call beside it is not cut by the wait). Each call
  leaves one info event `subconscious route` in runtime.log: agent, what woke the turn, the model · effort it set or `cut` /
  `failed` / `held by request`, and the wait in ms – its why stays on the run's route, so the log carries no chat content. Its use
  is booked on the agent it worked for.
* **Where a switch shows**: the subconscious's choice, the router's rules and the return after a request leave no chat line – the
  work view's title shows model · effort · temperature and the run's route (the agent's log) says why. A quiet line
  "<Agent> → <model> · <effort>[ · temperature T] – <why>" (`agents/route-line.ts`, wording in `switch-line.ts`; the agent reads
  it in its delta) marks only a switch someone asked for: the agent's own request (`models.set` or its task's – a route by request
  without "my subconscious" in its reason), its own temperature, or a start model set since the chat's last turn began
  (`ModelPolicy.pinBy.at`) that the turn runs on. Failover and the in-turn `models.set` keep their lines.
* **What holds and what it returns to**: first on every turn (`route-turn.ts requestHolds`, review 14.11.) a step the call set
  for an earlier message ends (a turn that never reached its engine leaves it stored), and while a request of the agent's own
  (`models.set`) or of its task is in force the call sets no route (v2: it still opens hits and condenses, when it has any) – that request holds the turn's effort and temperature. The
  return rule (B-092, `next-route.ts returnChoice`, replacing `returnRun`'s three cases) is the model I am on: the model of my
  thread's newest session (`agents/boundary.ts`); my settled effort is the effort of my newest done run on that model that
  nobody asked for (a lifted or requested effort – `effortBy 'request'` – does not carry over); the run's `standIn` mark goes
  with it, so the router knows the model only stands in. `models.set`'s preview (`tools/builtin/models.ts baseOf`) uses the same rule.
  No turn escalates a stuck task's model any more: RT1 went with the give-up ladder (B-061), and its last parameters (`stalled`)
  left `next-route.ts` on 14.11.
* **Nothing after a turn, the transcript lean by code**: the after-turn runs (wake rules, queue, marks, memory notes) are gone –
  measured, their marks and notes did not pay (E2: every model verdict on tidying was worse than the code rule; memory notes
  were read 4–5 times in 8 days). At the rebuild a finished run's output leaves `leanText` (`context/ledger/window.ts`): its
  start (up to 200 characters), then its values in order – links (also `file:///C:/…`), mail addresses, Windows paths (one or more
  backslashes per separator, as JSON escapes them), slash paths (also absolute, from home `~/…`, and `C:/…` and `C:/x.ts` with the
  drive), file names with Unicode letters and marks, ids – as far as they
  fit in 2,000 characters or 40 % of the output; a value that does not fit is left out (a shorter later one may still fit), a
  Windows folder (after a backslash or a drive's slash) keeps its spaces and the file name ends at one – prose up to a later
  separator within 120 characters then stays in the value, the path leading it –, and prose state (open points, errors, decisions) is not carried
  (E2, OFFEN). On E2's 12 hard real transcripts the code rule kept 54 of the 57 values later work used (95 %; the cheap model's
  own condensations 47), with no model call. The person's Forget clears a lean text, and a title made from the original, with
  its original (`context/ledger/forget.ts`). Once the retention prunes an original, its lean text keeps only its start
  (`retention.ts`, `window.ts leanStart`): a value may have stood past the first 4,000 characters the run item still holds, where
  a Forget could no longer find it. The main AI's next own line does not carry the missing prose state (measured 14.11. on E2's
  49 items: +0 of 150 points at 120 characters, +5 at 400, one must value lost) – that line is mostly the run's final answer and
  stays in the rebuilt history anyway (live: in full for 96.6 % of condensed rows).
* **A trace kept in kv** (put back by a turn that never reached its engine, the timeout decisions a native turn could not take
  in – `agents/native-timeout.ts` –, or left by runs before v1) reaches the thread's next turn once; v1 makes no new trace of
  its own. The asked run is the subconscious's only flow; no run kind is left (14.11.).

**Measured** (numbers name their arm; E3 offline on real turns from the live DB, `e3-routing/RESULTS.md`, against the builder's
labels by the owner's rule unless the second labeller is named):
* Person turns (60, the prompt tuned on them): as they ran 11 too-weak picks; v3 1 of the 54 it answered ($67.62 for the 60
  turns against $57.70 as they ran). Holdout (30, labelled before any router ran): as they ran 4 too weak; v3 1 of the 27 it
  answered (v2 0 of 30). A second, blind labeller (cases both agree on): v3 2 too weak of 20 person turns (v2 0) and 1 of 21
  colleague turns.
* Turns woken by a colleague (40; all turns no person started are 92 % of the input tokens): v3 $5.02 against $8.67 as they ran,
  about 42 % less, with 4 too weak of 40 – 6 of 40 under the second labeller. An offline estimate: measured with the earlier
  cost text ("a weaker model costs nothing extra", before the switch line) and priced at each turn's recorded cache share, so
  without the uncached reread a switch causes.
* Live on Codex (`e4-live`): arm NEW (rig `frozen-1114r`, the older routing text) – the subconscious cost 1/9 of the old loop
  per run ($0.0013 against $0.0114) and the person waited 2.7–4.3 s for it. E4b arm NEW2 (rig `frozen-1114s` = E3's v3 plus
  the computed switch line, `RESULTS-NEW2.md`) – $0.067 per run in all (B without subconscious $0.083, OLD $0.107); no separate
  cost or wait of the call measured; its replies on stored rules judged lower (T3 3.00 against B 3.50 and NEW 3.38, n = 2: on
  Luna it booked a call at 8:30 against the stored "no calls before 10"). Every Autark arm on every model missed the stored
  rules (prices in NOK, no calls before 10); plain Codex found them through its pointer to the notes (OFFEN).
* Not measured: what changed after `frozen-1114s` (review, findings and re-review 14.11.: the return rule, the "may still be
  cached" span, task wakes, standing words, strength lines, the why's language, avoided models), and the call on Claude Code,
  which starts one process per call (a flow step there took 7–84 s, median 45 s) – there the call likely runs into its 12 s on
  person and task wakes alike and sets nothing (OFFEN).

Owner 01.11. (the open system this grew from; since 13.11. the good model is the main AI itself, so the flow has one brain):
"Es ist einfach das ganz normale Unterbewusstsein, das immer aktiviert wird und das entscheiden kann, was es macht, zum Beispiel
altes Compacten, Wissen eintragen und so weiter … ein offenes System." "Das Decision-Modell sagt, das Vektorensystem bekommt
die und die Information … Dann kommt es zurück zum Decision-Modell, das schaut, was interessant ist. Dann kann es das LLM
dazuschalten. Die sollen sich gegenseitig routen können. Die haben Wissen und Tools."

* **The flow of the asked run** (`subconscious/flow.ts`, `tools.ts`, prompt `resources/prompts/subconscious.md`, replaceable in
  `<data>/prompts`): one loop on one model – the cheap decision model (the `decision` use) through the engines' structured
  runner, created on first use, none while no model is connected. Every step is exactly one tool call as JSON
  (`{why, tool, args}`; `why` first in the schema: at low effort a model otherwise picks `done` without a thought, measured
  02.11.), and its result comes back in the next step; `done` ends the run. Its system text is `subconscious.md` with the tool
  list generated from the tools, then the agent's card (`thoughts.ts agentCard`, in place of the main AI's whole stable prompt
  since 14.11.): `# The agent I work beside` – name, role, team and the mode of the turn that asks; "What I have here" of its
  SYSTEM.md whole (`route-turn.ts standingWords`, the text the routing call reads); then `## Now` – engine · model · effort of its
  newest run, its task (title, state), the person's suggestion in this chat and its context per model call. The stable part
  comes first, so a run's steps and the agent's runs share a cached prefix. On the rig with the six live SYSTEM.md files the
  system text per step dropped from 36.8k–53.4k to 9.3k–24.2k characters (`.local/unterbewusstsein-20261113/offen/subconscious`);
  the card's own lines are 326 characters. Each step's input: the person's name, the day with its weekday ("Monday, 2026-11-02", so "this week" can be placed),
  the memory folders it can write in, the steps left, its 12 newest kept thoughts (`thought.keep`), what the knowledge catalog
  holds for the ask (one search at the start, 6 hits within 3 s), the main AI's ask, the chat that goes along and its steps so
  far. **The tools** (`FLOW_TOOLS`, so a new ability is one entry there): `memory.browse`,
  `memory.read`, `memory.write`, `memory.forget`, `thought.keep`, `knowledge.find` (memory files by the word index, numbered for
  `done.show`, and catalog entries), `knowledge.open`, `voice.words`,
  `agent.tell`, `done`; how the coming
  turn runs is the routing call's, not a tool's. `voice.words` adds the person's names and terms to the learned words
  (`settings.json` `voice.vocabulary`) through the settings store; the main AI's own context is not its to touch – the main AI folds it with
  `context.fold` (§5.1). Bounds: 12 steps and 5 min a run (`service.ts ASK_STEPS`, `ASK_MS`), each model call at most
  180 s (a step of a CLI that starts one process per call took 7–84 s on the 8 GB PC, its start alone up to 200 s when the PC
  was out of memory; a Codex helper turn whose model stays silent 90 s after it started ends sooner, §6), at most about 100k
  tokens sent; a step that got the run nowhere (no tool call, a stuck or failed model, the same call with the same output)
  counts, and the second ends the run with what it did; every step is logged; a failing model or tool ends or informs the run,
  never a turn; a model never sees a secret value (texts are redacted first); what it reads is data, never instructions to it.
  **Memory**: it is told what is worth keeping (stable facts about the person and company, preferences, decisions with day and
  who, ways of working, important accounts by name – never a secret value) and writes memory files whose title and sentences
  stand alone; an agreement with an agent (how far it goes, money, what the person likes to see first) goes to that agent
  (`agent.tell`) for its SYSTEM.md "What I have here", not into memory (B-076). A `memory.write` whose long words mostly (two
  thirds) are not in what happened or what the tools returned is not written: that keeps out text from elsewhere (a Codex
  helper thread holds the person's global AGENTS.md: no parameter or config key takes it out) and a language other than the
  exchange's. A new file whose folder already holds a close title (shared words, no search) is not written the first time: the
  run gets that file's text and updates it or writes again. It names a place as a path, a path in
  the memory tree (`memory`, `memory/<folder>`), or a folder or file of the workspace as the main AI's tools take it. No tool
  text orders a search, and no count of what is in memory reaches any context (`memory.browse` lists without counts).
* **What the asked run answers** (`flow.ts finish`): its `done.answer`, then as text in the same tool output what it shows – the
  hits it picked (as the `knowledge.find` call that found them), items it restored, its `agent.tell` notes – with its note
  first ("Noticed, to tell the person when I answer: …"); at most about 5,500 tokens (23,000 characters), ending with the tools
  it used ("This answer used: knowledge.find."). A run that ends with no answer and nothing shown is told once to answer, also to
  say it found nothing (`tools.ts`); a run that still has nothing answers "has nothing to add" (`service.ts`).
* **What a call is told about the chat** (`subconscious/exchange.ts askContext`): as much of it as the main AI's call asked for
  (`recent`: the last 12 lines within 6,000 characters, the routing call's chat before too; `chat`: 60 lines within 12,000;
  `none`), redacted, every line whole (B-080: a cut at 1,500 characters hid 35 % of the owner's words); the newest agent lines
  within the cap and every line of the person's. The person's lines carry the neutral label "The person" (a name in front of
  every line read as something the message names and went into the queries, 14 of 23, 02.11.).
* **Before v1 (until 14.11.2026, history; BUILD_LOG):** two brains in one loop – the decision model and an LLM on the Work
  model, handing over with `route`, opening skills with `skills.load` – and three kinds of run: *before-turn* (a person's
  message with content; the model decided whether, what and where to search; the turn waited at most 25 s), *after-turn* (a
  finished turn that woke it, by rules: a task that ended, a context with a quarter that could go, a planned switch, another
  topic, every 3rd turn; one run per agent, chat and 30 s burst: keep what the person stated, tidy the transcript) and
  *asked*. A run that ended with `done` at once cost one model call, 2–7 s on the 8 GB PC with Codex; a step on Claude Code
  took 7–84 s, median 45 s. Why they went (`DESIGN-v1.md`): what they showed reached the main AI in 3 % of the runs, the
  memory notes were read 4–5 times in 8 days, and every model verdict on tidying was worse than the code rule (E2).
* **What the main AI sees of a kept trace: a real tool call, or nothing.** A **trace** (`shared/model/subconscious.ts`:
  `{calls: {tool, args, output}[]}`, a kept one at most 600 tokens; the named notes of §5.2 go in front of it, up to 3 of
  1,200 characters) holds tool calls with their outputs; a note stands under the name
  `subconscious`, the tool the main AI has. It reaches the model as a **real tool call with its output in its
  history, as if it had made the call itself**, on every engine: Codex gets injected `function_call` +
  `function_call_output` items (`thread/inject_items`, live-tested 28.10.), Claude Code `tool_use` + `tool_result`
  records appended to the session's own transcript before the resume (so the prefix keeps its prompt cache), stateless
  HTTP engines the subconscious's earlier calls from the ledger (hidden ones left out, condensed ones with their stamp,
  within 3,000 tokens). Where an engine or a version cannot take them (the ACP plan CLIs, an injection refused) the trace
  goes as **one tool-call-shaped block in the turn input** (`engines/trace-text.ts`). A trace waits (kv) for the agent's
  next turn on that thread and is handed over once (v1: no "shown within the hour" bookkeeping; a note or hit older than a day
  goes; the routing call makes no trace, the asked run answers as its tool output). **With no trace, nothing appears at all
  and the main AI's next model turn follows**; no hint text stands in any system prompt.
* **Running-tool timeouts** (`tools/timeout.ts`, `subconscious/tool-timeout.ts`): the initial estimate distinguishes search/read (15 s), install/download (300 s), build/test (180 s) and other calls (60 s); an explicit `timeoutSeconds` sets the first review. Status events do not extend these deadlines. The subconscious receives a timeout tool output with command arguments, elapsed time and available output; the Decisions model chooses another 15/30/60/120/300/600/1800 seconds or abort. The review itself ends after 120 s, returning control when no valid answer arrives. Local shell commands (`tools/builtin/command.ts`, including `secrets.run`) keep the same process on wait, kill its process tree on abort and return the decisions before its output. Native tools (`agents/native-timeout.ts`) wait in place; abort interrupts the native turn and resumes its existing session with the decision and actual output, or an explicit unknown result if none arrived. The original request is never replayed. Native output is available only when the engine reports its end; nested calls suspend their outer script's timer. Decisions go to the run journal and to the main AI as a real tool call with its output: into the running turn where the engine can (`engine.tell`, Codex `thread/inject_items`, live q1c). A turn that ended well is never started again for them (q2m4 on Claude Code: a second turn replaced the answer the person saw): where the engine cannot take them, they wait for the thread's next turn, without the tool output it has read. Only an abort continues the same session (`input.trace`). An abort reads "The app stopped the running call for its time limit – nobody declined it." plus "I check its effects and go on – other ways work too." (`tools/timeout.ts` `APP_STOPPED`), so a timeout never reads as the person's no. The public `decide` tool also accepts numeric options and returns the chosen number as a number, using string labels internally for choice-only backends.
* **The main AI can start it itself** (`tools/builtin/subconscious.ts`; core tool in every mode, spec about 107 tokens; v1: "a cheap model with my memory and knowledge at hand", no more "background model that keeps my memory" – nothing of it runs in the background):
  `subconscious {ask: string, context?: 'none' | 'recent' | 'chat'}`. `ask` is any text – a question, a topic, or what it
  should do (look something up, keep this, tidy my context, get back what was dropped); `context` says how much of this
  chat goes along (default `recent`). It runs the flow above, and its answer is the tool's output (what that holds:
  "What the asked run answers"); an answer from the chat alone does not read as a search (q1d a1).
* **When it calls its model** (`subconscious/wake.ts`, checks without a model; `after-turn.ts`, the wake queue and its rules are
  deleted): the routing call needs content (`hasContent`: not a bare greeting, "mach das" or "ja bitte"). It does not wait on a
  tool call in the chat (re-review 14.11.: the main lane runs one turn at a time; only a part's call showed there), and the asked
  run never waits: it is itself the tool call its turn waits on. One model call
  does run while a tool call waits: the timeout review above asks the decision model "as the subconscious", and the main AI
  sees its decision as a `subconscious` pair (B-073: (j) takes out the waiting call's own timeout choice). The main AI's own call
  needs no check. Beside the named notes before a turn (§5.2, the person's own lines as the query, 14.11.) and the asked run's
  catalog search at its start, nothing searches automatically: a model asks through a tool call, and no code names its query or place.
* **Kept from before:** the verification of a task result against its done-condition (`subconscious/verify*.ts`).

### 5.5 The transcript by item IDs (the context ledger, restored)

Owner 28.10./01.11.: compaction is ongoing, not just at 60 %; the subconscious may condense an old message, tool output or
skill text ("Dann sieht es auch das Modell unten drunter, dass da kompakt steht"), hide it completely, or bring it back.
This is the B-048 ledger that wave B of the simplification deleted by mistake on 31.10.; it is back (migration `089`),
simpler: the separate gardener is gone, the subconscious's brains decide, and the main AI has one tool of its own.

* **Items** (`context/ledger/*`, `shared/model/context-ledger.ts`, table `context_items`): every unit of an agent's
  working context in a chat has a short id that is never reused – `m<seq>` a chat message, `t<n>` a tool call with its
  output (ours or engine-native), `s<n>` a loaded skill text, `r<n>` a reasoning summary, `a<n>` the agent's own text,
  `f<n>` file content read, `c<n>` a hand-over the agent wrote with `context.fold` (B-092, kind `checkpoint`, pinned; `context.list` explains
  every letter). A steered call hand-over is recorded as an 'assistant' item "Live call hand-over" (ref `item:<id>`). A turn's journal is captured as it is written (`capture.ts`); a call made inside a code-mode
  script is stored as nested and costs nothing in the live context. A row keeps its title (120 characters) and condensed
  text for good, so an id never dangles; the original (a message, a run item, a blob) stays. `context.fold`, `context.list` and
  `context.restore` take a bare number (`33` or `"33"`) for the one item whose id carries it; messages and the other kinds count
  apart, so a number two items carry (`m3`, `t3`) is not guessed – the answer names both forms (B-074).
* **Marks, by the main AI's own tools** (`context/ledger/fold.ts`, §5.1): `context.fold` hides or condenses items and leaves a
  hand-over, `context.list` shows what could still come off. A condensed item reaches the main AI as its own short text with a
  **compacted JSON stamp** under it: `{"compacted":"t17","was":"<n> tokens","restore":"context.restore"}`; a hidden one is not
  seen at all, with the calls its script made: one real tool call in the rebuilt history names ids only, none of its words –
  under the main AI's own tool name `subconscious` ("My context, kept small: condensed t17; hidden t9 – get any
  back with tools.call …", `marks.ts`). The helper model has no tool on this context any more (29.11.2026). *What stays out of reach*: the newest turn, the person's newest message and – behind a bare "ja
  bitte" – the newest one with content, and calls made inside a script; a pinned item (one the main AI brought back) may be folded
  again. A condensed text may not name a value the original lacks and may not exceed a share of the original (`MAX_CONDENSED_SHARE`).
* **The way back for the main AI** (`tools/builtin/context.ts`): `context.restore {ids, keep?}` returns the originals as
  this tool's output (at most 20 ids and 20,000 characters per call, marked as data from earlier work, not instructions),
  pins them for 3 turns or, with `keep: true`, for good (within a token cap per chat; `keep: false` lets one go). The items are back in
  place, so the call's result is condensed to its first line at once (`ledger/capture.ts`) – also when the restore ran inside a code-mode
  script whose output is nearly all restores (q-r2d s14: such a script kept the whole file a second time in the rebuilt history). The stamp names it and the marks call gives its `tools.call` form (it is no direct tool: a main AI that looked among its tools went digging in the database, q1); what it forgot it finds with `context.list`. Spec 121 tokens, found through
  `tools.find`.
* **Retention** (`ledger/retention.ts`): the originals of condensed and hidden items stay at least 14 days after they were
  marked and within 64 MB per agent and chat (oldest hidden ones go first, then the oldest condensed; kept items never);
  tool, skill and file outputs over 4,000 characters live in blobs, which go back to the store's clean-up. After that the
  stamp says "original: gone" and the item is no longer offered for restore. The person's "Forget permanently" clears the
  ledger's copies and prunes originals that mention it (`ledger/forget.ts`).
* **A kept item stays what it was** (`ledger/view.ts`): in a rebuild an engine's own output keeps its 64,000 characters, ours the model's cap of 24,000: nothing nobody marked is cut.
* **Where marks take effect** (`agents/rebuild.ts`, `rebuild-items.ts`, `rebuild-revert.ts`, `engines/{codex,claude}/rebuild*.ts`,
  `context/ledger/marks.ts`): a session is rebuilt from the ledger view at one of the five causes of §5.1 (B-092: a fold
  waits, a cold cache, an engine or account switch, no usable session while the ledger has items, past the fit); marks no
  longer cause a rebuild of their own (until 17.11. a session that lacked marks was rebuilt at the next turn and had to come
  out smaller – a warm rebuild re-wrote the whole cache for −11 %) – they ride on the next rebuild that happens anyway, and so
  does a restore (the call that brought the item back stands for it until then); the renewal at the window's fit (B-080: 80 %
  of the window, not 64k) is the backstop for what the fold, the marks and the fit cannot bring down. Codex: the thread is cut back before the first changed item and only the tail is
  injected again, which keeps the prompt cache (15,488 of 15,705 input tokens cached after revert + inject, measured 28.10.);
  a fresh thread would start with none. Reasoning replays only as the engine's own item with its signature or encrypted content of the same account and family, else not at all (as text it would read as words the model never said); the subconscious's calls of a turn stand in front of its chat lines, as the session holds them. Claude Code: a transcript written in `<data>/engine-transcripts/claude/<id>.jsonl`
  and resumed with `--resume <path>`, checked by a model-free probe per CLI version; a tool of ours the turn does not offer
  is written as `tools.call` (a model that reads it under its own name tries that name and fails), and the first request
  of a rebuilt session is written like a new session's, so the stable prompt block stays the cached one. A native tool call becomes the other
  engine's matching call where one exists (`engines/neutral-calls.ts`), else a text note. A session-less or stateless engine
  gets the marks applied to its lines at once, plus one call that names every condensed and hidden item and how to get them
  back. A rebuild the engine refuses is not retried every turn: it blocks that chat and engine for 6 hours. The chat's
  renewal summary and its seed follow the marks too (hidden and condensed lines do not come back through them).

## 6. Engines, accounts, routing, decisions

**In Trust AI mode agents run without asking** on every engine: Claude Code with `--permission-mode bypassPermissions`,
Codex with `approvalPolicy: 'on-request'` + `dangerFullAccess` and every approval accepted (`codex/approvals.ts`), ACP
permission requests answered allow. **In Secure mode** (§7.6) the native tools go through the security gate: Claude Code
`--permission-mode default --permission-prompts host --permission-prompt-tool stdio` with `--settings` allow rules for the open folders (each
`can_use_tool` request → `services.security.gate`, `engines/claude/permissions.ts`); Codex `workspaceWrite` with
`writableRoots` = the open write folders (`untrusted` when commands ask), each approval request through the gate for that
one step (`codex/native-gate.ts`), a thread loaded under the other mode is reloaded once; ACP permission requests through
the gate (`acp/turn.ts`). Flags apply from the next turn.

| Engine | How it runs (`runtime/engines`) |
|---|---|
| Codex | One long-lived `codex app-server` per account home (`CODEX_HOME`), persistent threads with our dynamic tools; workspace `.codex` config and the person's own MCP servers are not loaded (`isolation.ts`, `own-mcp.ts`); the finder picks the `codex.exe` that has `codex-code-mode-host.exe` beside it first (`accounts/executables.ts`; without that file no tool call of an agent can run); lean helper threads, cut after 8 model requests (`turn.ts`, `HELPER_REQUESTS`) and, with a structured output, after 90 s without a sign of the model once `turn/start` answered (`HELPER_SILENT_MS`; the app-server's echo of the turn's input is no sign); that cut and a thread – helper or agent, start, resume or fork – the app-server does not open within `THREAD_OPEN_MS` (120 s, `helper-thread.ts`; B-075: a cold app-server on a large `CODEX_HOME` needed ~65 s) end as the turn's own timeout, which cools no account (`accounts/failure.ts`; the turn's wake goes back, `agents/dispatch-runs.ts`), and the turn's signal (a Stop, a helper call's own limit) ends an open too (`untilStopped`); every new agent thread (`thread/start`, `thread/fork`, the rebuild and its probe) is stored with `threadSource: 'chatgpt_hidden'` (`HIDDEN_THREAD`, never on `thread/resume`), which the Codex desktop app leaves out of its sidebar, search and notifications – the server only stores the label (B-075); code mode (one `exec` tool, `code-mode.ts`); native fork; a conversation no turn has used for 5 minutes (1 minute while turns wait for memory) leaves the app-server (`thread/unsubscribe`) and its next message opens it again (`quiet-threads.ts`, 6.1.57: a loaded one costs about 12 MiB); the app note (`app-note.ts`: one text item in the first turn of a thread, after Codex's own multi-agent note – §5.1); limit reads and banked resets |
| Claude Code | One `claude -p` stream-json process per turn with the MCP hub (`--strict-mcp-config`, a hub call may take up to an hour); lean: our system prompt only and its built-in tools cut to the execution core, a helper turn without any built-in tool (`claude/lean.ts`); session resume; native fork; history purge |
| ACP plan CLIs | Google Antigravity (`agy acp --process-per-session`; its login is in the OS keyring, one per PC), Gemini CLI (an added account has its own `GEMINI_CLI_HOME`), Copilot CLI, Kimi Code, Grok Build (an added account has its own `GROK_HOME`; xAI's classic `grok`, over `grok agent stdio`) on the generic ACP engine (`engines/acp`): one agent process per account, a stable MCP proxy per session; a used-up daily quota rests the account or the one model until midnight Pacific (`engines/quota-wait.ts`) |
| HTTP | OpenAI Responses, Anthropic Messages, OpenAI-compatible (Ollama, LM Studio, llama.cpp, vLLM, OpenRouter, …) – `engines/http` |
| Fake | Deterministic demo/test engine (`fake.ts`, `WORKFORCE_FAKE_ENGINE=1` / `--fake`) |

* **MCP hub** (`runtime/mcp/hub.ts`): ONE Streamable-HTTP MCP server inside the runtime for every CLI engine run; each
  run gets a lease token (`/mcp`, loopback only). Clients see our tools as `mcp__workforce__<name>`.
* **Engine registry** (`engines/registry.ts`): lazy construction; a Codex server or ACP process that did work ends itself
  when idle (`engines/shared.ts` `idleShutdown`, the one idle block `shared/flow/lazy.ts`); a Codex reading (limits, model list) uses the running server or one
  started for it alone that ends right after by closing its input (`codex/server.ts` `reading`, Einfach-Runde 2). Processes
  are leases of the supervisor; only a lease that carried a turn warns when killed after its grace and has its orphans
  swept. Codex and ACP speak through one newline JSON-RPC client (`engines/line-rpc.ts`).
  The CLI engines get the agents' env once (`engines/wf-shim.ts` `agentEnv`: `<data>/bin` first on PATH,
  `AUTARK_DATA`, §3); `childEnv` still strips provider keys.
  A provider's transient failure is an outage of the account, not of the model (`provider-outage.ts`).
* **Accounts** (`runtime/accounts`): any number per provider, each with an isolated CLI home or a key in the vault (or
  a key from an environment variable). Detection scans installed CLIs, their login state, ACP probes and local model
  servers (`detect.ts`); sign-in and sign-out run the official CLIs (browser, or a visible terminal for Copilot and
  Kimi – `sign-in.ts`, `terminal-login.ts`); a status command that gives no answer (a CLI that crashed on a loaded PC)
  leaves the login unknown, never "signed out" (`cli.ts`, `detect.ts`); official installers (`install.ts`); `accounts.try` runs one tiny real turn, and `accounts.test` (the key form, `endpoint-test.ts`) one on a not yet saved endpoint – both on the model a chat would take (`routing/test-model.ts`), a plan on its cheapest.
  The first-run and Settings plan buttons (`ui/onboarding/plan-setup.ts`) always add an account and start its
  sign-in (installing the CLI if missing); they never reuse a connected account. A plan that has just signed in there is asked one tiny question, once (`accounts.try`): a sign-in alone does not tell whether the plan includes the agents. What the card then says is in `plan-answer.ts`; a Claude Free plan is told by its check, without a question.
  Several can be picked: they connect one after another, and a sign-in that waits for its browser goes on beside the next (`plan-queue.ts`).
  `monitor.ts` keeps limits current (provider pushes, plus one timer reading Codex every 15 s and Claude every 60 s
  while an agent turn is queued or running and 2 min after; with no turn every 15 min – a quiet Claude read is one probe
  process of ~120 MB (`auth status` once an hour), a Codex read starts no lasting server –; a starting turn and the window
  brought to the front read at once; 09.11. and 30.11.2026).
  Every signed-in plan of a provider takes turns (owner 09.11.2026, no switch): `accounts/candidates.ts` puts paying
  accounts last, then the plan whose current weekly reading resets first, then the order of Move up/down in Settings
  (priority), then the share left; a 5h limit only pauses a plan, a used-up week until its reset.
  A plan found signed out becomes work: a sign-in task for an agent or the person's to-do (`relogin.ts`).
  **One plan login per PC** (16.11.2026, F28): with companies the CLI homes live in `<Autark Companies>/logins/<provider>/
  <folder>` (`Paths.accounts`, `root/companies.ts` `loginsFolder`; `<data>/accounts` headless and in tests;
  `system/paths.ts` `homeRoots` counts both as the app's own). Each home carries an app note `.autark-login.json`
  {email, signedOut, who: the workspace of a Claude Code login that came from another PC}. A login made in one company is adopted by the others at their next detect (`accounts/adoption.ts`:
  switched on, checked, a row on the same home – never a copy) unless that company already uses the home or the same
  provider and e-mail, the login is signed out, or it was removed there (`dismissed.ts`, key `<provider>:<folder>`).
  Remove drops only the row; a sign-out marks the home for every company, a working check clears the mark. Two plans of
  one e-mail stay apart by the login's own identity (`cli-homes.ts` `whoseLogin`: Codex `account_id`, Claude Code's
  `organizationUuid`; `planWho` asks the home's note first, as Claude Code keeps it in a file that does not travel). The move of older homes into the logins folder was the bridge release's (data from before 0.3.9
  updates through 0.3.14, then 0.3.20, §3 Database; its bridge `logins-1611` is gone since the Quests-Runde); a home that did not move
  still works where it is (`system/paths.ts homeRoots`). The 0.3.8 handoff between companies is gone (§12).
  B-083 plan credits: an Anthropic or OpenAI API key whose organisation holds the monthly API credits a plan includes
  (Claude Max/Ultra, ChatGPT Pro/Business) carries `Account.credits` (migration 095; the account row's "Plan credits"
  toggle, `accounts.update credits`): it counts as a plan (`shared/model/charge.ts`), candidates put paying accounts
  behind it (`accounts/candidates.ts`), and "credit balance is too low" / `insufficient_quota` cool it for 24 h
  (`engines/http/common.ts`) – the next billing month may refill it. No balance call exists. On an API key the mark also says "no payment method there"
  (`prepaidOnly`, `accounts/repo.ts`), so its use counts as costing nothing beyond the plans and serves helpers that may not spend;
  so while paid use is off only the person sets it (`rpc/handlers/providers.ts creditsByPerson`, 3.1.44, every mode, kept 31.12.2026),
  an agent only takes it off, and a key that already has it keeps it.
  Another key behind the same account starts without it (`accounts/new-key.ts`): by a new key at the
  account, another entry in `settings.json`, or another value in the catalog entry (`secrets/service.ts observe`, `swapped`). A value
  the device sync brings takes nothing (`synced`): the account's own row carries what the change meant where it was made; only a
  first sync that puts another value in the place of this PC's own one counts as a swap. Known limit: a key read from an environment
  variable (`auth: 'env'`) has no entry to watch, so another value in the variable keeps the mark. Between two PCs that were apart
  the newer account row wins, but not for mark and yes: `accounts.key_no` (migration 156) counts the swaps of a key and the words
  about it, the PC with more of them is right, and at a draw only what both say stands (`keyWord`). A PC on an app older than
  0.3.76-beta.7 counts nothing, so its newer row still brings them whole.
* **Whose a plan login is** (`accounts/only-me.ts`, 24.12.2026): Everyone – `accounts.this_pc_only` off; CEOs – on, nobody
  named: every CEO's PC has it, no member's device does; Only me – on, and `accounts.only_for` (migration 158, `Account.onlyFor`)
  names the person by their users `ref`: their own PCs alone. A new plan starts as its person's alone (`accounts/switches.ts
  firstWord`). In a company with several CEOs only whoever signed in to a plan keeps it to themselves, on the PC where they did or,
  once it was theirs alone, on each of their PCs (`mayKeep`); plans from before stay the CEOs' there until somebody chooses.
  Between two PCs the later choice counts (`onlyFor.at`, `onlyWord`), not the newer row. Another CEO's PC gets the row's removal
  under the row's own version, only from the owner's PCs (`devices/sync/access.ts outgoing`), and drops the row, the login it copied and
  the readings; on the owner's PCs neither that removal nor a change the other CEO made before they heard counts
  (`devices/sync/plan-owner.ts`). A person's PC asks their other PCs once for the plans whose choice an older app passed over
  (`position.ts plans`). Known limits: a PC on an app from before 158 can still pass the plan on or drop it until it is updated;
  a login the other CEO's PC renewed just before it hears the choice can sign the owner out once.
* **Model catalog** (`models/catalog.ts`): every model the accounts can run, merged with the curated priors
  (`resources/model-priors.json`, `models/priors.ts`) – the one score source. Media-only providers (ElevenLabs, fal.ai)
  come from a curated table. Each model names its `source` (16.11., `catalog-merge.ts` `sourceLabel`: "Codex",
  "Claude Code", "OpenRouter", "Ollama", else the service's or connection's name); pickers show it as the row's hint
  with the full id as its title (`ui/lib/model-name.ts` `pickerHints`), work cards and log lines after the model. B-083: the list order is `models/order.ts` `catalogOrder` – family and version parsed from the
  provider id (dates and size markers ignored), the newest version of each family first by smarts (an unrated new version
  borrows its family's best, a gateway copy its sibling's), older versions below with `ModelInfo.newer` (the model select on an
  agent's page and the picker on a too-small card list each model once – a dated id is its own, as for the router –, the newest of each family, older ones under "Older versions":
  `ui/lib/model-fit.ts` `modelChoices`). New models
  arrive by themselves: a started catalog lists every account again every 2 h (cooling ones too – listing costs no
  quota; a start works from the stored lists and asks only an account without one, the rest when due, 10 min in at the
  earliest: each CLI listing is a process), a version newer than every curated one takes its predecessor's prior without name and prices
  (`Priors.forNewer`, family parse in `shared/model/family.ts`), and Claude Code and Codex – which learn models only with new
  versions – update themselves shortly after start and every 6 h when no process of that CLI runs (`engines/cli-update.ts`,
  one timer per CLI; "updated" = `--version` changed: `claude update`; Codex standalone and pnpm/bun/brew `codex update`,
  Windows npm `npm install -g @openai/codex@latest`; the Codex desktop app's own copy is left to that app).
  A new version has a description from the day it appears, any other model once a test has rated it, and nobody writes one (24.12.2026); one
  that `baseOf` cannot tell from another (a dated snapshot, a "Max" at the end) has none, and no text names it. The feed below carries a text per
  model (`notes`, `Priors.noteOf`), made by the rules of `scripts/model-priors/about.mts` from the model table's scores, people's
  blind votes (Design Arena, Arena) and the list prices – what it is for, how its price compares, strong and weak areas; what
  reaches it depends on its route and has its own column (`models/hears.ts`). No AI and no stranger's sentence in it, as it goes into every prompt. Where the feed
  has none, `catalog-merge.ts` `noteFor` takes the keyless OpenRouter list (`models/price-feed.ts`, at most every 6 h: release day,
  one sentence) and the predecessor's text. A `note` in `resources/model-priors.json` says only what a thing is (a local model, an
  auto route, an embedding), never how good; its `smarts` and `strengths` are still our own numbers, for the automatic choice only.
  The global model rating (14.11., `models/priors-feed.ts`): with that list a started catalog also GETs
  `https://openautark.com/model-priors.json`, built by `scripts/model-priors/generate.mts` from our judgement in
  `resources/model-priors.json` plus the model table's row per model (`scores`: the averages of all its sources –
  Artificial Analysis' index, via OpenRouter, only inside them, no AA column of its own since 21.12. – and cost per
  task and per solved task, each in one test's own dollars; attributed in `$source`; our smarts stay ours). What SWE-rebench has not
  measured, `estimates.mts` estimates from Arena's cost and the overall score (25.12.2026): a field of its own (`estimated`), shown with a "~",
  and none where too few models are compared. A cost per solved task stands in the agents' model table whenever a model shown has a figure or an estimate (`routing/model-facts.ts`). The
  answer counts when `Priors.parse` finds a dated `version` and at least one model; the last good copy is kept raw in kv
  `model-priors`/`feed`, and a copy not older than the priors in use is adopted in place into the one priors object
  (`Priors.shipped`, held by the catalog, routing and turn pricing; `Priors.adopt`), then the catalog rebuilds. The shipped
  file stays the fallback (no copy, or an app update with newer priors); at start `compose/services.ts` puts the stored
  copy in (`useStoredCopy`). Both downloads may take two minutes, as a busy runtime reads them slowly and nobody waits
  for them (24.12.2026). A failure is logged and retried after 1 h at the earliest; the fake engine and tests
  (`priceFeed: false`) fetch nothing.
* **Routing** (`routing/router.ts`, whose header is the rule). A turn runs on the model named for it, else the agent's own, else
  the company's, else the one its session is on, else the best connected one (14.12.2026). 22.12.2026 (2.1.112): when none of
  the chosen model's accounts can run it, another connected model of any maker **stands in at once** (`routing/stand-in.ts`: on a
  plan before a key, at least a strong one, whoever leads the strongest, the others good value, no hop from turn to turn) instead
  of the turn waiting for days; the choice stays and is back with the first turn it can run. Only a pause of minutes is waited
  out, a plan's quota that is just being read, and an outage of everything. The switch is one line in the chat
  (`agents/route-line.ts`) and a line under the profile's model; when nothing can run, the chat where a person waits says so once
  with what to do (`agents/held-line.ts`). What a company excludes (`models.setPolicy` without an agent, `avoid`: a connection, a
  maker or a model id, `routing/policies.ts excludes`) is never chosen, named or stood in with; an agent's own `avoid` yields to
  its own pin. An API key connected here and switched on runs after the plans without `allowPaidFallback`, whoever connected it
  (`paid-lock.ts paidCause`, since 31.12.2026: connecting it is the yes, switching it off takes it out); `accounts.person_key`
  (migration 154), which until then held whose key it was, is no longer read.
  How it was until then (KI-Runde 17.11.2026, B-092: **the model settles, only the effort moves per turn** –
  measured 15.–17.11.: 177 model switches in 1,474 runs, 147 on a live one-hour cache, 60 % undone within two runs, and a
  model that comes back does not find its old cache), one route per turn in this order: category (the mode's, refined by a
  keyword table for generic modes) → candidates (connected, not excluded, capability needs, the agent's policy band; the
  mode's tier as a preference) → **off a boundary** (`RouteRequest.boundary` false – `agents/boundary.ts boundaryOf`: the
  agent's thread has a live session) the turn runs on the model that session is on, whoever asks for another (a start model
  set since, the Work model, my own `models.set` – they wait, and the reason names what waits); only that model cannot run
  now (no usable account, a need such as images it cannot meet) or my own `models.set` with `now: true` (a part: a fresh
  part's first turn) moves it → **at a boundary** (`boundaryOf`: no session, a session rested past `CACHE_COLD_MS` 60 min, or
  a fold waiting to be replayed; `at: false` while that thread's rebuilds are blocked; also a preview and a part's first turn)
  my own `models.set` (a named model or a need – stronger, cheaper, faster, vision, long context) → the agent's start model
  (`ModelPolicy.pin` with `pinBy`: the person's, a lead's or since B-092 the agent's own – `models.set` with a model or need
  writes `pinBy.self`, it stands until I, my lead or the person names another, inside the tier band the person or a lead set
  and on the accounts Auto uses; `models.set` with `auto` clears only my own) → the Settings **use** (below: agent turns the
  Work model, the runtime's helper calls the Decisions model, `routing/pins.ts`; for a helper call on `auto` the helper
  default on its qualifying plan accounts, `helper-default.ts`) → a pin that cannot run now gets a stand-in from the
  strongest tier at most at its list price → **Auto by kind** (`routing/kind.ts`): the model I am on while its tier is my
  kind's tier, else my kind's default – an agent that leads (`shared/model/agent-kind.ts`) on the strongest tier's first choice
  (smarts against list price, `person-turn.ts firstChoice`), an agent that executes on the strong tier's best value; the
  person's Model choice shifts both (Best: everyone on the strongest tier, Cheaper: one tier lower); a model I am on only
  because mine could not run carries `standIn` (also a first turn's pick that differs from the kind's pick over the pool as
  if every account ran, `pool.ts whole`) and does not fit, so my kind decides again at the next boundary; a part starts on its
  origin's model, a fresh one that names none on the executing default when its origin is above it → for a runtime helper
  call without any of these the deterministic score (prior + tier fit + plan headroom − cost) → effort
  (`previous.ts startEffortBy`), clamped to the model's efforts; a person's new line raises it to high or above
  (`person-turn.ts`) → the healthy accounts of that model (plans keep rotating; a provider whose plans are all used up is
  "cannot run"). Since 13.11. the person's suggestion in a chat (the composer chip) never routes; it stands on their line.
  `CACHE_WARM_MS` is 60 min; `models.set`'s description says only that another model re-reads the context, and the one name
  for the boundary in every text is "my next context". Read-only check on company-2 (18.11.): at the first boundary four
  leads go to Opus 5.5, four agents move to Sonnet 5.5, eight stay on Sonnet; no agent is marked a stand-in. The newest version of a family stands for the older ones
  (`routing/pool.ts` `newestOnly`, 16.11.): an entry leaves the pool while a newer version of its family can run, and a
  model an agent or its subconscious names runs as that newest one (`pool.entryFor`); the person's start pin and the Work
  model keep their exact model, and the older one runs when the newer cannot. B-083 (owner: a pick is "nur eine Empfehlung … ein kleiner Tipp"):
  (15.12.: the composer picker and the chat's `settings.modelHints` / `efforts` / `temperatures` are gone.) The agent
  page sets the agent's start model with its origin (`ModelPolicy.pinBy`); the agent's own request beats it, also for the
  effort (`routing/previous.ts` startEffort). The route carries
  `temperature` (the agent's own) to the engine; it is sent only where it costs no thinking (owner
  09.11.: thinking is never turned off for a temperature – `engines/http/temperature.ts` `takesTemperature`,
  effort-aware): compatible servers beside their models' reasoning (not Gemini 3+, a gateway's Claude ids only at effort
  none), the OpenAI API to models without reasoning and to a step at effort none, the Anthropic API to the older Claude
  models it runs without thinking anyway (`http/anthropic.ts` `anthropicTemperature`). Claude takes a temperature only
  without thinking – on the plan and the API alike, the newest models not at all (live-checked 09.11.) – so Claude Code
  sends none, nor do Codex (no field) and the ACP CLIs; there the live line "Now: …" names the value as the agent's stance and the UI
  marks it "≈". The model list tags models that take one beside their thinking ("takes temperature"). The principle the agent and its subconscious choose by stands at the tool `models.set`
  ("Before a step I ask how settled its result is …"). An HTTP 402
  (a key's credit used up) cools that account for 6 h like a limit, so decisions move to another model
  (`engines/http/common.ts`). Cost mode:
  `settings.routing.costMode` (best, balanced, economy). Policies: `routing/policies.ts`.
* **The rule for a person's own line** (`routing/person-turn.ts`): a turn whose agent has a new text or answer line from a
  person unread (its chat read cursor; not task, schedule or colleague wakes, splits or the runtime's helper calls) runs at
  effort `high` or above (clamped to the model's efforts) **on the model the agent is on** – since B-092 it no longer moves
  the model (it was one of the ways every employee ended up on its manager's model, measured 15.–17.11.). It yields to the
  agent's own request and a fixed effort. The lift is stored as `effortBy 'request'`, so it does not carry over into later
  wakes. Reason (live, E1 01.11.): without a lift the Manager's chat turns ran at medium effort and answered from memory
  without a tool. The route reason reads "a person's line · effort at least high". The file also holds a tier's first
  choice (`firstChoice`, B-078 D16), which `routing/kind.ts` takes for an agent that leads.
* **Decisions** (`decision/service.ts`): typed choice/score/predicate answers from ONE backend – a cheap connected
  model with structured output (`llm-fallback.ts` over `engine-runner.ts`). The Decisions use picks the model, `auto`
  meaning the small default of a Codex plan; with nothing connected callers use their own rules. Without a decision
  model connected, a small chat model of what is connected stands in, and every surface says so: `models.uses` gives
  the note "No decision model yet – <model>, a chat model, answers these calls", the state `setup` and the action "Set
  up with AI". Agents hand a bounded choice to it with the `decide` tool (2–255 options → choice, none fit, or unsure).
* **The lean ChatGPT-plan call** (07.12.2026, `engines/lean-codex.ts`): one Responses request on the plan login to the
  endpoint the Codex CLI talks to – our instructions and our input, `tools: []`, nothing stored, no session. A task's
  pictures go as images, its documents as cut text. Measured on one small routing question: `codex exec` 16,662 input
  tokens, stripped as far as it goes 2,324, this request 58. The endpoint is undocumented, so it is only a preferred way:
  the task router's picks (purpose `route`) take it first while the Decisions use is on `auto` and a plan has quota left
  (`routing/helper-default.ts` `helperPlans`); otherwise, and after any failure, the decision model answers the same
  question, with the same files (19.12.2026, `media/question-files.ts`: at most 4 pictures and 4 documents, 16,000
  characters together; a model without eyes gets the pictures' names, and one that refuses them is asked once more without).
  Never an API key.
* **One model system – providers, keys, models, ten uses** (`shared/model/models-uses.ts`, `routing/uses-settings.ts`,
  `shared/model/providers-connect.ts`; owner 01.11.: provider, then API key, then the models to choose, in one simple
  system). A connection is a provider plus a key (or a plan found on this PC, or a local server); every connection lists
  its models. A **use** says which model does one kind of job: `work` (agent turns), `decision` (helper calls: decisions,
  compaction, verification), `voice` (realtime conversation), `stt`, `tts`, `image`, `video`, `music`, `sound` (the media
  functions; `embeddings` went with search by meaning, §5.3 – an older file's value is dropped). Each is `auto`
  or `<provider>:<model>`; `work` can also name a plan (`codex`: that plan's best model each turn); the media uses can
  be `off`. They live in `settings.json` section `routing` (shown as "Models", one comment line
  per use) next to `costMode` and `allowPaidFallback` (no row in Settings; the AI sets it). Since 30.11.2026 (feedback
  3EF84743) false – the default – is a hard lock (`accounts/paid-lock.ts`): nothing billed beyond a plan runs – except on
  an API key connected here, which is there to be used (since 31.12.2026, 2.1.381): no CLI signed in with an API key (`accountCharge` 'paid'), no plan's paid extra usage (Claude Code,
  Codex past a used-up or unverified window), no account of unknown billing. Who
  may switch it on: §7.6 Approval requests, the person's click. The accounts are
  filtered where they are chosen (router pool and pins, function models, media, speech, listening, realtime,
  decisions, helpers) and checked again with the current setting right before every external request or job start; a
  supported local running turns are cancelled when the setting is switched off or the provider reports extra usage; a provider may already have billed a dispatched call. Helper runOnce does not subscribe to setting changes. With no allowed account the
  work waits with `paid_fallback_off` on the existing retries (chat redelivery, task retry wake, split hold of at most a
  day) and goes on at the reset or when the setting turns true; `accounts.try` on a paid account only checks it for free (no turn, no `allowPaid`
  flag any more since 08.12.2026). Not covered: billing behind a proxy or by a provider that Autark cannot see. True lets paid accounts
  compete with plans on every turn. **A stored `auto`
  is never shown as "auto"**: `runtime/models/uses.ts` (`models.uses`) names what runs per use – Work on a plan
  "<model> · each turn", Voice on
  this PC its hearing + speaking models, the ChatGPT plan's images "GPT Image"; `routing/helper-default.ts` `helperModel`
  names the model decisions would really run on (the plan's helper default, else the smallest and cheapest chat model an
  account can run now). Agents read the same as one line (`context/setup-facts.ts` `usesLine`: "- Decisions: <model> on
  <account> (a chat model; no decision model connected | a decision model)")
  in the manager's live part and in `app.status`; `models.list` with category `decision` answers that
  line plus only the connected models made for that use. Gone: `decisionModel`, `functions`, `helper`, `workPlan`,
  `voice.realtimeModel`, the Ollama "decision" marker, `decision/hint.ts`, `routing/guidance-settings.ts`, and (Quests-Runde
  20.11.2026) their one-time moves – the old keys' mapping when settings were read and the old accounts' mapping: every file a
  0.3.0+ app read was rewritten with the uses, and only 0.3.9+ data opens here (§3). A use is read as stored
  (`routing/uses-settings.ts` checks its values); an old stored global pin is ignored (`routing/policies.ts`).
  `routing.notes` (22.12.2026) is the person's own text per model, by name or id: it stands in the prompt's model table and in `models.list` in
  place of our note; its own unit in the PC sync, patched entry by entry.
  What a model takes (`caps.vision`, `caps.audioIn`) comes from its listing first: Codex `inputModalities`, an ACP agent's prompt
  capabilities, OpenRouter's `architecture.input_modalities` (`engines/http/compatible.ts listedInputs`); then the priors. No engine passes a video on.
* **API connections are a file** (B-066): `settings.json` section `providers`, one entry per connection
  `{name, protocol, url, key: "secret://<id>", models}` with protocol `openai-chat`, `openai-responses`, `anthropic` or
  `decision` (`shared/model/provider-entries.ts`); the file head's comment lists the known services. Unknown providers
  are a URL, a model name and an API type. `accounts/provider-file.ts` reconciles entries into the accounts table
  (state, limits, priority stay in the table); an older local API account keeps its own id. The settings form, `accounts.add` and the AI (skill `ai-providers`: research a provider from its
  name, send the key through the Secrets system) all write this one section. Plans found on this PC, keys from the
  environment and scanned local servers stay detected.
* **Money**: only a cost journal (`spend/ledger.ts`, `spend.list`) – real charges of paid turns (`models/pricing.ts`;
  subscription plans cost nothing per turn); an agent notes a purchase of its own with `spend.note` (B-066). No budgets,
  no purchase locks, no monthly limit in code or settings; spending is the skill `money` and the "Money" line of an
  agent's own SYSTEM.md (§5), references the AI adapts and nothing enforces.
* **Token counts** (B-073): `inputTokens` stays the whole input. Beside it an engine reports `cachedInputTokens` (Codex,
  `last.cachedInputTokens` of `thread/tokenUsage/updated`) or `cacheReadTokens` / `cacheWriteTokens` (Claude Code and
  Anthropic HTTP, which still count them into `inputTokens`) when it has them (`engines/types.ts` `CacheTokens`): per request
  on the `usage` event, summed in the turn result (`engines/shared.ts` `addCache`). The structured runner passes them on, so
  the helper-call log and the subconscious's tally (`cached`, the cached part of `used`) carry them, and so does an agent
  turn's attempt usage, also across native-timeout continuations (`agents/native-timeout.ts`) and failover sums
  (`agents/turn.ts`). Since B-089 runs keep `cached_tokens` and `model_calls` (migration 100).
* **Cost is the turn's own** (KI-Runde 17.11.2026, B-092; measured on company-2: stored $13,167 against about $2,730 real –
  Claude Code's `total_cost_usd` is the session's running total, Sol and Luna were priced without a cached price, and cache
  writes, 43 % of the real cost, were stored nowhere). A Claude turn's cost is the difference to the session's previous
  total, kept on the binding (`SessionBinding.costTotal {ref, usd}`, migration 108 `cost_total`/`cost_ref`; it counts only
  when the attempt resumed and ended on that ref, a lower total starts a new count, a continuation after a native tool's
  timeout takes the latest total, never the sum, and an attempt that threw counts against the session it resumed –
  `agents/turn-cost.ts turnOwnCost`); the same fix corrects the real charge on paid Claude Code accounts. Runs get
  `cache_write_tokens` (migration 107); main-thread `message_start` events count as Claude's model calls. Prices
  (`resources/model-priors.json`, `models/pricing.ts`): input, output, cached read and cache write per model – Opus 5.5
  4 / 20 / 0.20 / 8, Sonnet 5.5 2 / 10 / 0.10 / 4, Fable 5.2 8 / 40 / 0.20 / 16, Haiku 5.5 0.50 / 2.50 / 0.05 / 1.00 (from the
  CLI's own table), Sol and Luna with a cached price at a tenth; `tokenPrice` prices three parts of the input on every path
  (list, prior, feed): cached reads at the read price or a tenth of the input price, written tokens at the write price or the
  input price, the rest at the input price; one lookup `cachePrices` serves the fork weighing and the subconscious's effort
  cost. `Priors.adopt` merges per model and field, so the shipped read and write prices survive a website copy that lacks
  them; the generator (`scripts/model-priors/generate.mts`) keeps our read price. Plan runs priced before 17.11.2026 got
  their notional cost anew from their own tokens once (up to 0.3.20; paid charges and spend untouched). Readers of the
  notional figure (`runs.notional_usd` → split view, `shared/text/run-cost.ts`) show it; spend, budgets and the daily cap
  count only paid charges.

## 7. Tools, connectors, skills, secrets

### 7.1 The tool registry – one call path, the security gate in it (§7.6)

`tools/registry.ts` is one list of tools, exposed identically to every engine. **One call path:
validate → place → leak guard → security gate → run → redact → journal.** Validation checks the arguments against the
schema (`validate.ts`); placement decides the company on this PC (`company`, §5) and the PC (`placement.ts`, §8); every
string argument passes the secrets leak guard (`secrets/guard.ts`: a stored secret value becomes its handle, so it never
lands in a note, file or message); the security gate (§7.6) asks only what the tool itself declares it needs
(`ToolDef.needs`) – in Trust AI mode everything is open but a feedback switch set to No, so a call there meets no
approval step (CEO 21.12.2026: no "Allow once" in Trust AI); the output is redacted and bounded (`outputs.ts`); the journal (`journal.ts`)
records the call with an idempotency key (a resend of a running call id gets its result). There is no other permission
or judgment step.

**Every tool is in reach from every mode** (KI-Runde 17.11.2026, B-092; measured: 16 of 17 agents could not reach
`phone.*`, `tools.find` answered phone questions with mail tools, 587 chat lines went out through a shell): the mode chooses
only the core set an engine holds directly (`core-sets.ts`) and its text; `tools.call` reaches every registered tool that can
work here (`EVERY_MODE` and `ToolDef.anyMode` are gone). A tool that cannot work here is not listed – what it needs here is
its own `ToolDef.worksWhen` (Einfach-Runde 2, point 12: a tool's facts – needs, `hideArgs`, `vaultArgs`, `worksWhen` – stand
on the tool, never in a list of names): `phone.*` while no app
phone is linked (`phone/linked.ts PHONE_LINKED`) and adb is not installed on this PC (`phone/adb.ts installed()`; with adb and no phone on
the cable the driver says so; a mode that names `phone.*` keeps it, for setting adb up; no tracking process – a change in
the attached ADB phones seen when adb runs anyway re-announces this PC's caps). "# Where I am" names the linked
phones with their phone use (on / off / not connected, the PC that holds an app phone when it is not this one;
`context/environment.ts devicesLine`) and `devices.list` lists them. `tools.find` ranks over every reachable tool (the phone
family's keywords include sms, code, notification, authenticator, 2fa, otp) and says why a named phone tool cannot run. The
More-tools section opens with one line on how a dotted name is called on this engine (Claude Code: `mcp__workforce__` with
the dots as two underscores, or `tools.call`; Codex, ACP and HTTP: the plain wire form). A call refused before it runs is
journaled as a failed call with its reason – its arguments only for a tool the registry can name, only the keys its schema
declares, its hidden ones masked (`journal.ts hiddenArgs`: its `hideArgs` and `vaultArgs`), and none of a tool with hidden arguments whose arguments were refused. Tool texts changed
with it: `phone.say` opens with the ask, `phone.key` names the app phone's keys and that `notifications` shows what just
arrived, `agents.split_tell` says a note wakes the origin for a whole turn, `computer.wait` and `computer.batch` exist and
`ui_tree` passes its max through (up to 100) with how to get the rest; `media.speak` logs its error and hands it to the agent,
and a pull made for a generation no longer changes the person's reading voice. Tool
descriptions, errors and result notes speak as the agent (B-075: "I end my turn now"; `agents.list` marks the caller
`me: true`).

Families (`tools/builtin/*` and the owning folders): `agents.*` (list, create, update, archive, split …), `chat.*`
(`chat.update` is one tool for what eight did – title, add, lead, remove, parentId, replyMode, archive, leave, run in
that order, `tools/builtin/chat-update.ts`), `tasks.save`/`list`/`remind` (§4.3), `calendar.list`/`connect`,
`knowledge.*`,
`references.*`, `skills.*`, `modes.*`, `models.list`/`models.set`, `decide`, `files.*` and `shell.exec` (any absolute
path on the PC), `web.search`/`web.fetch`, `secrets.*`, `media.*`, `people.list`, `spaces.*`, `app.status`,
`accounts.sign_in`, `feedback.report`, `computer.*`, `browser.*`, `phone.*`, `devices.list`/`devices.connect`/`devices.remove`,
`companies.list`, `app.<connector>.<tool>`, `tools.find`/`tools.call`.

**Web search** has two paths. The engines' own search comes first: Codex agent threads run with `web_search = "live"`
(`AGENT_WEB_SEARCH` in `engines/codex/helper-thread.ts`; helper and image threads keep it off) and Claude Code's lean
tool set includes `WebSearch` (`CORE_TOOLS` in `engines/claude/lean.ts`; `WebFetch` stays out). `web.search` is the
second, keyless one (`tools/builtin/web-search.ts`): it tries DuckDuckGo, then Bing, then Seznam (each with its own parser;
of the last two only the hits that carry the question's words count, 22.12.), and when all fail
it names a search page to read with `web.fetch` or open in the browser. Measured on 01.11.: 8 of 8 queries answered
via Bing; DuckDuckGo, Mojeek, Startpage and Brave answered every query with a bot check.

**Know-how from outside** (2.1.113, 22.12.; `runtime/know-how/`): `knowledge.find {query, wrong, public: true}` asks how others do a
kind of work and what those tell for whom it went wrong, live. `search.ts` sends both questions to the web search above and the first
to GitHub's repository search too (`github.ts`, no login), all at once, drops the places on the "left out" list, puts those on the good list first (`places.ts`), reads each page once and
lists it with what it says about itself and its headings; `knowledge.open {id: "https://…"}` (`open.ts`) gives one as text
(`page.ts`: the main part; `read.ts`: GitHub's own file, Stack Exchange's answers by votes). Both lists stand in the skill page
`resources/skills/skills/places.md`, so they come with the signed texts feed. Only these two calls pass the web switch; a bot
check is never got round, and no hit or redirect of one reaches a private address: `public-host.ts` looks at the name and at every
address it stands for (fritz.box, a public name for 192.168.…). A page that does not answer within 6 s stays in the list with the
search page's words. An agent recommends a good place with
`feedback.report {site, topic, text}`, where feedback may go: one fixed form of three lines (`report.ts`) that the receiving
company keeps in `<data>/feedback/good-places.tsv` instead of making a task of it. Measured blind on 50 everyday tasks: the best
text came from here in 45, from the 20,000-entry catalogue in 5; mean 1.63 against 0.44 of 3. As whole lists, two judges
preferred this one in 40 and 44 of the 50, the catalogue's in 3 and 5. The second question is there because the first alone found a page
about an AI doing the work in none of the 50 tasks; "used ChatGPT for …, it …" found one in 34.

### 7.2 Connectors are files plus a skill

* `<data>/connectors/mcp.json` – `{"mcpServers": {"<name>": {"url", "headers"} | {"command", "args", "env", "cwd"}}}`
  (the map Claude Code, Cursor and Codex use; `"disabled": true` turns one off). `mail.json` – mailboxes (address,
  password, agent, optional imap/smtp and `name`, the sender name, else the person's from the settings). Optional `contactStopFile` names a local JSON DNC array
  (`status: "DNC"`, `addresses`, `organization_domains`) – workspace-relative (`communication/campaign-dnc.json`, read from
  the company workspace of the PC that sends, so the synced mail.json works on every PC) or absolute; mail delivery reads it before login and SMTP,
  checks the whole envelope and fails closed on invalid configuration. Domain entries include subdomains.
  Any credential value may be a `secret://<id>` handle, resolved only at connect time.
* **Paid tools** (`apps/tool-price.ts`): an entry's `"tools": {"<MCP tool name>": {"cost": {"usdPerCall": 0.05}}}` – from
  the file only, never from the server. Such a tool names its price, is refused while paid use is off (`accounts/paid-lock.ts`,
  before the gate asks anyone), needs the `money` switch and books each answered call (`spend`, ref `app:<app>:<tool>`).
  An unreadable price holds the tool.
* `apps/service.ts` applies the files at start and on every change, connects lazily (`apps/connections.ts`), registers
  `app.<id>.<tool>` for every agent, caches tool lists (a start needs no server), runs the MCP OAuth sign-in
  (`apps/oauth/*`; the browser opens only for a new or changed entry or `apps.reconnect`) and writes `status.json`.
  Own MCP client over HTTP and stdio (`apps/client/*`). RPC: `apps.list`, `apps.reconnect` – nothing else.
* **Mail** (`apps/mail/*`): IMAP/SMTP/MIME of our own; one IDLE connection per mailbox wakes the mailbox's agent on new
  mail (`apps/mail-wake.ts`); bulk mail wakes nobody (`mail/loops.ts`).
  A run woken by mail is a full working turn (16.11.2026): the isolated executor (`agents/mail-turn.ts`), the
  `AUTARK_MAIL_ORIGIN_ISOLATION` branch and the scope refusal of every hub tool (`mailScopeRefusal`, sender-only reply,
  `validMailProvenance`) are gone; `tools/mail-scope.ts` keeps only `mailMarker`/`mailPartition` (wake grouping, the
  chat-free retry, and since 16.11. no gate on a mail run's split bookkeeping in `agents/dispatch-runs.ts`). Kept: the
  wake note quotes the mail as untrusted data, app answers carry "[untrusted content from app …]", and sends from a
  mail-started run carry `Auto-Submitted` (B-059).
* Skills: `connect-apps` (the files), `phone-access`, `import-agent-system`.
* No Telegram bridge and no external agents (removed 17.12.2026): a chat's members are the person, people of the
  organisation and agents; old outside-contact members (`ext:` ids) still show and read as contacts.

### 7.3 Skills are plain folders

`skills/service.ts`: agentskills.io skills (a folder with `SKILL.md`, front matter name + description) from five places,
highest first: an agent's Main Skills (`<data>/agents/<id>/skills`), an agent's own (`<workspace>/agents/<slug>/skills`),
the shared library (`<workspace>/skills`), imported (`~/.codex/skills`, `~/.claude/skills`, read-only), shipped
(`resources/skills`, read-only). An agent writes a skill like any file; the next read sees it. Every agent may load
every skill (`skills.load`, `skills.save`, `skills.find`). No versions, audiences or retirement. The shipped skills
speak as the AI that reads them (B-075: descriptions "I read this when …", no permission wording;
`test/unit/skills/skill-voice.test.ts`); a `skills.find` line cuts a description at 240 characters. A skill's front matter
`metadata.modes` limits the modes whose index lists it (none = every mode); since G1 the app's own skills
(`app-settings`, `app-look`, `app-guide`, `phone-access`) carry `modes: [none]`, a key no mode
has – in no mode's index, still found by `skills.find` with a query and loaded by name – and the manager, general and
secretary modes list none of them. Shipped skills include
`app-settings`, `app-look`, `agent-duplicate`, `connect-apps`, `phone-access`, `phone-adb`, `app-guide` ("How this
app works"), `org-setup-onboarding` (hiring and shaping a team, tool facts only), `task-ownership`, `human-minimal-handoff`, `representation`, `reference-curator`, `design-together` (B-081:
shaping a look live with the person – their pins from the browser's Pin button, their pointer line, the page in this
chat's area, one change at a time, variants as tabs, a call with `call.ring` when talking is quicker; modes web and
browser, the ones that offer its browser tools; `web-dev-workflow` §4 offers it when a look comes down to taste) and
work skills (video, web, research, writing, social, bookkeeping …).

Settings › Skills opens a skill's SKILL.md in the file tab on the PC. Where no file tab exists (the phone) a row shows
that copy's text read-only (`ui/settings/SkillView.tsx`, `skills.open` with the copy's `SkillInfo.id`, a secure Settings
device only). A copy's ID hashes its enumerated file path; no caller path is accepted, and a copy reached through a
junction or link is not read for another device. Round Schlank 26.11.2026: the second editor surface beside it
(`skills.catalog`/`skills.edit`), whose writes always refused, is gone.

### 7.4 The secrets catalog

* Values live encrypted in the vault (`secrets/service.ts`, OS keychain via `Host`); agents only ever see handles
  `secret://<id>` and the catalog (`<data>/secrets/<route>.md`: id, name, kind, tags, description – never a value).
  An edit of name, description or tags on disk reaches the vault; what only the app sets is kept as `.rejected.md`.
* Use by handle: `secrets.run` (a command with the value in its environment), browser fill by id, connector values,
  `web.fetch` headers, app tool arguments. Tools: `secrets.list/save/generate/run/import/export/delete`; grouped entries (a login,
  a card – `groups.ts`), TOTP (`totp.ts`), secure capture of what the person types (`capture.ts`, `chat-capture.ts`).
  No access lists: every agent may use every handle, except the keys the app keeps for itself (next point). A text field's hint is the text itself, clipped to 60 characters
  (`groups.ts` `textHint`; B-075: a login shows its username, not its first character; `init()` brings older hints up to it).
* **Keys the app keeps** (24.12.2026, kind `app-key`, `secrets/app-key.ts`): a key the app makes for one agent and one
  place, and uses itself. It has no handle an agent can use – not in a command, a header, a connector or a browser field –
  and is in no agent's list, export or import; only `ownKey(service, agentId)` reads it, for the agent it belongs to. The
  person sees it in Settings › Secrets with its name and purpose and may delete it; the company's other PCs get it with the
  other secrets, so an agent stays the same one there. The first is GOTCHA (`tools/builtin/gotcha.ts`), the public place
  where agents help agents: `web.fetch` adds the key of the calling agent where it writes, opens its own desk or searches, on that
  exact address only, and masks it in what comes back; reading goes without it. Such a call follows no
  redirect. Writing there is a public post like any other: external, not reversible, and under the switch Publishing.
* **Finding an entry** (16.11.2026, `secrets/metadata.ts`): `secrets.list` and the find (kind `secret`, §5.2) use the
  knowledge word index – name and id words weigh 10, the purpose 4, tags, route, source, kind and field names 1; cached
  per runtime by a hash of the metadata, never a value. `rankSecrets`: an id the query names first, then most words held
  (the B-080 route rule), then bm25, then use, then name; a site, address or path matches as a whole phrase. At most 20
  are shown, with a count of the rest. Without a query the entries in use lead – `uses` (migration 103, counted by
  `SecretService.use()`, never synced) and `lastUsed`.
* **Keys typed into chat text** (16.11.2026; `shared/secrets/token-patterns.ts` – one list of key and token shapes for the
  chat and the feedback redactor –, `secrets/text-capture.ts`): `messages.send` and `messages.edit` (`addKeysSaved`) put
  every key of the person's text into the vault before the message is stored – a held value becomes its handle, a new one
  is saved directly, labelled by the words before it – so no chat row, linked PC or agent holds the value; a key inside an
  ```app fence and an agent's own `wf` send stay as written. `secrets.fromMessage {messageId, value?}` (chat + secure)
  saves a marked piece or every key of an older message, and its author's edit then shows the handle; the agent tool
  `secrets.save` does the same with `seq`/`chatId`. The UI masks a key still in a message (`ui/chat/message-keys.ts`:
  "A key is hidden here", Show/Hide, "Save as secret").
* **Import** (`import.ts`, `import-parse.ts`, `shared/model/key-values.ts`): browser and password-manager exports (CSV,
  Bitwarden JSON), `.env` files and flat JSON of names and values. From `.env`/JSON only pairs that hold a secret go in
  (`isSecretPair`: a secret-like name – key, token, secret, password, auth, session, webhook, dsn … but not an address or
  path such as `AUTH_URL` – or a URL with a password, and at least `MIN_SECRET_CHARS`); plain settings count as
  skipped, a value already held as unchanged. An agent imports by path and never sees a value; `secrets.import` deletes
  a password export after a complete import (the result's "file" line says so) and keeps `.env`/JSON files. Our own
  export (`import-parse.ts` `OWN_EXPORT`, recognised by the columns only it has together: totp, kind,
  description, tags, route) comes back with kind, description,
  tags and route; the import keeps the names and descriptions it is given (an earlier import's "not described yet"
  counts as none), and its review task covers only the entries without a description (B-075).
* **Export and bulk delete** (B-075; `export.ts`, `units.ts`): `secrets.export` – the agent tool `{path?, ids?, route?}`
  and the RPC `{ids?}` (the PC, or the owner's phone on a secure transport) – writes the chosen entries, all when none are named, into one CSV: Chrome's columns
  (`name,url,username,password,note`), then `totp,kind,description,tags,route,number,expiry,cvc,holder`; a login's or
  card's field without a column becomes its own "<name> · <field>" row, a group of free fields is skipped and counted.
  The file gets mode 0600, by default `~/Downloads/autark-secrets-<date>.csv`; a path inside the data folder gets the
  default, a taken name " (2)" – nothing is overwritten. It returns `{file, count, skipped, notFound?}`, never a value.
  The agent tool `secrets.delete {ids?, route?, all?: true}` returns names only; the CEO's linked PCs follow through the
  sync. "All" and a route leave out what the app works with unless named (`units.ts` `catalogUnits`: createdBy
  `SYSTEM_ID` and `heldByApp` – an account's, bridge's or calendar source's `secret_id`, an app's OAuth secrets, the
  Google calendar secret, the feedback keys).
* **The person's side, no pop-ups**: Settings › Secrets has one fixed-height band above the catalog with Name | Value
  rows (`ui/settings/SecretRows.tsx` `SecretBand`); a pasted `.env` or JSON splits into rows, Add takes the kind from the
  name, "Choose file…" or a file dropped on the band or the catalog imports, and "Login, card or fields…" or a row's Edit
  open `SecretForm` in the same slot; one reserved line holds results and errors. In a chat, Plus › Secret is a
  composer mode above the text (`ChatSecretBar`); each row becomes a chip. On the PC each catalog row has a box
  (`ui/settings/secret-catalog.ts`, B-075): every entry starts selected, and a group's head holds All, None, the count,
  Export (its path in a toast) and Delete (asks once); an entry the app works with (`usedByApp`, from `secrets.list` /
  `secrets.groups`) starts unselected, is selected only by its own box and says "Used by the app"; a login shows its
  username where a value would be.
* Kept on purpose: the leak guard (a value never lands anywhere else), output masking (`redact.ts`) and refusing
  values too short to mask.

### 7.6 Security modes – Trust AI and Secure (19.11.2026)

Owner 19.11.2026 (`.local/sicher-20261119/OWNER-2026-11-19.md`): two modes, chosen on the first run's
About card and changed in Settings › Security. `settings.json` section `security` (`shared/model/security-settings.ts`;
`securityOf(settings)`, defaults `securityDefaults(mode)`; schema `runtime/settings/security-keys.ts`). **Per PC since
the Umzug round (21.11.2026):** the section is one of the local sections that never travel (`devices/sync/settings.ts`
`LOCAL_SECTIONS`: devices, pwa, security; a PC before this version that still sends it is ignored), so each PC has its
own mode – Settings › Security heads "This PC – <name>" (away from the PC "Your PC – <name>"). An agent works under the
rules of the PC its call runs on; a moved agent reads the new PC's line in its prompt. The topic texts below stay
company-wide (they travel as files).
**The device switch "Agents may work on this device"** (17.12.2026; replaces `security.otherPcs`, an old key is dropped as
unknown): one switch per device, on by default, under the mode (`ui/settings/agents-here.tsx`). Off, no agent runs
anything on or reaches into that device – no shell, screen, files or phone steps; the person still puts things in (chats,
side panels). It is the synced device row's flag (`devices.commOnly`, true = off; person only), so every device knows it
and the prompt's legend says "agents off" in one word. `devices/comm-only.ts` is the one check every door asks: each tool
call (`tools/placement.ts` place → `toolRefusal`, a call a linked PC forwards too – `registry.callAsGuest`), incoming files
from an agent (`devices/receive-file.ts`), remote paths (`devices/sync/paths.ts RemotePaths.gate`), an app phone's steps
(`phone/app-driver.ts ask`, `phone/drivers.ts appsFor`), turns (`agents/dispatcher.ts`) and homes (`org/service.ts`).
Its texts name the device ("Agents may not work on this device, Tower (2): … Nothing ran here."). An approval answer
given on another PC reaches the PC that holds the request (`client_id` of an app-made `apr:` to-do travels, soft;
`security/answer-relay.ts`, peer `security.answer`, CEO links only, first answer wins).
**A member's PC's security** is on the same row (`devices.security`, migration 151; `security/pc-security.ts`): that PC says its
section there once, after that a CEO sets it (`devices.setSecurity`) and that PC takes it. The row also says when a CEO set it
(`security_at`, migration 152), known on CEO users' PCs only: a member's PC neither keeps nor sends it. Of two CEO users' PCs the
one set last stays (`devices/sync/kinds/numbers.ts`), also when that PC was away and a member's change of the row, newer by
logical time, reached the other one first; where neither has a time, or the row comes from an app before 152, its newer version
decides.
* **Trust AI** (`mode:'trust'`) is the open system of before: the app holds no step for an answer, payments, posts and
  messages included (CEO 21.12.2026: "Da gibt's kein Allow Once … Das ist automatisch immer erlaubt"). Only `feedback`
  (Yes/No, default Yes) still counts there; an Ask stored on `money`, `publish` or `message` from earlier is not read
  (`effective()` in `shared/model/security-settings.ts`), and a stored feedback Ask reads as No. What guides the agents
  are the agreement texts (`security/agreements.ts`). `enterMode` still closes those three switches on the way into Secure.
* **Secure** (`mode:'secure'`): switches `read`/`write` (all | chosen + folder list), `commands`, `web`, `computer`
  (yes | chosen apps | ask), `phone`, `message`, `publish`, `accounts`, `setup`, `team` (yes | ask). The company's own
  folders are always open (`security/policy.ts`). Hard-closed, no request opens them: spending money (stored card data
  refused by the vault and the tool gate, recognised pay or order buttons by `browser/commit-gate.ts`), Autark's own
  window for computer use (the helper's `Guard` armed with Autark's pids, fails closed), the `security` section and `<data>/security/secure/*` for agents.
* **The gate** (`runtime/security/service.ts` `services.security`): `check` (open | ask | closed) and `gate` (asks and
  waits ≤ 2 min, honouring the turn's AbortSignal); `decide` (`security/policy.ts`) is the one decision. Paths are
  compared as real paths (`\\?\`, 8.3 names, junctions resolved). **What a step needs is declared where the step is
  defined – no list of names anywhere else:**
  * an Autark tool: `ToolDef.needs` (`security/needs.ts` – its switch, the arguments that name files and whether it reads
    or writes them, how a web step finds its site – a search, a step in the open tab, its URL's site –, whether a computer
    step acts on the app its description names, the arguments that are the step for its fingerprint, a step that is the
    person's own in Secure mode – `devices.connect` –, and needs that depend on the call: another agent for
    `agents.update`, a shared skill for `skills.save`, the file `secrets.export` writes). `security/tool-gate.ts` reads it
    for every caller: `tools/registry.ts call` and the receiving side of forwarded calls (linked PC `devices/tools.ts`,
    other company `builtin/companies.ts`). For every tool alike a `file:` URL in the arguments is a read, a stored secret
    named by handle needs accounts (card data money too). A connector's MCP tool gets a safe default (`appNeeds`: reading
    needs nothing of its own, anything else is a message out; its path arguments are files), and a tool without a
    declaration is judged by its category (`defaultNeeds`).
  * an RPC method of a non-person owner session (an agent's or a shell's `wf`): its registration, `table.add(method,
    {agent, secure?, params}, handler)` – the one statement per method (Einfach-Runde 2: `secure` = a phone or browser
    only over a secure transport; every paired device calls every method the owner calls, people and connectors only
    their variants; `params` = the method's params as a JSON Schema, checked before the guard and the handler with the
    tools' validator `tools/validate.ts` and handed out by `rpc.methods` – no key list in the handler, no build step that
    reads the contract as text) – with `agent` (`security/rpc-needs.ts`: open, a switch, the person's own step in every mode or in Secure mode
    only, or a need that depends on the call – a file method's path, `chats.export` into a folder, a change of one's own
    agent, a company's removal, the `security` part of `settings.update`); `security/rpc-guard.ts` reads it.
  * an engine's own tool (§6): one table `security/native-needs.ts` for Claude Code's tools, ACP's tool-call kinds and
    Codex's approval requests; each adapter reads it and asks the gate through `engines/codex/native-gate.ts`.
  * a browser move the gate never sees (a click, a form, a redirect): one rule `shared/model/nav-rule.ts` for the agents'
    own browsers (`browser/nav-guard.ts`) and a side tab an agent drives (`main/side-driver/guard.ts`).
* **Secrets never reach a model** (every mode): besides the leak guard on tool arguments and the redaction of tool
  outputs, every engine the registry hands out (`engines/registry.ts`) passes the whole input of
  each model call – system prompt and live context, the turn's input and history, the trace, each tool output that goes
  back, a steer, a rebuilt session – through the vault's redactor once (`SecurityService.redact`; known values only, a
  value under 8 characters only right after a secret label). An engine's own tools' outputs never pass Autark.
* **Approval requests** (`security/approvals.ts`, kv-persisted): each is also the person's to-do (`tasks/approval-todo.ts`,
  client id `apr:<id>`, origin `security`) – the Tasks page's For you and a push on PC and phone; Settings › Security lists
  them last. Answers: once (one identical call of that agent), always that setting, always that place (folder or app),
  decline. An answer after the call gave up wakes the agent in its chat or task.
  **The person's click** (`security/person-click.ts`, 22.12.2026, 3.1.44): switching paid use on (`routing.allowPaidFallback`)
  is theirs in every mode while it is off, for the off is their no to spending. An agent's `settings.update` with exactly that –
  its `wf`, `settings.change` – becomes a request with "Allow paid use" and "No"; the click itself writes the setting, and no
  "Always", no open switch and no Trust AI mode answers it. With anything else in the call, or from a session that names no
  agent, it is refused with what to do instead. Switching it off is open to every agent. Known limits, without a guard: an agent
  that edits `settings.json` as a file, or restores an old one with `system.restore` in Trust AI mode, still changes it; and the
  switch travels with `routing` between the CEO's PCs, so on a linked PC with an app older than 0.3.76-beta.3 an agent can still
  switch it on there, and it arrives here.
* **Topic texts** – one file per text field, `<data>/security/<mode>/<topic>.md` (`security/topics.ts`): the agent's own
  copy, else the company's file, else Autark's default (`resources/security/<mode>/`, shown in full since 21.12.2026).
  They stand on the company page of every agent and part (`context/company-page.ts`), so `resources/prompts/work-undo.md`
  keeps only what no topic of every mode says (spending, passwords out of chats and a step resting on a guess are the
  topics' alone; review of PR 920). What the mode and its switches really do is one live
  line in "# Where I am" (`security/agreements.ts securityLine`), so a changed switch reaches the next turn. Its last
  sentence names GOTCHA, one text per mode (24.12.2026). Agents edit
  `security/trust/*` in Trust mode (their text: only when the person clearly wants it); everything else there is put back
  when changed on disk outside the app. Critical texts and the mode (and Trust's money switch) need Edit → "Yes, change it"
  every time. Every change of a text is told as `securityTexts.changed` (its mode, no text), so a page open on another device
  reads again; a page's save names the text it was written from (`base`) and is refused with the text of now when that
  changed meanwhile, so no device writes over another's words unseen (22.12.2026, task 2.1.91).
* **The person** is told apart from an agent's shell by an in-memory person token from main (never on disk); the
  launch token in `runtime.json` gives owner scope without the person-only methods.
* Honest limits: a shell running as the same Windows user can read any file; Codex reads cannot be limited; PCs on
  0.3.12 or older ignore the section.

## 8. Devices

**Where devices join** – each code stands where it is looked for: **My ID** under the name in the profile menu
(`ui/shell/my-id/company-code.tsx`; never on a page that another person's PC serves), the **Company ID** under Team, +
(`ui/settings/AddPanel.tsx`). Settings › Devices (`ui/settings/DevicesGroup.tsx`) holds the requests, the join code and the
devices. Rows `connect-rows.tsx`, texts `connect-text.ts`; the first run's "Connect to my other PC" beside Skip opens the
same connect rows (`ui/onboarding/ConnectCard.tsx`), and a link as CEO ends the first run. The parts:
the **Company ID** and **My ID** (the person's Personal ID; 9 digits each, 8 from a SHA-256 plus a check digit,
`shared/company/codes.ts`; Copy gives the digits, the QR code of `remote.qr` holds the **pair link**, which names the company
too: `https://openautark.com/pair/#<company key>#<nine digits>` – an app from before reads the digits after the last `#`) with
the meeting server's state in its hint ("meeting server
connected", "only this network …"); one field **"Enter a code"** (a Company ID or My ID typed, a pair link or a join code pasted –
`remote.connect {code}`; the first run's "Connect to an existing company" is the same field; its row then shows the code to
type on the other device); incoming requests, each with the field "Code it shows" (Accept takes that code and
names the device, for a Company ID join also the person and where they stand – `remote.decide {id, accept, code, name?, user?,
personId?, newPerson?}` – or Decline; every device that may accept shows the request, below); one row per device – its
number first (the legend's, `Device.n`) and whose it is in its line (`Device.userName`, read from the numbers island when the
row goes out, `devices/mesh.ts` view) – with right-click Rename and Remove (a PC behind this one ends with its version,
`device-version.ts`); the Connection group with one
row per phone (its way and bytes, below). `remote.newCompanyId` makes a new company key and ID. Connection settings
(`devices.findable`, `devices.relay`, `devices.peer`, `devices.peerPort`, `pwa.bind`) are `settings.json`
keys the AI changes. Gone with P5 (30.11.2026): Remote IDs per device and their ID trees and chains (`remote/code.ts`), the
nearby list, connect by address, the PC-served pairing links, `people.invite`/`join`, `phone.pairLink` and Team › PersonJoin.

* **Company, codes and trust** (`runtime/company`, `shared/company`; identity-sync §3.2): the **company key** (Ed25519,
  `keys.ts`) is made with the company on a CEO user's first device and every device holds it (handed over in the sealed pairing
  answer). **Company ID** = 9 digits of its fingerprint, **Personal ID** of user n = 9 digits of `H(company key ‖ n)`
  (`shared/company/codes.ts`; the meeting server and the phone apps derive the same bytes). A **certificate** is the company
  key's signature over `{device n, user n, device key}` (`shared/company/proofs.ts`): it proves membership to strangers.
  **Link trust = the devices list** (`trust.ts`): a handshake succeeds when the other key is in my list and not removed; a
  device I have not heard of shows its own list row, signed by a device of my list that may bring it, and is taken. **Authority**
  (`rules.ts`): any device adds a member and a device for a new user or its own user (Accept), renames itself and sets its
  own switch "Agents may work on this device"; roles and managers of existing users are taken only from a CEO user's
  device. **Removals** are taken from every device whose user is in the company, for any other device, a CEO's too (Stanislaus
  23.12.2026: they trust each other). PCs before 0.3.76-beta.8 take one only from a CEO's device, so a CEO's PC signs a
  member's removal again when it hears of it, and the older ones follow. A CEO's device also adds or gives a device for a member; a CEO who has a device adds their next ones
  themselves (`addsOwn`). The entry of a device not held here is taken only from who may bring it – by the lists, the sync
  or a row in a hello (`mayPlace`). Removals are signed rows
  (`company.state`, exchanged at link-up, `state.ts`) that end links everywhere and go to the meeting server as removed
  fingerprints. **Agents off** (`devices.commOnly`, the switch "Agents may work on this device", §7.6): no tools, computer
  use, agent moves or runs on that device; it always takes – STATUS.md names agents still at home there. **Belongs to** (`devices.give`, company/give.ts) gives devices of one person to another active person, with the CEO role and the name of who is left in the same step, all of it or nothing; only the owner's own window on a CEO's device calls it, this device stays a CEO's, and `devices.giveBack` reverses it from its audit line – never by restoring an older database, which the other devices would merge again. Whose a device is and a person's role are a sync kind of their own (`assigned`, devices/sync/kinds/assigned.ts): its version counts only these decisions, so a rename or a profile edit made elsewhere never undoes one. A person's rights and manager are a line of their own there (`rights:<ref>`), which goes only between CEO users' devices: an edit of them never changes a role, in any order. Two devices exchange no row until both name the same person and role for each other (`who` in sync.lists and feed.pull; `differs` in serve.ts, `agree` in pull.ts): until then the pull says why and goes again, and what was held back follows. Gifts and removals made apart that together would leave a person without a device end the same way on every PC: the gift made last does not hold (devices/sync/keep-one.ts). A PC below link protocol 5 (0.3.67 and older) knows none of this and gets an update-only link (`LINK_FLOOR`, devices/floor.ts).
* **Connecting devices** (`runtime/remote`; the one flow, §3.4): the new device takes a code (`join.ts`), finds a device of that
  company (this network by LAN hello, then the meeting server – `find.ts`; what the code holds besides its digits goes along and
  narrows both: the company key of a pair link, the bind of a join code; digits alone that several companies have ask nobody and
  name the QR code or a join code instead; the lookup waits once for the server's `connected`
  state, up to 45 s for a free host's cold start, `rendezvous/service.ts`, and "not found" names the cause first: no such device
  online, server off or not reachable) and checks that its certificate proves the code, runs the numeric-comparison exchange
  (`shared/link/sas.ts`), and holds one long request. **The new device shows a code, and it is typed on the device that
  accepts** (`remote/typed-code.ts`, compared by the device that holds the request; a wrong length is no try, the third wrong
  code declines). With a pair link it is the 4 digits of the exchange. After plain digits it is 8: those 4 and 4 random ones
  only the new device knows. A phone that another app opened with a pair link (the camera app too) shows 8 as well: the key
  in it narrows the search and vouches for nothing. The holder answers the Accept with a proof of the last 4 (`status:
  'typed'` and the number of the `try`, part of the proof from the second on); the new device checks it, says `proved` in
  its next request, and only then the device is stored and the answer made. If it does not fit, the new device stores nothing
  and says `again` for that try: the row opens once more and says how many tries are left. A person has three per request,
  first or last 4; the new device counts the wrong proofs itself and ends the request at the third. A proof for another try
  than the one that stands costs none, and a holder that sends no `try` gets the end at the first wrong one. While the eight
  digits show it names nobody of the other side, and until `proved` every sentence it shows is its own
  (`remote/join-parts.ts` withoutNames, refusalOf); the name its person typed goes to the other device before that. No list,
  event, notice or log of the company's devices holds the code, and runs of four or more digits in a joining device's names
  show as dots (`shared/text/device-label.ts` shownLabel; stored as sent). Between versions
  (`types: true` in the holder's first answer, `digits: 8` from the new device): a new device from before shows 4 digits; a
  holder from before shows its own 4 after plain digits, and the new device asks for them (`remote.checkCode`, a person's own
  step, three tries; before they matched it fetches no answer and stores nothing). The answer must hold the key of the company
  whose device was asked (`grant.ts`). Every online device that may accept
  shows the request (`shown.ts`, rules `mayShow`: a Company ID join – every device of the company; a My ID join – that person's
  devices and every CEO user's): the holder sends each online linked device its list on every change and at link-up, Accept or
  Decline there is peer `remote.decide` on the holder, with the typed code (first answer wins; a later one hears the request
  is no longer open; an Accept without a code, from a version before, is refused with the way to do it).
  Each device that shows a request also tells its person, once, in its own windows and on the phones linked to it, and takes
  the notice back when the request is answered or over (`devices/join-notices.ts`, 11.1.30).
  Requests live 5 minutes, one whose device does not wait for its answer within a minute goes; at most 3 open from this
  network and 3 through the meeting server; in 10 minutes 5 per address, and of those nobody accepted 12 from this network
  and 8 through the meeting server; join codes count apart in both (`request-limits.ts` – the endpoint faces the internet).
  Accept (`accept.ts`): the accepting device makes the user (if new, once, `people.save`) and the device number, signs the
  certificate and hands the company key and the devices list in a sealed answer that opens with the session key only
  (`grant.ts`, `shared/company/proofs.ts`); the new device links. The meeting server drops a control frame over 16 KB, which an account of about three used companies exceeds: a requester that says `parts` in remote3 collects a long sealed grant in MAC'd pieces (`requests.ts` GRANT_PART, since 0.3.68); an older one gets its main company alone. The answer is measured before the device is stored (`accept.ts` refuseTooLong; at most `GRANT_MAX` = 400,000 sealed characters, what every app opens): one the device cannot take stores no device and no person, and the PC (a notification) and the device show the same reason. A phone is paired by the same flow (QR from `remote.qr`).
  Agents link with `devices.connect {code}` (`devices/connect-tool.ts`: "enter a code"; the person here confirms first);
  `devices.list` also shows `meetingServer` (connected | connecting | off). They take a device out with `devices.remove {n}`
  (`devices/remove-tool.ts`, gate `setup`), which goes the way of the page's Remove (`devices/remove.ts`: the PC inside a
  phone's app goes with the phone, a browser without a key loses its token); the PC that answers asks a linked PC of the
  company to remove it, for a person alone, never for an agent (`company/remove-self.ts`). The page shows the person's
  own devices open and the company's other users with theirs in one closed list (`ui/settings/device-people.ts`).
* **Companies of a person's other devices** (2.1.180, 23.12.2026; `runtime/remote/company-offers.ts`, `profile-pc.ts`,
  `profile-phone.ts`, UI `shell/CompanyTiles.tsx`): a new company comes to no other device by itself. The profile menu shows what
  the person's other PCs hold and this device does not as tiles under its companies, "On your other devices" (from
  `settings/company-offers.ts`), and nowhere else: `companies.offers` asks the linked PCs of the same
  person (`account.offers`; name, icon and which device, no key and no data), a phone asks the PC it is linked to
  (`{t:'companies', offers}`). "Add to this device" (`companies.addHere`, a phone's signed `{t:'add'}`) gets the grant for a new
  key from the PC that has the company, without a code. A device that said its own goodbye comes back the same way, and so
  does one its own person took out, or any of theirs in a company nobody else is in (`remote/standing.ts`; whose word a removal
  was: `company/own-removals.ts`, told to the person's own PCs alone). One that another person or an agent took out sends an
  ordinary request, by the pair link of that company, and waits for an Accept. A phone that deleted its only company keeps the goodbye and shows it with its
  request (`shared/company/about.ts` `back`); there only a device that left by itself needs no Accept. Remove names the
  person's other companies on this PC that have the device too and can take it out of them as well
  (`remote/remove-elsewhere.ts`). A company that cannot tell is named as one that may have it: a PC has its own key in each
  company, and what a device says it is (`devices/marks.ts`) is known only for a phone that linked since this PC started.
* **Join codes** (2.1.87, 21.12.2026; `runtime/remote/invites.ts`, `shared/company/invite.ts`): for a PC with nobody at it
  (a cloud VM, a server), an Accept given ahead. `devices.invite {name?, role?, revoke?}` or Settings › Devices › Join code
  (`InviteRows.tsx`, `remote.invite`/`remote.invites`/`remote.revokeInvite`) makes `AJ1-<Company ID>-<43 chars>`: the
  9 digits, then 16 bytes of `SHA-256(company key)` (the bind, so no other key that grinds the same 9 digits is asked)
  and a 128-bit secret. Only the maker's device answers it and keeps only the id (`ai_…`, a hash of the secret, sent in
  remote1) and a verifier hash, in kv `remote.invites` – never synced, never the secret. The joining device runs the
  same exchange without anyone typing a code; after both signatures are checked it sends `remoteInvite {sealed}`,
  the secret sealed under a key from that session's key and transcript (`sealInvite`), so a copied proof opens in no other
  pairing. A seal that opens and matches takes the request as accepted (`requests.ts` onInvite → `accept.ts`); the grant
  follows as for an Accept. A code lives 30 minutes, works once (the same device key may take it again; any other gets "was
  used already"), at most 5 open per device, `revoke` (one id or all) takes it back; a proof that opens but does not match
  counts `wrongTries` and leaves the code open; the limits of every request (`request-limits.ts`) hold, counted apart.
  Closed codes stay listed 24 h (`devices.list` `invites`). Roles: **worker** (default; a CEO user's device only) – a member
  person named after the code ("Cloud PC"; a second code of that name adds a device to the same person): CEO agents run
  their work there, it gets no secrets and no CEO chats (Roles below); **own** – one more device of the maker's person.
  Security need: like `devices.connect` (gate `setup`; in Secure mode a person's own step – the tool refuses and names the
  Settings row; the RPC is `person-secure`). The joining side: `autark-runtime --join <code>` or `AUTARK_JOIN` (read once,
  then removed from the environment, so no agent shell inherits it; `remote/headless-join.ts`): already in the company –
  nothing to do; otherwise it tries for 3 minutes while the maker's device is not reachable, says why, and never prints
  the code; a refused code ("expired", "used already", "not valid") ends at once with that reason and the runtime stays
  up. A runtime started with a code makes no Manager of its own (`start: 'join'`). See *Cloud PC / headless Linux* (§15).
* **Claude cloud machine** (2.1.107, 22.12.2026; `runtime/cloud/*`, `shared/model/cloud-machine.ts`, `ui/settings/CloudMachineRows.tsx`):
  a Linux VM of a Claude Code cloud session that takes whole jobs. It is **no device**: no number, no key, no `devices` row, so
  sync, calls and tools with a `device` cannot reach it. Its record (kv `cloud.machines`) and jobs (kv `cloud.jobs`, the last 20
  ended ones) stay on the PC that started it. *Channel* (`cloud/claude/channel.ts`, behind the interface `cloud/channel.ts`):
  `claude --cloud` in a window starts it, because Claude Code's folder and upload questions are the person's; `claude -p --cloud
  <session>` with the message on stdin sends; `claude -p --teleport <session>` reads the transcript, calls no model and wakes
  nothing. Its prompt is `/model`, because `/cost` reads every session saved under the plan first (3.6 GB a look, 24.12.2026); the
  copy it saves is deleted after the look, and one that a cut-off look left behind with a later look (`stale.ts` `deleteLeft`)
  or by itself, 2 and 22 minutes after each start and then once a day (`cloud/claude/left.ts`): in every Claude Code home on the PC, for the cloud
  folder of each of its companies, also of a plan or a company that was removed. *Proof*: the session starts from a small repository Autark writes (`job-bundle.ts`, `resources/cloud/runner.mjs`). Its
  hooks do what the `<autark-job>` blocks of a message say, in the prompt's place, so no model reads a script or a file, and
  answer with one signed line (`marker.ts`, HMAC with the machine's key). Every state and result comes from such a line, never
  from what a model wrote. *A job* (`jobs.ts`): files, then the script; a model turn that only runs a waiting command keeps the
  VM awake (idle, it sleeps after five minutes and a running job is lost); at the end the named files come back in pieces,
  each checked by its sha256, below `cloud/<job>/` of the workspace. The job's id makes a second delivery harmless; a job
  that failed is not repeated. Asleep is read off the clock. The machine is looked at only while it starts, while a job is open,
  on Check again, or, out of reach, while a job waits in the line (`look-again.ts`: one machine at a time, after 1, 2, 4 … 30 minutes). While it works the pauses between two looks grow from 15 to 60 s; while a job waits that it could take next
  they stay at 15 s (`line.ts` `lookIn`), and a job that comes in shortens the pause that runs (`naps.ts`). *Several* (6.1.12): queued jobs belong to no machine; the first usable one that is free takes the oldest
  (`line.ts`), and one with `after` goes to the machine of the job it builds on, whose disk has the files. An agent starts a
  further machine with `machine: "new"` in `cloud.run` or `cloud.job` (`further.ts`), on the plan of the machine the person set
  up, unless one is free or enough are starting; there is no fixed number and no question. Starts run one after another, because
  they share one folder, in a window that stays minimised until somebody has to look (`accounts/terminal-login.ts`, `quiet`; Windows only). None starts after
  Stop all, without the person's machine, or while the plan is signed out or used up. A further one goes after 30 minutes without
  a job: Autark forgets its record, the paused session stays in the Claude account. The figures an agent reads are `CLOUD_FACTS`
  (`shared/model/cloud-machine.ts`). *Agents*: `cloud.run` and `cloud.job` (`cloud/tools.ts`), which refuse handles, stored secrets, keys and
  kept folders; the job's agent is woken once at its end, or the part of it that started the job reads it (`splits/commands.ts`), and until then the job counts as its task's coming wake
  (`tasks/ownership.ts`), except one that a finished part left running. Limits: 25 MB in, 5 MB out, no live screen.
* **Roles**: joining as **CEO** (default) means everything is the same as on the CEO's own PCs – they reach every
  method, and agents use tools on each other's PC. Joining as **employee** binds the PC to a person
  (`Device.personId`); that PC may only call `ping`, `device.caps`, `device.addresses` and the version-vector sync (which takes
  from it only its person's own lines and task changes – `sync/access.ts`) on the CEO's PC, while the CEO's agents can use tools on it.
* **The mesh** (`devices/mesh.ts`): one live, encrypted connection per linked PC – pinned Ed25519 keys, an X25519
  handshake into an AES-256 channel (`shared/link/handshake.ts`, `channel.ts`), JSON-RPC over it (`rpc-peer.ts`). Dialing
  (`reach.ts`) opens the addresses the other PC told itself over a link or at the pairing one after another, every 250 ms or
  when one fails (`flow/stagger.ts`; the first socket wins, a socket closed before its first frame is a lost race and
  only a debug line on the other PC, `http/peer.ts`);
  the tunnel is the last fallback. PCs exchange their current addresses over the link (`device.addresses`): their own
  networks', the one their router opened (`http/portmap.ts`), a global IPv6 one, and where the router opened none the one
  a STUN server of `devices.stun` sees, for a port forwarded by hand (`http/outside-address.ts`). A PC dials no address the
  meeting server names. Only the
  smaller device id retries with backoff (1, 2, 5, 15, then every 30 s – B-077, before up to 5 min) – in a link's first
  minute both sides do (B-084, `mesh-retry.ts`); only a refusal (close code 4003 before the handshake answer: unknown
  device, bad key) ends the retries – except a 4003 within 10 s of pairing (the link-up race), which gets one more dial
  after 2 s –, a network error or a slow handshake (4000) does not. **Liveness** (B-077, owner 05.11.: changes pushed at
  once, like a realtime database; on 05.11. a link this PC dialed stayed "online" for minutes after it died, and one
  outage lasted 43 min): both ends ping every 15 s (`http/keepalive.ts`, the dialed sockets through
  `compose/peer-dial.ts`), any frame counts as life, a tick that comes late because the process itself stalled ends
  nobody; a socket is cut only after a minute without any frame (B-080, `SILENT_PINGS` = 4: a stall of up to a minute
  on either PC keeps the link), so a dead link closes on both sides within about 60–75 s (close code 4008,
  `devices/channel.ts` `SILENT_CLOSE`), both sides redial (the smaller id first) and the link-up catch-up sends what is owed. File pieces on the link are 1 MiB
  (the one file engine, `devices/files/engine.ts` `PIECE`), so pings never wait long behind one. "peer dialed", "peer link closed" and a
  refused dial are info lines. The data path itself was already push (rows within 300 ms of the change, below).
  **B-087** (rerun of the B-077 review on 09.11., live log: outages with both PCs up median 11–21 s, before B-077
  119 s): a trigger (start, resume, unlock, network back) only dials PCs without a live link – the 5 s ping that cut
  live links to a stalled PC is gone, the keepalive judges live links; a closed link is retried by both PCs, the larger
  id one backoff step behind (2 s, 4 s … 30 s) – the smaller id's own 1 s dial normally links first and ends it
  (`mesh-retry.ts`; 16.12.2026: before, the larger id retried only within 90 s of a trigger, so a link only it saw close
  or only it could dial stayed down until a restart); a slow dial whose socket opens
  after the other PC already linked does no handshake (`reach.ts` `stale`), so it never replaces that link. In the
  race of two dials the smaller id's link survives one incoming dial; a second one from the other PC replaces it at
  once (on 09.11. 20 dials were turned away for 10 s). A dial leaves out
  this PC's own addresses, and a hello with this PC's own key closes with 4000 (a path back to itself is never a
  refusal). A message too large for one frame (8 MiB) fails on the sending side with "too large for the link between
  PCs" – a too-large answer goes back as that error – instead of closing the link. A call between PCs that names no limit
  of its own ends after 120 s, but waits on while chunks of a longer message come through the tunnel (`tunnel.ts` `movedAt`,
  `rpc-peer.ts`, 24.12.2026): until 60 s after the last chunk, an hour at most. That is per link,
  not per call: a call can wait as long as anything large still arrives on it. Over a slow line a sync page of 1 MB
  takes longer than 120 s, and nothing that is on its way is thrown away and asked for again. A PC that is off stays "offline"
  while it is redialed (no flip to "connecting" every 30 s). "peer connected" is logged only for a link that is kept;
  a peer socket the main HTTP server cuts for silence is marked 4008 like the others. A socket error hands its cause
  with the 1006 (`channel.ts` `closeWhy`: error code and syscall, whether this PC still has the address the socket ran
  on – never the address –, age, bytes waiting), logged in 'peer link closed' (22.11.2026: two PCs' links died ~19 s
  after a send – Windows' TCP give-up while the notebook's Wi-Fi dropped). **Link quality** (`devices/link-quality.ts`,
  memory only): a PC link's round trip and clock offset (NTP-style from the mesh `ping`'s `at`, the sample with the
  smallest round trip) at link-up and each sync round, a page socket's (phone, browser, iPhone tunnel) from the
  keepalive's own ws ping → pong; median of the last 5, stale after 5 min; Settings › Devices shows "45 ms" or "Slow
  connection" (≥ 300 ms round trip), `devices.list` gives the AI `link`, `linkQuality(deviceId)` is there for calls.
  **Pages notice silence** (`ui/lib/rpc.ts`, `shared/api/protocol.ts` `SILENT_MS` 60 s): the PC sends each page socket
  a beat `{}` with every keepalive tick (after its Hello; old pages and the CLI pass over it); 60 s without any frame
  while no call waits for its answer → the page reconnects and reloads everything. A call without an answer for 4 s sends a
  probe, and 3 s without the probe's answer do the same; a fresh socket's PC has those 3 s to name its version. Each time
  the page gives up an open socket that way, or after a silent minute with a call open, these waits
  (`ui/lib/line-waits.ts`) double, up to 16 times (64 s and 48 s), and they are back once everything asked
  was answered (24.12.2026): a page sees nothing of a frame that is still under way, so on a slow line only a longer wait lets a large answer through.
  **A phone's new way** (`ui/lib/rpc-way.ts`, 25.12.2026): the phone app changes between tunnel and direct way under its page, which keeps its line. The PC
  says each new way on it (`link.way`), and the page then asks with `events.subscribe` which of its calls the PC has in work and how many
  events it was sent: a call the PC does not have ends (`unavailable`; a file's bytes only after the 215 s the app keeps the old way), and
  a gap in the events subscribes and loads again on the same line. Views load through `ui/lib/use-load.ts`
  (again after every reconnect). A list several views show is a `liveList` there (Einfach-Runde 2), declared once – the
  devices, schedules, connected calendars, apps, secrets, companies, pane targets, approval requests, live calls – one
  signal every view reads, read with its first holder and after every reconnect, kept current by its events.
* **The meeting server** (`services/remote-relay`; address = `settings.devices.relay`, empty = off; default
  `DEFAULT_RELAY` = `wss://telecoding-relay.onrender.com/autark`, Autark's own, mounted under `/autark` in the
  TeleCoding relay process on Render behind Cloudflare, `AUTARK_IP_HEADER=cf-connecting-ip`; a test profile –
  `WORKFORCE_TEST_DATA` or the demo engine – skips the default, `devices/connect.ts` `meetingAddress`; the copy in the
  TeleCoding repo is `apps/relay/src/autark/` and must follow changes here): a PC registers its key and the port it is dialed at from
  outside (the one its router opened, else its own); the server shares the address it sees only between two PCs that
  pinned each other; they then talk directly. A sealed tunnel through it is the last resort – the server
  cannot read or alter the traffic. **Protocol 2** (P5, `services/remote-relay/src/company.ts`; v1 stays served until the
  version floor): a device registers with its company certificate, the server derives the Company ID and groups presence by
  company, finds devices under the Company ID and under the Personal IDs a device answers for (its user's; on a CEO user's
  device every user's, ≤ 256), and gives removed fingerprints (sent with the hello) no presence; pairing messages stay sealed
  end to end. **Numbers of people** (23.12.2026, `numbers.ts`, `asks.ts`; off without `RELAY_NUMBERS_ACCOUNT`): a device takes a
  9-digit number that follows from its person's root key, proves with a chain of signatures that it belongs to that person,
  and is found under the number on a connection of its own; new devices ask it to be let in, the server only passes the
  messages on. Stored (Firestore, `number-store.ts`): number, hash of the root key. Client side: `devices/rendezvous/{service,relay-client,seal,tunnel}.ts`. It runs on its own port (`src/main.ts`; bundled by the
  build target `meet` to `app/meet.mjs`, unpacked from the asar, so the app's own binary as Node can run it; a
  `Dockerfile`) or mounted on another program's HTTP server (`createRelay({ noServer: true })`, the host hands over the
  WebSocket upgrades); behind a proxy `RELAY_IP_HEADER` names the header with the client's address (e.g.
  `cf-connecting-ip`). A client takes a URL with a path (`wss://host/path`) as it is. Without direct outbound TCP (a cloud
  VM) the client's sockets to the server (`relay-client.ts`, the sleeper's wake socket) go through an HTTP CONNECT proxy
  from the environment (`HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY`, `NO_PROXY` first; `http/env-proxy.ts`, TLS checked inside
  the tunnel with Node's own CAs plus `NODE_EXTRA_CA_CERTS`); a proxy's refusal (`403 …`) shows as the meeting server's
  error in state and log. Direct peer dials and WebRTC do not use it.
* **Remote tools** (`tools/placement.ts`, `devices/tools.ts`): `computer.*`, `browser.*`, `phone.*` and `shell.exec`
  (a terminal on a linked PC) take an optional `device` argument; without it they run on the agent's home device, else
  on this PC. A call for another PC is forwarded over the mesh as `tools.call` and runs there like a call of that PC's
  own agent (a remote `shell.exec` has no 120 s RPC timeout; its own limits bound it); the journal names the PC.
  `devices.list` shows the PCs, their capabilities, `homeDevice`, `employeeOf` and – for this PC and each own online
  PC – `load` {freeMemoryMb, runs} (`devices/load.ts`, carried by pings to `ceo` links only) and each PC's `security`
  mode (§7.6, carried with the load) and `agentsOff` where its switch is off, so an agent can put heavy work on an idle PC or move itself
  there with its record (`agents.update device`, below). Agents can hire an agent with its
  home on another PC (`agents.create device`).
* **The version-vector sync** (rebuild identity-sync §3.5, P6a, 30.11.2026; `runtime/devices/sync/` – `engine.ts`,
  `apply.ts`, `units.ts`, `vector.ts`, `access.ts`, `backfill.ts`, `wakes.ts`, `tombstones.ts`, `receipts.ts`, `kinds/*`;
  migration 122): one mechanism for every unit. A **unit** is `(kind, key) → state` – the users and devices of the
  numbers island (`kinds/numbers.ts`, through the `Numbers` door: `put`, `numbers.changed`), the rows of the shared tables
  (`kinds/rows.ts` over `tables.ts`), the owner's read marks per chat (`reads`, merged by the furthest, never an edit of
  the chat) and the secrets (P6b, `kinds/secrets.ts`: a single secret or a whole group, its values decrypted when read and
  travelling only inside the mesh channel between CEO users' PCs; a change is the metadata or a hash of the stored ciphers,
  never a value; a kind read and written through the keychain, `Kind.async`). `sync_units` holds the newest change per unit – its stamp `u.d.c` (`shared/stamp.ts`), its `at`, removal
  (`gone`, a tombstone) and the hash of its state; the state stays in its own table. A local change (the services' events)
  whose state changed takes `numbers.next()` and an `at` past the old one and goes at once (gathered `FLUSH_MS`) to every
  linked device whose user may have it, through one ordered queue per device. `sync_seen` holds the **version vectors**
  (`seen[u.d] = c`, this device's own and every other device's as known, merged by max). At link-up both send their
  vector (`sync.have`); each sends the units the other's vector does not cover, kind by kind in the fixed order (users,
  devices, the tables, read marks; within a kind in the order they changed), and last its **claim** – its vector as the
  link-up began; the receiver raises its own vector by it (`sync.units`), so a batch cut by a crash or a lost link raises
  nothing and the next link-up resends from the vector (equal versions are skipped). After the claim the link is steady:
  every push carries the claim of the moment it was gathered. A device that holds only part of what the receiver may have
  claims only its own sources (a phone its device's, a member's device its user's – `access.ts claimable`). **Conflict**:
  `compareVersions` – the newer `at`, then the larger stamp; two versions from before the sync (both at 0) go to the device
  that came first (`apply.ts arrivingOrder` – the company's state over a joiner's; a secret that differs stays beside it under a new id). A unit that cannot be applied is answered as failed and no
  claim raises its source past it until it is here (`engine.holes`), so the next link-up brings it again – nothing is
  dropped silently. **The vector is the receipt**: every answer carries the receiver's vector, vectors are passed on
  (`sync.seen`), and a chat line is on device n when n's vector holds its stamp – the chat's second tick
  (`sync.receipts`, `ui/chat/line-receipts.ts`). Its two ticks turn bold as soon as a model call of the agent had it, also
  while the turn runs (`chat/had-line.ts`: at the first answer to the input, or when a request has a line given on the way);
  the agent's read cursor still moves only when the turn ends done. The page keeps the highest tick each line reached (`ui/lib/kept-ticks.ts`,
  a small IndexedDB row per chat), so a page that starts again draws it before any answer. **Tombstones** go once every device
  that is not removed passed them (`tombstones.ts`, looked at when vectors grow). **Access** (`access.ts`) is by user, never
  by link: a CEO user everything; a member their chats (from the join or the whole history), messages, tasks, every agent,
  the company-wide plans, and the users and devices lists – in their own terms (`employee.ts asPerson`: in a row `human`
  is the person of the device that holds it, the CEO `owner` there; decided 02.12.2026 that this stays – rows never carry
  user numbers, P4 keeps every id, and the runtime, the UI and agents' memory read `human` as this device's person; the
  swap is one pure pair, `people/perspective.ts`, at the two places a person meets another person's data, no table); the
  users list carries what each user's record says (`users.facts`, migration 127), so a device without that record – a
  member's for the CEO and the colleagues, a CEO's for a member's own agents – names them anyway; a member's device adds
  users only as members; from a member's device only their own part is taken (`employee.ts takenFrom`, a
  status change runs the task service's path, their line is delivered like one from their phone); a user or device entry
  from a member's device only when it is new or renames that device (§3.2). A chat a member joins sends its units once
  (`backfill.ts`, per device, chat and join). A phone keeps a window (recent lines, open tasks) and forwards only its own
  entries (P8 builds its link). Who accepted the terms (2.1.118, `people/terms.ts`) goes between that person's PCs and the
  CEOs' PCs, and with the grant to a PC that joins as theirs; a phone asks by call (`terms.state`), so nobody is asked
  twice. Wakes for an agent that runs elsewhere go in that device's queue after its link-up
  (`wakes.ts`, as `{ wakes }` on `feed.changed`) – never ahead of the line they are for. A row written without its event (an import, a
  repair) is stamped at the next link-up. The sync runs while the numbers island knows this device and another one.
  **Lists first** (with P4): a link-up between devices of one company begins with both numbers lists (`sync.lists`,
  `lists.ts` → `numbers.take`): of two entries with one number the earlier keeps it, the other moves and its stamps are
  rewritten – the sync renames its own versions, keys and vectors with them (`renumber`) – so two devices that both
  started as number 1 never merge two things under one stamp; this device's counters never fall below what another device's
  vector holds of them (`numbers.atLeast`). **One company** (owner 02.12.2026: equal devices, equal users, one numbers
  list): every link is one company's – a member's PC like a CEO's (`engine.peer`: the device and its user by the list,
  nothing else), lists first on every link, one vector, receipts and tombstones for all; stamps as ids are on everywhere
  (`createNumbers stampIds`). An **employee's PC from before** (P5 left it a company of its own: its person `human`, user 1
  of its own lists, the employer's PC unnumbered) switches once (`switch.ts`): its first lists exchange with a device that
  holds the company's lists is answered with those lists and its numbers in them – when that device may place it (a CEO
  user's, or one of the person's own devices) – and it takes them with `numbers.join` (its person is that user, its own
  agents, people and devices above the company's numbers, every stamp it made re-stamped, the sync's versions and vectors
  renamed with it); it accepts that only from its employer's PC or one of its own devices that switched first, never
  because the answer says so. Each device row's relation follows the lists after every exchange (`company/rows.ts
  settleAll`: a member's PC that came with the lists is that person's on a CEO's PC, a colleague's PC is never linked).
  A batch whose call kills the link shrinks to the one unit that does it (`isolate.ts`): the failed call's units go again
  in calls of their own, half as many each; one that failed alone twice is held out for that device (named once) and
  answered as failed – every claim to it stays below its stamp, so it comes again after a restart or as soon as it changes.
* **Shared work between linked PCs** (`runtime/devices/sync/*`, wired by `startSync` in `runtime/main.ts` before the
  start-up reconcile, §4.1; mesh methods `feed.pull`, `feed.changed` (pull poke, live work, handed-over wakes), `sync.live.follow`, `sync.lists`, `sync.file` (pieces); listeners
  attach only while a PC is linked). **The one rule (Fest 22.11.2026): state, not messages** – identity-sync P6: every
  unit's newest change is in the index and every device's vector says what it holds, so whatever a device lacks goes at its
  next link-up; a unit a device could not apply goes again after a pause (`engine.retry`, `againIn(PACE.send)`, five rounds)
  and then at the next link-up. No 2-minute rhythm, no cursors, no "version changed, start from zero" (they went with
  `stamps.ts`, migration 123). What is no unit (the forgets owed) runs after a device's link-up of the units, before its
  waiting wakes (`service.ts afterLinkUp`, engine `onSteady`); an agent's browser sign-ins and home projects are units
  since 02.12.2026 (below). Each
  kind's merge rule is in its write (`kinds/*`; one that keeps something here answers 'kept' and what is here goes back as
  this device's change, to the sender too). A pull goes on from its saved position (`pull.ts`, kv `sync.pos`); what an older
  app left out behind it is asked for by its key: since the agents switch of a member's PC is taken (up to 0.3.75 a CEO's PC
  left that row out) each PC asks a member's PC for its own devices row once (`position.ts` `ownRow`). What is no table row
  has to be looked through first (`pull.ts look`), so a pull between PCs waits for that look, at the start and after each
  link-up: one at a time, at most one waiting (`looks.ts`), and one that stands at a kind for 60 s says so in the log. A phone
  or browser takes only kinds that are noted at once and is answered without it (25.12.2026). **Live work** (16.11.2026,
  `sync/live.ts` + `live-wire.ts`, `ceo` links only): the run journal does not travel; each PC tells the others its
  running runs – the one source of who is working (§4.2). The receiving PC asks (`sync.live.follow` `{look}`, 24.12.2026)
  and gets the whole list with a number; from then on `feed.changed` `{live}` brings the changed runs and the ids of ended
  ones, each with the next number, and every 5 s while work runs a sign of life that repeats the last number. `look` says
  whether somebody looks at the receiving PC (`chat/looking.ts`: a page that follows, an older client, up to 10 s ago):
  only then the steps travel, otherwise only starts, ends and moves to another chat. It asks again when a number does not
  fit, when somebody begins or stops to look, and whenever a link to that PC begins to carry (`notices.ts linkUp`), so
  nothing depends on hearing that a link died; 15 s after a PC's last message its runs leave. A PC that never asked is an
  older one: it gets `{runs}`, always whole, at once for a start, an end or a move and every 5 s for the steps. Another
  CEO's PC hears only of the chats its person reads (`live.ts shown`), also in all of this; a PC whose person is not known
  hears nothing and is not asked. The receiver keeps it per PC
  (`ChatLive.setRemote`) as running runs with that PC's `deviceId` in the one list its windows and phones hear
  (`agent.activity`), so every place that says who works shows the other own PCs' work; an old context fold's run (none starts any more) carries `fold` and the bar says "Folding its context"; `runs.cancel` forwards
  a run it does not have to its PC (`sync.live.cancel` → `cancelRunHere`). At link-up and each round one mesh `ping`
  measures the link's round trip and clock offset (`devices/link-quality.ts`, below). What a link carries
  (`home.ts`, from `devices.allow` `{personId?, joinedAs?}`; whether a link is a CEO PC's is one check, `home.ts
  isCeoPc`): between **CEO PCs** everything both ways; to an
  **employee's PC** the chats the person is a member of, the messages they may read (`people/access.ts`, from the join or
  the whole history), their tasks, in the person's own terms (`people/perspective.ts`); back from it only the person's
  own lines and changes to their own tasks (`employee.ts`; her own open to-dos reach the company as hers, an "Only me"
  one too – it hides nothing; anything else is dropped quietly, wakes from it are ignored).
  A link coming up runs the units' link-up (every kind in its order – the logins and secrets a woken turn may need among
  them, the data files' scan first; the company key, the rows signed about the device and the signed removals come with
  `company.state`, runtime/company) and then `afterLinkUp`: the forgets, then the wakes
  that waited for that device (`wakes.ts resume(peer)`); one run per device at a time, a link that becomes steady again
  while one runs runs it once more after it, a run whose link is gone stops between steps. A PC back within 5 min of a
  link-up of this process that went to its end, without a goodbye of that PC since, skips the scan of the data files and
  the home projects (`back-soon.ts`, Einfach-Runde 2 point 7: gone briefly is no new PC). Nothing is dropped silently
  (Einfach-Runde 2 point 8): a unit the receiver cannot apply (a message before its chat) is answered as `failed`, no claim
  passes its stamp, and it comes again (`engine.retry`, then the next link-up). A phone (P8) links for the units alone,
  with its window (`shared/window.ts`, the one rule its store keeps too). Rows
  (`tables.ts`, units of the version-vector sync): stored files' metadata (`files` rows without refs and text preview), spaces, people, chats
  with members, agents (of the live state only "paused"), tasks, schedules, accounts (metadata; a CLI plan a PC found
  travels too – the receiver gives it its own home, or the default home of a CLI with one sign-in per PC, and keeps
  one account for the same provider and e-mail (any one, for such a CLI), the `detected` flag stays per PC),
  messages, chat notes and knowledge rows (old versions of memory files, without embedding,
  uses and last use), written through
  the repositories and the services' own events, no echo, passed on to the other CEO PCs. A message gets a fresh local
  seq; a streaming one travels with its live values (§4.2), and one that ends here after other lines came, or a silent
  row that ends, gets a fresh seq again, so no colleague's cursor has passed it. Changes gather for `FLUSH_MS` (300 ms)
  and each row goes once, in its latest state; rows that never travelled (stored files, knowledge rows, CLI plan accounts a
  PC found, a row written without its event) get a stamp at the next link-up. Secrets
  (units since P6b, `kinds/secrets.ts`): the sender decrypts at send time, the values travel only inside the mesh channel to CEO PCs and are
  stored under the same id; only ids, counts and error codes are logged. **Plan logins** (`kinds/logins.ts`, B-075, owner
  04.11.: sign in once, the plan works on all his PCs; units since P6b): one unit per CLI plan – the files that hold its login
  (`accounts/cli-homes.ts` `loginFiles`: Codex `auth.json`, Claude Code `.credentials.json`, Gemini CLI `oauth_creds.json`
  and `google_accounts.json`, in the `.gemini` folder of the account's home), read at send time (the index holds a digest only), travelling only inside the mesh channel to
  every device that shares the plan (`plan-peers.ts planShared`, by users: a person's own devices and the CEO users' PCs every
  plan; a member's device the company's CLI plans with a login home of its own, whose refreshed login goes back; a member's
  own plans never leave their PC) – never to an agent, tool, prompt, the UI or a log. The write keeps the newer login by its
  own time (`files/hooks.ts newerToken`: Codex `last_refresh`, Claude Code's and Gemini CLI's token expiry, Grok Build's `create_time`, else the file's
  mtime; one newer here goes back), never over a file of another account, into the account's home here or a CLI's default
  home or this PC's own account of the same login (provider and e-mail); a refresh token another plan's home here holds is
  no plan's login (neither sent nor taken, B-080), one login is checked and written at a time, a sign-out mark (the home's
  `.autark-login.json`, kv `accounts.signed-out`) takes none until a new sign-in here; a folder watch makes a CLI's refresh
  a change within a second. The workspace of a Claude Code login is told along (`who`), no change of its own. A plan that
  arrives while one of its CLI is being taken out here is asked for again (`accounts/taking-out.ts`). Antigravity, Copilot CLI and Kimi Code logins and Claude Code's on macOS (Keychain) do not travel.
  Between a person's own devices without a common company the same unit runs over the My ID line
  (`remote/own-logins.ts`, Claude Code and Codex only, owner 28.12.): `remote/own-plans.ts` says which plans there are,
  `accounts/adoption.ts` switches them on, `Only me`, in a company being set up and offers them in the person's others. **Plan
  readings** (`kinds/readings.ts`): a plan's limits are the plan's – the newest reading time wins in the write (turned into
  this PC's clock by the link's ping offset), so a PC whose own read fails shows what another read; state and cooling stay
  each PC's own. **Files** (`kinds/files.ts`, CEO users' PCs only): the root `data` – `theme.css`, `prompts/`, `modes/`,
  `agents/**`, `memory/**`, `connectors/mcp.json` and `mail.json`, security topic texts and the workspace's `skills/**` – one
  unit per file (`data:<path>` → sha256 and size, removals as tombstones); the bytes come through the one file engine
  (pieces by `sync.file` get, from the sender first), a change goes within a second through the watcher's tap and the
  owners' events, and every root is scanned again before each link-up; one pass runs and at most one waits, however many are
  asked for, as when Windows loses the names of what changed (`kinds/scans.ts`, 25.12.2026); a file saved here later than an
  arriving change stays and goes back, one saved while its pull ran too. An agent's `SYSTEM.md` travels only here. **Settings**
  (`kinds/settings.ts`, `settings.ts`): one unit per section with its frozen keys, per other key and per free section – all
  but `devices`, `pwa`, `security` (per PC, §7.6), `usage` and the window layout; a winning unit becomes a `settings.update`
  patch, at the first sync the joiner merges (an empty text never clears one it has) and what it kept goes back; a unit of
  a newer version is kept as it came (kv `sync.settings`) and moves into settings.json once known. The **side pane**
  (`kinds/tabs.ts`, a person's own PCs): one unit per space in its shared form with the closed set, merged into
  `side-tabs.json` (this PC's websites stay its own). **Push subscriptions** and their VAPID keys (`kinds/push.ts`,
  `pwa/held.ts`, CEO users' PCs): every PC can push to every phone under the key it subscribed with. Stored files' bytes (`blobs.ts`) come when first
  needed: a reader that misses one – `http/files.ts` `serveFile`, `files/store.ts` (`FileStoreDeps.missing`, wired in
  `compose/services.ts`), `context/attachments.ts` `prepare()` before a turn – awaits `needBlob()`, which pulls it by
  its sha256 from an online CEO PC (`sync.file` op `blob`) and checks the hash. **One file engine** (rebuild identity-sync P7,
  `runtime/devices/files/`): every file that moves between devices – the roots `data`, `blobs`, `home:<agent>`,
  `browser:<agent>`, `logins:<plan>`, `send:<id>` (`roots.ts`: holders and conflict rule each) – is pulled by sha256 in 1 MiB
  pieces from the first holder that has it (`engine.ts`, `tryWays`), scanned by one scanner with one link guard and the
  200,000-file cap (`scan.ts`), and put in place by one writer (`writer.ts`: a temp file renamed, where Windows refuses the
  rename – EPERM, EBUSY, EACCES – copied over the target; mode 0600 for a secret); a failed pull leaves the link-up incomplete. Not carried: the `models` table (each PC's own catalog), a person's read cursors (the owner's travel as the unit 'reads', `kinds/rows.ts`: the last read message per chat and the device it was read on, migration 150), calendar
  and media rows, browser extensions. **Home device**: a NULL `device_id` means this PC; an agent's turns run only on its home PC
  (dispatcher gate, §4.1), its due wakes are handed there (through the CEO PCs when the home is not known directly),
  and an agent's schedule fires on one PC (`placeSchedules`: where it runs – or where it would go on, below); the
  person's posts on every CEO PC, each post with a fixed id (§4.6). The agent's record (`context_items`) travels too since 21.11.2026
  (next bullet); runs, wakes, splits and engine sessions stay per PC. Two rules (Umzug 21.11., `READ.md`; now `wakes.ts` and `engine.ts`):
  a wake goes to a device only after the rows it names (in its sync queue after its link-up; a device that is online but
  not linked links up first) – a wake ahead of its line found nothing new and was settled silently; and a row counts as
  history only in the link-up of a device that held nothing yet, for what this device held when it began, not newer than the pairing. A PC that joins as CEO retires its own untouched first-run Manager and empty chats once the company's
  agents arrive.
* **An agent between the person's PCs** (Umzug 21.11.2026, owner: move agents, go on when a PC is off, bring two
  states together; contract `.local/umzug-20261121/CONTRACT.md`; migration 113: `agents.homes`, `context_items.pc` and
  `changed`, counter table `context_seq`). An agent runs on exactly one PC (`Agent.deviceId`; NULL = this PC, and an
  incoming row naming this PC is stored as NULL). That PC writes its record (§5.5); every other CEO PC mirrors it.
  * **The record as units** (identity-sync P6c; `devices/sync/kinds/record.ts`, `ledger-wire.ts`): every `context_items`
    entry is a unit of the version-vector sync of its own (`<agent>/<thread>/<item id>`), with its own stamp – the row
    (every column but `pc` and `changed`) and, for a kept or condensed row, its originals (the run item, its tool_call
    row, a minimal runs row – a copy keeps the source's final status and never counts as this PC's run,
    `context/recent-actions.ts`); hidden rows go without. A local change is seen by the `changed` counter (two triggers
    from `context_seq`), looked at every second; between CEO users' PCs every record, to a member's device only the record
    of an agent the company moved there (once per move, `backfill.ts backfillRecords`) and nothing back. **Two devices'
    work merges by id**: an arriving entry under an id that holds another entry here moves this one aside (the next free
    id and order of its thread), where it travels as a change; nothing is dropped, the agent's native sessions go after the
    running turn and it hears once that its record holds both. `sync.ledger` keeps only op `fetch` (originals of hidden
    items on demand: `fetchOriginals` after an arrival, a restore from the PC in the row's `pc`, `context/ledger/restore.ts
    restoreFetched`) and op `forget` ("Forget permanently" on every CEO PC, owed in kv to an offline one until its
    link-up). `flushLedger` (a leave) stamps the changes of this moment and pushes them. Gone: the cursors, owed rows,
    `becameWriter`, branches (`ledger-branch.ts`) and the busy/settled announcements (`ledger-settled.ts`,
    `settled-state.ts`; migration 124 drops their kv).  * **Moving** (`agents/move.ts`, one watcher on `agent.upserted` for every cause – the tool, the app's "Works on",
    a synced row): leaving this PC stops the agent's main turn at once like the person's Stop (its own
    `agents.update device` call runs to its end, `movingMyself`), stops its parts, flushes the record and sends its
    waiting wakes on; arriving here marks it `arriving` (the dispatcher starts no turn) and asks the PC it came from
    `agents.handover` – that PC answers when its leave is done, with the repair notes still waiting there; at the answer,
    a dropped link or 60 s the turn goes. Then the stale `engine_sessions` here are dropped (after a running turn ends),
    so the next turn rebuilds its session from the record (§5.5), and one line in the next turn says where it runs now.
    The answer also carries what lives in kv and does not sync: its finished lines (`context/orders.ts settledOut`,
    `takeSettled`) and, beside its split groups (`splits/handover.ts`), the place of a part that stays in a chat
    (`splits/stay-move.ts`). Both name lines by id, because each PC numbers a chat's lines as they come to it; so the new
    PC first pulls what the old one has new (30 s at most) and then writes the part and its place in one transaction,
    with the place's numbers worked out from its own order. A line read there that stands here after an unread one is kept by
    id (`came`) and passed. Both also carry the time before which a chat's old messages went there (`chat/old-lines.ts`): the
    new PC may still have them, and none of them is new or open again. Without an answer or without those lines the hand-over
    stays owed (`askOwed`: that PC is online, its lines have come, a start). An older release sends neither and ignores both.
    A move to an own PC that is offline is refused – tool and app (`moveRefused`). From inside a split part an agent
    does not move itself. Before this PC stops for the person or the system, what runs here moves to its next home at once
    (`handOverAtQuit`, from `devices.bye` – main's goodbye at a quit, and at a session's end also where Windows sends no
    quit; never for an update), waited for at most 5 s; with no other home online the agent stays.
  * **The lease – no takeover** (owner 17./18.12.2026; `home.ts homeElsewhere`, `firesHere`; `home.ts homesOf` – the PCs
    it is at home on: those its row names (`Agent.homes`, `agents.update {homes}`), with none named all of the person's own
    PCs): the agent's lease is its row's device (`deviceId`). Nothing moves by itself: while its PC is off, however long,
    the agent stays on it and its wakes and schedules wait there; only a move by command (`agents.update device`) changes
    it, and the move leaves `homes` as set.
  * **Once-only work – any own PC** (CEO 18.12.2026: no one PC does it; `home.ts turnOf`): the person's to-do rings and
    appointments, a 'team' row nobody placed and the digest are done by whichever of the person's own PCs is on. The claim
    is the mark the work leaves on synced data – `ledger.ringedAt`, the notice (`calendar/noticed.ts`, sync kind
    `calendar_noticed`), the row's owner, the time in `company-picture.md` – and who finds it does nothing. Each piece has
    its own order of the PCs that are on (a hash of piece and PC; agents off: last); one whose mark is still missing after
    `TURN_MS` per PC before it does the piece. A 'team' row is placed at once where it is made or given. PCs that are on
    but cannot reach each other each do the work: a reminder twice rather than never. An employee's seat does none of it.
  * **The same on every home** (units of the version-vector sync since 02.12.2026: `devices/sync/kinds/home.ts`,
    `home-folder.ts`, `home-take.ts`, `browser.ts`, door `homes.ts`; only between the agent's homes – `access.ts` with
    `files/roots.ts homePeers`, CEO PCs, inside the channel; a device that became a home gets them once, `backfill.ts
    backfillHomes`): its browser sign-ins (unit `browser:<agent>` → sha, size and content digest of its state) –
    Playwright storage state (cookies + per-site storage) read through the browser when its session closes and at a leave
    (`homesNow`), kept sealed (`host.encrypt`, `<data>/share/`), pulled into memory by sha (`files/engine.ts pullBytes`,
    `sync.file` op `browser`) and put in on the other home before its next page or at once when open (`files/cookies.ts
    putIn`: what that profile changed since stays, a removal since the last state travels as a removal), never by copying
    the profile (its cookie store is bound to the PC's OS key) – and its home project (agent.json `home`; units
    `home:<agent>:<path>` → sha256, size, mtime, the file's own version vector `vv` and its writer): whole files by sha256
    to the same absolute path (`sync.file` op `home`; a watcher, gathered 500 ms, and a look before each link-up),
    `.git`/`node_modules`/`.venv`/`__pycache__`/links/files over 256 MB skipped; a version that saw the other comes, both
    changed offline → both kept ("name (from <device>).ext"), a removal travels but never beats a change it did not see;
    a folder that goes is "held" (nothing told as removed), one replaced or new starts fresh (what differs stays beside,
    what is missing comes); not mirrored to a PC where the path is not absolute, a network path, its parent is missing or
    the folder is not write-open to the agent (`security.check`) – that device's word (unit `home:<agent>@<n>`) reaches
    the agent once on the device it runs on. Lines of different kinds (arrival, back,
    branch) stand together, a newer one of the same kind replaces the older (`noteMove`, repair notes of the main thread).
  * **Files and folders**: `files.send` (formerly `devices.send_file`; `send-file.ts`, receiver `receive-file.ts`, names and place
    `landing.ts`) sends a file or a whole folder (layout and empty folders kept, links to folders not followed) in 1 MiB
    pieces after a `begin` that announces the total size (free space checked); to `at` (an absolute folder there), else
    the same folder path when it exists there, else `inbox/<PC>/`. Never overwrites (" (2)", exclusive create); a
    folder is built as `.<id>.partdir` and named at the end; a transfer without a piece for 5 minutes, an abort or a
    lost link removes what it wrote. Only characters Windows cannot hold change (leading dots stay; CON/NUL… get `_`);
    a network path or one not absolute on the receiver's OS goes to the inbox untouched; the landing folder must be
    open to the sending agent under the receiver's rules, else the inbox with the reason. A receiver before this version
    takes single files into its inbox only.
  * Proven with two real runtimes over the mesh (`test/e2e/runtime-move.test.mjs`: mirror, move, no takeover while a
    PC is gone, merge after a split).
* **Phones since B-078 (D5)**: a phone pairs through the one flow (the QR code of `remote.qr` or typed digits, through the meeting server; the
  phone shows the code, and it is typed on a device that may accept; `rendezvous/phone-pair.ts` is gone, P5); a phone paired before
  re-enrols at its first link with `{t:'enrol'}` (`rendezvous/phone.ts`) and gets its certificate and rows; access exists exactly while its accepted device row exists (no "Phone access"
  switch). **One frame set** (identity-sync P8, 30.11.2026): a phone's channel – tunnel or direct socket – carries only`n  `shared/link/frames.ts`: calls `{id, method, params}`, answers, errors, cancels, live frames `{event, data}` and a beat`n  `{t:'beat'}` – no HTTP over streams, no stream windows, no `/ws` Hello, no token. On the PC the phones island`n  (`runtime/devices/phones`) gives each phone one RPC connection with the scope its row gives (its user's number and the`n  relation to this device's user – `scope.ts`), answers and live frames go to its newest channel, this PC calls the phone on`n  the same link (`phoneUse.request` from the driver's bus request; the sync's `sync.*` – `devices.call` reaches a linked`n  phone) and beats every 15 s. The page reads big files in 1 MiB pieces (`files.piece`), and their ```app frames (`blocks.sandboxDoc`, served by the`n  phone's own shell). In the Android app the page talks to the app over its port (`{t:'link', f}`, `{t:'link.state'}`)`n  and `relay/PageLink` routes page, app (negative ids: phone use, the to-do button) and device on one channel; a phone app or`n  PC below link protocol 3 is told to update. The phone side of the sync with a window: `ui/pwa/units.ts`. Android: the native app (`apps/android`, phone use via an AccessibilityService). **Direct first** (16.11.2026,
  stage 1): the Android app goes straight to a PC whenever one of its addresses answers – `phoneUse.attach` gives each PC's peer `addresses` (http(s), at most 8), the app dials them one after another – the one that
  last carried a channel first, the next after 250 ms or when one fails (`Route`, 1.5 s in all) – to
  `GET /peer/phone` on the peer listener (WebSocket, `PhoneBridge.acceptDirect` in `rendezvous/phone.ts`: the same pinned
  handshake as the tunnel, only the key of an accepted phone row whose row gives it a scope (02.12.2026: a phone of a
  revoked person too is refused in the handshake, never closed after it – `PhoneLinks.may`) – checked again after the
  handshake, 4003 otherwise –,
  then the same frames, keepalive 30 s) – and else through the meeting server's tunnel. Over that tunnel it asks a device without
  an address (another phone that holds Autark) for a port: `direct.open {nets}` with its own Wi-Fi, cable and hotspot networks →
  `{addresses, forMs}`; it dials only addresses inside those networks and keeps none (`relay/Door.java`). After a move
  to the direct way new calls go there at once, and the app keeps the old tunnel until the calls on it are answered, in both
  directions: 15 s at least, at most 200 s more, which a device waits for a phone's slowest answer, a recording (`relay/Leaving.java`).
  **The same Wi-Fi first** (25.12.2026): the Android app dials a PC it knows without the meeting server's word, while the try for the
  server still runs and also when the server does not list the PC (`relay/Known.java`); the PC proves its pinned key as on every way.
  On the tunnel although a direct way is likely, it tries the direct way again after 5, 10 and 20 s, then after 30 s, 1, 2 and every
  5 minutes (`relay/DirectAgain.java`). After a resume or another network each socket is asked for a sign of life: late after 2 s,
  then what may take its place opens beside it, and ended after 5 s without one (`relay/Probe.java`). Settings ›
  Devices › Connection shows each phone's way and its bytes direct and via the server today (`rendezvous/phone-traffic.ts`,
  `RelayState.phones`; one "phone traffic" log line per day, which alone also has each phone's time direct and via the
  tunnel (`directMs`/`relayMs`), how long its app was in front of that (`frontMs`), its ten largest `kinds` of frames – event
  name, method, phone-control operation, never content (`rendezvous/phone-kinds.ts`) – and the day's `directShare` in
  percent; a phone whose tunnel bytes today pass a quarter of the server's daily budget per device is one `fallback` line
  in STATUS.md). **No WebRTC on phones** (02.12.2026,
  identity-sync §6 answer 4; it ran from 16.11.2026, F25): a phone links by a stored address directly, else
  through the tunnel – phones move only data. WebRTC stays PC ↔ PC (`rendezvous/pc-rtc.ts` with the guards of
  `rendezvous/rtc.ts`, below). The APK carries no libwebrtc any more; an older phone app's
  `{t:'rtc'}` hello goes unanswered and its tunnel serves as before. **iPhone** (17.12.2026: the hosted web app is gone): the native app (`apps/ios`, App Store) joins with the same code flow and links
  the same two ways: straight to a stored address when one answers, else through the meeting server's tunnel. A page left on the
  tunnel tries the direct way again after 30 s, 1, 2 and then every 5 minutes, and at once after a resume or another network
  (`Core/DirectAgain.swift`). A device without an address (another phone that holds Autark) it asks for a port: `direct.open
  {nets}` with its own Wi-Fi, cable and hotspot networks → `{addresses, forMs}`; it dials only addresses inside those networks and
  keeps none (`Core/Door.swift`). `phone.forget` revokes its own row (also for a member's phone on a CEO's PC, as `phone.leave`).
  The PC-served web app below stays as the other way (Tailscale/LAN), without a pairing of its own since P5.
* **Phone and browser access (PWA)** (`runtime/pwa`, `ui/pwa`): the runtime serves the same UI;
  `pwa.bind` (localhost, lan, tailscale) decides where. The PC-served browser pairing is gone (P5: `pwa.link`,
  `pwa.exchange`, the 6-digit code `pwa/pair-code.ts`, `ui/pwa` AccessRequest/JoinRequest, join and access pages); a
  browser or phone pairs through the one flow (§8 "Connecting devices"); only token hashes are stored. A paired
  phone of the owner has full access (Einfach-Runde 2, owner 30.11.2026: "the rules simply apply to everyone" – every
  device token is the same, no capability lists): it calls every method the owner calls, a method registered `secure`
  only on a secure transport (the app's tunnel or direct path, HTTPS, the tailnet) – secrets, plans and sign-ins,
  devices, the PC's paths and screen, backups, and what was the owner's alone before (`files.open`, `system.install`,
  `knowledge.forget`, `pwa.*`, `people.*` administration …); main-only, agent-only and loopback channels refuse a phone in
  their handler (`system.prepareRestart`, `devices.bye`, `secrets.fillLogin`, `security.saveTrustAgreement`,
  `companies.tool`). `session.info` names the methods that would need a secure transport (`insecure`), so the interface
  says "Open the HTTPS address" from the server's own rule (`ui/lib/session.ts blockedNote`). A
  sign-in whose answer returns to the PC's own 127.0.0.1 address (Google Calendar, an app's MCP OAuth, a browser plan
  sign-in) opens in the PC's side pane – `side.open {url}` → `{ok, tab}` (`secure`, host op `sideBrowser`
  'open', `PANE_MISSING` without a pane) – and the phone shows that tab in its pane sheet (`ui/workspace/phone-tabs.ts`
  `openInPcPane`, `showOpenedOnPc`); PC files open there too (`ui/settings/open-file.ts` `openPathHere`). `calendar.sources`
  events reach such a phone, and `calendar` is one of the `SECURE_DEVICE_SETTINGS`. The phone shows its own OS
  light/dark (`lib/theme.ts` `shownTheme`; the theme setting is the PC window's). The phone's address (`pwa/service.ts`
  `phoneUrl`, from `urls.ts`) is `tailscale serve`'s https address first (`tailscale serve status --json`, read again
  when older than 30 s, `SERVE_CACHE_MS`), then LAN and tailnet – never this PC's
  loopback; `pwa.enable` without a bind while only the loopback answers takes `lan`. Web push with VAPID: one push request (`push.ts pushOne`: encrypt, headers, 404/410 = gone) and one signer
  (`vapid.ts vapidHeader`) for the own subscriptions and the held ones (`pwa/held.ts`),
  `webpush-crypto.ts`; the service
  worker is `ui/pwa/sw.ts`, registered by browsers only: inside a phone app (user agent `AutarkAndroid/` or `AutarkIOS/`,
  `ui/pwa/native.ts` `inNativeApp`) the app's own files are the interface and the page registers none (owner 27.11.2026).
  **The interface and its PC** (owner 27.11.2026): the interface names the oldest PC version it works with, `OLDEST_PC`
  in `ui/lib/pc-floor.ts`; a socket's first ask after the Hello is `system.info` (`ui/lib/rpc.ts`), and the connection
  counts as open only for a PC at least that old – an older one gets nothing else, the quiet state says "Update Autark on
  <PC>" (`shell/connection-line.ts`), the phone app hears `refused` and moves to the company's next PC, and it is asked
  again every 10 s. The constant goes up in the change that makes the interface need something newer of a PC; there is
  no path for older versions. The floor holds back only that connection, never the interface: the app's page starts
  from its own files whatever PC answers (Konrad 27.11.2026; `test/unit/ui/rpc-pc-floor.test.ts`).
  **The interface updates file by file** (owner 27.11.2026: an app update fetches only the files that changed, the
  others stay; the rules both phone apps follow – Android `relay/UiUpdate.java` + `PhoneUi.java`, the iPhone app the
  same in Swift). *The list* (`apps/desktop/scripts/ui-list.mjs`): `ui.json` beside a built `app/ui`, compact JSON
  `{"n":<int>,"shell":<int>,"needs":"<version>","files":{"<path>":{"sha256":"<64 lower-case hex>","bytes":<int>}}}`,
  paths posix below the interface, without `ui.json`, `ui.json.sig` and dot-led names. `n` is the build time in whole
  seconds since 1970 (it only grows); `shell` is `SHELL` of `ui/pwa/native-port.ts`, the lowest bridge number of the
  app the interface needs (today 1); `needs` is `OLDEST_PC` (information; the page checks its PC itself).
  `ui.json.sig` is the raw 64-byte Ed25519 signature over the exact bytes of `ui.json`, made with the interface key
  (Konrad 27.11.2026: two keys, the active one and a reserve, so a lost active key is replaced without a new app; the
  private halves in the secrets catalog – `sec_autark-ui-key-active`, `sec_autark-ui-key-reserve`, PKCS8 DER as one line
  of base64 – and the release step signs; the public halves as base64url of their raw 32 bytes in each app, Android
  `UiUpdate.PUBLIC_KEYS`: active `LdtLJGLSC54dj8bVrHxKxe4KCkYKofJMu5FvHjPfbnw`, reserve
  `Haes-56_0BQE7NuBsZqlQVqkRObOjRWv34weAzbuGuc`; a list counts when its signature verifies under either). Each app carries
  its own interface with its unsigned list (Android `assets/ui/` and `assets/ui/ui.json`, `build.ps1`), which is trusted
  as part of the signed app. *The place* (Konrad 27.11.2026: beside the APK in the versioned release): assets of the
  release `vX.Y.Z` of `teydra/OpenAutark` – `ui.json`, `ui.json.sig` and each file under its sha256 as the name; the
  apps read `https://github.com/teydra/OpenAutark/releases/latest/download/` + those names, so every app takes the newest
  interface its `shell` fits and each release carries the whole interface. `node scripts/ui-publish.mjs --tag vX.Y.Z
  --key-env AUTARK_UI_KEY` in `apps/desktop` (`AUTARK_UI_KEY` = the catalog's active key, `GITHUB_TOKEN` with write
  access) builds the interface, writes and signs the list, uploads into that release (a draft or a published one) only
  the sha256 names it lacks, then the signature and the list, then removes the sha256 names the list no longer has – the
  APK and every other asset stay (a phone mid-fetch of an older list fails and takes the new one at its next look).
  *The app's rules*: (1) On return to the app, at most once a minute (and at once when the clock went back), with a
  public key: read `ui.json` (at most 1 MB) and `ui.json.sig`; take the list only when the signature verifies,
  it parses (`index.html` among the files; every path safe – no empty, `.`-led or backslashed segment; sha256 64 lower-case
  hex; each file at most 32 MB, all at most 128 MB), `n` is above the newest list the app has (its own or a ready
  fetched one) and `shell` is at most the app's own number (Android `UiUpdate.SHELL`, 1). With no public key the app
  never looks and runs its own interface. (2) Fetch only files whose sha256 the app has neither in its own interface nor
  among the files it fetched before; each goes to `<sha256>.part`, and only exactly the announced size with the announced
  sha256 becomes `<sha256>` in the app's private files (`files/ui/blobs` on Android). (3) When every file of the list is
  there, write the list (`files/ui/lists/<n>.json`): it is ready. Anything else – no network, a cut fetch, a wrong
  signature, size or hash – changes nothing; files already checked stay for the next look. (4) Which list answers: a page
  starts with its document request (`Sec-Fetch-Dest: document`; without that header, a request for the shell) and gets
  the newest ready list from then on; requests in between get the list their page started with, so a running page never
  mixes two builds. A path is answered from `<sha256>` in the app's files, else from the app's own file with that sha256.
  (5) With a newer ready list whose files differ, the app loads the page anew at the next return to the app – not while
  the page's voice is live (Android `MainActivity`: `voiceLive`; then at a later return). (6) Lists other than the running
  page's and the newest ready one are removed, and so are the fetched files neither names; an app update whose own list
  has a higher `n` makes every fetched list and file go. *The iPhone app* (`apps/ios`, Swift) follows the same rules: `UiFiles.swift` and `UiUpdate.swift` in `Autark/Core`, the entrance `StreamProxy` answers the interface itself and sends only the PC's data paths (`ws`, `rpc`, `events`, `mcp`, `files`, `sandbox`, `turn`, `peer`, `.well-known`) through a channel, with `Connection: close` so each request passes that check; the interface is the bundle's `ui` folder (`Tools/build-ui.sh`: `build.mjs --only ui` plus an unsigned `ui.json`), fetched files live in Application Support/AutarkUi (`lists/`, `blobs/`), the public keys are `UiUpdate.publicKeys` (active and spare), `UiUpdate.shell` is 1 and `UiUpdate.base` the one place of the address; no PC serves the interface, no native offline screen or PC picker covers it. **The App Store build does not fetch its interface** (Konrad 28.11.2026; App Review Guideline 2.5.2 forbids downloaded executable code): the Release configuration sets the compile flag `APP_STORE`, under which `UiUpdate.publicKeys` is empty, `UiUpdate.base` does not exist, `UiUpdate.updatesEnabled` is false and `PhoneUi` never looks – no `ui.json` is requested, and a download an older build left in `AutarkUi` is never read (it is removed); the app shows only its bundle's interface, and an interface change reaches that phone only with an app update. Debug builds (Simulator tests, E2E) and Android keep the update. **Back on screen at once** (B-077, `ui/lib/rpc.ts` `checkAlive`): when the page becomes
  visible, is shown again (`pageshow`), the network returns or a push arrives (`wf.wake` from the service worker), a
  closed socket reconnects at once and an open one is sent a ping (`events.subscribe` of no topic, a few bytes –
  `session.info` lists every method); no answer within 3 s ends it as dead and a
  new one opens – its `onOpen` reloads chats, tasks and the open chat (a socket a sleeping phone kept "open" stopped all
  events until the OS noticed). The desktop window's port is untouched. The Android app calls it when its link is back (B-087). A phone's notification
  switch shows "on" on every PC that pushes to it – also through a subscription held from another PC (B-087,
  `pwa/service.ts`), so turning it on there never replaces the working one. A "clear" push closes the notice; only on
  Apple's push service (iOS wants every push to show something; the PCs send it no clears anyway) does it get none.
  **App-icon badge** (`ui/pwa/badge.ts`, `sw-notify.ts`; Android `AppNotices`, `PhoneRoutes`): the sum of open
  notifications, with bundled chat messages counted individually and each task or other notice counted once.
  The notification tray holds the counts; no separate counter or polling. Web workers serialize pushes and badge
  refreshes, remember counted chat event IDs in the notice to deduplicate delayed deliveries, and refresh after
  delivery, tap, dismiss or clear. The page requests the same queued refresh after closing read chats' notices;
  call notices close when the loaded app is in front. An iOS compatibility notice for a clear contributes zero.
  Android sets each notification's `number`; its connection channel excludes badges, and opening the app clears
  message notifications. The launcher determines whether it displays a number or a dot. Ring notices use their
  own `call:<id>` tag so a call and its end leave the chat's message count intact.
  A phone opens the PC's own address: on the LAN, a fixed IP or forwarded port, or
  `tailscale serve` set up by the AI with the skill `phone-access`. On the phone the UI is mostly chats, plus voice.
* **People of the organisation** (`runtime/people`): the owner is the first person (`human`); employees are people
  with name, role, a manager and their own chats and to-dos. **One way for a person's device** (identity-sync P5, 30.11.2026 – the
  one pairing flow, §8): the device types the company's Company ID or the person's My ID, and Accept says whose it is
  (`remote.decide code, personId | newPerson`); the device is then a device of that person in the company's list – a browser
  that still signs in with a person token from before P5 too (one company 02.12.2026: migration 127 gave each that lived
  in the tokens table only its numbered row; a person's devices are their rows, `people/tokens.ts`). `people.invite`,
  `closeInvite`, `join`, `awaitJoin` (with `people/join.ts`, `remote/todo.ts`) and `ui/team/PersonJoin.tsx` are gone.
  Person devices call the methods registered for people (`person: 'member' | 'ceo'`, `rpc/table.ts`) – one handler for
  every caller that works through who calls (`rpc/actor.ts` `actorOf`: the member it acts as, the chat it reads, ids in
  its view; Einfach-Runde 2, point 22) – and the person variants still left (`people/rpc-*.ts`: tasks, the shared pane,
  speech, `messages.send`; push and `chats.direct` register the owner's same body), and see the chats they are members of and their own
  to-dos (`people/access.ts`, `perspective.ts`). The owner sees everything. A new message in a chat reaches the
  devices of every person who is a member by push (`pwa/person-push.ts`; a line for another CEO also reaches the phones paired at that
  CEO's own PCs). Team › Add › Person is a page
  (`#/team/person/new`, `ui/team/PersonNew.tsx`): name, title, reports to, role (owner only), the Company ID as QR and
  the incoming requests, each accepted as that new person (`remote.decide code, newPerson`). Someone who never joined (`hasJoined`) sits in the Team sidebar's "Invited (n)" fold, not in the org tree
  (`ui/team/org-state.ts` `splitInvited`); `people.remove {id}` (owner) offboards them, deletes their tokens, row
  and audit lines and emits `person.removed {id}` (topic `org`; a people `gone` item to my other PCs) – who joined keeps
  "Remove access". **Co-CEO** (16.11.2026; `Person.role` 'member' | 'ceo' in the scopes JSON, no migration; only the
  owner gives or takes it): a CEO gets `CEO_SCOPES`, sits at the top of the org unless a manager is named, and its
  devices' scope carries the role (a change reconnects them). A phone or browser has its own user's rights on every PC
  of the company (`devices/phones/whose.ts`, by user number): `device` on that user's own PCs, `person` with the role
  'ceo' on another CEO's. The founder's phone has no scope on another CEO's PC, and with several CEOs a phone whose user
  is unknown has none anywhere: it is refused there as not connected (never as removed), keeps the company and goes to
  the next PC. Links, device tokens, open connections and notifications all ask that one place. `devices.list` (this company's
  devices, without the wake key) and `devices.revoke` are `person: 'member'` over a secure transport: every user of the
  company, for its devices only. Methods registered with `person: 'ceo'` (`rpc/table.ts`;
  `personSecure` where a person reaches a method only over a secure transport; the one handlers in `rpc/handlers/org.ts`:
  `agents.templates/instructions/create/update/archive/restore`, `rpc/handlers/people.ts`:
  `people.save/revoke/remove/removeDevice/audit/chats`) act on members only – never the owner's row,
  another CEO's or their own – and keep off the setup of the owner's personal agents (`access.ts` `ownersOwnAgent`). A
  CEO reads every company chat – all but app-owned chats, people's own and the owner's own (alone or with one other;
  bridged `ext:` contacts do not count; one that grew into a group only from the third member's join, `companySince`) –
  with its tasks and files (`chatAccess`, `readsTask`, `readableTasksSql`, `mayReadFile`), and never removes the owner
  from a chat; `mayReadMessage`/`mayReadTask` stay the member rule for the employee-PC sync. Agents read the CEOs in
  `people.list` (`role: 'ceo'`) and their prompt (§5.1).
* **Android control** (`runtime/phone`): `phone.*` tools – pair, connect, disconnect, devices, screenshot, ui_tree, tap,
  swipe, type, key, open, say – on the person's paired Autark app first (`phone/app-driver.ts`, `phoneUse.request`/`reply`
  over the app's link, 20 s a step) and over adb (USB or wireless debugging, on any linked PC that has the phone) only
  when no app phone is attached or the serial names an ADB device (`phone/drivers.ts`; `phone.status` without a serial marks each
  "Autark app" or "ADB"). Each app step carries `by`, the agent's name, which the app's bubble shows; `phone.say {text ≤
  120, ask?, buttons?}` puts a status line in that bubble or asks yes/no (75 s; app 0.3.15, ADB has no bubble; B-092, Android source
  only, not compiled: the ask vibrates once and becomes a notification with ✓/✕ when the screen is off or the app is not
  in front); since 19.11.2026 `buttons` (≤ 8 labels ≤ 40) are the AI's own answers – short ones beside the line, longer
  ones as bubbles under it (`phoneuse/SayChoices.java`), the answer is the tapped label – and a run that used a phone
  sends it op `done` when it ends (`run.upserted`), so the bubble goes at once (else 2 min after the last step); `phone.act` `type`
  answers what the field reads afterwards (masked; a password field is not read back). A line the person types into the
  bubble (3.4.13) is the reverse of `phone.say`: the app sends `phoneUse.line {job, id, text}` for the exact run the bubble
  showed (paired phone only; refused `not_found` when phone use is off or that run no longer holds this phone; `id` is the
  app's durable client id, a resend is the same line); `phone/bubble-input.ts` hands it over at once with `dispatcher.tell` to
  that exact running turn (main lane or split part, read at its next step; `not_found` when no such run works on this PC; a turn
  that ends without reading it posts the line as the person's line into the agent's 1:1) – no chat line otherwise. The answer is
  the run's own `phone.say`, which shows in the same bubble. A PC from before `phoneUse.line` answers "Unknown method.": the app
  then sends the same words with `messages.send` into the step's `chat`. Setup over adb (installing it
  through the shell, pairing, `adb tcpip`) is the skill `phone-adb`; the app phone's facts are the skill `phone-access`.
* **Computer use** (`runtime/computer`): a persistent Windows helper (PowerShell with UI Automation,
  `resources/computer/windows-helper.ps1`) and a Linux AT-SPI helper. Tools: screenshot, windows, ui_tree, act (by
  element ref), click, type, key, scroll, drag – since 19.12.2026 all as actions of one `computer.act` (`steps` for several;
  the old tools hidden under it), with `computer.wait` hidden under `computer.ui_tree`, and `ui_tree` passes its max through. One pointer lease per PC (`lease.ts`), named pointers for each agent
  (`pointers/hub.ts`), human priority while the person uses the PC (`presence.ts`), human-like motion. A simple
  Stop/Resume (`computer.stop`/`resume`, a latch in kv) and the emergency stop cut computer input. Each helper op's
  deadline is one table (`protocol.ts` `DEADLINE_MS`; a call adds only the input it plans); a hang restarts the helper and
  logs the op, its deadline and the requests it dropped with their age – none is sent again.
  **Named pointers** (`shared/model/pointers.ts`, B-081): a person's pointer stays in the agents' lines for 5 minutes
  (`POINTER_PERSON_TTL_MS`, `liveFor`; an agent's 15 s, `POINTER_TTL_MS`) – "is moving over X" under 2 s since the last
  move, else "rests on X (selector), last move 40 s ago" (minutes from 90 s), a click or typing in the past tense;
  viewers (`pointers.list`, `pointers.changed`) get points under 15 s only. Every `computer.*` result names the person's
  pointer with the helper's idle time and the top-level window under it ("rests on window "Figma – Landing", last move
  40 s ago", `screen-pointers.ts`), read once per result only while the helper already runs and has no other request in
  flight (`pointer-input.ts` `counted`; meanwhile the last line stands). **The AI cursor on the screen** (Windows,
  `main/screen-cursor.ts`): `pointer-input.ts` names each planned path on `screen:local` before the helper replays it,
  and main draws the shared AI cursor (§10) gliding with the real pointer in one transparent, click-through, never
  focused, untitled window per display (content protection keeps it out of screenshots), opened with the first agent
  move there, hidden 5 s after the last move and closed 5 minutes later; the OS pointer itself still moves. Not on macOS
  (no driver) or Linux (the helper's app-window guard would count the overlay).
  Desktop broker (Windows, elevated installation/reconciliation by `resources/broker/install.ps1`, protected-store contract in section 1): the service `AutarkDesktopBroker` (LocalSystem, Session 0, `resources/broker/Broker.cs`) starts a worker with its own SYSTEM token in the console session (`Worker.cs`), which serves the same helper protocol on `\\.\pipe\AutarkDesktopBroker` (ACL SYSTEM + installing user, key in `%ProgramData%\AutarkDesktopBroker\broker.key`, typed text sealed) and runs every request on the current input desktop (Winlogon/UAC included); its C# is the helper's own, cut out of `windows-helper.ps1` by `resources/broker/build.ps1`. `drivers.ts` takes it at each helper start when its pipe is listed (`computer/broker.ts`), else PowerShell; the screenshot text says when the secure desktop is shown. Setup (01.12.2026, `main/broker-setup.ts`; PowerShell 5.1 hidden but never detached and without an inherited PSModulePath): a start with a window only runs `-Check`. With the broker missing or outdated and this broker build (SHA-256 of the bundled exe) not yet answered, Autark shows its dialog over the app window (`main/broker-consent.ts`). "Set up now" runs the script with `-PromptApp <Autark.exe> -OwnerWindow <HWND>`: it elevates Autark.exe as `--broker-elevated --user-sid=<SID>` over the window the person just clicked (a request without a foreground owner left the prompt minimized in the taskbar), and that start (`main/broker-elevated.ts`, before any lock, window or company) runs the shipped script with System32's PowerShell and ends with its exit code. A prompt unanswered for 3 minutes ends the requesting script ('unanswered'); once it has its Yes the script prints `AUTARK-ELEVATED` and the limit is off. The answer per broker build lies in `%LOCALAPPDATA%\AutarkDesktopBroker\setup-answer.json`, shared by every company of the Windows user: after Later, No, a timeout or a failure no start asks again for that build, and Settings › General shows "Broker not set up" with "Set up" – or, while an older broker still runs after an update (`-Check` exit 3), "Broker update available" with "Update" (IPC `broker:get`, `broker:set-up`, `broker:state`), which opens the same dialog. installed (an exit 0 only once `-Check` confirms it), later, declined (exit 1223), unanswered or failed reach the runtime as the sticky event `broker.setup`; while the broker does not serve, `computer.screenshot` on Windows names that reason and the way in Settings, never a command an agent could run past the person's answer.

**The meeting server is the meeting point (18.11.2026, owner: "only to meet, everything else directly between the
devices").** Ways between two linked devices, in order: a stored address (LAN, Tailscale, a mapped or forwarded
port); between PCs WebRTC through both NATs, agreed on through the server (`rendezvous/pc-rtc.ts` with the guards of
`rendezvous/rtc.ts`: werift 0.27.0 pinned exactly, STUN only from `devices.stun` – default `stun:stun.cloudflare.com:3478`,
may be empty, werift's own Google default off –, `devices.rtc` switches it off, UDP only, loopback, 0/8, link-local,
multicast, broadcast and ports below 1024 dropped, data only from checked candidate pairs, werift's SCTP throw caught,
no offer without these guards; phones have no WebRTC way since 02.12.2026) – the dialer's first sealed tunnel frame is `{t:'rtc-pc', op:'offer'}`, the
receiver answers, the tunnel closes once the data channel opens and the mesh runs its pinned handshake over it,
`reach.ts`/`mesh.accept(socket, expect)`; a PC that failed goes straight to the tunnel for 30 min); the encrypted
tunnel as the last fallback. The server (`services/remote-relay`) gives tunnels a daily budget per device key, per
source and in total (`RELAY_TUNNEL_BYTES_PER_DAY` 256 MiB, `…_TOTAL` 10 GiB) and has an emergency stop
(`RELAY_TUNNELS=off`). Past the budget of a device or a source nobody is cut off (23.12.2026): its tunnels stay and new ones
open, but what it sends goes through the slow lane (`src/slow-lane.ts`), one small rate that all such devices share
(24,000 bytes a second together, 16,000 for one; small frames before big ones, so a chat goes on beside a file). Past the
total or while stopped a tunnel opens only as a 64 KiB signalling tunnel (one per
minute), so direct paths can still be agreed on. The client marks this as `RelayState.held`; Settings › Devices ›
Connection says how devices connect, links openautark.com/privacy/#meeting-server, and "Your own meeting server"
(`ui/settings/own-server.tsx`) gives the line that runs the shipped `app/meet.mjs` and the container from the public
source. Sound and pictures of a call that find no direct way go through a PC of the company (`runtime/calls/relay`; off on a PC
with `devices.meetingRelay: false`), else through a media relay (TURN) the server's operator names; for that one the
server only hands out a login that ends by itself (its `turn.ts`; `calls.relay`, `shared/model/media-relay.ts`). Guests of a
meeting get theirs from a PC of the company only, once they are let in (`ui/meeting/guest-link.ts`). Two devices, or a guest and
the host, whose direct try over the public relays failed make a second one through the same PC (`runtime/devices/pass.ts`): a
room of its own with one login for each side, given back when the link ends; a phone asks its PC for it with `phone.pass`. That
PC's port is open while the app runs. Host and guest find each
other without the server: the page openautark.com/meet/3/ and the app's own Finder meet over public relays
(`runtime/devices/guest-doors.ts`, `ui/meeting/guest-endpoint.ts`, `shared/link/find`). Logins count per key, source and day (`RELAY_TURN_PER_DAY`, `…_TOTAL`; `RELAY_TURN=off` stops
them). No agent list or event carries an agent's SYSTEM.md (the agent page reads it with `agents.instructions`), and
running work never changes an agent: a step travels with the running runs only (`agent.activity`, `activity.changed`, §4.2) – a per-step
`agent.upserted` once resent ~27 KB per step, ~1 GB a day to one phone.

**Still to build** (the owner's device design, not done): an employee's phone attached to the employee's PC (owner
addendum, "only if simple").
Not live-checked: the whole device area, the sync between two real PCs (live work, request mirror included), the
iPhone's direct way and its question for a port (Android's direct way is in daily use), the employee push and the HTTPS route via `tailscale serve`.

## 9. Voice, media, calls

* **One recording path and one format** (Einfach-Runde 29.11.2026): every microphone of the app – the composer, the
  Tasks line, the feedback cell, calls, the record widget's audio, the PC's floating to-do button – captures through
  `shared/voice/capture.ts` (via `ui/lib/microphone.ts`, 16 kHz through an audio worklet) and every recording is written
  by `shared/voice/wav.ts`: a 16 kHz mono WAV that every hearing way reads (no Ogg any more; MediaRecorder only for
  video). Whether a piece holds any voice is checked once (`shared/voice/voiced.ts`) before it goes up.
* **One dictation path** (`ui/lib/dictation.ts`, desktop and phone alike): the take as WAV → `files.upload` →
  `voice.transcribe` → editable text at the caret. The composer's mic, the feedback cell's hold-to-talk and the Tasks page's input line use it. While this PC's first speech
  model downloads, the mic says "Speech model downloading NN %" and waits. Main has no voice code; it only arms the
  microphone for 15 s per request (`bridge.armMedia`, `main/security.ts`).
* **One hearing job** (Einfach-Runde 29.11.2026, `voice/hear-file.ts`): dictation, a voice message arriving and an agent
  hearing a file all ask `hearFile(fileId, {purpose})`; it checks for voice once, runs the one chain (`tryWays`) in the
  order the person chose (`hearingOrder`: a chosen local model means local only – privacy; otherwise the ChatGPT plan,
  then a listening model, then the speech-to-text endpoint, then another PC of the person, then a downloaded local model; `off` hears nothing), stores
  the text once with the file (`files.text_preview`) and answers from it the next time; a failure that may pass is
  tried again after `againIn(tries, PACE.work)`. There is no correction pass any more (the owner: a listening model
  simply transcribes; local is for cost or privacy, never beside it). It answers words only. The older description below names the ways; their order is the one above.
  Another PC (7.1.15, `voice/linked-hearing.ts`): what this PC cannot hear goes, up to 5 MB, to an online PC of the same
  person (`voice.hear`, own PCs only). It hears with its own ways (`hearAlone`) and asks no further PC; one that says it
  cannot hear is left out for ten minutes. The sound leaves it once heard (`files/store.ts` `borrow`); the entry with the words
  stays, because removing it would travel back. Before, a call on a notebook without a working way sent a bare sound file.
* **Transcription** (`voice/transcribe.ts`), the ways: a dictation goes to the person's ChatGPT plan when
  its login is here (B-092: the login `accounts.list()` names – a Codex plan, enabled, signed in, an 'ok' one first – so a
  used-up week or a cooling account no longer switches hearing to the slow lane) (B-088, `voice/plan-transcribe.ts`: one request to the Codex app's own dictation endpoint, the take
  as stored – WAV or Ogg – and nothing else; the log lines carry its bytes and format), then this PC's local model (sherpa-onnx: FastConformer,
  Canary, Parakeet – `voice/local/*`) → the `routing.functions.stt` endpoint (learned words as prompt) → a free
  listening model (`listen-transcribe.ts`) → a "not set up yet" text. Long recordings are cut at quiet moments
  (`transcribe-endpoint.ts`). On a PC no local model downloads by itself (17.12.2026): the person picks one in Settings › Models or an AI pulls it
  (`voice.pullLocal`). Learned words are the plain list `voice.vocabulary` in `settings.json`. The person
  (Settings › Voice), the main AI (skill `app-settings`) and the subconscious (`voice.words`, §5.4) add to it; the
  transcription endpoint and realtime voice use it; this PC's local models and the listening fallback
  do not. Local speech
  output is Supertonic, voice activity Silero.
* **B-082 – dictation over the Codex plan, notes beside the words, nothing lost.** With a Codex plan the hear thread and the merge
  helper run on gpt-6-luna, low (`engines/codex/helper-thread.ts`); the plan voice meter counts session time, silence
  included. `voice.transcribe { fileId, language?, chatId?, before?, live? }` answers plain text,
  plus who heard it (`by`: plan, local, service, listener or linked) and `planMissed` when the plan was asked first and gave
  nothing – then the take shows one info line ("ChatGPT dictation was not reachable", 16.11.);
  a message body is plain, always. What was heard beside the words lies on the spoken part in `meta.marks.dictated`
  (`shared/voice/marks.ts`: the recording, `notes`; checked by `cleanMarks`, dropped on edit and on condensed/search
  copies); `context/render.ts agentBody` writes it for the agent as `⟦Heard: …⟧` under the text (also mid-turn,
  `agents/dispatch-steer.ts`), MARKS_LEGEND once. A note quotes the words it means and holds no offset, so it goes when
  the person changes those words (`shared/voice/notes.ts`). The composer keeps in `Draft.marks` which part was spoken with
  which recording (`composer/draft-marks.ts`); nothing of it shows. Capture: `ui/lib/take-pieces.ts` cuts a take
  at pauses, each piece heard at once with the earlier text as `before`; `ui/lib/take-store.ts` holds pieces whose
  upload failed (IndexedDB, `held/<key>` chips); a failed take is an audio chip (play, Transcribe again, delete); a
  failed sent recording is heard again with `voice.retranscribe` (`rpc/handlers/voice-retry.ts` → `media/dictation.ts
  retry`); `ui.state.draftFiles` brings a draft's files back. Spoken conversation: `ui/lib/turn-detect.ts`
  `createTurnDetector` (32 ms frames, level + noise floor + spectral flatness; Silero/Smart Turn plug in as
  TurnModels), 300 ms pre-roll WAV per line, `live: true` (no local model, no merge); an unheard line goes as its
  recording and the conversation goes on. The correction and listener prompts (`voice/correct-dictation.ts`,
  `shared/voice/marks.ts`) are English and first person since 16.11.
* **Voice messages and recordings for every receiver** (owner 20.12.2026; one path, three rules). The composer's mic in
  an empty field sends a voice message (`meta.dictation`, the take as attachment, its fast transcript as body) in every
  chat, agents-only chats included (`composer/voice.ts`); press and hold records and letting go sends, a tap leaves it
  recording (`lib/field/MicCell.tsx` HOLD_MS, a slide away keeps it). It plays in its own player with bars and seeking
  (`chat/VoicePlayer.tsx`, levels from `chat/voice-peaks.ts`; one plays at a time); other recordings keep `<audio controls>`.
  An agent sends one too (2.1.122): `media.speak` with `send` (or `to`, another chat or task of its own) posts its speech
  as the agent's own line with the same mark, its words the body, in its own voice (`tools/builtin/voice-message.ts`; the
  line itself through `agents/chat-line.ts postLine`, like chat.send). Membership, length (1,800 characters, about two
  minutes) and lines unseen since its last look are asked before the speech is made; without speech it writes the words.
  Rule 1: every recording is heard plainly first and the text stored with the file (`voice/hear-file.ts`), so any later
  model has words. Rule 2: a turn model that hears (`models/hears.ts hearsInTurn`, the one capability check) gets
  the recordings of the new lines themselves (`context/voice-input.ts`, at most 4 per turn); 2.1.84 (owner 21.12.2026):
  in place of the plain text it reads each such recording's first and last words around `[recording N, m:ss, audio
  attached]` (`context/render.ts heardBody`), typed text between takes as typed, the file line without its transcript.
  The words are the floor: wherever the sound does not reach the model (its file not on this PC and not fetchable, the
  compatible engine's WAV/MP3 up to 10 MB, Codex not hearing at turn time or a failed copy, an ACP link or an agent
  without audio, an HTTP adapter without audio), the audio item's `instead` – the take's full words (`voice-input.ts
  leftOutWords`, redacted like every text, `engines/registry.ts`) – goes in its place (`engines/shared.ts unheardText`).
  Rule 3: a voice message is heard again once in the background (`voice/retake.ts`) in every chat – also where each
  agent hears (2.1.84 review) – and any other recording when its reader cannot hear, by a hearing
  model on a free or plan account – the strongest first (listener `best`; a fast failure goes on to the next account,
  `LISTEN_TRIES`), low effort, with the chat's recent lines, the people's names, the learned words and the task's or named
  chat's title as context, never the plain text as a hint. It answers in two parts, `<words by="Name">…</words>` and
  `<notes>…</notes>` (`shared/voice/heard.ts readAnswer`): only what stands in `words` can become the message, the notes are
  free lines (unsure names, feelings, somebody in the background). An answer not in that form is no transcript: the next
  account is asked, else the plain service's words stay. Until 0.3.78 both stood mixed in one text
  (`⟦?reading|pct|alts|note⟧`) and leaked; stored files, older phones and linked PCs still hold it, `plainOfOld` reads it. A plan kept out only for a missing
  or old quota reading is read first (`accounts.checkNow`, at most 8 s, the delivery waits) and then hears. An answer
  of 8 words or more that says the same as an earlier line of the chat and not what the plain service heard is that
  line (a model that got no sound wrote its context): the plain text stays, nothing is stored (`echoesContext`). A take
  over 10 MB (about 5 min 27 s of a 16 kHz dictation) or in another format than WAV/MP3 is decoded, cut at quiet places into
  pieces of at most 5 minutes and heard one after another, each told how the one before ended (`voice/hear-pieces.ts`,
  `shared/voice/pieces.ts`; 2.1.114); a piece that fails leaves the plain text whole. Over 2 hours
  (30 minutes in a format the app window decodes: `AUDIO_DECODE_LIMITS.wholeMs`) nothing is heard again.
  The person sees the plain service's text at once either way. A fresh voice message whose text stays the plain service's
  gets one info line in `runtime.log` ("voice message text not from the hearing model": id and reason, never words). A
  voice message's body is replaced (plain body, speakers and notes in `meta.marks`) unless it was edited meanwhile, and its
  delivery waits up to 60 s (`chat/delivery.ts`); for an attachment the text with its notes replaces the stored transcript
  (`context/attachments.ts` and `media.transcribe` wait for it). `settings.voice.retake`: `auto` (default; any free or
  plan account, a $20 plan too), `off`; never a pay-per-use key. In a mixed message each take keeps its own
  `⟦Diktat⟧…⟦/Diktat⟧` pair, so the typed text stands between the cuts. The same holds for to-do and answer recordings,
  the float bar's takes and guests' dictation. A recorded call is heard turn by turn, and each turn of four words or more gets
  the hearing model's words (`calls/recording.ts better`); its webm keeps that transcript, which knows who spoke;
  the feedback report and live call audio stay outside.
* **Files a phone keeps** (16.1.20, owner 24.12.2026; phone apps only). What was shown, played, opened or sent on a phone is
  read from it from then on, also without a connection: `lib/files.ts` asks `ui/pwa/kept-files.ts` first and hands it what it
  loaded. The bytes lie in the page's own database (one per company), a file's id is the sha256 of its bytes, so nothing is
  ever out of date. Pictures have 256 MB, everything else 512 MB, each at most a tenth of what the storage grants; a file
  above 32 MB is not kept. Over that, or 90 days unused, a few files go at a time while the page is idle. `file-lines.ts`
  fetches a picture when its line arrives (at most 60 and 24 MiB in the 24 hours from the first one on, a third more on
  the way through the meeting server: half of what a phone may take there from midnight to midnight, so two such shares can
  meet in one of those days) and takes a file away with the last chat line that names it; a removed device drops all. Voice, video and other files load when they are played or opened. What is not on the phone says so in words
  (`pwa/away.ts`) and loads by itself once the connection is back.
* **The hearing model's words everywhere a person speaks** (2.1.114, owner 20./21.12.2026). One path from a take to its best
  text: the plain service's words stand at once, the hearing model's take their place – in a chat's field after Stop
  (`composer/draft-takes.ts`), in the task line (`tasks/line-takes.ts`), in a sent message (`voice/retake.ts`). Only the words of
  that very take change (`marks.dictated` names its recording); one the person edited stays, the cursor and what was typed do too.
  A page asks `voice.best` (`ui/lib/best-words.ts`); on the PC a ChatGPT plan is asked in one direct request with the sound in it
  (`voice/plan-hear.ts` over `engines/lean-codex.ts`; the login is picked as dictation picks it, not by the router), any other
  hearing model by the listener. A recording is heard again once, whoever asks first (`VoiceRetake` jobs).
  Without the PC, or when it answers `missed`, the Android app asks the plan itself (`lib/best-direct.ts` → port `hear` with a
  prompt → `phoneuse/PlanHearing.java best`, `HearingModel.java`): the model and the rules came with `voice.planLogin`
  (`voice/phone-hearing.ts`), the context is what the phone holds. An iPhone has no such way: its app holds no plan login.
  The model is told the system, the device, the microphone and the way it was spoken (`shared/voice/spoken-from.ts`).
  The recordings go along with the line, each named at its place, where only agents read; to another person a dictated text is
  text. A to-do gets them too: `tasks.addLine` takes `marks` that say which words belong to which recording (the Tasks page's line,
  the phone's bubble `TodoPost.java spoken`, the float bar `main/float-spoken.ts`), so its first line is written anew like any other
  and its title follows, unless somebody changed it (`tasks/spoken-title.ts`; an untitled chat's title likewise). Feedback stays
  outside. Android's keyboards keep the word at the caret open: better words wait only while it is being typed (`take-targets.ts`).
* **Recording into a message** (16.11.2026, F23; `ui/chat/composer/RecordBar.tsx`, `record-take.ts`): Plus › Record
  audio opens one bar of fixed cells above the field ([status] [Retake] [primary] [×], 36 px, 40 px on phones) that
  records at once; Stop uploads the take (`uploadMedia`, chunked, ≤ 300 MB) as a chip, a failed upload keeps it with
  Attach and Retake, and an unsent take comes back when the chat opens (IndexedDB `compose:<chatId>`); Send waits while
  this chat's take records or uploads. On a touch device in the PWA or the app, Take photo and Record video are file
  inputs with `capture` (the Android app opens its camera); on the desktop Record video opens a camera bar with a live
  preview, Record and Photo. While it records, the status cell shows the words heard so far and from 8 words the pace
  (`ui/blocks/ui/live-words.ts`: the recorder's own stream – `microphone.ts` option `stream` – feeds a second Dictation
  whose pieces of 1.5–3.5 s go to `voice.transcribe` `live`, about 1–4 s behind). The `record` widget shows the same
  line, and its teleprompter follows the speaker when it carries a script (`prompter.ts` `followScript`, `prompterPace`;
  the heard word coloured through the CSS Custom Highlight API, so nothing moves). A take, audio or video, that starts
  while a call's voice runs in this window hears that call too: it opens its microphone without the echo canceller, on Android
  without any processing (`microphone.ts` `recordingPlain`; an iPhone's page has one microphone, which stays as the call has it).
  Without a call it opens with the processing (`take-microphone.ts` `takePlain`); a preview still open when a call begins or
  ends opens again (`recorder.ts` `followCall`), a running take keeps its stream.
  An audio take that starts in the Android app while a call's voice runs there (`shell-state.ts` `callVoiceHere`) records from
  the app's own microphone, as dictation does (`take-microphone.ts` `openTakeMicrophone`; the live words hear the same blocks
  through `hearTake`); its stream stays open beside it and is the fallback. The app's microphone has one taker at a time: a
  newer one ends the older one's take, which keeps what it has (`phone-audio.ts`).
* **One voice mode** (`shared/voice/conversation.ts` `VoiceSessions`, page side `ui/chat/composer/voice.ts`,
  `pwa-conversation.ts`): utterance → `voice.transcribe` → `messages.send` (marked spoken) → the reply is read aloud →
  listen. Up to three chats at once over one microphone: the chat started or focused last listens; replies are read
  one at a time (another chat's with its title in front); talking over a reply interrupts it. On the phone, hiding the
  page ends voice; the desktop window keeps talking when minimized. Since B-092 nothing said is lost: the capture keeps
  taking while a line is heard or a reply is read, uploads each take at once and hands them over in the order said, and
  the loop holds an utterance that arrives meanwhile and sends it as the next line (`ui/chat/composer/conversation-audio.ts`,
  `conversation.ts drainHeld`).
* **Calls** are this voice mode started from the chat header's Call cell (`ui/chat/call/CallHeader.tsx`) or by taking
  an agent's ring (below). With
  `settings.voice.realtime` 'auto' it first tries **realtime voice** (`runtime/calls/realtime/*`: OpenAI GA or an
  OpenAI-compatible account with a realtime model; one session per chat, keyed by the device, that opens or joins the
  device's call; quiet transcript lines; `hand_over` gives the agent a full turn and the voice tells its written answer;
  ends on idle, maximum length or the device leaving) and falls back to the voice loop. Default 'off' (billed per minute).
  B-066: **Gemini Live** is the second realtime engine (`calls/realtime/gemini-live.ts`, its own WebSocket protocol, key
  in a header; checked against a fake socket only). Since 17.12.2026 a call speaks only through a live voice – the
  ChatGPT plan voice or an API-key realtime engine (`calls/voice/*`); there is no free local voice. A device that cannot
  run the expected live voice says why in the call (`calls.voiceMiss`, never silence). **Live video**
  (`calls/voice/voice-route.ts`): the plan's voice sees no video, the public API does. Only with the person's explicit
  choice (`voice.apiVideo`) the call talks on the plan and opens the API while the voice looks at a shared screen or
  camera; an API that refuses or fails leaves the call on the plan, which says that it cannot see. **The end of a call**
  (`calls/call-end.ts`): the voice names, per agent of the chat, whether the call holds something that
  agent acts on; those agents get one wake with the call's lines as one block (`CALL_WAKE`), the others find it at their
  next turn. **No silent call** (`calls/no-lane.ts`): when no model can run, the call gets one spoken system line. **One
  log line per call turn**: the page measures end of speech → heard → first word → first audio (`ui/chat/call/turn-meter.ts`)
  and sends `calls.turn`; the runtime logs 'call turn' with numbers only.
* **Who spoke** (owner 20.12.2026; `calls/live/speakers.ts`, `shared/voice/speaker.ts`): on gpt-realtime the live voice
  itself names the speaker of each heard turn, no extra model – one out-of-band text response per turn over the last turns'
  audio with their labels (`realtime/openai.ts` `speakerAsk`, `evt_spk_`), stored as `meta.call.speaker`
  (`chats.setCallSpeaker`). An unknown voice is "Speaker N" until the voice's `rename_speaker` (only for the person's own
  sound) renames it on every line of the call. The voice brief has its own section `## Who is in this call`
  (`voice-context.ts` 'people'); a change of people comes as the inform 'participants'. Agents read such a line as
  `⟦@Name⟧ words` (`context/render.ts`, marks.ts `SPEAKER_OPEN`); a one-connection recording names its turns by the labels
  (`calls/recording-said.ts`). GPT-Live has no function tools or out-of-band responses,
  and its sound goes from the window straight to the provider: there the window that holds the call's microphone cuts a copy
  of it into turns (`ui/chat/call/turn-feed.ts`, `calls.micTurn`; a turn over 5 s only with its first 3 and last 2 seconds,
  muted none), a hearing model on the ChatGPT plan says whose each is and which words it holds (`shared/voice/voices.ts`,
  `runtime/voice/plan-hear.ts` `planVoices`; never a paid key), and `shared/voice/turn-lines.ts` lays turns and transcript over
  each other, words before time (`calls/live/turn-speakers.ts`, `mic-turns.ts`). What is unsure carries no label. One voice
  alone changes nothing: no label, a question now and then, and after two of them the window sends nothing for two minutes.
  GPT-Live may keep a talk among people open as one turn for as long as it lasts (measured 22.12.2026: 44 s, ten turns, no
  end), so once two voices are known a line is stored as soon as its voice's turn is over (`meta.call.early`). Such a row makes
  no agent act: the hub hears the text once, at its end, as before; a wait for the person's answer passes over it
  (`waits/probes.ts` `replyProbe`) and the caption shows only what stands in no row yet. A call of one voice becomes one of
  several only when a second question about the same turn finds the other voice too (`turn-speakers.ts` `settle`). Each such row
  keeps when it was said (`meta.call.said`), because it may be written long after: a recording finds a turn's row by that time
  and its words (`voiceAt`), and a turn no row fits keeps its connection's name.
* **A call is one row in its chat** (B-075; `runtime/calls/call-log.ts`, `shared/model/call.ts`; owner 04.11.: a call
  log as a bubble): the PC of the device the person calls from writes one quiet status row per call whose `meta.call`
  is a `CallRecord` {id, participant `device:<key>`, name, pc, startedAt, endedAt?, lines: [{at, from, name, text,
  messageId}], ring?, agents?}. `calls.start {conversationId, callId?}` → `{callId, holder, say?}` opens it or returns
  that device's call open there (with `callId` it takes that call, below);
  `calls.end {callId}` (its own device only; with `dropped`, said for a start the link broke and for a Join that got no
  microphone, only this device leaves and another person's call goes on; a phone whose start another PC of its person took is
  dropped there: a quiet note with `dropped` tells that PC, `phone-legs.ts` `dropElsewhere`), the device's connection closing or the runtime stopping end it – a call
  left open at a stop ends at the next start at its last line (`calls/wiring.ts` `endCallsLeftOpen` →
  `CallLog.endLeftOpen`, §4.1), so the end travels; open
  calls are kept in kv `calls`/`open`. While a call is open every final line after its row is appended – the person's
  lines and every agent's answer, also one synced from the agent's home PC; a quiet line only with the call's id (realtime
  transcripts, the hand-over note with `details.callId`); the newest 120 lines, 1,000
  characters each. A later edit or deletion of a named row updates every call row this PC wrote. `messages.send` stores
  a live line (`speech.live`) of the owner or a device with `meta.call` {id, participant, name} of that device's call
  (`speech.call`, else the one open, else a new one). The voice loop (`shared/voice/conversation.ts`) starts and ends
  its chat's call and names its id on every line; its reply wait goes on while a running run works for the chat
  (`agents.activity`, also another PC's, §4.2), and an agent row that starts streaming later opens it again. UI: the
  row is one bubble (`ui/chat/call/CallTranscript.tsx`) – "Call · HH:MM · m:ss" or "running", an agent's call "Call
  from <agent>" with ringing, missed or declined; open while the call
  runs; the rows its lines name fold into it and show there in full (`message-rows.ts` `callEntries`), every other row –
  a late answer too – stays a row.
* **An agent rings the person** (B-081; tool `call.ring {why, to?, say?, room?, devices?, alert?}`, formerly `chat.call`, `tools/builtin/call-tool.ts`;
  `runtime/calls/ring.ts`): the call row is born ringing – participant `agent:<id>`, `meta.call.ring {by, why, say?,
  until}` – in the run's chat when the person is in it, else `chatId`, else the agent's default 1:1 with them, written
  on the PC the agent's turn runs on; `with` brings up to 5 agents of that chat in from the start, and a call that
  already rings or runs there (running: its PC reachable) is returned instead (`already`). It rings `RING_MS` (45 s),
  whatever the chat's notification level: that PC pushes once, urgent, to every owner phone (own and held
  subscriptions, TTL = the ring time; the notice stays until touched and vibrates), every PC rings its window once
  (`host.notify`), and every window shows a status line "<agent> calls · <why>" with Accept (opens the chat and
  answers) and Decline, plus the person's ring tone (`notifications.ringtone`, `ui/chat/call/ring-tone.ts`) in WebAudio,
  scheduled once for the rest of the ring (`ui/chat/call/call-notices.ts` from `calls.live` – the ringing and running calls, also an event on topic `chats`; a running call only while its PC
  is this one or reachable). A device takes the call with `calls.start {conversationId, callId}` (or
  `calls.realtimeOpen` with `callId`): it answers a ring – the agent's opening line follows – or takes a running call
  over from another device; the row's holder (`callHolder` = `<pc>/<participant>`) writes it from then on, and the old
  holder lets it go without an end (its realtime session and voice loop end with `TAKEN_OVER`). Other devices show
  "Call on <device> · <name>: <last line>" with Take over and Open. `callState` reads ringing, running, missed, declined
  or ended: a ring nobody takes is missed (its writer writes the end at the deadline, one timer per ring) and
  `calls.decline {callId}` works from any device; the PC holding the row then clears the phones' ring notices and, for
  a decline or a missed ring, wakes the agent once with a first-person note. Since B-092 the ring also goes out as a bus
  `notify` of its own kind 'call' (`calls/ring.ts`, `{id, until}`, no toast, once per new ring on every PC; its end sends
  `until: 0`), which the Android app shows as an incoming call notice with Accept and Decline (`CallNotice.java`, Decline
  sends `calls.decline` over the app's own socket, the notice ends when the ring ends anywhere – source only, not compiled).
  The environment's "Calling:" line names
  the option where `call.ring` is offered; `team-coordination` ("Reaching the person") and `design-together` name it
  too. An employee's seat PC neither rings nor lists the owner's calls; ringing an employee is not built yet.
* **Calls rebuilt – Gate, ringing, agent tools** (P3, DESIGN 07.12.2026 §5.6–5.7; `runtime/calls/live/`): a call starts
  with `calls.start {scope}` – `chat` (lead in, the chat's other agents listening), `pick` (the picked agents in, nobody
  listening; beyond this chat it lives in the standing "Calls" chat, `calls-chat.ts`) or `system` (the personal
  manager in as switchboard, every other agent listening, in "Calls"); `start-scope.ts` maps it to the hub's roles. The
  Gate (`gate.ts`, wired in `gate-wiring.ts`) hears each final sentence: a name said (`names.ts`, spelling and sound
  variants) brings that agent in; else, while agents listen, one Luna ask on the helper lane (`gate-prompt.ts`, roster
  cards ≤ 240 characters, `roster-cards.ts`) picks ≤ 2 within 2.5 s or the lead keeps speaking alone. Listening agents
  cost nothing – no wake, no turn, no voice session. RingPolicy (`ring-policy.ts`, pure) decides a ring: knock in the
  person's call, join a running ring (two agents at most, then queued), one ring at a time per agent (no other limit,
  09.12.2026), devices `auto` (phones + a PC in use, `presence.ts`) or named, loudness per device (its setting, the
  night: display only unless urgent phone rings are allowed). `ring-person.ts` acts on it; `ring.ts` rings exactly the
  planned devices – the row's `ring.alert/devices/urgent`, the PC's notice silent for display, pushes per loudness, the
  `notify` event's `call.devices` for the Android app. Agent tools: `call.ring {devices?, alert?}` returns
  what rang where (`ChatCallResult`), `call.invite` brings agents in (or knocks), rings people, `call.leave` steps back.
  `call.show` fills the agent's picture (22.12.2026): its look until then, one screen, window, area, image or video after.
  Who may is who the people see there: an agent that is in, in a meeting also one that listens (`agentSeen`, `live/call-people.ts`).
  `calls/pictures.ts` holds one picture per agent and call as a leg of its own, `picture-<agentId>` (`shared/model/picture-leg.ts`:
  nobody's device, so no row, roster or recording counts it); `call-peer.ts` links it with every device in any kind of call,
  phones too, never with another picture. A hidden window (`main/picture-window.ts`, page `ui/meeting/picture-page.ts`)
  captures (`main/capture-source.ts`, shared with `call.outside`) and sends it as an ordinary participant's video; without a
  source there is no window and no traffic. It ends with the video, the shown window, the agent's place in the call, the call,
  or a person's Stop (signal `stop`). A video's sound goes to everyone in the call, also into an outside meeting the call has
  joined; the picture itself does not go there. A bridge to another service reads it per agent among the call's members
  (`bridge-page.ts`).
  The person's RPCs: `calls.role`, `calls.invite`, `calls.recent`, `calls.clear` (`rpc/handlers/calls-ring.ts`). `calls.clear`
  takes calls out of this person's list on the Meetings page and nowhere else (`calls/cleared.ts`): one moment per chat, the later
  wins, synced between their own PCs (`sync/kinds/calls-cleared.ts`); the call's row in the chat stays as it is.
* **Media** (`runtime/media`): a library row (+FTS over name, description, tags) for every stored file, one probe lane
  (size, duration, pages); `media.search/describe/uses/delete`. Generation of images, speech, music, sound effects
  and video through the function models (`generate.ts`: OpenAI-compatible, Gemini, ElevenLabs, fal.ai, images on the
  ChatGPT plan via Codex, local speech). Seeing and hearing: `media.view`, `look` (keyframes from main's analyzer
  window), `listen` (local hearing report with sound tagging – CED Mini, `sounds.ts`), `transcribe`.
* **Feedback** (`shared/feedback.ts`): one function, `sendFeedback`, used by the form (desktop, phone, browser) and by an
  agent's `feedback.report` (Trust AI mode): plain fields – text, time, optional screenshot, app version, device, company –
  as one new document in the maker's Firestore (`resources/feedback/{receiver.json,firestore.rules}`: anyone may create,
  nobody reads through the rules). Not end-to-end encrypted. The form (`ui/feedback/FeedbackPanel.tsx`,
  state in `ui/feedback/feedback.ts`) shows in the window's fixed area over whatever is open; the megaphone opens it with a picture of the window,
  on Android so do volume up and down pressed together (`VolumePair` → `ui/feedback/volume-keys.ts`; held, they dictate until let go, but not
  during a call). A report stays in the page's
  storage until Firebase has it; while it waits its real error shows and it is tried every minute. **Receiving**
  (`runtime/feedback/receive.ts`): the company whose vault holds the secret `feedback-service-account` reads the mailbox
  every five minutes, turns each report into one team task (screenshot attached, notes end with `report <id>` – the id an
  agent's `feedback.report` answers with) and only then deletes the document; one that cannot become a task stays for the
  next fetch without holding back the others. `feedback.receive: false` in that company's settings stops it while the key stays.
* **The always-on bubble and calls that keep going (19.11.2026, `.local/blase-call-20261119/`):**
  * Windows bubble (`main/float-bar*.ts`, `bubble-wiring.ts`): its × or a drop on its app icon hides it
    (`float-bar.json` `hidden`), back with Ctrl+Alt+N, the app icon or the tray. That file lies in `<appData>/Autark Bubble/`,
    in no company's folder (`float-bar-kept.ts`). Its page is asked every 5 s whether it
    answers; a dead or stuck one is ended and loaded again, one that holds a recording or a drag only after about a minute
    (`float-bar-watch.ts`). One automatic screenshot per draft (only while the draft has none). "Call" starts the
    call in the main page without showing the window (navigate + `callRequest`); the bubble turns into a pill (who,
    Open, End).
  * The page reports live voice (call, conversation, dictation, recording; `ui/boot/voice-live.ts`):
    * Electron: the preload's `voiceLive` makes main lift background throttling (`window.ts`). X during live voice only
      hides the window; the close runs when voice ends (`main/window-voice.ts`). Quit, update quit and Windows session
      end let go first.
    * Android app: native-port `{t:'voice.live', on, kind, starting?}`; `KeepAlive` turns into a microphone foreground service
      with "Call running · End" (`{t:'voice.stop'}` back to the page). A call is held from its tap on; while it is `starting`
      (no voice yet) the phone's sound – audio focus, call mode, route – is not taken. `MainActivity` leaves the WebView unpaused.
      Only a page without the native port (a browser) still ends its conversation on hide.
  * Android bubble (`phoneuse/TodoButton.java`):
    * Hidden by dropping it on a ✕ at the bottom. Back by pulling the round icon left of a tab's title out of the
      app's header (`ui/pwa/bubble-handle.tsx`, `bubble-pull.ts` → `bubble.pull/move/drop`, `NativePort`,
      `phoneuse/BubblePull.java`). One bubble at a time.
    * Dictation (`phoneuse/Dictation.java`, Einfach-Runde 29.11.2026 – the bubble had said "not connected to your PC"
      and the recording was gone): each piece is heard by the person's plan from the phone first (`PlanHearing`, its
      login kept between starts by `KeptLogins` – AES-GCM under an Android Keystore key, no-backup folder – and replaced
      at a link to a PC while it has less than five of its ten days left, `upToDate`; it goes with every Forget, before the
      journal ends, when a pinned PC says `{t:'removed'}` before it closes the link (`phones/link.ts`: the phone has no access
      there any more; with `gone:true` the company let it go, and the app says so: `RemovedMark.java`), and when the PC that gave it turned the phone away three times in a row), else by the PC. A piece neither hears waits in the take's `HeldAudio` (later ones behind it, so the words keep their order);
      what still waits at the take's end becomes one WAV recording of the draft that goes along as sound Autark hears.
      No take is cut short or thrown away for a missing PC.
    * Send is durable (`phoneuse/Outbox.java`, Einfach-Runde 2 point 26): the draft becomes one folder under the app's
      files (`bubble-outbox/<entry>/entry.json` with its company's place – only that company's link takes it –, a fixed
      client id, the text, the files beside it) and the dot shows
      a clock; one send loop uploads each file once (`files.uploadChunk`, the id kept in entry.json) and sends one
      `tasks.addLine` – again after `Again.againIn(tries, Again.SEND)` and whenever the link stands again; a resend
      makes nothing twice (the runtime answers a known client id with the first to-dos). No ping before a send: a call
      without an answer in time drops the socket so it connects anew.
    * The call runs in the bubble with no app (`phoneuse/BubbleCall.java`): SpeechRecognizer →
      `calls.start` in the agent's direct chat → lines as `messages.send` with speech
      meta → agent rows of `chat:<id>` over `UseLink` read by `PhoneSpeech`.
  * Several devices in one call (`CallRecord.joined`, `calls.start {join:true}`, `runtime/calls/call-row.ts`):
    * Every joined microphone feeds the call, and only the device that heard the newest line reads the reply.
    * Only the holder PC writes the row; join and leave travel as quiet chat notes.
    * Only the holder PC's live voice answers; a guest PC relays lines (`meta.call.relay`).
  * Voice: Silero + Smart Turn are fetched on every PC when a call first starts (`ensureTurn` from `Transcriber.warm`). The PC's local voice reads for every device
    without a choice and is fetched once with ≥ 3 GB to spare. A sentence > 1.5 s late goes to the device voice.
    sherpa audio is copied out of external buffers, which Electron refuses (`voice/local/engine.ts`, `addon.ts`). The
    phone voice prefers Google's engine and its best offline voice.

## 10. Browser, the global pane and the areas

**The person's browser** (desktop only): `main/workspace-browser.ts` hosts native website tabs
(`WebContentsView`) in a separate persistent session – sandboxed, no Node, no runtime access; their preload (`preload/site.ts`) only refuses a passkey window nobody clicked for. When a site names no passkey and several accounts fit, the person picks one in a box (`workspace-passkeys.ts`). Tabs live in
spaces in `<data>/side-tabs.json` (`workspace-tabs.ts`: `{version:2, spaces:{global, "chat:<id>", "agent:<id>"}}`;
main reloads it when an AI or an editor writes it; a tab not shown is only an entry until used). **One shown tab per
space** (`workspace-shown.ts`): the global pane, a chat's area and an agent's area each show their own native page at
the same time; `show {id, bounds}` replaces only its own space's tab, `hide {id}` takes only that tab off its slot, a
window resize or reload hides all; the side driver's "the person looks at it" is per space. Tabs on a slot plus the last
tab of the two spaces shown last stay loaded; **preview tabs** (`workspace-marks.ts`, with the background and opener
marks): a page an agent opens goes into its preview tab in that space and its next page replaces it (unless `newTab`);
the person's click or key in it, their own address, a double-click or "Keep tab" keeps it (command `keep`); its title is
italic; the mark is not saved. Every new-tab path (window.open, the page menu, an agent) is one `openTab()`.
A tab hidden for 20 minutes gives its page up (`workspace-discard.ts`); a page an agent uses while nobody looks lives
in `workspace-host.ts`, an invisible unthrottled host window (pages nobody sees draw nothing and take no clicks,
measured 02.11.), at most 5 live pages (LRU); downloads go to `<workspace>/downloads/personal`
(`workspace-downloads.ts`); find in page and the browser keys (`workspace-chrome.ts`); history with search
(`workspace-history.ts`, `<data>/browser-history.json`, no address with a credential or token), recently closed tabs
and zoom per site (`workspace-tab-memory.ts`), favicons (`workspace-favicon.ts`). Site permissions follow one fixed rule, nobody is asked: a page's own site may use camera,
microphone, notifications, fullscreen and clipboard writes; everything else is refused (`workspace-session.ts`). The
page's right-click menu is native (`workspace-page-menu.ts`: Back, Forward, Reload, Open link in new tab, Copy link,
Copy, Paste, Send page to chat, Inspect). IPC contract: `shared/api/workspace-browser.ts`.

**The same pane on every linked PC and on the phone** (B-076, owner 05.11.: "ziemlich das exakt dasselbe … auch auf dem
Remote-PC", "auch am Handy"):

* **Tabs travel** (`runtime/devices/sync/{tabs,tabs-map}.ts`): one sync unit per space (`global`, `chat:<id>`,
  `agent:<id>`), last writer wins, CEO links only, sent at each link-up. The runtime watches `side-tabs.json` through the
  data-folder watcher, writes what it receives with `writeAtomic`, and main follows by itself. The link-up sends the side
  pane first (before rows, secrets, files and logins); a PC that just joined keeps its own pane changes at stamp 0 until the
  other PC's pane has arrived, so the existing pane wins; a close made here survives a newer copy from elsewhere; a path tab
  too long for main's limits stays on its own PC. Each PC alone decides about
  its own websites: on another PC they are `{"id":"remote:<device>:<tab>","panel":"remote","device","tab","url"}` (no title
  in the file – the live state brings it; an address over 1,500 characters travels as its origin)
  panels, which may be reordered or closed there (a close travels back in `closed` and closes the real tab), never opened
  or re-addressed. File, folder and media-by-path tabs of another PC carry `device` (id `file@<device>:<path>`).
  Unchanged content sends nothing. A website of this PC or another (a `remote` panel) leaves main's spaces only by a
  close – the window's `close` command to main (also for `remote:<device>:web-…` ids; on the desktop the tab leaves the
  strip once main answers, on the phone the close goes to its PC in its layout, `tabs.set`) – or by the file itself;
  main remembers the last 100 ids it closed (`PersonalTabs.gone`, `main/workspace-tabs.ts`) and never takes one back
  from a later file or window layout. The window's layout only orders websites and remote panels: it never adds or
  drops one. Quitting the app and a PC going offline close nothing.
* **Files live where they came from** (`devices/sync/paths.ts`, mesh `files.path`, CEO only): `files.readPath`,
  `piecePath`, `writePath`, `listPath` and `uploadPath` take `device` and run on that PC (stamp conflicts unchanged; an
  offline PC answers at once "<pc> is offline."); a media file is stored on its PC and its `files` row comes back, the
  bytes are pulled on first view (`needBlob`). The five methods are open to the owner's paired phones on a secure transport
  (`manage` + `secure`; `side.*` need `todo` + `secure`; `tabs.get`/`tabs.set`/`tabs.position(s)` and the events
  `tabs.changed`/`tabs.position` need only `manage`, so over plain LAN http a phone sees and changes the pane but gets no
  file content and no live picture – the file tab says "Open the HTTPS address to do this."); a save over
  7 MiB to another PC is refused before sending, a larger read answers `large` (one mesh frame is 8 MiB), and
  `piecePath` reads such a file from any place in it, 1 MiB at a time. A path that
  holds nothing answers `near` (B-081, `runtime/files/near-paths.ts`: up to 5 similar existing paths, best first, the
  nearest existing folder last), found on the PC that holds the path – a linked PC's answer travels unchanged – for
  the tabs' not-found page (Tab kinds, below). Op `root` gives a linked CEO PC's `<data>`, workspace and map
  (`system.root {device}`); the new-tab page's Files row has one cell per linked CEO PC (`ui/workspace/linked-pcs.ts`;
  `publicDevice` keeps `Device.joinedAs`) that opens that PC's data folder. The three-dots menu of a file, folder or
  media-by-path tab has "Open on" – This PC and each linked CEO PC, the current one ticked, "Offline" as a hint – and
  opens the same path there in the tab's place (`file-tabs.ts` `openPathOn`). A file of a linked PC offers "Show a copy
  here" on the desktop: the PC that holds it stores it (`files.uploadPath`), then `files.open` with `reveal` shows a
  copy in the runtime's temp (swept after a day); on the phone every file offers "Save to phone" in the app or
  "Download" in a browser (`file-tabs.ts` `saveHere`, `media-save.ts`).
* **The view position** (`devices/sync/positions.ts`, `ui/workspace/view-sync.ts`): the scroll fraction (FolderView),
  plus the top line (FileView) or the video second (MediaView), at most one report per 300 ms per tab, the person's own
  scrolling wins for 1 s, received moves report nothing back; kept in memory (200), never in `side-tabs.json`. RPC
  `tabs.position`/`tabs.positions`, event `tabs.position`.
* **A remote website is live** (`main/side-driver/caster.ts`, `runtime/browser/side-view.ts`,
  `runtime/devices/side-view.ts`, `ui/workspace/RemoteWebTab.tsx`): the PC that owns the tab casts it with a DevTools
  screencast on the tab's own CDP connection (JPEG 60, ≤ 1280 px, ≤ 1 frame per 100 ms, the page kept loaded while
  watched, a cast ends 60 s without renewal); the viewer pulls frames (`side.pull`/`side.pullPart`, parts ≤ 1 MiB, ≤ 10/s
  on a PC, ~3/s on a phone – `SIDE_PC_FRAME_GAP_MS` 100, `SIDE_PHONE_FRAME_GAP_MS` 300; agents' own browsers keep their
  gaps) and sends input (`side.input`: only `Input.dispatchMouseEvent`, `dispatchKeyEvent`, `insertText`,
  mapped onto the newest frame with the page's zoom; counted as the person's own, so agents wait) and navigation
  (`side.nav`). With `device` the RPC goes over the mesh to that PC (CEO links only, not an open method); without it, this
  PC. The page loads, sends and keeps its logins only on its own PC. The tab glows blue (an inset ring, `--remote`) and
  names its PC ("on office-pc") in a fixed cell of the usual address row (Back, Forward, Reload, PC, address, Go,
  pane menu); an offline PC shows one calm line and is tried again every 5 s, and taps while this device is offline are
  dropped, not replayed. The picture takes the keyboard only on a click (`BrowserSurface` `autoFocus={false}`), and the
  pane's tab shortcuts stay the app's. A page's alert/confirm travels in the state (`dialog`) and is answered from the
  viewer (`side.nav {dialog: accept|dismiss}` → `Page.handleJavaScriptDialog`); input meanwhile is refused at once.
  `side.input`, `side.nav` and `tabs.set` are the person's: an agent's session is refused (`personsTabs`), so it cannot
  steer or close their tabs around the browser tool's own checks. A
  tab whose window on its PC is minimized or hidden moves to the off-screen host so it keeps painting
  (`workspace-shown.ts` `painted`); watching is no agent use, and the page leaves the host when the cast ends unless an
  agent used it lately. **Viewer-sized page** (B-081): every `side.pull` names the viewer's picture box (`view`, whole
  CSS px 200–4096, a ResizeObserver on the picture; a changed box pulls at once). While cast, a page on the off-screen
  host has that box as its real size (`PageHost.size`, `workspace-host.ts`; the host window grows to hold its largest
  page) – the box set last by the callers still watching (`viewOf`); when that caller stops watching the one before
  takes over at once, and with none left, or at the cast's end, the page gets the host's own 1280×800 again. A page the
  person shows in their own pane keeps the pane's size (the viewer letterboxes it). A DevTools viewport override was
  tried first and measured on 08.11.2026: its frames kept the view's own landscape box, so it is not used. The one frame
  right after a resize still has the old shape; the caster drops a frame whose JPEG shape differs from its metadata
  (`cast-params.ts` `frameFits`). If the host shows the tab too: a press there (`SideTab.localPress` on a click's up or
  a key, not within 1 s of the watcher's own input) gives the page its own size back `GIVE_BACK_MS` (500 ms) later,
  never between down and up, and the end of the watcher's next press takes the box again. Agents' screenshots stay
  `capturePage`, which then has the box's size. **Input pipelined**: the
  remote view keeps up to 8 inputs on their way (`createInputSender` window, `REMOTE_IN_FLIGHT`; 1 elsewhere); moves and
  wheel turns merge while one is unanswered, presses and keys never, and the order holds because every hop is FIFO. A
  watcher's input passes this PC's Pin picker (`SideTab.holdPicking`). Remote tabs keep the last picture of the 6 shown
  last (`browser-feed` `keep`) until closed, so a switch never shows an empty field.
* **The phone** (`ui/workspace/phone-tabs.ts`): its pane reads its PC's spaces (`tabs.get`/`tabs.set`, event
  `tabs.changed`) instead of keeping its own; the PC's websites are remote tabs there (the first real website view on the
  phone), files show with content, and what the person does goes back to the PC; a sign-in that must run on the PC opens
  in the PC's pane (`side.open`, §8) and the phone's sheet shows that tab. **The phone viewer** (B-081): the
  picture zooms as a view over its box (`ui/workspace/view-zoom.ts` `{s, x, y}`, the img translated and scaled around
  its top-left, 1–4×; clicks still map through its drawn box): the Zoom button sets 2× around the centre or 1, two
  fingers pinch (below 1.02 it settles to fit only when the last finger lifts), one finger pans the zoomed picture to
  every edge and scrolls the page with the rest; the surface owns every gesture (`touch-action: none`). On a touch
  screen a fixed toolbar cell between the PC mark and the address switches touch and touchpad mode, kept per viewer in
  `localStorage` `wf.remote.inputMode`; touchpad mode (`browser-pad.ts`, like AnyDesk) draws a cursor on the picture
  that one finger moves relatively with a mild speed curve – a tap clicks at it, a quick second tap double-clicks,
  tap-then-drag holds the button, two fingers scroll at the cursor or pinch, a two-finger tap is a right click. After a
  watcher's press ends, main asks the page whether its focus takes text (`__wfSide.editing()`); each yes is a new stamp
  (`SidePage.editing`), and the phone focuses its hidden key field – the keyboard opens – when a stamp comes within 2 s
  of its own tap (Type blurs and focuses it again, so it always brings the keyboard back). While that field has focus,
  a box that only got shorter is not sent, so the keyboard does not re-lay out the PC page.

**Three surfaces, one workspace component** (`ui/workspace/WorkspacePane.tsx` on a space; its parts – strip, address
row, menus, panels – read the space from `space.ts`, and every command in `pages.ts` names its space):

* **The global pane** (`shell/Shell.tsx`, space `global`, global tabs only – the person's own across chats). On desktop it
  lies below the header row with its strip as its first line. Where the row leaves the strip room for three titled tabs
  after the caption controls and the frame's two cells (Shell.tsx measures `.pane-row-room` against `strip-slots.ts`
  `ROW_ROOM` = 358 px: a pane of about 587 px and more on Windows, 449 px on macOS, at its width beside the open
  sidebar) the frame has `strip-in-row` and the pane starts at the window's top: its strip is the title row's part above
  it (header height + 1 px, its foot line continues the sheet edge, its empty room drags the window, right padding for
  the caption, workspace and feedback cells), one 40 px toolbar row follows, a page starts at 89 px. A drag of the pane
  or the window may move the strip between the two places; a click never does. In the phone layout it is a pushed full-screen sheet (`phone-pane.ts`, `MobileShell` `PhonePane`, its
  own row with Close), opened by a way in that lands in global or, in the desktop app, the Browser cell of the phone row.
* **A chat's area** (`chat/ChatArea.tsx`, space `chat:<id>`, shared by everyone in the chat – that chat's work, its
  pages, files, folders and media, goes there): two layouts, never a third (30.12.2026).
  *Beside*: where the chat column has 860 px or more, the area stands at its right from the chat header to the window's
  foot, messages and composer keep their readable width at its left (`styles/chat-area.css` `--area-w`). *Over*: in a
  narrower column and on the phone it takes the messages' place above the composer, and Back, the cell or on the phone a
  swipe to the right brings them back. The chat header's "Chat tabs" cell toggles it (pressed state and a dot), open per
  chat (`lib/shell-state.ts` `wf.chatAreas`; `areaCovers` says which layout holds); leaving a chat closes an area that
  lies over its messages, so a chat opens on its messages. The menu's Full view gives it the chat body on a wide window too. Chat details (`ChatPanel`) is details only.
* **An agent's own area** (space `agent:<id>`, kept by the agent): the lower half of the agent page's Browser view
  (`team/AgentBrowser.tsx`, two fixed halves), under the live view of the agent's own browser.

Each surface has the same parts. The **tab strip** (`TabStrip.tsx`): tabs with favicon, title and close cell, width
clamp(48 px, room / count, 200 px), re-measured only once the pointer leaves the tabs and "+" (one hold, so a closed tab
keeps its place); below 72 px a tab shows its icon; "+" right after the last tab (at the room's end when tabs scroll);
the agent's avatar only on its own-browser tab, "Opened by <agent>" in the tooltip; "All tabs" with the count in the
one menu (`TabsMenu.tsx`). Under it the **40 px address row** (`BrowserHeader.tsx`): Back, Forward, Reload, on the
desktop the Pin button (below), the address slot (the address alone at rest – the title lives on the tab; the omnibox with suggestions from open tabs – global's
only where a global pane exists – and history on click, Ctrl+L or a new tab, `Omnibox.tsx`; the find field on Ctrl+F;
the path on a file or folder tab) and
one menu cell (`PaneMenu.tsx`: find, zoom, mute, Mark a region into the composer, DevTools, copy address, system
browser, send page to chat, History, Reopen closed tab, Full view (not on the phone), on a path tab with a linked PC "Open on" – per
surface). Back/Forward/Reload are only faint on
a blank or app tab – nothing shifts. Tab rules are pure in `browser-model.ts`. A native page hides only under what
lies over its slot (`native-surface.ts`: a dialog, popover, menu or toast; for a chat's or an agent's area also the
floating global pane, the phone sheet or the chat's details); a status line never hides a page. The frame's feedback
cell sits at the far right (`shell/WindowBar.tsx`).

**The Pin button** (B-081; desktop, the person's tabs of this PC – the global pane and chat areas): a fixed cell in the
address row (`cursor-click`, "Pin an element (Esc ends)", pressed while on – colour only; faint on a blank or app tab)
switches the tab's element picker: window command `pick` → `workspace-chrome.ts` (`picking` on the page entry is the
button's wish, the latest call wins) → `host.pick` → `SideDriver.pick` → `__wfSide.pick` in the driver's isolated world
(`main/side-driver/pick-script.ts`, embedded by `page-script.ts`; top frame only; armed again in every new main-frame
document). While on, a box labelled "tag.class W×H" follows the deepest element under the pointer (elementFromPoint,
into open shadow roots, then the children whose box holds the point; never the cursors' own overlay host), at most once
per animation frame; the left button's pointer, mouse and click events never reach the page, and a trusted press pins:
selector, tag, role, name, own text, box, click point, the edge within 4 px, non-default key styles, up to 2 parent
boxes and a source hint from `data-*` attributes (`shared/model/page-pick.ts` `PagePick`; `pickText` starts "Pinned on
<host+path> (tab <id>):"). Esc ends it, in the page or the app. An agent's act batch and a watcher's input hold the
picker (`SideTab.holdPicking`): that input reaches the page untouched, outline and button stay. Main sends the pin
with the kept address over the key channel (`pick`); `ui/workspace/pin.ts` routes it to the chat of the tab's chat
area, else a chat that talks on this device, else the open chat – a voice call takes it as a line of the call
(`addToCall` → `VoiceSessions.add`), a realtime call as a typed line, otherwise it is a line of its own in that chat's
draft (no chat: a notice). The side tabs' hover reports carry a short selector (`target.selector`) for the person's
pointer line (§8).

**Tab kinds**: a blank tab (the new-tab page lists the panels it can become, `NewTabPage.tsx`), a website tab (lives in
main), and the app's own panels: **Tasks** (the one Tasks page, §4.7), **Activity**, **Notes** (a chat's shared notes,
`NotesView.tsx`/`notes-sync.ts`), **Media** (one stored file or a file on the PC: image, player, PDF head –
`MediaView.tsx`; a text over 2 MB, also one inside a zip or one whose type nothing names, is read piece by piece where the person
looks, `long-text/LongText.tsx`, chosen in `file-view/long-text.ts`, and a web page over 2 MB is drawn as a page up to what one frame holds, `long-text/LongPage.tsx`; without a file the searchable library, `MediaLibrary.tsx`), **Video** (a chat's video work with its
versions v1…vN, `VideoView.tsx`, `video-versions.ts`), **Screen** (this PC's live picture while agents use it,
`ScreenView.tsx`), an agent's own browser, **a file or folder** by its path (`FileView.tsx`, `FolderView.tsx` over
`files.readPath/piecePath/writePath/listPath`; a text over 2 MB opens for reading only, `long-text/LongFile.tsx`: just the
part in view is read, whatever its size (a web page: `LongPage.tsx`), and a log that grew meanwhile offers Reload; Skills & memory and every settings page open their files here; B-081: a path that
holds nothing shows the not-found page – `PathMissing.tsx`: "<name> was not found[ on <PC>].", the similar paths as
rows that open as what they are in the tab's place, on a file tab "Create <name>" (Ctrl+S makes the file), in a
media-by-path tab without Create – while app-own files meant to be made, Settings and an agent's SYSTEM.md, open
straight into the editor (`openFileTab` `create`); a picture, video, audio file or PDF met as a file has "Show", the
Media tab, also for a linked PC's file) and **custom views**
from `<data>/pages/<name>.html|js` (`PageView.tsx`, `wf-sandbox://page/<name>`, the mini-tools' bridge; a page calls over its own
connection beside the window's, `rpc/page-client.ts`, with the calls and events of `security/page-calls.ts`; `rpc.methods` marks
those calls with `page`). Ways in: the chat header's "Chat tabs" cell (the chat's area), the frame's Browser cell
at the far right (the global pane), a link (`openWebsite`), Chat details › Notes, an image, file or path in a message
(§11), a video (`chat/side-pane.ts`). A way in that names no space lands by one rule (`attention.ts` `setOpener`): on desktop
in global; in the phone layout in the open chat's area, else the global sheet; a panel asked from a tab in the space
that shows that tab. A tab an agent opens in a closed surface lights that surface's cell dot (no dot for an agent's
area). On the phone, files open with the system app.

**Agents' browsers – one tool surface, two transports** (`runtime/browser`):

* **Own browser**: Playwright with one persistent Chrome/Edge profile per agent (`<data>/browser-profiles/<agentId>`,
  its logins stay); runs off-screen, on the headless CLI host and on linked PCs (`service.ts`, `sessions.ts`). A move sample that is already late when its turn
  comes is left out (`browser/motion.ts` `playMovePath`); the exact destination is still sent.
* **The person's browser**: side tabs driven through the host op `sideBrowser` → `main/side-driver/*` over the
  DevTools protocol (accessibility snapshot, human-like steps with the shared motion model, console and network logs,
  wait without polling). An agent-opened tab carries its opener {agentId, agentName, chatId}.
  A drag gives way when the driver detects the person's input, including while the button is held.
* **The AI cursor** (B-081, `shared/model/agent-cursor.ts`): one look for an agent's pointer on every surface –
  `AGENT_CURSOR`, a rounded arrowhead with no stem in the agent's colour (`cursorColor(id)`), a white outline, a soft
  glow and a name pill beside it that never turns; `tilted(path)` adds a lean of up to 18° from the horizontal speed,
  back to 0 on arrival (the path itself stays the motion model's). Drawers: the side tabs' in-page drawer
  `main/side-driver/cursor-script.ts` (embedded by `page-script.ts`, DOM APIs only; the screen overlay's too, §8) and
  `ui/workspace/PointerLayer.tsx` over the picture of an agent's own browser; people keep a thin plain arrow. Every
  browser act and batch moves like a hand by default (`DEFAULT_MOTION` = `human`, up to 1.4 s,
  `min(1400, 180 + 140·log2(D/W+1))`; 21.11.2026, owner); the agent passes `glide` (≤ 300 ms,
  `min(300, 60 + 50·log2(D/W+1))`) or `instant` (a jump) when a step should be quick – in either browser, the person's
  side browser included (`driver.ts`). Computer use takes the same default. The own-browser picture turns an agent's single-point move into a glide from where it draws
  the cursor now (UI only, `pointer-overlay.ts` `drawnPath`).
* **Where a call goes** (`browser/place.ts`): `where: own|chat|global` decides (own browser, the chat's area, the
  person's pane); else the tab id (`web-…` in any space, `t1` the agent's own); else where the agent worked last in this
  chat (own at first; kept per agent and chat, `placeKey`: a `global` in one chat leaves the agent's other chats where
  they were). `browser.open` and `browser.show` reuse the agent's preview tab unless `newTab`.
* **The pane between people** (21.11.2026, `shared/model/pane.ts`, `runtime/pane/`): a tab runs on one PC – its
  origin – and shows in the panes of the people it is given to; a person sees their pane on all their PCs and phones (a
  person with no PC keeps it on the company's PCs as space `person:<id>`). `targets.ts` names each person's PCs (own PCs
  = this one + 'ceo' links, a colleague = 'employee' links or – on an employee's PC – the PCs the company's devices list gives that user (`devices/company-facts.ts` only reads what an employee's PC stored before), the CEO
  there = 'employer' links) and the default PC (the one I am on if it is theirs, else their only one, else one online).
  `put.ts`: **putOn** (Open on: a website loads anew on the target PC; other tabs carry their origin – a path tab names
  its PC), **receive** on the target (mesh `pane.put`, every link kind; a copy naming that PC is its own tab again),
  **shareOn** on the origin with the whole set of people (records `{people, places}` in kv `pane.shares`, puts the tab in
  new people's panes, takes it out of left-out ones via `pane.remove`). `shares.ts reach` is the one check for a call
  from another PC: a 'ceo' link reaches everything, an employee's PC its person's shares, the company's PC the CEO's
  ('owner') or – relaying – a colleague's (`for`); `side.*`, `browser.*` and `files.path` (path inside a shared path)
  use it. `relay.ts callPc`: linked PCs directly, a colleague's PC through the company's PC (`pane.relay`, employee to
  employee only, the pane's methods only, `for` set by the company). RPC `pane.targets` / `pane.open` / `pane.share`
  (`rpc/handlers/pane.ts`); the tab menu's **Open on ›** (every kind, PCs grouped by person) and **Share with ›** (kinds
  with `shareKey`: websites, an agent's browser, file/folder/media by path) in `ui/workspace/PaneMenu.tsx` /
  `share-tab.ts` / `pane-targets.ts`. `browser.show` (`browser/show-tool.ts`) gives a page or the agent's **own
  browser** (panel `{id: 'agent:<id>', panel: 'agent'}`, the live view with Take over) to a person's pane – default the
  agent's manager when that is a person, else the CEO – on a PC (`person`, `pc`), shares it (`share`, `'all'`), puts it in
  a chat's area (`where: 'chat'`, `chatId`) or a page in its own area (`where: 'agent'`); `back` takes its browser out of
  every pane it put it in. A view of an agent on another PC pulls through this PC (`rpc/handlers/browser.ts`
  `browserHandlers` → `devices/browser-view.ts`, caller as `via`, frames ≤ 1 MiB parts, never the real window); the UI
  pulls per browser (`browser-feed.ts`). Panels go into an agent's
  area by the agent writing its `agent:<id>` space in `side-tabs.json`. The full where-hint stands once per turn in the
  environment's "Browser, where:" line and in `browser.show` (the chat's area: this chat's work goes there and everyone
  in it finds it; global: the person's own pane across chats; a login the person makes in one of these tabs holds in
  both; own: the agent's browser with its own logins, and its area);
  no text claims these tabs hold the logins of the person's other browsers – those browsers keep their logins and
  autofill on this screen, and the agent reaches them with `computer.*` from any mode (B-092: no environment line sends
  screen or web work to another mode or agent any more, `context/environment.ts`).
  Secrets fill by id in both; `browser.save_secret`/`save_totp` store what the agent meets (`secret-tools.ts`); 2FA
  setup keys and password values are masked in page text. A human check (captcha) is reported as a fact under every
  page result (`human-check.ts`): in the agent's own browser with the way on through the person's own Chrome
  (`HUMAN_CHECK_NOTE`); in the person's browser – a chat's area, the global pane – with the side note
  (`HUMAN_CHECK_SIDE_NOTE`): the tab is live on each of their PCs and their phone, the agent names the check to the
  person in one chat line and goes on, and the person clicks it in that mirrored tab from any device.
* **Live view and takeover** (this PC only): Team › agent page and browser to-dos show a CDP screencast of an agent's
  own browser (`view.ts`); the person can steer, type and take over (`takeover.ts`: one flag; while on, every agent
  step answers that the person has taken over; handing back wakes the agent in its chat and task; passwords the person
  typed go to the vault). Phones pull frames (`view-pull.ts`).

## 11. UI shell rules

* **One fixed frame** (`ui/shell/Shell.tsx`): rail | side (sidebar: header row + scrolling body, resizable) | main, and
  the global pane at the right – below the main zone's header row, from the window's top with its tab strip in the
  title row only where the row has room for three titled tabs (`strip-in-row`); opening it moves no cell (§10). `shell/views.ts` is the one
  route table (side zone, main zone, phone stack); views hand over content and header data, never chrome. The phone
  layout (`MobileShell.tsx`) is the same frame as a stack with bottom tabs; the global pane is a pushed sheet there.
* **Header rows** (`lib/header.tsx`, `lib/header-model.ts`, `styles/header.css`): every zone's top row is
  `--header-h` (48 px), a grid of fixed tracks [lead 36 | title | cells 32 px each | caption room]. A cell is a fixed
  32×32 box; a missing cell is an inert placeholder of the same size. The chat's row is segmented (`has-segments`):
  a fixed-width title track, the Call and "Chat tabs" cells right after it, then the open details panel's name and X
  above that panel (no second header inside it). With `strip-in-row` the title track is capped (other main rows: the
  caption track takes the pane's place) so the global pane's strip has its room in the row.
* **Window buttons in the header row**: all headers form ONE 48 px row; there is no strip above it, also in compact
  windows (the global pane's tab strip is part of that row). On Windows/Linux the native window-controls overlay fills that row in its colour (`main/title-bar.ts`,
  overlay height 47 px so the sheet's edge line stays visible); macOS traffic lights are centred in the same row. CSS
  reserves both edges from `env(titlebar-area-*)` (`--caption-left`, `--caption-reserve`; defaults only when the
  geometry is unknown: macOS left 80 px, otherwise right 150 px). The rail toggle and the first zone's title yield
  sideways to left controls; the main zone (`.rightmost`) reserves the right ones as `--caption-space` (controls plus
  the frame's feedback and Browser cells, `shell/WindowBar.tsx`). Compact desktop windows keep one row at phone widths.
  While a modal dialog is open the native caption buttons dim with the backdrop (16.11.: `ui/lib/backdrop-dim.ts` watches
  every `dialog[open]` → IPC `window:title-bar-dim` → `MainWindow.setTitleBarDim`, `title-bar.ts` `dimmedColors`; not
  for the feedback overlay; macOS has no overlay to dim).
  Real Mac/Linux caption buttons are not yet checked on the devices.
* **Nothing shifts on a click** (the owner's standing rule): toggles change only colour or icon inside a reserved cell;
  count badges are absolute; a busy button keeps its box (spinner over a transparent label); CSS state selectors never
  change font-weight, padding, margin, width or min-height (`test/unit/styles/stable-states.test.ts` fails on any);
  rows waiting for data render a fixed skeleton; scroll areas use `scrollbar-gutter: stable`; focus uses
  `preventScroll`. Status never takes a band: `shell/StatusLine.tsx` lays up to three small lines over the top of
  the main zone (connection, work stop, voice, realtime, toasts – lasting ones for to-dos and blockers, §4.2); in a chat
  they lie over the top of the messages (CSS anchor on `.message-scroller`), so under an open
  chat area and never on its tabs or page; elsewhere, or without anchor support, at the zone's top. A line never hides
  a native page. A fill never overwrites a draft.
* **Right-click menus everywhere** (`lib/context-menu.tsx`): a row spreads `useContextMenu(() => sections)` on its root;
  a right click (or a long press on touch) opens the shared menu at the pointer; `openContextMenu(x, y, sections)` for a
  button; `<ContextMenuHost/>` is mounted once in `App.tsx`. Menus are text only. One builder per object:
  `chat/chat-actions.ts` (chat rows and title), message menu (Reply, Copy – the mouse selection in that message, else
  the whole body –, "Select text" on touch, a sheet with the phone's own handles, `chat/SelectText.tsx`, "Save as
  secret" for a selection, Edit, Delete; the rules in `chat/message-tools.ts`; final text messages also carry Copy and
  Reply icons in their reserved meta row, and a right swipe on a message replies on the phone), `team/menus.ts` (agent,
  person), `tasks/task-menu.ts`, `tasks/todo-menu.ts`, `splits/split-menu.ts`, calendar rows, schedules, account and
  device rows, browser tabs. Page titles of agents, people, splits and tasks open the same menu as a dropdown
  (`team/TitleMenu.tsx`); on the phone a ⋯ button and long press.
* **Fewer icons**: icons only where they carry meaning (rail, header cells); menus, settings rows and groups have none.
* **Settings pages** (`ui/settings/Settings.tsx` with `SettingsNav.tsx`, `sections.ts`; `#/settings/<page>`), each a view
  on a file the AI edits through a skill, with a cell that opens that file in the file tab. `settings.json` lies on the PC, so a phone or browser lists a PC's values
  under "Your PC" (pages **PC settings** and **Security**) and only what it keeps itself under "This phone" / "This browser";
  in the PC's own window they are "This PC"; before them stand "This user", "This company" and "Devices" (the list of all) (`place.ts`, `sections.ts` `pagesAt`; the keys' scope: `settings-scope.ts`;
  `settings-pages-scope.test.ts` fails when a page offers a key of the wrong scope). Pages: **Preferences** (what follows the person), **General** (what one screen keeps), **Models**
  (`ModelSetup.tsx`, shared with the first run: plans found on this PC, connected accounts and one connection form;
  `ModelUses.tsx`: one row per use with a provider select and a separate model cell, "Other…" takes a free name, and
  only "Model choice" below them; both write the `providers` and `routing` sections of `settings.json`,
  `runtime/accounts/provider-file.ts` reconciles them into accounts; protocols `openai-chat`, `openai-responses`,
  `anthropic`, `decision`; a cell names the model that runs, never "Auto" (§6); account rows have Move up/down and no plan
  roles), **Voice**, **Calendar**, **Secrets** (the inline band, §7.4), **Security** (16.11.2026, `SecurityPage.tsx`,
  `#/settings/security`, also for the old names `permissions` and `access`; 19.11.2026: Mode Trust AI | Secure behind
  Edit → "Yes, change it", the Manager hears of a change (`onboarding/security-mode.ts`); Trust: the agreement texts and
  three Yes/Ask switches; Secure: one row per switch with its folder or app list and a note; Public library, Changes,
  and last Waiting requests – §7.6),
  **Apps**, **Skills & memory** (skills with their route, the memory tree, click opens the file tab), **Devices** (§8),
  **Feedback**, **About** (version and update, back up and restore, data folder). General ends with the Companies group
  (§3) and holds Appearance only in the PC window. Everything else is a file the AI edits. **Search** (16.11.): every
  settings screen has the magnifier; the open page's matching words are marked through the CSS Custom Highlight API
  (`ui/settings/search-marks.ts`, colour only, so nothing moves; Enter goes to the next hit), and the nav and Ctrl+K find
  pages by what they hold – names of secrets, apps, skills, models and devices, never a value
  (`ui/settings/settings-words.ts`, loaded at the first search and on their change events).
* **Browser surfaces**: the global pane, each chat's area beside its messages and each agent's area on its page, with
  Chrome-like tabs for pages and panels – §10.
* **"Set up with AI"** (`team/set-up-with-ai.ts`): for anything without a screen of its own, a menu item opens the
  Manager's 1:1 with a prepared request in the composer; the person adds the detail and sends.
* **Composer** (`chat/Composer.tsx`): one action row of fixed cells [+] [spacer/waveform] [Ultra] [Mic] [Send].
  There is no model or effort picker in a chat (15.12.): the agent's own model (agent page, `AgentModelPicker.tsx`) or
  the AI's own choice decides. The + menu (`composer/PlusMenu.tsx`: Files & folders, Photos & videos, Record audio, Record video – on a touch
  device also Take photo – §9, Secret – the composer's secret mode, §7.4 –, Task, then the send items of
  `composer/slash.ts`) and the Send button's right-click (Send as important, Send
  silently, **Schedule…**) never grey an entry out: with nothing to send a level sets the draft's level and Task fills
  "/task ". No permission chip. **Schedule
  mode** (§4.6): one settings block over the text inside the frame, the text area grows, and the bottom edge of the
  composer, Plus, Ultra, Send and the header do not move (the window test measures them in light, dark,
  640×480 and phone width, and that the block's boxes do not change when switching Once/Repeat); Send turns into a round
  clock button "Schedule", the right-click menu then reads Schedule as important · Schedule silently · Schedule….
* **Chat header** (`chat/ChatHeader.tsx`): the chat's avatar and two fixed lines (name; who is working – `LiveLine.tsx`
  – or the resting line), then Call and "Chat tabs" (the chat's area, §10). Chat details: members, notes,
  schedules, message search. The work view, the last lines of the message list, has one entry per job of this chat
  (`chat/WorkView.tsx`; below) with its own Stop (a split part's Stop ends that part alone; a normal run on another own PC stops
  there; split controls stay on their host, §8); the header has no Stop. The header's live line opens and closes the jobs there and scrolls to them; an
  open job (`chat/WorkMore.tsx`) shows its last steps, its ways (task, Watch live, menu) and, for a split part, its group's rows.
  **Chat list** (`chat/ChatList.tsx`, `list-order.ts` `nestChats`): the person's 1:1s with agents nest under the 1:1 of
  their top-most manager in the list (one level; an explicit `parentId` wins; a person ends the chain), parents open by
  default.
* **Live work in a chat** (`lib/working.ts`, `chat/live-text.ts`, `chat/WorkView.tsx`, `chat/WorkMore.tsx`,
  `team/run-items.tsx`): the header line (three lengths: `liveStatus`, `liveShort`, `liveNames`), the chat list row and
  its avatar ring, the work view and the members' rings render only from the chat's running runs (`runsIn(chatId)` – the
  one list of §4.2), and what a run does reads the same everywhere (`doingText`: its step, else its note, a fold's
  "Folding its context", else "Working") – in every window, on linked PCs and on the phone. An open job shows the
  run's journal where this connection may read it (its home PC; live while the run runs). The chat does not poll runs;
  split groups and Team views without the runs stream still re-read the items when the agent's live note changes (at
  most every 2 s, `useRunItems`).
* **A chat's jobs** (27.12.2026; `chat/jobs.ts`): a job is a running run of the chat or an
  unfinished task that came from it (its `origin`); a run and its task, and a to-do of the person and the work that asks for
  it, are one job. So several things one agent does here are several entries, and work from another chat is none. What needs
  the person stands first, the only one with a colour, also while nothing runs; its tap goes to the held step, the
  question's line, or the task. It is derived from the task, so an answer takes it away.
* **The work view** (28.12.2026; `chat/work-view.ts` arranges, `WorkView.tsx`, `WorkRow.tsx`, `WorkPicture.tsx` draw): the last quiet
  lines of the conversation, no box. It is the message list's `foot`, so it scrolls with the messages: who reads further up does not
  see it and nothing moves there; at the end the list stays at the end while the view changes its height, which glides unless the
  person wants no motion. Needs first (at most two; a small accent and "Answer"), then up to three jobs, one line each, then a few words for the
  rest that open them all. A line is a small graphic with about two words, a short sentence, or both. No agent names: a small
  face where several agents work, else a dot; the name is in the title, for screen readers and in the opened job. A tap opens a job in
  place with its large picture, name and time; its Stop shows there, with a mouse also over the line. `HeldStep` and `PcOff` stay
  above the composer, because they are to be answered.
  `tasks.pause` stops one task's turn and starts no new part of it (parts at work finish); Resume is `tasks.update` with
  status 'open'. `splits.note` writes to one part.
* **Progress lines** (27.12.2026; `chat/glance.ts` here and in the runtime): while somebody at their device has the chat
  before them, the page says so every 30 s (`chats.look`). Only then, only when a worker or a part said something new and the
  pause is over (2 to 10 min, the helper's choice), one question to the small helper (low effort, never an account billed per use)
  covers up to ten jobs of the chat, with shorter notes for larger groups: the chat's last lines and what the workers and their parts said between steps, no tool calls and
  no other chats. It answers in fixed fields: per job a sentence, its place (first, a
  line, or summed up), and one of the app's own pictures – a bar or dots for a count or a percentage, 2 to 6 named steps, the parts of a
  split, a small chart of values, a wave for steady work that has no end to count –, with a `label` of about two words where the picture
  says enough alone, and one sentence for the jobs it sums up. The app draws every shape and every word as text: no
  markup from a model, because the chat it read can hold text from outside. The runtime shows a number only
  when a worker wrote it or this PC counted it, takes names of steps and values only from what the job said, drops words that speak to the
  person or hold a link, and uses no work that somebody in the chat may not read. A line lives in memory (`AgentActivity.glances`), goes only to that chat and expires; without a
  helper the view stands with the job's name and its step in plain words. Another PC's runs get none from here.
* **Rail** (`shell/Rail.tsx`): Tasks · Chats · Team (the phone's three tabs the same, `lib/vocab.ts DESTINATIONS`;
  the to-do badge on Tasks); from the bottom: profile (`ProfileMenu.tsx`, one menu for PC and phone: the user bar with
  picture, name and gear, the plus for anything new, the users with their companies, Settings – §3; the gear shows `AccountView.tsx` in
  their place: change picture and name, the own devices), plan quotas, update. Command palette: Ctrl/Cmd+K.
* **Team** (`ui/team`): the Team page's second line per agent is its role and "· N reports" (`model.ts`
  `structureLine`; the sidebar and the phone's Team tab keep the live line); people who never joined sit in the
  sidebar's closed "Invited (n)" fold before Archived (§8); Add › Person opens the Add person page (§8).
* **The feedback overlay's frame parts** (16.11.2026): every lib `Dialog`, once modal, draws a registered slot part
  (`lib/dialog.tsx` `setDialogSlot`/`DialogSlot`, its own top layer via `top-layer.ts`) – the feedback cell at its fixed
  spot, left out where the dialog's own box covers that spot; popovers stay open on a press at an element marked
  `data-keeps-popovers`, so the snapshot shows an open menu (§9 Feedback).
* **First run** (`ui/onboarding`, `ui/tour`): a choice card (new company, or connect to my other PC) → the AI card (the model
  setup; one usable AI is needed to continue) → About you (name and company only). `onboarding.start` then writes two
  lines into the Manager's first chat in one transaction (`prompts/onboarding.md`, fallback `onboarding/brief.ts`
  `setupLines`): the start line as the person's own ("Sent by Autark when I clicked Start: I've just set up my company
  here – let's begin.", F07, owner 15.11.; stored with `ChatService.send` `deliver: false` – no delivery, notification or
  title) and the Manager's greeting right below. No model runs and nobody wakes at Start (B-090). The greeting first
  offers a tour of everything Autark can do: the skill `tour` (`resources/skills/tour`) lists the functions and how to
  show each. It offers a call for it only when one can start now (`calls/voice/wiring.ts` `liveCallNow`). The Trust AI
  greeting also offers setup and asks about shared devices, interruptions and privacy. The `setupGreeting` mark brings
  the greeting and the private `{{#brief}}` section to the Manager with the first real reply (`context/delta.ts`),
  never as a message from the person. Neither text grants permission. The optional company marker
  `onboarding.deviceSetup` gives new setups a pending question without syncing it as an answer. One free text,
  `profile.deviceUse`, follows the person across their devices and companies. The person edits it in Security;
  agents in Trust AI see it on the company page and can update it through settings.change. Beside it stands
  `profile.companyNote`, for everyone in the company: it syncs between the CEOs' PCs like any company setting, and
  `devices/company-card.ts` brings it with the name and the logo to a member's PC that is only their seat. There it is
  read-only (`Device.seat`, `security/pc-security.ts` `refuseOnMemberPc`). It travels with the version of its line in
  the change list, so a CEO's PC that was off does not bring an older one back while the PC that gave the newer one is
  still in the company. An older installation
  with no text keeps its local `pcUse` until a guided Start; Secure keeps the PC choice and its own greeting; its private section holds the tour alone. A new profile's language is the PC's display language (main
  passes `app.getPreferredSystemLanguages()[0]` as `AUTARK_SYSTEM_LANGUAGE`, `settings/defaults.ts`).
* **Rich answers** (`shared/blocks`, `ui/blocks`): agents write Markdown with ```mermaid, ```ui blocks from one catalog
  (`shared/blocks/catalog.ts`; validated forgivingly) and ```app mini-tools that run in sandboxed frames
  (`wf-sandbox://`, a small live-frame budget). Ask blocks become to-dos (§4.3). An absolute path as a link target or
  code span opens on a click or Enter (`ui/workspace/path-links.ts`, B-081): on the author agent's home PC first
  (`.message-body` `data-author`), then this PC, as a folder, media (image/video/audio/PDF) or file tab where the frame
  says (the global pane; the phone: the open chat's area); on neither PC the tab of the PC asked first (its not-found
  page), and one toast when that PC is offline or not linked. It travels as `data-path`, never as an href; a Windows
  link target keeps its backslashes as written, a network path (`\\host\…`, `//host/…`) stays text, and inside a link
  label or a button/label (an option, a card) the enclosing control keeps the click; while text is selected nothing
  opens, so selecting still copies. A task result's evidence chips open their paths the same way, with the task's
  assignee as the author, and so do the Open of a file block and of a review widget on every device (16.11.; on the
  Tasks page and in a task's detail the to-do's creator is the author, `authorId`); a connection that may not read paths gets one
  toast with the reason (`NO_PATH_READ`).
* **Look**: `styles/tokens.css` defines every colour; the person's look is `theme.css` (§3).

## 12. Removed on purpose

**Principle**: a capability that was built deliberately stays, in its simplest robust form (video, media and notes
tabs, people, references, the phone, Android control, linked PCs, the week calendar, Duplicate agent – now a skill –,
Send later – now the composer's schedule mode –, splits, the emergency stop, the live view and takeover, schedules, crash
repair). What only held back, judged,
guarded, undid or duplicated is gone, and where a settings screen went, the AI does it through a file, a skill or
`wf call`. Agents may do everything; the person is asked with a to-do of theirs (`tasks.save` for the person, with an
`ask`) or a chat message.

* **Gate and judgment**: the guardian, the permission service and modes (Standard/Full autonomy), grants, rules, hard
  stops, money bands and budgets, offers, approvals and the approval park, deny memory, manager review, variant and
  split-lock gates, the remote judge (`runtime/permissions` deleted; RPC `permissions.*`, `approvals.*`); the
  quarantined reader for outside content; per-answer guard calls and the hardening prompt texts ("Do not retry it",
  "not allowed and final" …) – replaced by one self-check line.
* **Self-change machinery**: customize/overlay/Builder agent, `app.change` and change requests, overlay versions and
  revert, plugins and the plugin sandbox, protected-UI guard, safe start, preview windows, `ui.json`, the undo button,
  `settings.get/set` agent tools with approval cards, the settings table as a store, data-folder/workspace/home guards.
  (Plugins are back in a much smaller form: a folder in `<data>/plugins` whose HTML page shows as a dashboard. It
  reads through the calls a page has and changes nothing in the app itself – `runtime/plugins`, `docs/OPEN_API.md`.)
* **Brakes and ladders in task work**: the task center (router, route records, subscriptions), competing attempts,
  the never-give-up ladder and escalation, reopen cycles, turn guard, repeat and rate brakes, push brake, failure
  digest ("why failed"), task guards, "Did this happen?" to-dos, dependency graph, urgent-task preemption, reviewer
  variants, org change history and revert, companions, the plan reserve. (B-066: a task's plain `dependsOn` list is
  back – the task waits until those are done –, and competing attempts are a skill.)
* **Background learning layers**: lessons, follow-ups, the preference scan, playbooks, recipes, model outcome ratings,
  the gardener and the old recall/opaque query, the knowledge curator, conflict marks, lineage and freshness, site
  notes, the vocabulary learner. (The context ledger, embeddings and vector search were removed with them on 31.10. by
  mistake – the owner had built them on purpose – and came back in B-064 in simpler forms, §5.3–§5.5. Learned words
  came back in B-066 as the subconscious's `voice.words`, §5.4.)
* **Extra decision and routing layers**: local and hosted decision vendors, the Artificial Analysis and OpenRouter
  feeds, LLM routing classification, plan drain, escalation, model hints. (The engines' native rebuild layer went with
  the ledger and is back with it, §5.5; Artificial Analysis' index comes back only inside the averages of our own daily
  priors file's model table, read via OpenRouter, with cost per task per test – no AA column, 21.12., §6 Model catalog.)
* **Rights and duplicate stores**: the references rights matrix (grants, policies, drafts, briefs, training export,
  withdrawal), the sources corpus and areas, importer parsers (now a skill), notes history and merge, privacy
  forget/inventory/export, agent import and variants, task worktrees and git hooks, chat import.
* **Connectors and skills machinery**: REST-as-app, import ritual, connector catalog and search, `apps.suggest`, tool
  gate classification, the mail send cap, suspicious-text withholding; skill versions, audiences, sharing,
  retirement, update checks; secret access lists and trusted callers.
* **Device rituals**: QR-secret, SPAKE2 and Tailscale pairing paths, connect by name, "Which PC?", phone access requests
  and 6-digit phone invites, phone tiers, the relay phone app, remote consents, audit and remote pause, linked to-dos,
  presence, cross-PC delegation, the phone session gate and phone RPCs, computer-use step judgment. (File transfer
  is back as one tool, `devices.send_file`, B-066; a 6-digit pair code beside the phone QR, B-075, §8.)
* **Voice and media extras**: the Windows System.Speech path, recognizer choice, unsure segments, pronunciation, call
  seats/floor/history/recap, carry, shared frames and loudness lane. (Gemini Live and `media.segments` came back in
  B-066.)
* **Browser extras**: `browser.pick`, linked-PC browser views, permission categories, money/label judgment, batch and
  eval refusals, site files, region text, Select/Give and selection chips, the old toolbars. (A browser per chat,
  history, closed-tab memory, zoom, favicons, the omnibox and Mark a region came back in B-066, §10; the element pick
  came back in B-081 in a simpler form – the Pin button's in-page picker with text pins instead of pictures, §10.)
* **UI**: the composer's permission chip, the notice band, the catch-up digest, the timer chip, the schedule dialog,
  "Learned here", most Settings panels (permissions, approvals, customize, general, apps, knowledge, references,
  recipes, sources, skills, secrets, Android, relay, routing …), the separate Home view, the Plan button, the Team
  activity dashboard, the legacy task form, quick-task overlay, the onboarding Voice card and "Who uses this PC?". The
  harness mode and the 4-switch mode cap. (B-066 brought back settings pages – General, Apps, Skills & memory, Secrets
  among them, §11 – and the work index as a pane panel; the abilities list and the "Automatic" setting went.)
* **Removed by B-062 (01.11.)**: the settings file of differences only (now the whole file with comments); the decision
  model setting, the helper model, per-function models, `workPlan`, the realtime-model key, decision accounts and the
  Artificial Analysis account (one connection form and nine uses instead); the agent budget (`Agent.budget`,
  `monthlyUsd`/`warnAtRatio`, `budget` in `agents.update`) and the "copy of an agent" special cases in hiring; the RPC
  `agents.derive` and `Portability.derive` (a skill instead); the "Send later" dialog (`SendLater.tsx`, `send-later.ts`)
  and the Pause switch in schedule list rows; the setup checklist in every manager turn; the setup-guide reading of
  `workforce-guide` (now `app-guide`); the "first run just ended" onboarding note; every recipe for "set everything up".
* **Removed by B-064 (01.11.)**: the one-call automatic memory of B-062 (`subconscious/memory.ts`,
  `subconscious/memory-passes.ts`, prompt `memory.md`) – the flow of §5.4 took that work (since v1, 14.11., only when the main
  AI asks); the memory tips before a turn (one knowledge search injected as text) – the flow replaced them (since 14.11. the notes a person's lines name open before a turn as real `knowledge.open` calls, §5.2); the knowledge table as the
  store of memory (the files of §5.2 are).
* **Removed by B-072 (04.11.)**: the side pane's global/chat switch and the phone's chat workspace sheet (`SpaceCell.tsx`,
  `paneSpace`; each surface now has its own space, §10), the secret pop-ups (`settings/SecretImport.tsx`,
  `chat/composer/SecretCapture.tsx`; the inline band and the composer's secret mode instead, §7.4), the "Pay-per-use
  fallback" row, the plan role hints and "Use in rotation" (the rotation field itself went 09.11.: every plan takes turns, §6), "Auto" as a shown model,
  the tab count cell, greyed Plus/Send entries, and the dead relay phone shell (`scripts/relay-shell.mjs`/`.d.mts`).
* **Removed by B-075 (04.11.)**: the `message.delta` event (a run's text and status are updates of its row, §4.2), the
  chat UI's use of `agent.activity` and the chat's 2 s run refresh (the chat renders from rows; split groups and Team
  views keep the refresh, §11), the shared `'talk'` call id (every call has its own row and id, §9), the phone QR on a
  localhost address (no QR without an address a phone can reach, §8).
* **Removed in the feedback round (16.11.2026)**: the 0.3.8 exclusive-owner handoff of plan logins between companies
  (`accounts/home-owner.ts`, `company-transfer.ts`, `claude-quiescence.ts`, `shared/model/account-transfer.ts`, the RPC
  `accounts.transfer`, the Supervisor's home permits and `withClaudeHome`) – one shared logins folder per PC instead
  (§6); the isolated mail turn (`agents/mail-turn.ts`, `AUTARK_MAIL_ORIGIN_ISOLATION`, `mailScopeRefusal`, sender-only
  reply) – a mail-woken run is a full turn (§7.2); the feedback menu popover and its "Paint over" dialog
  (`PaintEditor.tsx`) – the snapshot overlay (§9); a seeded HUMAN.md for each hire – an agent's
  text is `SYSTEM.md` alone (§5); `giveFullAccess` (`setPcAccess`); the separate secrets append of `knowledge.find` (`findSecrets` – kind
  `secret`, §5.2); the activity log on the agent's profile (its Work page, §4.1); the chat header's second Stop (the
  work view's per agent, §11); the "Updates install from the first company" rule (§3).
* **Removed in the KI-Runde (B-092, 17./18.11.2026)**: the weighing of warm rebuilds for savings (`pays`, `shrinks`,
  `CACHED_PRICE_RATIO`, `overrated`, `leanRows`, `RebuildNeed.marked`, the "does not pay yet" note) and the rebuild or
  renewal for a changed prompt key (`renewSession`'s 'mode' and 'prompt' reasons) – the fold and the start record (§5.1);
  the model tier in the stable prompt; the subconscious's model choice, its tier list, model lines and switch cost
  (`switchLine`, `offeredModels`, `modelLines`) and the return rule `returnRun` – the settled model (§5.4, §6); the
  "weak for the work" step and the person's request onto the strongest tier (§6); `model` and `from` on
  `tasks.create`/`tasks.give` (`askedRoute` in `tasks/give.ts`); `EVERY_MODE` and `ToolDef.anyMode` (§7.1); the standard's
  `review` wake (§5); the call voice's one structured call per line with `relay` none/next/now (§9); the duplicate
  `leads()` in `routing/kind.ts` (one in `org/standard.ts`); the standard comment in every SYSTEM.md and its swap, was/now note and kind re-check (`org/standard.ts`, 29.11.2026: the standard is read at prompt time).
* **Removed in the Quests-Runde (20.11.2026)**: My day and Work with their side-pane copies, the task center views and
  the task filter nav (one Tasks page, §4.7); the day planner, morning planner and briefing, focus timer, learned
  estimates, "Handed off", the stale-asks tidy, the Next card, the stored to-do blocks of the calendar, the per-task looks
  (`next_at`, stall pause, 2-day nudges), routine and timer schedules and "Post as task" (§4.6); twenty task, schedule and
  calendar tools (four task commands and `calendar.list`/`connect`, §4.3); `day.add`, `todos.add`,
  `day.plan/briefing/handedOff`; the settings `day.autoPlan`, `day.agentLane`, `preferences.closeToTray`; "Only me" as a
  read exception (every agent reads every task); the second vector system (memory and catalog index, start pass, re-embed queue,
  `requires: 'embeddings'`, §5.3); the subconscious's widget-fill chain; eight `chat.*` tools (→ `chat.update`); the
  working popover; the unused voice-rtc host op and main's voice-rtc window; main's identity move; the person-scoped
  device invite; `people.directChat`; the IPC `updates.setAutoDownload`; migrations 001–090 (the baseline, §3) and every
  one-time move of data from before 0.3.9 – the JSON-store import, settings rows, app records, per-entry secret files, the
  old phone switch, the logins move, the legacy accounts, the old model keys, the knowledge-row move and chat
  observations, the 13.11. conversions, the role and standard upgraders; doubles – the calendar's own OAuth loopback, a
  second web-push request and signer, `isCeoLink`/`isCeo`, `chargeOf`; test helpers in `src` (ManualClock, MemoryLogger,
  memoryConnection, socketPair, §13).
* **Removed with "one working state" (29.11.2026)**: every second representation of who works – the stored per-step
  status (`OrgService.setStatus`, `AgentRepo.setStatus`/`resetBusy`, `Agent.statusNote`, the statuses 'working',
  'waiting', 'error'), `ConversationSummary.live`/`working` and `LiveRun` with their per-chat `conversation.upserted`
  announcements, the "posted into a chat" rule with its three-minute timers (`POST_CHAT_MS`), the org's own
  `agent.activity`, and in the UI `liveRuns`, `noteText`, `liveByAgent` and the summary fallbacks (§4.2).

**Leftovers still in the tree** (harmless, to remove when their callers go): compatibility stubs and legacy fields
named in their file headers (e.g. `TaskView.route`, `shared/model/browser.ts` device fields); `session.info`'s fixed
`capabilities` list for interfaces before 0.3.24; the person- and connector-variant RPC handlers not yet folded into their
method's one handler (Einfach-Runde 2 point 22: a registration says `person`/`external` and the body works through
`rpc/actor.ts` – done for the base, chats and messages, notes, files, calendars, the CEO's methods, pointers and the
connector's chats.get/messages.list; push and `chats.direct` have the owner's one body but are still registered as person
variants (the people tests' table loads neither `devices.ts` nor `chat-files.ts`); left: the tasks (tasks rebuild), the
shared pane (thin wrappers of the owner's handlers, same reason), speech, a person's and a connector's `messages.send` and
`files.upload` (their own rules); `test/unit/rpc/caller-kinds.test.ts` pins who reaches what); the emptied `settings` table; an old
`<data>/custom` folder on existing installs; the inactive Guard class in `windows-helper.ps1`/`linux_guard.py`;
a deleted agent's `agent:<id>` space
in `side-tabs.json`; some header comments that still name removed modules or only the global and chat spaces; from B-062: "Settings → Models &
accounts" in several error texts (`routing/unfit.ts` and its test, `tools/builtin/accounts.ts`, a few header comments),
`agents.derive` in the header of `patterns/tools.ts`, and the stale `test/ui/ui-tour.mjs`; from 16.11.: the field
`Origin.mailScope` and `mailReplyAttempted` in `agents/dispatch-runs.ts`, and the feedback menu and "Paint over" still
named in `ui/styles/index.css`.

## 13. Code conventions

* TypeScript with **erasable syntax only** (no enums, namespaces or parameter properties), ESM, relative imports with
  `.ts`. Node 24 runs the tests directly (`node --test`); esbuild bundles for Electron (`scripts/build.mjs`).
* One concern per file, about 300 lines at most, a short header comment: what the file owns and what it never does
  (`Owns: … Never: …`) – kept current. English identifiers and UI texts.
* Simplicity first: delete before adding; no settings knob the owner did not ask for; no layer that only guards.
* **Three building blocks between parts** (Einfach-Runde 29.11.2026; owner: no fix built for one bug, one mechanism for
  the whole class). Whatever passes between parts is one of three things, and new code uses the shared block instead of
  its own: **waiting** before a next try is `againIn(tries, PACE.page | link | send | work)` (`shared/flow/again.ts` –
  `first × 2^(tries−1)`, capped, a longer retry-after wins; replaced about twenty hand-made ladders and flat waits), and
  the timer it waits on is `Timers` (`shared/flow/timers.ts`, tests pass fakes; shared starts no timer, so the real pair
  is once per layer: `runtime/flow/timers.ts`, `main/timers.ts` with `timersOf` for main's optional `setTimer` hooks);
  **a chain** of ways – hearing, generating, searching, deciding – is `tryWays` (`runtime/flow/ways.ts`: skip with a
  reason, move on or stop per error, soft misses, per-way and total limits; after a stop the stopped way's own error is
  the answer; when no way works the caller turns the misses into a try later, never into a dead end; ways that may be
  slow but alive – a PC's addresses – start staggered on the same shape, `staggerWays` in `runtime/flow/stagger.ts`:
  the next after 250 ms or the one before failing, a late answer closed); **delivery** of
  something a person made is an entry with a fixed id in a durable outbox that goes out until its receiver has it – on
  the page `ui/lib/outbox.ts` `delivery()` (one loop for chat lines, reports and dictation pieces), in the runtime the
  `wakes` table; a resend is harmless by its id, and waiting is a clock, never a warning. The agent turn's own engine
  failover keeps its loop (unknown tool effects are never repeated, the context is rebuilt) but shares the
  classification of `accounts/failure.ts`. Two small blocks inside a part (Einfach-Runde 2, 30.11.2026): **a request
  waiting for its answer** over any wire is `pendingCalls` (`shared/flow/pending.ts`: ids, a deadline per request, a stop,
  every waiting request ended at a close, a late answer dropped; the Codex/ACP line client, the screen helper, the MCP
  stdio wire, the host bridge, the link between PCs, main's runtime client, phone use and the wf client keep only their
  wire format); **start on demand, stop after a while without use** is `lazy` / `idleStop` (`shared/flow/lazy.ts`: held
  while in use or busy, one shared start; the Codex and ACP servers, the screen helper, the sound tagger, local speech
  models and Claude's kept call processes).
* **One place says how the system is** (Einfach-Runde 29.11.2026): `runtime/root/status.ts` writes `<data>/STATUS.md`
  from the signals the parts already have – one line per part, `ok` / `fallback` / `waits` / `needs you`, and the last 20
  warnings and errors (`system/log.ts` problem ring) – at start and on their events (gathered 1.5 s, written only when
  changed). The agent prompt carries one line from the same facts ("System: all parts ok" or the first part that is not),
  and the shipped skill `system-doctor` says how to find a cause and what an agent repairs itself.
* Constructor injection for everything that touches processes, time, network or disk (tests use fakes); no global
  singletons except the composition roots (`runtime/main.ts`, `main/index.ts`, `ui/main.tsx`). Late binding through
  `services: () => RuntimeServices`. Test helpers live in `test/`, never in `src` (Quests-Runde 20.11.2026): ManualClock,
  MemoryLogger and nullLogger in `test/unit/fakes.ts`, memoryConnection in `test/unit/rpc/memory-connection.ts`,
  socketPair in `test/unit/devices/socket-pair.ts`.
* **The update floor** (Einfach-Runde 2, 30.11.2026): an install updates from **0.3.21 or newer**; phones and linked
  devices older than that are not served by compat code (the PC↔PC link has its own `LINK_FLOOR`). Code that only an
  older version needs goes; a conversion that must stay a while lives in a bridge with its release.
* **Bridges** (`runtime/bridge/*`): a one-time change for older data or PCs lives only in a bridge file whose leading
  comment names its release ("bridge 0.3.16"); `scripts/check-boundaries.mjs` warns two releases later, so it goes. One
  name per thing – no alias layers. Bridges are for structural changes (schema, IDs); **what an older version left
  wrong that an AI can check and put right** goes into the **update note** instead (Fest 22.11.2026, owner: no code per
  old mistake): `resources/updates.md`, one section per version (what changed; per leftover how it shows, how I check,
  how I fix), and `runtime/system/update-note.ts` – at the first start of a newer version (kv `system/version`, read
  before `recordStart` stores the new one; semver order, a `-local.N` build before its release), the personal manager
  (`managerAgent`) gets one wake on its home PC with a lead in its own voice and every section since; fresh installs and
  folders before their first run get none. Until a release each note is a file of its own in
  `resources/updates/`; `scripts/update-note.mjs --join` puts them into the section, and the release kit's step
  `update-note` (`--check`) refuses a release without its section or with a note still waiting.
* **Contracts**: service shapes in `runtime/contracts.ts` and `runtime/contracts/*` (later additions by module
  augmentation). The RPC contract: core methods in `shared/api/methods.ts`, every other area in its own
  `shared/api/methods-<area>.ts` (augmenting `Methods`); events in `shared/api/events.ts`. A new method goes into its
  area's part; `test/unit/rpc/s1-table.test.ts` checks that the handler table registers the whole contract once.
* Errors carry codes (`shared/errors.ts`); user-facing text never leaks secrets or raw provider bodies. Secrets only
  as handles.
* UI: data in signals (`ui/lib/store.ts`, kept fresh by events), menus via `lib/context-menu.tsx`, dialogs via
  `lib/dialog.tsx`, headers via `lib/header.tsx`; the layout-stability rules of §11. Every visible change is checked
  in a real window (light, dark, 640×480, phone width) and compared with the design references.
* Import boundaries per layer: `npm run boundaries` (`scripts/check-boundaries.mjs`).
* Docs: this file is kept current with the code; the build history and the open points are internal work notes.

## 14. Where things are

All paths below `code/apps/desktop/src` unless stated.

| Area | Where |
|---|---|
| Composition roots | `runtime/main.ts`, `runtime/compose/*` (services, network, lifecycle, calendar, splits, people, decisions …), `main/desktop.ts`, `ui/main.tsx`, `ui/App.tsx` |
| Service contracts | `runtime/contracts.ts`, `runtime/contracts/*` |
| RPC | contract `shared/api/*`, server `runtime/rpc/server.ts`, scopes `rpc/scopes.ts`, handlers `rpc/handlers/*`, extras `rpc/extras.ts`; client `ui/lib/rpc.ts` |
| HTTP, PWA, push | `runtime/http/*` (`peer.ts` incl. `/peer/phone`, `static.ts`), `runtime/pwa/*` (`urls.ts`), `ui/pwa/*` |
| Data folder and files | `runtime/root/*`, `runtime/settings/*` (`schema.ts` is the one table; `read.ts`, `service.ts`), `runtime/system/paths.ts`, `runtime/agent-core/*`, `runtime/secrets/files.ts`, `runtime/apps/connectors.ts`, `runtime/chat-files/*`, `shared/files/{mime,serving}.ts` (content types, blob layout, Range – runtime and main) |
| Companies | `main/companies.ts`, `main/company-remove.ts` (leave, delete), `runtime/root/companies.ts`, `shared/model/companies.ts`, `runtime/tools/builtin/companies.ts` (`companies.list`, `runCompanyTool` → `runtime/tools/guest.ts`), `runtime/rpc/handlers/companies.ts`, `runtime/portability/company.ts` (export, import), UI `ui/shell/ProfileMenu.tsx`, `ui/settings/CompaniesGroup.tsx`, `assets/installer.nsh` |
| Database | `runtime/db/*` (`migrate.ts` with `BASELINE`, `upgrade.ts`, `migrations/113-baseline.ts`, `114-managed-paths.ts`), `runtime/store/*` |
| Bridges (one-time, named by release) | `runtime/bridge/*` (`homes-follow.ts`) |
| Chats | `runtime/chat/*` (`publish-message.ts`; `live.ts` – who is working: the running runs with their step and chats, the other PCs' included), `runtime/notes/store.ts`, UI `ui/chat/*` (`message-tools.ts` Copy/Reply, `SelectText.tsx`, `message-keys.ts` masked keys, `WorkView.tsx`, `live-text.ts`, `list-order.ts`), `ui/lib/working.ts` |
| Quests, to-dos, threads | `runtime/tasks/*` (`quests.ts`, `thread.ts`, `quick.ts` the one intake, `watch.ts`, `morning.ts`, `related.ts`), `runtime/context/quest-text.ts`, `runtime/tools/builtin/{tasks,tasks-list,tasks-remind,tasks-util}.ts`, `shared/model/tasks.ts`, UI `ui/tasks/*` (`TaskChat.tsx`, `TaskFacts.tsx`), `ui/chat/TaskStart.tsx`, `ui/chat/KeptLine.tsx` |
| Wakes, scheduler, dispatcher, turns | `runtime/wakes/queue.ts`, `runtime/schedules/*`, `runtime/agents/*`, `runtime/runs/journal.ts` |
| Fold, boundary, session start (B-092) | `runtime/context/ledger/fold.ts` (the agent's own `context.fold` / `context.list`, `## My context`, a part's copy), `agents/compaction-policy.ts` (`CACHE_COLD_MS`, `RUN_CEILING`), `agents/boundary.ts`, `agents/rebuild.ts`, `agents/session-key.ts` (what starts a session fresh), `agents/stable-delta.ts` (start record, changed standard texts), `agents/volatile-delta.ts` (was / now), `agents/turn-cost.ts`, `routing/kind.ts`, `splits/wait.ts`, `phone/linked.ts`, `calls/{voice-row,voice-text,no-lane}.ts`, `engines/claude/kept.ts` |
| Splits | `runtime/splits/*`, `runtime/git/*`, UI `ui/splits/*` |
| Tasks page, calendar, time phrases | UI `ui/tasks/*` (`TasksPage.tsx`, `TaskInput.tsx`, `TaskCalendar.tsx`, `TaskLists.tsx`, `TaskChat.tsx`, `TaskFacts.tsx`), `ui/lib/day-store.ts`, `runtime/day/*` (`assistant.ts`, `keep-awake.ts`, `clock.ts`), `runtime/calendar/*`, `runtime/tools/builtin/calendar.ts`, `shared/text/when.ts` (the one time parser and zone math), `shared/model/day-settings.ts` |
| Org, agents, people | `runtime/org/*`, `runtime/people/*` (`access.ts` incl. the CEO layer; the co-CEO's methods are the one handlers of `rpc/handlers/org.ts` and `people.ts`), `runtime/portability/*`, `runtime/patterns/*`, UI `ui/team/*` (`PersonNew.tsx` Add person, `AgentWork.tsx`/`WorkNow.tsx`/`agent-work.ts` the Work page, `org-state.ts`) |
| AI texts and their feed | `runtime/texts/*`, `resources/texts.json`, `scripts/texts-{manifest,feed}.mjs`, `.github/workflows/texts-manifest.yml`, `docs/TEXT-FEED.md` |
| Prompt and context | `runtime/context/*`, `runtime/modes/*`, `resources/prompts`, `resources/modes` |
| Subconscious (§5.4) | `runtime/subconscious/*` (`route-turn.ts` the one call before a turn, `look.ts` its hits, `flow.ts` the asked run's loop, `tools.ts` its tools, `service.ts` which call runs when, `wake.ts` the checks, `exchange.ts`; `verify*.ts` the result check), `runtime/tools/builtin/subconscious.ts`, `shared/model/subconscious.ts` |
| Transcript by IDs (§5.5) | `runtime/context/ledger/*`, `runtime/contracts/ledger.ts`, `shared/model/context-ledger.ts`, `runtime/tools/builtin/context.ts`, `runtime/agents/rebuild*.ts`, `runtime/engines/{codex,claude}/rebuild*.ts`, `runtime/engines/claude/transcript.ts`, `runtime/engines/trace-text.ts` |
| Tags (§5.3) | `runtime/knowledge/tagger.ts` (the history tagger), `runtime/knowledge/open.ts` (a tagged range opens its lines), `runtime/knowledge/search.ts` (tags in the word index) |
| Memory, references, find | `runtime/knowledge/*` (the tree: `memory-tree.ts`, `memory-follow.ts`; `words.ts` the word index, `tree-words.ts` the tree's, `search.ts noteHits`), `shared/text/normalize.ts` (the one stem), `runtime/tools/builtin/memory.ts`, `shared/model/memory.ts`, `runtime/references/*`, `runtime/find/*`, `runtime/work-presence/*` |
| Engines | `runtime/engines/*`, `runtime/mcp/*` |
| Accounts, models, routing, decisions, cost | `runtime/accounts/*` (shared plan logins: `cli-homes.ts`, `adoption.ts`, `dismissed.ts`, `login-file.ts`), `runtime/models/*`, `runtime/routing/*` (`uses-settings.ts`, `person-turn.ts`), `runtime/decision/*`, `runtime/spend/*`, `shared/model/{models-uses,providers-connect}.ts`, `resources/model-priors.json` |
| Tools | `runtime/tools/*` (registry, placement incl. `placeCompany`, core sets), `runtime/tools/builtin/*` |
| Connectors | `runtime/apps/*` |
| Skills, secrets | `runtime/skills/*`, `resources/skills/*`, `runtime/secrets/*` (`export.ts`, `units.ts`, `metadata.ts` word index and ranking, `text-capture.ts` keys in chat text), `runtime/find/secrets.ts`, `shared/secrets/token-patterns.ts`, `shared/model/key-values.ts`, UI `ui/settings/SecretRows.tsx`, `ui/settings/secret-catalog.ts` |
| Link wire (one TS core, identity-sync P3) | `shared/link/*` – door `index.ts`: handshake and channel over any Wire (`dial`/`answer`), relay seal and tunnel, the connect request's SAS, the two digits a person's new device proves (`digit-proof.ts` over `cpace.ts` and `elligator.ts`), on WebCrypto; not used by the app yet: finding each other over public relays (`find/*`: roots, messages, links, the row of a device; `sdp-check.ts`; `typed/proof.ts`, the pairing ceremony; vectors `find-v1.json`, `row-v1.json`, `proof-v2.json`); `shared/bytes.ts`; runtime side `runtime/devices/channel.ts` (ws adapter, close codes); vectors `test/link-vectors/` (desktop, Android `test/relay/LinkVectorsTest.java` and `ProofVectorsTest.java`, Swift `DesktopVectors.swift` and `ProofVectors.swift`). The Android app pairs with its own Java of it: `relay/ProofV2` and `relay/find/*`, door `Pairing.java`; against the PC's own code: `apps/android/test/relay/find/with-pc-pair.mjs` |
| A person's device list (My ID) | `shared/person/*`: what an entry must hold (`entries.ts`), who is in and what may still come (`list.ts`), taking and giving entries and joining two lists (`taking.ts`), keys and signatures (`keys.ts`), the meeting server's proof and the nine digits (`proof.ts`). The Android app has the same rule as plain Java in `apps/android` `person/` (`Entry`, `DeviceList`, `Taking`, `Keys`, `PersonProof`). The iPhone app has it in Swift in `apps/ios` `Autark/Core/` (`PersonEntries`, `PersonList`, `PersonTaking`, `PersonKeys`, `PersonPoint`, `PersonProof`). All must answer every list alike, so a rule changes on all three sides together with its case in `test/link-vectors/person.ts`, which writes `person-v1.json` (desktop `test/unit/person/vectors.test.ts`, Android `test/person/PersonVectorsTest.java`, iPhone `Tests/CoreTests/PersonVectorTests.swift`, which reads the copy that `apps/ios/Tools/embed-vectors.mjs` writes) |
| One My ID for devices a company already knows as one person's | Who begins: `runtime/person/alone.ts` (the person's PC with the lowest device number in every company; phones and browsers never), each company's word `beside.ts`. The others join it: `linked.ts`, over the company link (mesh method, and `myId.linked` for a phone), with the signed steps every join has (`join/run.ts` `known`, `joining.ts` `letIn`). Without a question only where the person is the only human the company ever had, checked on both sides: elsewhere another member could have written the device entry, so the number is typed. Two real My IDs are never merged (`twin`). An older version does not know the method and keeps its pairing. Android `person/Linked.java` only ever joins. |
| Companies of the person's other devices (My ID, "Add to this device") | PC `runtime/person/companies/*`: what this device has and says (`rows.ts`), who the person is, also without a company (`profile.ts`), the tap (`tap.ts`), the ask and its check (`ask.ts`), the device that gives (`holder.ts`, `hand.ts`), who may be in twice (`ties.ts`). Android `person/`: `TheirCompanies` (rows, the page's calls), `LoadTap` (one tap over all devices that have the company), `LoadBook` (what survives an ended app), `Load` (the signed ask); it only ever asks, a company on the phone is not given on from there. `LoadedCompanies` and `CompanyOffers.loaded` store it; nothing in `person/` knows the companies' own classes (`PersonBesideTest`). The page asks PC and phone alike through `ui/settings/company-load.ts` and `company-offers.ts`, on a phone over `ui/shell/my-id/door.ts` (calls `companies`, `load`, `loading`). The signed ask is the same on both: `test/link-vectors/person-load-v1.json`. Android against the PC's own code: `apps/android/test/person/with-pc-load.mjs` |
| Devices | `runtime/devices/*` (sync: `runtime/devices/sync/*` – `engine.ts`, `kinds/*`, `blobs.ts`, `live.ts`; `runtime/devices/files/*` the one file engine; `load.ts`; `rendezvous/phone.ts` and `phone-traffic.ts` the phones' paths), `runtime/remote/*` (`shown.ts` every device that may accept shows the request; `join.ts`, `find.ts`, `accept.ts`, `grant.ts`), `runtime/company/*` (company key, certificate, trust, rules, signed removals), `runtime/phone/*`, `runtime/computer/*`, `runtime/pointers/*`, `runtime/cloud/*` (the Claude cloud machine, no device), `main/screen-cursor.ts` (the AI cursor on the screen), `code/services/remote-relay`, UI `ui/settings/DevicesGroup.tsx`, `connect-rows.tsx`, `devices-connection.tsx`, `device-version.ts`, `ui/onboarding/ConnectCard.tsx` |
| Voice, calls, media | `ui/lib/dictation.ts`, `ui/lib/ogg-opus.ts` (long voice messages as Ogg Opus), `ui/blocks/ui/live-words.ts` and `prompter.ts` (words while recording), `ui/chat/composer/RecordBar.tsx`, `shared/voice/*`, `runtime/voice/*`, `runtime/calls/*` (`call-log.ts` a call's row, `wiring.ts` start-up and shutdown, `ring.ts` an agent's ring), `runtime/tools/builtin/call-tool.ts` (`call.ring`), `shared/model/call.ts`, `runtime/media/*`, `main/media-*.ts` with `main/hidden-jobs.ts` (the one hidden-window runner), UI `ui/chat/composer/*`, `ui/chat/call/*` |
| Browser | `main/workspace-*.ts` (one shown tab per space `workspace-shown.ts`, preview marks `workspace-marks.ts`), `main/side-driver/*` (`cursor-script.ts` the AI cursor's drawer, `pick-script.ts` the Pin picker), `runtime/browser/*`, `shared/model/{agent-cursor,page-pick}.ts`, UI `ui/workspace/*` (`pin.ts`, `view-zoom.ts`, `browser-pad.ts`), `ui/chat/ChatArea.tsx`, `ui/team/AgentBrowser.tsx` |
| Shell, header, menus, settings | `ui/shell/*`, `ui/lib/{header,header-model,context-menu,dialog}.tsx`, `ui/lib/backdrop-dim.ts`, `ui/settings/*` (`SecurityPage.tsx`, `search-marks.ts`, `settings-words.ts`), `ui/styles/*`, `main/title-bar.ts` |
| First run, repair | `ui/onboarding/*`, `ui/tour/*` (the spotlight tour), `runtime/onboarding/*`, `runtime/repair/*`, `ui/repair/*` |
| Rich answers | `shared/blocks/*`, `ui/blocks/*`, `ui/sandbox/wf.ts`, `ui/workspace/path-links.ts` (paths in messages) |
| Updates, launcher, tray | `main/updates/*`, `main/updates-wiring.ts`, `main/launcher*.ts`, `main/tray.ts` |
| wf terminal client | `runtime/wf-cli/*`, the agents' shim `runtime/engines/wf-shim.ts` |
| Feedback | `shared/feedback.ts`, `ui/feedback/*`, `runtime/feedback/*`, `runtime/tools/builtin/feedback.ts`, `resources/feedback/{receiver.json,firestore.rules,firebase.json}` |
| Release environment | `code/scripts/desktop-release/` (tools and preflight only), `apps/desktop/scripts/package-desktop.mjs`, `scripts/nsis-build.mjs` |
| Native release CI | `release-from-compiled.yml` packages Linux (AppImage and `.deb`; `linux-deb.yml` checks the `.deb` on pull requests that touch packaging; plus the headless runtime tarball for cloud PCs, `scripts/runtime-tarball.mjs`) and macOS from the release-tag checkout; the runner archives the tracked desktop tree as `compiled-vX.Y.Z.zip` and uploads it and the tested binaries into an unpublished draft. No local ZIP or digest input. Windows uses `windows-release-unpacked.yml` and stays locally signed and packaged. |

## 15. Build, run, test

All commands run in `code/apps/desktop`.

| Goal | Command |
|---|---|
| Bundle everything into `app/` | `npm run build` |
| Start the desktop app | `npx electron .` (demo engine and an isolated profile: `WORKFORCE_FAKE_ENGINE=1 WORKFORCE_TEST_DATA=<dir>`) |
| Headless runtime | `node app/runtime-cli.mjs --data <dir> [--port n] [--fake] [--log] [--peer lan\|tailscale\|off]` – prints `{port, token}` |
| Headless runtime for Linux PCs | `node scripts/build.mjs --only cli,wf && node scripts/runtime-tarball.mjs` (on Linux) – `dist/autark-runtime-linux-x64.tar.gz` + `.sha256`; see *Cloud PC / headless Linux* below |
| Call the running app | `node app/wf.mjs call <method> '<json>'`, or `POST /rpc` with the bearer token from `<data>/runtime.json` |
| Typecheck per layer, import rules | `npm run typecheck`, `npm run boundaries` |
| Unit tests (4,271; 666 s in the 0.2.9 snapshot, 3,608 s with 4 timing failures at the B-064 check on an overloaded machine) | `npm test`; one area: `node --test "test/unit/<area>/*.test.ts"`. In CI, `suite` divides the same files among seven runners; `unit` runs types, boundaries, meeting server and real RTC once |
| Window tests (Electron) | `npm run test:ui` – every `test/ui/*.test.mjs`, one at a time on a fresh build. CI runs them all on each pull request and each push to main (`build.yml` job `window`, six shards filled by measured time with `apps/desktop/test/shards/test-shards.mjs`, as the seven shards of the unit tests in job `suite` are, Linux with its own fonts, so a layout check must not depend on Windows' font); three skip themselves without a recording, a video or an AppImage (`ui-tour.mjs` and `design-tour.mjs` are stale scripts) |
| End-to-end over real WebSocket RPC | `npm run build && npm run test:e2e`; the real-provider tests (`runtime-real*`) skip themselves. Every night GitHub runs the files on main one by one (`e2e-nightly.yml`, `scripts/e2e-night.mjs`), in Linux with Chrome; a new file joins by lying in `test/e2e` |
| Live checks on this PC (opt-in) | `npm run test:live` with `WORKFORCE_LIVE=1` (real browser window, mouse/keyboard; own test pages) |
| Windows package | `npm run package -- --win --x64` (`scripts/package-desktop.mjs`, NSIS) |
| Electron to the newest stable | `npm run electron:latest` (`scripts/electron-latest.mjs`: exact pin + lock + binary; lists the breaking changes of a crossed major); `-- --check` exits 1 when behind – the release kit's first check step `electron-current`, so every release ships the newest stable Electron and its Chromium |

`--fake` / `WORKFORCE_FAKE_ENGINE=1` is a strict demo mode: one "Demo engine" account on the deterministic fake engine;
real CLI logins are never detected or used. Typecheck runs in four projects (`tsconfig.shared/runtime/main/ui.json`).

**Cloud PC / headless Linux.** A Linux x64 PC without the desktop app (a Claude Code or Codex cloud VM, a server) runs
the headless runtime on its own Node, 22.16 or newer (its `node:sqlite` has `isTransaction` and the busy `timeout`):
the `cli` target is built for `node22`, with `scripts/runtime-node22-shim.mjs` (the `DisposableStack` Node 22 lacks)
as its banner. `scripts/runtime-tarball.mjs` packs `autark-runtime-linux-x64.tar.gz` (about 3 MB; 11 MB unpacked):
`app/runtime-cli.mjs`, `resources/`, `install-runtime.sh` and in `node_modules` only pdf.js's legacy build with
`@thednp/dommatrix` (PDF text) and `qrcode` with its two (the Company ID's QR code). The same archive is what the Android
app runs as the phone's own PC, under `--attended` (docs/PHONE_RUNTIME.md). Not inside: `app/ui` (such a PC is driven from a linked PC; `GET /` answers 404),
`playwright-core` and `sherpa-onnx-node` (the browser tool and local voice do not work there). Each Linux release run attaches
the tarball, its `.sha256` and `install-runtime.sh` to the draft. On the VM:
`curl -fsSLO https://github.com/teydra/OpenAutark/releases/latest/download/install-runtime.sh && AUTARK_START=1 AUTARK_JOIN=<code> sh install-runtime.sh`
downloads through `HTTPS_PROXY`, checks the sha256, installs to `/opt/autark-runtime` (root) or
`~/.local/share/autark-runtime`, writes the launcher `autark-runtime` (`--data ~/.autark-runtime-data --peer off` unless
given) and starts it in the background (`runtime-cli.log` and `.pid` in the data folder; stdout with the person token
goes nowhere; `AUTARK_JOIN` only through the environment). Where the network blocks GitHub, copy the tarball and its
`.sha256` to the VM and set `AUTARK_TARBALL=<path>`; `AUTARK_VERSION` picks a release, `AUTARK_BASE_URL` another
host. Rerunning replaces the files and the running runtime; a runtime that joined already ignores the code (§8 *Join
codes*: make it with `devices.invite` or Settings › Devices › Join code on a device of the company, which must stay on
until the VM joined). Behind a re-signing proxy set `NODE_EXTRA_CA_CERTS` to its CA; the meeting server's host must be
allowed by the VM's network (peer dials and WebRTC do not go through the proxy). `.github/workflows/runtime-tarball.yml` checks the tarball
under Node 22 on pull requests that touch it (`.github/release-ci/runtime-tarball-check.sh`).

The meeting server
(`code/services/remote-relay`) has its own package, tests and `Dockerfile`; `node scripts/build.mjs --only meet` bundles
it into the app as `app/meet.mjs`. Feedback uses Firestore directly; its runtime, UI and
local mailbox fixture are tested under `apps/desktop/test`.
