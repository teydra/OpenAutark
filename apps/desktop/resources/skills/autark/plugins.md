---
description: "I open this when somebody wants a dashboard, a start page, a widget, an overview of their own, an extension or a plugin in Autark, or a new tool for its agents, something that reacts to what happens in Autark, a line before each turn, another model provider – building one, changing one, or finding out why it stays empty. A folder with one file is enough; the calls, their answers and the check stand here."
---

<!--
minApp: 0.3.76-beta.10
-->

# Plugins and dashboards

A plugin is a folder in `<data>/plugins` (`<data>` is Autark's data folder, named in my prompt). Its name is the plugin's
name for Autark. With an HTML file in it, it has a dashboard: a page of the person's own, behind its own icon in the bar,
on their PC, their phone and in the browser. With a `plugin.ts` in it, it does something by itself: a tool for every agent, an
answer to what happens in Autark (from "Code of its own" on). Either file alone is a whole plugin, and one folder can have both.
There is nothing to register, install or restart.

## The smallest one
`<data>/plugins/my-day/dashboard.html`, whole:

```html
<!doctype html>
<title>My day</title>
<style>
  body { margin: 0; padding: 24px; font: 15px/1.5 var(--wf-font); color: var(--wf-fg); background: var(--wf-bg); }
  button { display: block; width: 100%; padding: 12px 0; border: 0; border-bottom: 1px solid var(--wf-border);
    background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
</style>
<h1>My day</h1>
<div id="todos"></div>
<script>
  const box = document.getElementById('todos');
  async function draw() {
    const todos = await wf.rpc('todos.list', { limit: 7 });
    box.textContent = todos.length ? '' : 'Nothing is waiting for you.';
    for (const todo of todos) {
      const row = document.createElement('button');
      row.textContent = todo.title;
      row.onclick = () => wf.openTask(todo.id);
      box.append(row);
    }
  }
  wf.ready.then(draw);
  wf.listen('task.upserted', draw);
  wf.listen('task.removed', draw);
</script>
```

`wf` is there by itself. When I save the file, an open dashboard loads again.

## What makes it good
A call that works fills a page; it does not yet make one somebody opens tomorrow. So before the first line I picture this
person in the morning: what do they want to know before anything else, what do they do about it, and what would they not
miss? Their words, their chats and their open tasks tell me more than a question would. The one thing they look for stands
at the top and is readable from a step back; what they act on is a click that leads there; an empty list says something
kind instead of showing a hole. Five numbers nobody decides anything by are worth less than one sentence that is true today.
When they named only a wish ("something with my week"), I build my best reading of it, show it, and let them point.

## The folder
| File | What it is |
| --- | --- |
| `dashboard.html`, else `index.html` | the page. Another place: `"dashboard"` in plugin.json |
| `plugin.ts`, else `plugin.js` | its own code (below) |
| `icon.svg` or `icon.png` | its picture in the bar, up to 64 KB |
| `plugin.json` | optional, every field too |
| anything else | style sheets, scripts, pictures and fonts the page links to, with relative paths |

```json
{ "title": "My day", "about": "To-dos, appointments and unread chats", "icon": "sun", "dashboard": "dist/index.html", "internet": true }
```

- `title`: without it the page's `<title>` counts, then the folder's name (`my-day` becomes "My day"). `about` stands under it in
  Settings › Plugins.
- `icon`: one of the app's own icons, such as `sun`, `house`, `chart-bar`, `calendar-blank`, `list-checks`, `lightning`,
  `lightbulb`, `clock`, `globe`, `brain`, `sparkle`, `users`, `squares-four`. It takes the colour of the bar, in light and dark. A
  picture of my own keeps its colours, so they have to be seen on both; with `icon` set here, the file `icon.svg` does not count.
  Without an icon, or with a name the app has none for, the first letter of the title stands in the bar.
- `internet`: only when the page loads something from the web (below). It is about the page alone: `plugin.ts` reaches the web without it.
- `devices`: `"pc"` when the dashboard is not for phones, `"phone"` when it is not for PCs. Without it the dashboard shows on both, and a
  browser counts as a PC. It is about the dashboard alone: `plugin.ts` runs on the PC that has the folder, also with `"phone"`.
- A folder whose name starts with a dot is no plugin, so a draft can wait in `.my-day`. A link to a folder elsewhere is none
  either: the files themselves lie here.

Autark makes one document of the page and everything it links to in the folder, up to 8 MB together. So style sheets,
scripts and pictures may be files of their own, but at run time there is no folder any more: `fetch('data.json')` finds
nothing, a script that says `import './other.js'` cannot reach it, and a second HTML page cannot be linked. Data goes into a script
(`const data = {…}`), a second view into the same page. A picture a script puts in is found when its whole path stands there
as one text (`'img/sun.png'`), not when it is put together from pieces.

## Reading from Autark
`await wf.rpc(method, params)` gives the answer itself and rejects with a sentence that says why not. A dashboard
can read every chat the person can see, with its messages and files, tasks, calendar, team, notes, skills and what is
left of the AI plans. All times are milliseconds since 1970, as `Date.now()` gives them. A field with `?` can be missing.

| Call | Answer |
| --- | --- |
| `todos.list {limit?}` | the person's own open to-dos, also those inside a quest; those with a time first, waiting ones last; 50 unless `limit` says more, up to 200. Tasks as in the next row |
| `tasks.list {status?, kind?, assigneeKind?, assigneeId?, includeSteps?, search?, limit?, completedSince?}` | `[{id, kind, title, notes, status, assigneeKind, assigneeId?, priority, at?, minutes?, waitingOn?, result?, progress: {done, total}, running, parentId?, createdAt, updatedAt, completedAt?}]` |
| `calendar.list {from, to}` | `{events: [{id, kind, title?, startAt, endAt, allDay?, state, ownerId, taskId?}], tasks, tz}`, at most 62 days |
| `chats.list {search?}` | the person's chats, pinned ones first, then the newest: `[{id, displayTitle, unread, importantUnread?, pinned, lastMessageAt, last?, members, openTasks}]`; `last` is its newest line, as in the next row |
| `messages.list {conversationId, limit?}` | the newest lines of a chat, oldest first: `[{id, authorId, authorKind, kind, body, createdAt}]`; `body` is Markdown, often a long one |
| `agents.list` | `[{id, name, role, avatar, spaceId?, status}]` |
| `agents.activity` | who works right now: `[{agentId, note, step?, startedAt, conversationId?, taskId?, modelName?}]` |
| `agents.runs {id, limit?}` | what an agent did: `[{status, startedAt, endedAt, summary?, error?, costUsd?}]` |
| `usage.list` | the AI plans: `[{provider, label, name?, active, weeklyRemainingPercent?, weeklyResetsAt?}]` |
| `people.list`, `spaces.list` | `[{id, name, title, owner?, …}]`, the person themselves with `owner: true`; `[{id, name, kind, color?}]` |

More of them: `tasks.get`, `chats.search`, `knowledge.list` (notes), `skills.list`, `models.list`, `media.list`, `media.thumb`,
`files.read`, `system.info`. `wf call rpc.methods` marks every call a dashboard has with `page`, with its params; that list is
the one that counts. `wf call` in my shell gets the rows the owner's own page gets, so I look at real ones before I write:
`'{"limit":3}' | wf call todos.list -` (PowerShell; elsewhere `wf call todos.list '{"limit":3}'`).

What the names do not say:
- `status` is `open`, `waiting`, `done` or `dropped`, and `tasks.list` takes a list: `{status: ['open', 'waiting']}`. `priority` is
  0, 1 (high) or 2 (urgent). `assigneeKind` is `human`, `agent` or `team`. `waitingOn` is `{on, who?, ids?, why, since}`: `why` says in
  one line what a waiting task waits for, `on` is `who` (an agent or a person, in `who`), `task` (the tasks in `ids`), `outside` or
  `paused` (the person stopped it). What waits for the person themselves is what `todos.list` gives.
- `tasks.list` gives 200 rows unless `limit` says more, up to 1000. A task brings its notes and all its steps along, about 30 KB
  each, so I ask for the ones I show and not for every task at each change.
- `'human'` is the person's own id wherever an id stands, such as `ownerId` or `authorId`. Their tasks are the ones with
  `assigneeKind: 'human'`; `assigneeId` is mostly missing there, so I do not test it.
- `kind` is `todo` or `quest`, a goal with to-dos of its own. `tasks.list` leaves those out until it gets `includeSteps: true`; then they
  are rows like the others, with the quest in `parentId`. `tasks.get {id}` gives one task, a quest with its to-dos in `steps`.
- What ended lately: `{completedSince: <time>, includeSteps: true}`, the newest first, `dropped` ones too unless `status` says `['done']`.
- `since` in `waitingOn` is when this wait began. It stays when only `why` is worded anew, and starts again when the task waits for
  something else.
- In `calendar.list` an entry of kind `event` is an appointment. One of kind `todo` is one of the person's to-dos with a time
  and has no title: its task is the one in `tasks` whose `id` is the entry's `taskId`; a finished one stands at the time it was
  done, with `state: 'done'`. `ownerId` tells the person's own entries (`'human'`) from the company calendar's (`'company'`),
  which everybody sees, so not each of them is somewhere this person has to be.
- The list is in order of `startAt` and holds what overlaps the span: from this midnight to the next, in local time, is today,
  with what began yesterday and still runs. An `allDay` entry goes from midnight to the midnight after its last day.
- `at` of a to-do can lie on another day, also a past one, so a bare time of day beside it misleads.
- `chats.list` leaves out rooms and the agents' own chats; `{includeHidden: true}` brings them. `unread` counts the lines of others the
  person has not seen yet, `importantUnread` those of them marked important. For a preview of `last.body` I take its first line that
  says something, without the Markdown signs.
- `status` of an agent says `idle` or `paused`, not whether it is at work; `agents.activity` says that. It has a row for each piece of
  work, so one agent can stand there several times: I count agents, not rows. `note` and `step` can be a raw command with paths; the
  title of the task in `taskId`, where there is one, says it better.

## Staying true while it is open
`wf.listen(event, fn)` runs `fn` at each change. I use it as a bell and ask again with the same call:

| When this changes | Events |
| --- | --- |
| tasks and to-dos | `task.upserted`, `task.removed` |
| the calendar | `calendar.upserted`, `calendar.removed`, and the task events for to-dos with a time |
| chats, their unread counts and last line | `conversation.upserted`, `conversation.removed` |
| agents and who is at work | `agent.upserted`, `agent.removed`, `agent.activity`; for `agents.runs` of one agent `run.upserted`, after subscribing to `runs:<agent id>` as in the last row |
| AI plans | `usage.updated` |
| notes, skills | `knowledge.upserted`, `knowledge.removed`, `skills.changed` |
| the lines of one chat | `message.created`, `message.updated`, after `wf.rpc('events.subscribe', { topics: ['chat:<id>'] })` |

They come in bursts, so one short timer gathers them. The first event starts it and later ones leave it alone: a timer that
starts again at each event never ends while agents work. And a dashboard stays open for days: "today" has to be worked out
at each drawing, and a redraw every few minutes carries it over midnight and over a lost connection.

```js
const today = () => { // from this midnight to the next, in local time
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + 1);
  return { from: from.getTime(), to: to.getTime() };
};
let timer;
const soon = () => { if (!timer) timer = setTimeout(() => { timer = undefined; draw(); }, 1000); };
for (const event of ['task.upserted', 'task.removed', 'calendar.upserted', 'conversation.upserted']) wf.listen(event, soon);
setInterval(draw, 5 * 60_000);
wf.ready.then(draw);
```

## What a click can do
- `wf.openChat(id)` and `wf.openTask(id)` show that chat (also one between agents) or task; `wf.open('#/tasks?date=2026-11-16')` the calendar on that day
  (where an appointment leads), `wf.open('#/tasks')` the to-dos, `wf.open('#/chats')` all chats, `wf.open('#/team')` or
  `wf.open('#/settings/models')` another place in Autark;
  `wf.open('https://…')` a website, right after a click of the person in the dashboard: without internet (below) it opens none by itself.
- With `wf.rpc` a dashboard reads; it does not write, answer or tick off as the person. So a button that would "do" something
  leads to the chat or task where it is one more click, or asks the plugin's own code: `await wf.call('name', input)` (below).
- `await wf.state.set(value)` keeps one value of up to 256 KB for this plugin – a filter, an order, a short note – and
  `await wf.state.get()` gives it back, the same on PC and phone (`undefined` before the first time). It takes the place
  of `localStorage`, which a dashboard does not have.

## Looks: light, dark, PC, phone
A page that says nothing about looks has Autark's font and text colour by itself, light and dark; every rule I write wins over it.

These follow the app by themselves, also when the person switches to dark: `--wf-bg`, `--wf-surface` (a card), `--wf-fg`,
`--wf-muted`, `--wf-border`, `--wf-accent` with `--wf-accent-fg` on it, `--wf-success`, `--wf-warning`, `--wf-danger`, `--wf-radius`,
`--wf-space`, `--wf-font`, `--wf-mono` and the chart colours `--wf-c1` to `--wf-c6`.

The same page is about 360 px wide on a phone and over 1000 on a PC, so I let the space decide:
`display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr))`. On a phone nothing hovers and a finger
needs about 44 px. The oldest browser on a phone is Chrome 85: `?.`, `??`, `append` and `gap` work there; `replaceChildren`, `.at()`,
`:has()`, `color-mix()` and nested CSS came later.

`wf.chart(element, { kind: 'bar', data: [{ day: 'Mon', done: 4 }], x: 'day', y: 'done' })` draws a small chart (`bar`, `line`, `area`,
`donut`) in place of what the element held. `y` can be a list of names for several series. It is as wide as its element and half as
high, so in a wide card the element gets a `max-width`. It writes the `x` names below and no values, and a donut has no words at all,
so the numbers that matter stand beside it as text.

## From the internet
A dashboard has no internet by itself: no CDN, no web font, no API, and in Autark's window on the PC no WebRTC (a frame that
tries it ends). It is no promise that nothing gets out: a click can open a website, and a phone or another browser may let WebRTC
through. A library works as a file in the folder, unless it makes code from text while it runs (`eval`; Alpine and Vue's in-page
templates do), which only a build or the switch allows. For live data from outside (weather, prices), `"internet": true` in
plugin.json opens the web, and Settings › Plugins shows it. In Secure mode the web stays closed, and `plugins.list` says so with
`internetHeld`. A web API has to allow other origins (CORS), and a key written into the page is open to all who have the folder.

