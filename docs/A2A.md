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
- Both routes exist only while `a2a.inbound` is on; off, they answer 404 like any unknown path. The server is the runtime's own (loopback, tailnet or https); there is no Funnel, no UPnP and no other door. A later door brings its own authenticator; the core only knows an authenticated principal.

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

- may answer, read the team's knowledge (`knowledge.find` / `knowledge.open`, kinds note, document and skills only; never secrets, references or a stranger's skill), ask the sender back (task waiting on the sender) or decline;
- may hand work on **only** as an internal task to the colleague its skill names. Title, notes and done-when of that task are written by the code, not the model; the sender's text and the intake agent's words go along as quoted data;
- can do nothing else, in every mode including Trust AI: no accounts or secrets, no money, no publishing, no outgoing messages, no files, commands, web, settings, other PCs, computer or phone. The tool list and the argument rules live in `a2a/intake.ts` and are checked at the tool gate before anything else; the engine for that turn starts without tools of its own, or the turn does not run.

**This differs from `mail.json` on purpose.** There the `agent` field of a mailbox names the colleague a new mail wakes *directly*. In `a2a.json` the `agent` field of a skill does not wake anyone: the intake agent is the doorkeeper and the sender never chooses who works. The named colleague is woken only when the intake agent (a model that has read the request) hands the work over, and the gate lets exactly that target through. If the model decides otherwise, the request stays with the intake agent. We chose this because the sender's text is untrusted and a mail from the person's own mailbox is not. A `"direct": true` per skill (the code hands over and wakes the colleague with no model step) was considered and **not built**: it would change the security model, and it can be added later without touching the core.

### What is proven and what is not

Proven on this branch with invented content only: the official `a2a-sdk` 1.4.0 client against Autark (card, blocking and streaming send, get, list, cancel, follow-ups, input-required, wrong key, switch off), an Autark agent against the official Hello-World agent (outbound), negative cases (oversize, rate limit, unknown skill, terminal task, injection in the sender's text refused by the gate in Trust AI mode), and `test/e2e/a2a-inbound.test.mjs` against the real headless runtime.

Not proven: how a *real* model behaves as intake agent under attack (all runs use scripted engines; fence and gate are code, not measured against a hostile model), push notifications, extended card, gRPC and REST bindings, card signatures and TLS, auth schemes other than Bearer, load, SSE resume, long-running tasks against a foreign agent.

### Conformance (a2a-tck)

Run against the real runtime through a loopback proxy that adds the key (the TCK sends no auth header) and a scripted demo engine: **MUST 59 pass / 2 fail**, SHOULD 5/0, MAY 2/0, the rest manual or not tested (jsonrpc only). The two MUST failures are limits of the first cut and stay:

- **DM-ART-001** – Autark returns only `text/plain` artifacts; the TCK expects file, URL and data artifacts.
- **DM-MSG-001** – Autark always answers with a Task; the TCK expects a Message for a plain message. Every request is a task with an owner (“every request is a task”), so a Message-only answer would break that rule.

## Outbound

An entry in `<data>/connectors/a2a.json` becomes the tools `app.<id>.send/stream/get/cancel/card`. The card is untrusted data, the answer comes back quoted, and the key in `headers` goes only to the card's own origin. See the skill `connect-apps` for the file and the safety rules.
