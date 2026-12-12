# Scope: whose a piece of data is

Rebuild A, step 0 (#716, 12.12.2026). Today this **only tags**: no migration, no stored column, nothing hidden or allowed by
it, and no code reads a tag for visibility. Step 4 turns a scope into a key. Who a run acted for (`runs.principal`) is **not
here**: it lands separately (0P) and nothing may rely on it before.

## The type and the rule

- `Scope` = `company` or `user:<n>` (the human's user number). One home: `shared/model/scope.ts`. No area declares its own.
- `scopeOf(db, row)` (`runtime/scope.ts`) returns a scope **only where today's audience is proven**: every human of the
  company (the owner and each person not revoked) or exactly one human. Otherwise `undefined`. It never answers `company`
  by default: an unknown row, id, kind, perspective or member is `undefined`.
- The audience is not copied: a chat asks `people/access.ts` `chatAccess`, a task asks `readsTask`, each for every human of
  the company; the owner (`human`) reads what the owner's PC holds. The caller must treat `undefined` as "no tag yet",
  never as company and never as permission.
- `userScopeOf(db, ref)`: the scope of a human by record id (`human` = the owner, a `per_…` id); none without a user number.

## What is tagged today

| Row | Tag | Why |
|---|---|---|
| Chat and its message stream | company when **every human** reads it **from its first message**; the one human who is its only reader; else unresolved | `companyChat` is a **CEO-only** rule: a CEO reads every company chat, an employee only as a member from the join (unless the chat shares its history). A group an employee is not in, a reader who joined later, or a CEO who reads only from when it stopped being the owner's own, is not "all members" – unresolved. |
| Task | company when every human `readsTask`; the owner alone for the owner's own to-do; else unresolved | A task lives in no chat: its room (its own or its quest's) and its maker/assignee decide, plus a CEO's company tasks. A past room member, `owner`, or an unknown person in its fields: unresolved. |
| Calendar event or source | by its stored `owner_id` – see Calendar | |
| Agent, space, person (directory rows) | company, when the row exists | See "Directory vs gates". Not derived from run data; no memory or derived row is tagged. |

Always unresolved: an app-owned chat (`settings.system`), a people's own chat (`settings.peopleChat`), a chat with a past
member, a bridged outside contact (`ext:…`) or an unknown member, chat, message and task tags on an employee's PC (where `human` is the
employee, `devices/sync/home.ts` `isSeat`), and anything whose people cannot be read.

## Calendar

- `calendar_sources` and `calendar_events` already store `owner_id`; pass it to `scopeOf(db, { kind: 'calendar', ownerId })`.
  This does not change Calendar's own read rules (`calendar/members.ts`, sources).
- A human owner gives that person's scope. `human` means the person on **this PC** (`selfNumbers` user), so a member's PC
  gives its member; without a local user number it is unresolved. `owner` and `per_…` resolve through their user record.
- An agent gives company **only if the `agents` row exists**; a `room:<slug>` gives company **only if a connected
  calendar source carries that owner** (rooms exist as sources). An unknown agent or room, a person with no user number
  or an unrecognised owner is unresolved, not company.
- Calendar AI-provider consent (C's agent door, planned): one row per user and provider company, scope the user's,
  resolved from the stored user record id with `userScopeOf`. Imported, legacy or missing consent rows grant nothing.

## Directory vs gates (for B)

- **Directory/profile rows** – who is in the company: name, picture, role, manager, model line – are company rows
  by design. `scopeOf` for `agent` / `space` / `person` is company when the row exists, `undefined` otherwise. That is
  all B may read from it.
- **Run/work gates** are separate decisions in `people/access.ts`: `mayUseAgent`, `visibleAgents`, `maySeeSpace`,
  `readsTask`, `chatAccess`. A tag never replaces them and they are not derived from a tag.
- **Group audience:** DESIGN says a group chat is company scope. Today that holds only where the audience above is
  proven; a group some humans cannot read is `undefined`, and no screen may imply otherwise from this tag. Making every
  group's audience provable is step 4's key, not this step's.

## Pending (not built, nothing may assume it)

- **Run attribution (0P):** `runs.principal`, a person's line as principal, inheritance by parts, wakes and handed-on
  tasks, tool calls and RPC. There is no run label, getter or "no run means company" fallback here. D skips sources whose
  scope is `undefined`.
- **Audiences that cannot be represented:** a 1:1 between two people (sealed to both, D4: the type has no scope for two);
  a group of some humans only; a chat whose readers change over its history; people's own chats; bridged contacts.
- Imported, legacy or missing rows (a row with no known owner, an id that resolves to nothing) grant nothing and get no tag.

## Rows that fit neither scope today (input for step 4)

| Row | Why | Decided in |
|---|---|---|
| 1:1 between two people | Two humans: the type has no scope for two. | DESIGN D4 (step 4) |
| Chat of some humans only; a chat whose audience changed over time | Not every human, not one. | step 4 (B) |
| App-owned chat (`settings.system`) | Belongs to the app. | step 4 |
| Shared chat notes | Check note readers separately before equating them with message readers. | step 4 |
| Stored files | One blob can be attached in several chats; the scope is the referencing row's. | step 4 |
| Settings | One file mixes company, user and device keys. | step 1 |
| Vault secrets, plan logins, API keys | No owner stored. | step 2 |
| Memory notes, context items and other derived data | No record of what they were derived from, so no tag. | D |
| Side pane tabs, read marks, the calendar writer record | A person's own PCs only, per device. | step 4 |
| Agent home projects, browser sign-ins | A device rule. | step 4 |
| Push subscriptions and keys, data files | No owner stored. | step 4 |

## What B, C and D can use now

- **B:** directory/profile rows (`agent`/`space`/`person` → company). Chat scopes where `scopeOf` answers; treat `undefined`
  as "not tagged". No tag as a gate.
- **C:** Calendar owner → scope as above; `userScopeOf` for per-user consent rows; task scopes where `scopeOf` answers.
- **D:** only sources with a scope; skip `undefined` ones. Nothing about who a run acted for until 0P.