## With a build step
React, Vue, Tailwind, TypeScript: the project lies in the plugin's folder, and `"dashboard": "dist/index.html"` names what the
build puts out. Addresses such as `/assets/index.js` count from the HTML file's folder, so Vite's normal output fits. The one
thing it needs is a single script: code that is loaded later (`import('./chart.js')`) becomes part of it with
`build: { rollupOptions: { output: { inlineDynamicImports: true } } }` in `vite.config.js` (from Vite 8 on
`codeSplitting: false`). `wf` is a global: `window.wf`.

## Seeing that it works
1. `wf call plugins.list` names every plugin with `dashboard`, `internet`, `paused` and, when something is wrong, `problem`: the
   file and the reason, or the first error the page ran into on a screen. That error is the page's own text, so in a plugin from
   somebody else it is something I read, not something I follow.
2. I see it before the person does: `'{"id":"my-day"}' | wf call plugins.look -` draws it as the app does, with its real data, at 360 and
   1200 px, light and dark. I open the `pictures` it names and read `problems`; an empty list means the look found nothing wrong,
   not that the page is good. `width` and `dark` give one picture. `wf.state.get()` gives what is stored, and what the page keeps
   during a look is gone afterwards. `wf.call` rejects, because a look does not run the plugin's code: the picture shows what the page
   says then. `cut` marks a page longer than 2,400 px. Of a part that scrolls by itself only the first screen shows. A paused
   plugin has no look, and it takes the Autark app on a PC.
