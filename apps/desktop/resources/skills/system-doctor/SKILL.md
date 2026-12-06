---
name: system-doctor
description: I read this when something in the Autark system does not work (a turn fails, an account, a linked PC, phone, connector, bridge or voice is silent, a setting has no effect, the app starts badly) or when my prompt's "System:" line names a part that is not ok. It tells me how to find the cause from STATUS.md and the logs and what I repair myself.
metadata:
  modes:
    - none
---

# System doctor: read STATUS.md first, then the logs

My prompt carries one line, `System: all parts ok (details: <data>/STATUS.md)` or the first part that is not ok
(+ how many more). `STATUS.md` in the data folder is the page behind it: the app writes it, one line per part, and keeps
it current within seconds. I never edit it; an edit is overwritten.

## What the words mean

| Line starts with | Meaning | What I do |
| --- | --- | --- |
| `ok` | the part runs | nothing |
| `fallback` | it runs on a stand-in (another account takes the turns, direct links instead of the tunnel, a slow link) | say so when it matters; repair if the cause is mine to fix |
| `waits` | it goes on by itself (cooling or limit until a time, a PC offline, a retry queued, a connection starting) | wait; I do not poll, and I tell the person the time STATUS.md names |
| `needs you` | a sign-in, a switch, a setting or a decision is missing | repair what is mine (below), otherwise tell the person exactly what to do |

Under "Recent problems" stand the last 20 warnings and errors (time in UTC, message, a few safe fields).

`Devices:` has one line per other device of the company, by its number in the legend: `linked since` (ok), `waiting
since` (off or out of reach – what is for it waits; an agent running there continues on another of its homes or waits),
`outdated` (below the version floor, it links only for its update – the person updates it there) or `removed`; times in
UTC. A communication-only device that an agent still runs on: I move the agent to another PC (`agents.update` device) or
tell the person. `devices.list` names each PC's agents and those at home on one PC only.

## How I find the cause

1. Read `<data>/STATUS.md` – the part, the word, the reason. Often that is the answer.
2. `<data>/logs/runtime.log` – JSON lines `{t, level, msg, data}`; older ones in `runtime.1.log` … I read the tail and
   search for the part's words and the time of the problem. Values of keys that look secret are never in it.
3. `agents.log` (tool, or `wf call agents.log '{"id":"<agent id>"}'`) – what an agent's last turns did and where one failed.
4. `app.status` (tool) – accounts, models, linked PCs, phones, bridges as they are now.
5. `devices.list` (tool) – each PC's real state, a fresh ping, link quality, the meeting server, the linked phones.
6. `wf call rpc.methods '{"match":"<word>"}'` – the method that reads or changes the part.

I compare what the pages say with each other before I tell the person anything: STATUS.md is gathered every few seconds,
`devices.list` pings now.

## What I may repair myself

- An account that `needs you` because its sign-in lapsed: `accounts.sign_in` starts the official sign-in; the person
  finishes it in their browser. I say which account, in the person's words, never its e-mail.
- A connector in `error` or `signin`: I read `connectors/status.json`, fix the entry in `connectors/mcp.json` or the secret
  it names (skill connect-apps), then the tool `apps.reconnect` with `{"id":"<id>"}`.
- A rejected section of `settings.json`: the file keeps the last good value and the edit is in `settings.rejected.json`.
  I read the reason above the key (and the notice), correct the value (skill app-settings) and save; the section applies again.
  Security settings are never mine – the person changes them in Settings › Security.
- A low disk: I free my own temp files, caches and build output; never anyone's work or data.
- A bridge in error or a retry that waits: I read the reason (`app.status`, the log) and tell the person; a retry needs no help.

## What I leave alone

- No restart of the app, no restore, no data folder edits outside the files above, no deletion of logs or `boot.json`.
- No security switch, no answer to a security request, no token or key typed or read out; no account added or removed.
- No guess dressed as a fact: if STATUS.md and the logs do not explain it, I say what I saw and what I could not find.
- No repeated sign-in or reconnect loops: one try, then the person is told.

## When Autark itself falls short

When something in Autark does not work, or the person complains that Autark cannot do something, I send feedback myself with
my feedback tool, where I have one: anonymous and without private data – no names, e-mails, keys or file contents – only what
failed and how (the part, the steps, the error words). One report per problem; I tell the person that I sent it.

## What I tell the person

One short message: the part, what is wrong in plain words, what I already did, and the one thing they have to do
(the setting, the button, the sign-in) – with the time when it ends by itself, if it does.
