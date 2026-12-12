# Scope: whose a piece of data is

Rebuild A, step 0 (12.12.2026). Today this **only tags**: nothing is hidden or allowed by it. Step 4 turns a scope into a key.

## The type and the rule

- `Scope` = `company` or `user:<n>` (the human's user number). One home: `shared/model/scope.ts`. No area declares its own.
- `scopeOf(db, row)` (`runtime/scope.ts`) says what **today's** visibility says: what every member's PC gets is the
  company's; what only one person's devices get is theirs.
- A turn acts for one **principal** (`runs.principal`). A person's line makes that person the principal. Parts, wakes,
  handed-on tasks and reminders inherit the principal of the turn that made them. Monitors, watches, events and
  anything unmarked are the company's.
- Three places put work under a principal, so no caller passes it along: the dispatcher (a turn and its after-work), an
  RPC call, an agent's tool call.

## Rows that fit neither scope (input for step 4's migration)

`scopeOf` answers `undefined` for the first two and has no kind for the others.

| Row | Why it fits neither today | Where it gets decided |
|---|---|---|
| 1:1 between two people | Two humans, and no company chat: it is theirs, both of them. | DESIGN D4: sealed to both (step 4). The type has no scope for two. |
| Chat of several people that is no company chat (people's own group with a member) | More than one human, but not every member may read it. | step 4 (B) |
| App-owned chat without one human (`settings.system`) | Belongs to the app, not to the company or a person. | step 4 |
| Stored files | One blob can be attached in several chats (identical bytes are stored once): the scope is the referencing row's, not the file's. | step 4 (sealing per piece) |
| Settings | One file today mixes company, user and device keys. | step 1 (one scope per key in the schema) |
| Vault secrets, plan logins, API keys | Only CEO users' PCs or the PCs that share a plan get them; no owner is stored. | step 2 (owner, "share with the company") |
| Calendar connections and private events | No owner is stored yet. | C step 1 |
| Memory notes, context items and other derived data | No record of what they were derived from; tagged as the company's for now. | D |
| Side pane tabs, read marks, the calendar writer record | A person's own PCs only, per device and not a shared row. | step 4 |
| Agent home projects, browser sign-ins | Only the agent's homes hold them: a device rule, not a person's or the company's. | step 4 |
| Push subscriptions and their keys, data files | CEO users' PCs only; no owner is stored. | step 4 |

## Where the principal is not carried yet

These run as the company. None matters while scopes only tag; each needs an answer before step 4.

- A task has no principal of its own: one that starts later (`at`, `after`) wakes under whoever triggers it then.
- What agents do after a call ends (what the person says during a call does carry them).
- A tool call a linked PC sends as a guest (its run's principal is not sent).
- Runs received from another PC (the ledger wire names its columns; `principal` is not one of them).