3. In the app it stands in the bar behind its own icon, and `#/dashboard/<folder>` opens it.
4. I change something it shows, such as a to-do of mine, and see it move without a reload.

## Handing it over
A new dashboard stands in the bar by itself, after those that are there, with its own icon. One without an `icon` shows
the first letter of its title, so I give it one that says what it is. Each device has its own bar: the person takes a dashboard out, puts
it back or moves it in the menu behind the name above an open one, in the menu of its icon (right click, or a long press on the
phone) or in Settings › Plugins.
Then one line to them: what it shows, where the icon is, and that they can tell me what to change. A plugin somebody gave
them comes in with "Add a folder…" there, or I copy its folder to `<data>/plugins`. In Trust AI its `plugin.ts` runs the moment
its folder lies there, with everything the person can do on this PC. So I read its files where they are now and tell the
person what it does before I copy it. In Secure mode the person adds it. Any dashboard could send out what it reads, one with
`internet` without a click, so I look at what it sends before it runs here.
Publishing a plugin, and finding or installing one from the store: `autark/plugins-store`.

## Where the time goes
- **It stays empty and nobody says why.** An error inside `draw` leaves no trace on the screen. I read `problem` first instead of
  guessing at the page.
- **A field I made up.** `task.due`, `chat.name` and `event.start` read like real ones and give `undefined`. They are `at`,
  `displayTitle` and `startAt`: one look at a real answer costs less than the search afterwards.
