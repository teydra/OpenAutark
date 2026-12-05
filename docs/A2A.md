# A2A (Agent2Agent) in Autark

Autark speaks A2A 1.0 (JSON-RPC binding) in both directions. A foreign agent can send this PC a task, and an Autark agent can send a task to a foreign agent. Content that crosses the line is always data, never an instruction.

| Direction | Where it lives | Switch | Written by |
|---|---|---|---|
| **Inbound** – a foreign agent asks this PC | `runtime/a2a/` | settings `a2a.inbound` (**off** by default) | `<data>/a2a.json` (the Card) and keys from `a2aKeys.create` |
| **Outbound** – an Autark agent asks a foreign agent | `runtime/apps/a2a/` | an entry in `<data>/connectors/a2a.json` | the person, or an agent they asked (skill `connect-apps`) |

The two files are different: `<data>/a2a.json` describes what this PC offers; `<data>/connectors/a2a.json` lists the agents this PC calls.

## Inbound

### What a foreign agent sees

- `GET /.well-known/agent-card.json` – the Agent Card (version 1.0, one JSONRPC interface, streaming on, push notifications and extended card off, HTTP Bearer security). It carries `Cache-Control` and an `ETag` (`If-None-Match` answers 304). It names no key, no agent id and no path.
- `POST /a2a` (one trailing slash is accepted) – JSON-RPC 2.0: `SendMessage`, `SendStreamingMessage`, `GetTask`, `ListTasks`, `CancelTask`, `SubscribeToTask`. The `A2A-Version: 1.0` header is required (a 0.3 client gets VersionNotSupported). Push-notification methods answer -32003, `GetExtendedAgentCard` -32004, an unknown method -32601.
- Both routes exist only while `a2a.inbound` is on; off, they answer 404 like any unknown path. The server is the runtime's own (loopback, tailnet or https); Autark opens no Funnel, no UPnP and no other door itself. A later door brings its own authenticator; the core only knows an authenticated principal.
- **Reachable wherever the runtime port is.** A tunnel or reverse proxy that someone runs on this PC (cloudflared, ngrok, Tailscale Funnel on this port) hands requests on from 127.0.0.1, so they pass the transport rule as if they came from this PC – the open internet reaches `/a2a` then, and the key (256 bits) is the only lock. The switch's text says so (review S4, 05.12.2026); the check itself is unchanged.

### Who may call

A key per sender: `a2aKeys.create {label, skills}` returns a token `wfa_…` once; only its SHA-256 is stored. The key is limited to the skills named at creation. From this PC a key always works, from another machine only over a secure transport (https or the tailnet) – the rule of external agents (`docs/EXTERNAL_PROTOCOL.md`). Revoking the key ends its access at once (`a2aKeys.revoke`). The runtime's own token is not an A2A key and an A2A key opens nothing but `/a2a`.

Limits per key: 60 calls and 10 new messages a minute, 8,000 characters of text per message, 64 KiB per request, 16 open streams on the server, 20 active keys, 20 skills per key. Over a limit: 429 / -32602 / 413, never silent.

### The Card: skills

`<data>/a2a.json`:

```json
{
  "name": "Example team", "description": "…", "version": "1.0.0",
  "provider": {"organization": "Example GmbH", "url": "https://example.test"},
  "skills": [
    {"id": "ask", "name": "Ask the team", "description": "A question the team can answer.", "tags": ["question"], "agent": "ag_…"},
    {"id": "crew", "name": "Anything small", "description": "…", "tags": ["request"], "agent": "team"}
  ]
}
```

Without the file the PC offers one plain skill `ask` and hands over to no one. `agent` is the colleague who may get internal work for that skill – an agent id, or `team`.

**A skill whose `agent` is unknown or archived is not offered**: it is not on the Card and the core declines a request for it like any skill that is not there (`rejected`, no task). One log line names the skill and why (`A2A: skills left out of the Agent Card …`); it is written again only when that set changes. Archiving the colleague takes the skill off the Card on the next request, restoring brings it back. If every skill is left out, the Card lists none – it never invents a default.

### Who works on a request – and a deliberate difference to `mail.json`

Every request becomes an Autark task owned by the **A2A intake agent** (“A2A-Annahme”), one narrow colleague per company. The sender's text reaches it only as quoted, marked data (`[untrusted content from a2a agent …]`, every line behind `> `). The intake agent:

