---
description: "I open this before I build a view, script, bridge or integration on the app – RPC and events, message and chat formats, export, sizes, agent folders, side-tabs.json and the tab areas, pages/<name>.html with wf.rpc."
---

<!--
minApp: 0.3.76-beta.10
-->

# Building on this app

The app's data are plain files and everything its window can do is one RPC call, so a new channel, a bridge or a nightly
report is a small script on these same surfaces. A dashboard or a start page, on PC, phone and in the browser, is a plugin: a
folder in `<data>/plugins`, page `autark/plugins`. `<data>` is the folder of `runtime.json`; its `README.md` maps every entry.

## Calling the app
`runtime.json` holds `{port, token}` while the app runs. `POST http://127.0.0.1:<port>/rpc` with
`Authorization: Bearer <token>` and `{"id":1,"method":"…","params":{…}}` answers `{"id":1,"result":…}` or `{"id":1,"error":…}`;
`wf call <method> '<json>'` does the same (in Windows PowerShell the params go on stdin: `'<json>' | wf call <method> -`).
The port changes per start, so I read the file each time.

**What exists:** `wf call rpc.methods` lists every method with its params and who can call it;
`'{"match":"chat"}'` narrows it and spells out the types.

**Events:** `GET /events?topics=chats,chat:<id>,tasks,org,providers,system` with the same header is a stream of
`event: <name>` and `data: <json>` lines, starting with `event: ready`. `message.created` and `message.updated` on
`chat:<id>` are what a bridge follows; a dropped stream is normal when the app restarts, so I listen again after a pause.

## Chats and messages
- `messages.send`: `conversationId`, `body`, and optionally `attachments`, `mentions`, `replyTo`, `priority`, `silent`, `clientId`
  (the same `clientId` again sends nothing twice, so retries are safe).
- A message as events and `messages.list` give it: `id`, `conversationId`, `seq`, `authorId`, `authorKind` (human, agent,
  external, system), `kind` (text, answer, status, task …), `state` (`final` once finished), `silent`, `body`,
  `attachments [{fileId, name, mime, size}]`, `mentions`, `replyTo`, `createdAt`; on `/events` also `author {id, kind, name}`.
  A bridge forwards finals of kind text or answer; the rest is the chat talking to itself.
- Chats as files: `chats.export` (`conversationIds`, `dir?`; `wf export <chat…> [--dir <folder>]`) writes each chat fresh
  from the database as `<title>-<id8>/` with `chat.json` and `messages/YYYY-MM.jsonl`, its files as `files/<sha256>`.
  The database is the one place chats live; I read and search them with my chat tools. Two such folders of one chat
  (the same `id` in `chat.json`, say from two PCs) join by message `id`: each line once, the later `editedAt` wins,
  ordered by `createdAt` – every PC counts its own `seq`.

## Sizes
One `POST /rpc` carries up to 6 MB and 600 calls a minute; larger files go through `files.uploadChunk`.

## Settings and agents
- `settings.json`: every setting with its comment; page `autark/settings`. Models and providers: page `autark/models-and-providers`.
- `agents/<id>/`: `SYSTEM.md` (applies at once), `agent.json`, `skills/<name>/SKILL.md`, `context.md` (what was sent and answered, appended each turn).
  `agents/README.md` says who is who. `agents.list`, `agents.create`, `agents.update` are the same over RPC.
  A folder no agent in `agents.list` owns is an archived agent's: `agents.list` with `includeArchived` names it, `untouched`
  when it never worked here (a first-run Manager retired when its PC joined) – its folder stays for a restore.
- Connected tools: `connectors/mcp.json` and `mail.json`; page `autark/connected-apps`. The look: `theme.css`; page `autark/look`.
- Memory: Markdown in `memory/`; skill `memory`. Skills: `<workspace>/skills`, `agents/<id>/skills`; skill `skills`.