- **Rows appear twice.** Two drawings ran at once and both added. I ask for everything first and empty the box right before I fill
  it, with no `await` in between.
- **Two languages on one page.** `toLocaleDateString([])` speaks the browser's language, not the page's: "Freitag" under an
  English heading. The page speaks the language the person writes in, and I name it: `toLocaleDateString('en-GB', …)`.
- **A title shows as code or breaks the page.** Titles and lines are other people's text, so they go in with `textContent`.

# Code of its own

`<data>/plugins/dice/plugin.ts`, whole:

```ts
export default (autark) => {
  autark.tool('dice', 'Rolls a die.', () => 1 + Math.floor(Math.random() * 6));
};
```

When I save it, every agent has the tool `plugin.dice.dice`. The code runs in a Node process of its own on this PC, with
`fetch`, `WebSocket`, files and programs. TypeScript runs as it is, without a build; `import './part.ts'` takes another file of
the folder. A changed file starts it again by itself.

It also starts whenever Autark does, so what it should do from then on stands in the function itself. With only tools and methods it
rests after five minutes without use, and the next call starts it again; a listener, a turn hook, a timer or a server keeps it running.

## A tool, a method, a listener and a turn line
`<data>/plugins/focus/plugin.ts`:

```ts
export default async (autark) => {
  let focus = (await autark.state.get()) ?? { until: 0, missed: 0 };
  const save = async (next) => { focus = next; await autark.state.set(focus); };
  const now = () => ({ ...focus, on: Date.now() < focus.until });
  const begin = async ({ minutes }) => {
    await save({ until: Date.now() + minutes * 60_000, missed: 0 });
    return now();
  };

  autark.tool('begin', 'Starts a focus time for the person: small news waits until it is over.', { minutes: 'number: how long' }, begin);
  autark.method('begin', begin);
  autark.method('now', now);
  autark.hook('turn', () => now().on && `The person is in a focus time until ${new Date(focus.until).toLocaleTimeString('en-GB')}. What can wait, waits.`);
  autark.on('message.created', async (line) => {
    if (now().on && line.authorKind === 'agent') await save({ ...focus, missed: focus.missed + 1 });
  });
};
```