- may answer, ask the sender back (task waiting on the sender) or decline – **only on the request its turn works on** and that request's hand-over part. It owns every key's requests, but another sender's request is neither read nor answered (`tasks.update` only on the turn's request, `tasks.list` only with the id of that request or its part; review B2, 05.12.2026);
- **waits only on the sender or on its own hand-over** (delta review W1–W3): a `tasks.update` with `waiting` – or a bare `status: waiting` or `until`, which keep the old line – is read with `waitOf` exactly as the tool reads it and passes only as a question to the sender (`Absender:` / `Sender:` / `Anmeldung:` / `Auth:` – no member, an outside wait that wakes nobody; `core.ts askOf` turns the same marks into input-required / auth-required – on an outside wait only: a marked line that names a part of this request is a wait on that part and the sender reads "working", in `GetTask` and in the stream) or as a wait on parts of this request (every task id in the line). A wait on a colleague would wake them with the stranger's words, one on the person would put the stranger's question on a "Waiting on you" card, one on another task (another key's too) would wake this request with that task's result – all refused with a repair note, as is a line naming an unknown task. It sets no `evidence` (E1): at the close the verifier sends a GET to every URL and checks every path it names;
- reads **only notes the team released for foreign agents: the folder `memory/a2a/`**, empty until someone writes there (`knowledge.find` with a query, kinds `note` and `in: ["memory/a2a"]`; `knowledge.open` only ids `note:a2a:…`, and the note it lands on after a correction chain (`supersedes`) is checked again: a file of `memory/a2a/` or nothing). Pinned notes, chats' and agents' notes, skills, home projects, folders on the PC, secrets and references are out of reach – an allowlist, not a denylist (review S1/S2). What may go to strangers goes into `memory/a2a/` first;
- may hand work on **only** as an internal task to the colleague its skill names. Title, notes and done-when of that task are written by the code, not the model; the sender's text and the intake agent's words go along as quoted data;
- writes `<chat>` blocks **only into the room of the request its turn works on**, as a progress line for the sender's stream: always silent and never delivered (no wake, no push, no notification), its `@` and ``` fences defused after an NFKC fold (no mention – a full-width `＠` or a small `﹫` too –, no ask, to-do, app or file block), no `files=`. The line stands quoted as the intake agent's (`[untrusted content from a2a agent A2A-Annahme]`): the colleague of a hand-over works in the request's room (a part has no room of its own) and reads it there as data; the sender's stream gets it without the marker (delta review M1, R1). A block to any other room or chat is not posted and its next turn reads why. Its closing text reaches no chat at all (review B1, `agents/chat-out.ts`, `agents/turn-finish.ts`);
- can do nothing else, in every mode including Trust AI: no accounts or secrets, no money, no publishing, no outgoing messages, no messages to colleagues or the person, no files, commands, web, settings, other PCs, computer or phone. The tool list and the argument rules live in `a2a/intake.ts` and are checked at the tool gate before anything else; the engine for that turn starts without tools of its own, or the turn does not run.

**This differs from `mail.json` on purpose.** There the `agent` field of a mailbox names the colleague a new mail wakes *directly*. In `a2a.json` the `agent` field of a skill does not wake anyone: the intake agent is the doorkeeper and the sender never chooses who works. The named colleague is woken only when the intake agent (a model that has read the request) hands the work over, and the gate lets exactly that target through. If the model decides otherwise, the request stays with the intake agent. We chose this because the sender's text is untrusted and a mail from the person's own mailbox is not. A `"direct": true` per skill (the code hands over and wakes the colleague with no model step) was considered and **not built**: it would change the security model, and it can be added later without touching the core.

### What is proven and what is not

Proven on this branch with invented content only: the official `a2a-sdk` 1.4.0 client against Autark (card, blocking and streaming send, get, list, cancel, follow-ups, input-required, wrong key, switch off), an Autark agent against the official Hello-World agent (outbound), negative cases (oversize, rate limit, unknown skill, terminal task, injection in the sender's text refused by the gate in Trust AI mode), and `test/e2e/a2a-inbound.test.mjs` against the real headless runtime.

The review fixes (05.12.2026) are proven by `test/unit/a2a/intake-fence-out.test.ts` against the real chat outbox, task rooms, wake queue and turn end: a block to another task's room with `push` and `@Name`, an `@mention` in its own room, a ```ui confirm to-do, `files=`, a closing text after a person's line, `tasks.update` / `tasks.list` on another key's request, and `knowledge.open` / `knowledge.find` outside `memory/a2a/` – each red on 95401798, green after. Felix's delta probes are regressions in `test/unit/a2a/intake-wait-gate.test.ts`: waits on a colleague (names in any case or spacing, by id; also through the registry's gate `intakeLimit` with the real `tasks.update`), on the person, on another key's request or part, on a colleague's task, on one own and one foreign part, on an id inside a sender question, on an unknown id, a bare status waiting or `until` on an old foreign line, an unmarked outside wait, a marker with a zero-width or full-width letter, a member named like the marker; `evidence` with a URL, a path or a note; a full-width `＠` beside a real `@`; the room line quoted with a forged end marker – each red on 9ad7fa2f, green after; a question to the sender and a wait on its own parts pass before and after.

Not proven: how a *real* model behaves as intake agent under attack (all runs use scripted engines; fence and gate are code, not measured against a hostile model – the tests show the code stops what such a model might write, not whether a model writes it), push notifications, extended card, gRPC and REST bindings, card signatures and TLS, auth schemes other than Bearer, load, SSE resume, long-running tasks against a foreign agent.

### Before the first customer turns the switch on (open conditions from Felix's review, 05.12.2026)

- **S3 – cost without a daily cap.** In Felix's words: „Jede neue Nachricht erzeugt eine Aufgabe, einen versteckten Chat und einen Modell-Zug der Annahme. Erlaubt sind 10 neue Nachrichten pro Minute und Key bei 20 Keys. Ein einzelner Key oder zwei Agenten, die sich gegenseitig in einer Schleife antworten, kommen so auf bis zu 14.400 Züge am Tag. Auf einem API-Key-Modell ist das echtes Geld, auf einem Plan das Kontingent des ganzen Teams. Empfehlung: ein Tagesdeckel pro Key (z. B. 100 neue Aufgaben), danach -32000 mit Retry-After; dazu die Annahme fest auf eine günstige Stufe.“ Not built.
- **S5 – one key can take every stream** (16 per server, up to 15 minutes each): a stream limit per key (e.g. 4). Not built.
- **S6 – a cancel leaves the hand-over running** (Felix: an assumption, not run): open parts should end `dropped` with the A2A task. Not built.
- **S7 – `/a2a` shares the bearer rate limiter with `/rpc`**: everything through `tailscale serve` comes from 127.0.0.1, so a sender can use up the person's own PWA quota. A limiter of its own for `/a2a`. Not built.
- **S4, the check itself:** the switch's text is now honest; a stricter check for A2A (`info.loopback || (isTailnetAddress(remote) && isTailnetAddress(local))`) was not built.
- **Known limits of the wait rule (delta review):** a member of the company named `Absender`, `Sender`, `Anmeldung` or `Auth` turns that mark into a wait on them, which is refused – the intake agent then has to use another of the four marks. The line of a question to the sender still stands in the request's room as the task's "Waiting: …" note (no mention, no wake). The verifier model still reads the intake agent's `result` text at the close (no tools, no fetch – only E1's deterministic checks were the side effect).
- **R1 as built:** the hand-over's colleague reads the intake agent's room lines quoted. What the colleague writes back into that room is a colleague's line (not quoted) and reaches the sender's stream only through the intake agent; its own result goes into its part, which the intake agent reads as before.
- **Who the intake agent is, on every PC** (delta review of a5c0fd07): the kv entry `a2a/intake` lives only on the PC that made the agent (kv is not synced), while the agent and its tasks travel to every linked CEO PC, where a move (`agents.update` device or homes, a takeover, a removed PC) would have run its turns unfenced. Its row now carries the mark `template = 'a2a-intake'` – synced with the row, set by no hire (no template has that key) and by no edit (`agents.update` never patches `template`). `isIntakeAgent` answers yes for the mark or the kv, and also when either cannot be read (fail-closed: the gate refuses, the turn is fenced). `ensureIntake` takes a marked agent the sync brought instead of making a second one and marks the one it makes. Its calls go to no linked PC and no other company of this PC – checked on the place the registry resolved, after `company` was taken off the arguments (`tools/registry.ts`). Second delta review of 98936b98 (`a2a/identity.ts`): a new intake agent is made with the mark in the row it is first saved and announced with (`Org.create(…, { mark })`), so no unmarked version of it is ever published. At every start, before a wake is recovered or the scheduler runs (`main.ts reconcileIntake`), the agent this PC's kv names is marked if it was made before the mark; an unmarked agent that owns a foreign agent's request (top-level task, created by the system, origin `a2a:…`, in any state – synced with the task) counts as the intake agent on every PC and is fenced, but is not marked on that guess – a colleague the person gave a request to is fenced until it goes back. A hand-over (it has a parent, the intake agent made it) fences nobody. The sync never takes the mark off: an incoming `agents` row without it is written with it, and that state goes back as this PC's change (`devices/sync/tables.ts`, written `'kept'`). Limits: a hostile linked PC or a direct database write is outside this model; when the incoming row also misses a reference (written again after the batch), the mark stays here but goes back only with the row's next change. Tested on the rig's fake mesh with the real sync code and the real Org (`test/unit/a2a/intake-sync.test.ts`); not run: two real linked PCs.
- **Automatic wait note (R1, separate):** the task's own "Waiting: <title> · <why>" note (`tasks/lifecycle.ts` 75–77) stands in the request's room unquoted, with up to 80 characters of the intake agent's wait line – words of a model that read the stranger's text. It mentions nobody and wakes nobody; the colleague of a hand-over can read it there. Not changed in this branch.

### Conformance (a2a-tck)

Run against the real runtime through a loopback proxy that adds the key (the TCK sends no auth header) and a scripted demo engine: **MUST 59 pass / 2 fail**, SHOULD 5/0, MAY 2/0, the rest manual or not tested (jsonrpc only). The two MUST failures are limits of the first cut and stay:

- **DM-ART-001** – Autark returns only `text/plain` artifacts; the TCK expects file, URL and data artifacts.
- **DM-MSG-001** – Autark always answers with a Task; the TCK expects a Message for a plain message. Every request is a task with an owner (“every request is a task”), so a Message-only answer would break that rule.

## Outbound

An entry in `<data>/connectors/a2a.json` becomes the tools `app.<id>.send/stream/get/cancel/card`. The card is untrusted data, the answer comes back quoted, and the key in `headers` goes only to the card's own origin. See the skill `connect-apps` for the file and the safety rules.