## Browsers and the tab areas
- `side-tabs.json` is the tabs of the global pane at the window's right (`global`) and of each chat's area beside its
  messages (`chat:<id>`): `{"version":2,"spaces":{"global":{"shown":"<id>","tabs":[…]},"chat:<id>":{…}}}`.
  A tab for a chat's work – a page, file, folder or media – I put in that chat's space (`chat:<id>`, the id in
  `## This chat`), so everyone in the chat finds it there; `global` is the person's own across chats. A website tab I did not open stays in the list: removing its entry would close it.
  I also have my own area on my agent page (`agent:<agent id>`), which I keep myself – e.g. notes or a
  file I want the person to find there; `browser.show` with `where: 'agent'` puts a page in it.
  A tab is `{"id":"web-…","url":"…"}` or a panel `{"id":"tasks","panel":"tasks"}` (the Tasks page). When I edit the file, the window follows.
  With linked CEO PCs every area is the same on all of them and on the phone: a website running on another PC is a
  panel `{"id":"remote:<device>:<web id there>","panel":"remote","device":"<device id>","tab":"<web id there>","url":"…"}`
  (its live picture; closing it closes the page on its PC), and a file, folder or media tab of another PC keeps its form
  with `"device":"<device id>"` (id `file@<device>:<path>`) – it reads and writes there. Without `device` a tab is this PC's.
- Pages in those tabs, with the logins the person made in them (one sign-in for every area): `browser.*` with `where: 'chat'` or
  `'global'`. My own browser is `where: 'own'`; `browser.list`, `browser.subscribe`, `browser.navigate` and `browser.input` watch and steer it over RPC.
- Passwords saved in the person's other browsers come into the secrets catalog through that browser's export and `secrets.import`.

## Pages: my own view in the app
A file `<data>/pages/<name>.html` (or `.js`, a module in an empty page) is at once a row on every tab area's "+" page and opens as a
tab. Editing it reloads the open tab; deleting it removes it. It runs in a frame of its own with `wf` ready:

```html
<!doctype html>
<style>body { font: 14px var(--wf-font); color: var(--wf-fg); }</style>
<h3>Open tasks</h3><ul id="list"></ul>
<script>
  async function draw() {
    const tasks = await wf.rpc('tasks.list', { status: ['open'] });
    list.replaceChildren(...tasks.map((task) => Object.assign(document.createElement('li'), { textContent: task.title })));
  }
  wf.ready.then(draw);
  wf.listen('task.upserted', draw);
</script>
```

- `wf.rpc(method, params)`: the calls that `rpc.methods` marks with `page`. They read: tasks, a chat's lines (`messages.list`),
  agents and their runs, people, files, media, skills, models and usage. Every other call rejects with a message that says so.
  What is said, written, answered or decided here stays the person's, so a button of the page leads them there:
  `wf.openChat(id)` and `wf.openTask(id)` show that chat or task in the main window, `wf.open('#/settings/models')` any other place.
- `wf.listen(event, fn)`: `task.upserted`, `task.removed`, `message.created`, `message.updated`, `message.removed`, `agent.upserted`,
  `agent.activity`, `run.upserted` and the changes of the other things a page reads. A chat's messages come for the chat that
  is open, and `wf.rpc('events.subscribe', { topics: ['chat:<id>'] })` adds another.
  `wf.state.get()` and `wf.state.set(value)`: a small state kept per page.
  `wf.theme` and CSS variables such as `--wf-fg` follow the app's look; `wf.chart(element, spec)` draws a small chart.
- The frame loads and fetches what it likes, so a chart library from a CDN works, and so does an API that allows other
  origins (the frame's own is opaque). `wf.open(url)` opens a link in a tab of the same area; like every `wf.open…` it rejects with
  the reason when it cannot. A plain `<a href>` stays where it is and an inner frame shows no website, so a site goes in a tab.
- `side-tabs.json` can open one: `{"id":"page:<name>","panel":"page","name":"<name>"}`. Pages are for the desktop window;
  what the person wants on the phone too, or first thing in the morning, is a dashboard (`autark/plugins`).

I check a new page by opening it and looking at a screenshot, then tell the person where it is.

## Keep this skill true
When I build something here and find a field or limit missing above, I add it: the next agent starts where I stopped.