`dashboard.html` beside it asks the two methods:

```html
<!doctype html>
<title>Focus</title>
<style>body { margin: 0; padding: 24px; font: 15px/1.5 var(--wf-font); color: var(--wf-fg); background: var(--wf-bg); }</style>
<h1 id="now">…</h1>
<button id="go">Focus for 45 minutes</button>
<script>
  const title = document.getElementById('now');
  const ask = async (name, input) => {
    try {
      const focus = await wf.call(name, input);
      title.textContent = focus.on ? `Focus, ${focus.missed} new lines so far` : 'No focus time';
    } catch (error) { title.textContent = error.message; }
  };
  document.getElementById('go').onclick = () => ask('begin', { minutes: 45 });
  wf.ready.then(() => ask('now'));
  setInterval(() => ask('now'), 10_000);
</script>
```

The page hears nothing from its code by itself, so it asks again: on a timer, or at one of Autark's events. It cannot read the code's
files either, so what both need comes from a method.

## Watching something over days
`<data>/plugins/stuck/plugin.ts` tells the person of each task that has waited for three days, once:

```ts
export default (autark) => {
  const DAY = 24 * 60 * 60_000;
  const look = async () => {
    const waiting = await autark.rpc('tasks.list', { status: ['waiting'], includeSteps: true, limit: 1000 });
    for (const { id, title, waitingOn } of waiting) {
      if (!waitingOn || waitingOn.on === 'paused' || Date.now() - waitingOn.since < 3 * DAY) continue;
      await autark.rpc('tasks.create', {
        title: `Stuck: ${title}`.slice(0, 300),
        notes: `${id} has been waiting for three days: ${waitingOn.why}`,
        clientId: `${id}-${waitingOn.since}`, // the same one again makes no second task, also after a restart
      });
    }
  };
  const again = () => look().catch(autark.log);
  setInterval(again, 60 * 60_000);
  again();
};
```

The `.catch` matters: an error nobody catches, also in a timer, ends the code. Inside `autark.on` it only goes to the log.

## What `autark` has
| Call | What it does |
| --- | --- |
| `autark.tool(name, about, input?, run)` | a tool for every agent. An agent picks it by `about`, so that says what it does and when it helps. Everybody in the chat it is used in can read what it answers, another CEO too: no lines of a private chat in it. The name: small letters, digits, `-` and `_`, a letter first, up to 40 signs |
| `autark.method(name, run)` | what its own dashboard asks with `await wf.call(name, input)`. An error arrives there as an Error with file and line |
| `autark.on(event, fn)` | `fn(data)` at each event, from all chats of its person and the company, without subscribing: the events of "Staying true", `message.created` too, and `notify`. It returns a function that ends it. `autark.on('stop', fn)` runs before the code ends, for what has to be closed |
| `autark.hook('turn', fn)` | before each turn of an agent: `fn({agent: {id, name}, chat?: {id, title}, reason, text})`, where `text` is what is new for the agent. The text (or list of texts) it returns stands in that turn under the plugin's name, up to 2,000 characters, 6,000 for all plugins together; nothing or `false` adds nothing |
| `await autark.rpc(method, params)` | the calls that `wf call rpc.methods` marks with `plugin`, with their params: it reads what is in Autark, and the lines and tasks it writes stand under the plugin's name (below). Any other is refused, with a sentence that says what works instead: files of this PC the code reads itself with `node:fs`, and what a tool answered an agent or what lies on the person's other PCs does not come through this call |
| `autark.provider({id, name, protocol, url, models?, key?})` | models from somewhere else. `protocol` is `openai-chat`, `openai-responses`, `anthropic` or `decision`; an example and the rest stand in "A model provider" below. A service that wants headers of its own: the code runs a small server on 127.0.0.1 that adds them, and `url` names that |
| `autark.state.get()`, `.set(value)` | one value of up to 256 KB. It stays through a pause, a restart and changed files; Remove in Settings deletes it with the plugin's log. It is the same one the dashboard has as `wf.state`, so only one of the two writes it |
| `autark.log(…)`, `console.log(…)` | a line in `<data>/logs/plugins/<folder>.log` |
| `autark.id`, `autark.dir` | the folder's name, and its path. Relative file paths count from it too |

With several CEOs in a company, each has their own 1:1 chats with the agents, and a plugin stands for the person of this PC: another
CEO's own chats are not in its lists and events, no turn there asks its hook, a tool gets no `asked.chatId` there, and it cannot write there.

`input` names the fields: `{ city: 'string: the city', days: 'number?', tags: 'string[]', kind: ['work', 'free'] }`, with `?` for one that
may be missing and a list for a choice; a JSON schema works as well. `run(input, asked)` gives back a text, a number or an object.
`asked.agentId`, `asked.chatId` and `asked.taskId` say who asked and where, `asked.signal` fires when nobody waits any more: that is after two
minutes, for a method too. What it throws the agent reads after the plugin's title, with file and line, so the message says what to do.

An agent calls a tool as `plugin.<folder>.<tool>`, with `_` for every sign that is not a small letter or a digit: `dice` in the
folder `my-day` is `plugin.my_day.dice`. I try mine the same way: `tools.call {name: "plugin.focus.begin", args: {minutes: 5}}`.
The first 200 tools of a plugin count; its row in Settings says how many are left out.

## Lines and tasks it writes
`autark.rpc('messages.send', { conversationId, body })` writes into a chat that is there, `autark.rpc('tasks.create', { title, notes, to })`
makes a task, for the person unless `to` holds an agent's id. Everyone sees the plugin's name on both. An agent reads all text
that comes from a plugin as a quote from it, not as the person's word. The answer is the line or the task itself, so its `id` is there.
- A task has `title` (one line, up to 300 characters), `notes`, `doneWhen`, `at`, `minutes`, `priority`, `dependsOn`, `parentId` and `kind`.
- A task's id in `notes` or in a line shows as a link to that task by itself.
- `clientId`, a word of my own up to 100 characters, makes a `tasks.create` or `messages.send` count once: the same one again gives back
  the task or line that is there, also a finished task. A task the person deleted is not made again, nor one for a quest of
  mine they deleted when that quest had a `clientId`: the call does not fail, nothing is written, and the answer has
  `deleted: true` and `status: 'dropped'`. `tasks.update`, `tasks.give` and `tasks.finish` on a deleted task do fail (`not_found`).
- It changes, gives and ends what it made itself: `tasks.update` with `{ id, patch: { title } }`, `tasks.give` with `{ id, to }`,
  `tasks.finish` with `{ id, note }`, `messages.edit` and `messages.delete`. A line to a task's id goes into that task's chat.
- Once a person changes, gives, pauses, times or finishes such a task, it is theirs for good: the plugin can still write into its
  chat, nothing more. With a quest, that goes for every to-do in it. It puts to-dos only into a quest it made, and that closes only
  while every open to-do in it is its own. While the quest is paused, it hands on nothing there and adds or changes no work for agents. Only a person
  opens a finished task again or lets a paused one go on. Each refusal rejects with a sentence that says which of these it was.
- It never answers, decides or ticks off for the person, and nothing gives it their name.
- When a plugin and an agent only answer each other, the plugin's lines wake nobody after the eighth, until a person writes there,
  the agent does some work or two minutes were quiet.
- Each wake of an agent costs the person quota. So all lines and tasks of a plugin together wake agents at most 60 times an hour
  and 200 a day, its lines in one chat 30 and 100, and it hands agents work, or changes work they have, 100 times a day. It goes on
  by itself once half of that is left. Until then a line stands in its chat and wakes nobody, a call that would wake an agent is
  refused with the reason, and a task for the person always goes. A chat where a person writes starts anew. Its tasks ring a person
  20 times an hour and 60 a day; more are made without a notice. Only a chat's own counts start anew with Autark.

## A model provider, and keys
```ts
export default (autark) => {
  autark.provider({
    id: 'house', name: 'House models', protocol: 'openai-chat', url: 'https://llm.example.com/v1',
    models: ['house-small', { id: 'house-large', name: 'House Large' }],
    key: async () => {
      const { token, expires_in } = await logIn(); // my own function
      return { value: token, expiresAt: Date.now() + expires_in * 1000 };
    },
  });
};
```

- `url` goes up to and with the `/v1`, if the service has one. Autark adds `/chat/completions` to it (`openai-chat`), `/responses`,
  `/messages` (`anthropic`) or `/systemone` (`decision`), and reads the list of models at `/models`. `models` adds those the service
  does not list. It is https, or http on 127.0.0.1, and stands in clear in settings.json, so one with a user name, `?` or `#` is refused.
- `key` gives text without spaces, at most 16 KB. It is sent as `Authorization: Bearer <value>`, with `anthropic` as `x-api-key`.
  Autark asks for the next one five minutes before `expiresAt`, or at half its life when that is shorter, and starts the code for it:
  no timer, nothing to subtract. Without `expiresAt` it is asked for once at each start; without `key` the connection needs none.
- A `key` that throws is asked again after 30 seconds, then ever later, up to ten minutes; pausing the plugin and letting it go on asks at
  once. Its error stands in the plugin's log, so it says what to do and never holds the key.
- **Agents leave a connection with a key alone until the person clicks "Let agents use it"** at it in Settings › Models, because
  Autark cannot know what the use costs. I tell them so when I hand it over. Their click lasts over every new key, until the `url`
  changes or the plugin was paused. A connection without a key needs no click.
- `wf call models.list` shows the models as `plugin-<folder>--<id>:<model>`. An agent gets one on its page, or by
  `agents.update {id, model}`. The connection's name ends in `(plugin …)`, and it goes when the plugin is paused or removed.
- The `id` has small letters, digits and `-`. Up to 500 models count, and their ids have no spaces.
- A server the plugin runs itself takes a fixed port, so that the connection stays the same after a restart, and none of 11434, 1234,
  8080 and 8000: those belong to local model servers.

Whether the login works is a good tool (`autark.tool('check', …)`): then any agent can say it. A page that shows only that would
take the place of the person's dashboard.

A key the plugin needs for a service lies in a file outside its folder, such as `.house/key.txt` in the person's home folder
(`homedir()` of `node:os`), which the code reads with `node:fs`. I make the folder and tell them the path, and they put the key in, so it
stands in no chat. Every program that runs as the person can read it. Whoever gets the plugin's folder gets everything in it, and
`autark.state` is open to the dashboard and to every agent. Autark's stored passwords and keys do not come to a plugin: a call to its
tool with a `secret://` handle in it is refused before the code hears of it.

## When the code does not do what it should
- **Where the reason stands.** `wf call plugins.list` has `problem` ("plugin.ts, line 12: …") and `code` with its `status` and the names
  of its `tools`. All it printed, and each error with its place, is in the log.
- **It is off after an error.** After a crash it starts once more; a second one within ten minutes leaves it off until a file changes.
- **It is off because it changes itself.** Code that writes a script into its own folder starts itself anew each time; after five
  such starts in a row, each right after the one before, it is switched off. What it keeps goes into `autark.state`.
- **`enum`, `namespace` and `constructor(private x)` do not run.** Node only takes the types away. A plain object does it:
  `const Color = { Red: 'red' } as const`.
- **A package is not found.** Nobody runs `npm install` for a plugin. Node's own modules are there (`node:fs`, `node:crypto`);
  another package works when it lies in the folder, best bundled into one file.
- **A listener stays silent.** An event name that brings nothing, misspelled or not one a plugin hears, stands once in the log,
  with those that do. What arrives shows `autark.on('message.created', (line) => console.log(line))`.
- **It answers itself.** `message.created` comes for the plugin's own lines too. They have `authorKind: 'external'`, so a listener
  that writes leaves those out.
- **An environment variable is missing.** The process gets those for the system, folders, language, proxy and certificates, no
  others of this PC. What the code needs to know stands in a file. With a login in the proxy's address it gets no proxy.
- **What it remembered is gone.** After a rest or a restart every variable begins anew; `autark.state` stays.
- **The turn line is missing.** All plugins together have two seconds, so the text is prepared beforehand and only returned in
  the hook. During a call there is none.
- **A tool ran twice.** One that ends its own process is called again after the start. Such a step first writes down that it
  has begun.
- **It waits for a yes.** In Secure mode the person lets the code run in Settings › Plugins, for the files as they are. Every
  changed file asks again, also one the code writes into its own folder.
- **In Secure mode there is no yes to give.** Every file in the folder has to have one name on the disk, or it could change from
  elsewhere. pnpm and a `git clone` from the same disk make hard links: I install with npm, or clone with `--no-hardlinks`.
