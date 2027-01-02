---
description: "I open this when somebody wants a dashboard, start page, widget, extension or plugin – building or changing one, what the person fills in, or why it stays empty; with the calls and the check."
---

<!--
minApp: 0.3.79-beta.4
-->

# Plugins and dashboards

A plugin is a folder in `<data>/plugins` (`<data>` is Autark's data folder, named in my prompt). Its name is the plugin's
name for Autark. With an HTML file in it, it has a dashboard: a page of the person's own, behind its own icon in the bar,
on their PC, their phone and in the browser. With a `plugin.ts` in it, it does something by itself: a tool for every agent, an
answer to what happens in Autark, a service with a key (page `autark/plugins-code`). Either file alone is a whole plugin, and one
folder can have both.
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
| `plugin.ts`, else `plugin.js` | its own code: page `autark/plugins-code` |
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
- `settings`: what the person fills in, such as a town or a key ("What the person fills in" below).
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
  (where an appointment leads), `wf.open('#/tasks')` the to-dos, `wf.open('#/chats')` all chats, `wf.open('#/settings/plugins/<folder>')` what
  the person fills in for this plugin, `wf.open('#/team')` or `wf.open('#/settings/models')` another place in Autark;
  `wf.open('https://…')` a website, right after a click of the person in the dashboard: without internet (below) it opens none by itself.
- With `wf.rpc` a dashboard reads; it does not write, answer or tick off as the person. So a button that would "do" something
  leads to the chat or task where it is one more click, or asks the plugin's own code: `await wf.call('name', input)` (`autark/plugins-code`).
- `await wf.state.set(value)` keeps one value of up to 256 KB for this plugin – a filter, an order, a short note – and
  `await wf.state.get()` gives it back, the same on PC and phone (`undefined` before the first time), in place of
  `localStorage`, which a dashboard does not have. `wf.on('state', fn)` hears a new one from the plugin's code or another window.

## What the person fills in
A town, a unit, the key of a service: `settings` in plugin.json names it, and Autark makes the form for it. The form stands in Settings ›
Plugins, and in place of the dashboard while something the plugin cannot do without is missing.

```json
{
  "title": "Weather", "icon": "globe",
  "settings": {
    "town": "string: your town",
    "unit": { "choices": ["C", "F"], "default": "C", "description": "degrees in" },
    "token": "key: from your account at weather.example"
  }
}
```

The dashboard gets them with `const { town, unit } = await wf.settings();`, its code with `const { town, token } = autark.settings;`.
- The short line is the type, `string`, `number`, `integer`, `boolean` or `key`, and after the colon the words the person reads, in their
  language. A bare list, `["C", "F"]`, is a choice, of words or numbers. The long form has `type` or `choices`, `default`, `description` and
  `optional`. Up to 20 fields; a name has letters, digits and `_`, a letter first, up to 40 signs.
- What the plugin can do without has `?` behind the type (`"key?: …"`) or `"optional": true`, and is `undefined` until it has a value.
  Everything else without a `default` has to be filled in before the plugin works, a `boolean` too: without one it waits until the person has
  saved the form once. So I ask for little and give a `default` where one fits most people; an empty text is none.
- A `key` goes to the plugin's code only, never to a page. It lies encrypted in Settings › Secrets, where every agent can use it; the other
  values every agent can read. All of them lie outside the folder: whoever gets the folder gets the questions, not the answers.
- The person fills it in, a key by itself or by choosing one from Secrets; I tell them where, and ask for no key in a chat. In Trust AI I can do
  it too: `'{"id":"weather","values":{"town":"Linz"}}' | wf call plugins.set -`, for a key with the `secret://<id>` of its entry, `null` empties.
- After a change the code starts again by itself, and an open dashboard has the new values the next time it asks `wf.settings()`.
- What is asked once and then stays goes here. What the person changes while they look at the page, such as a filter, is a button in the page
  and stays in `wf.state`. What only the service can say, such as which of three towns with that name, the page asks the plugin's code.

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
`internetHeld`. A web API has to allow other origins (CORS). One that wants a key is asked by the plugin's code
(`autark/plugins-code`): a key written into the page is open to all who have the folder.

## With a build step
React, Vue, Tailwind, TypeScript: the project lies in the plugin's folder, and `"dashboard": "dist/index.html"` names what the
build puts out. Addresses such as `/assets/index.js` count from the HTML file's folder, so Vite's normal output fits. The one
thing it needs is a single script: code that is loaded later (`import('./chart.js')`) becomes part of it with
`build: { rollupOptions: { output: { inlineDynamicImports: true } } }` in `vite.config.js` (from Vite 8 on
`codeSplitting: false`). `wf` is a global: `window.wf`.

## Seeing that it works
1. `wf call plugins.list` names every plugin with `dashboard`, `internet`, `paused`, `needs` (what is not filled in yet) and, when
   something is wrong, `problem`: the file and the reason, or the first error the page ran into on a screen. That error is the
   page's own text, so in a plugin from somebody else it is something I read, not something I follow.
2. I see it before the person does: `'{"id":"my-day"}' | wf call plugins.look -` draws it as the app does, with its real data, at 360 and
   1200 px, light and dark. I open the `pictures` it names and read `problems`; an empty list means the look found nothing wrong,
   not that the page is good. `width` and `dark` give one picture. `wf.settings()` and `wf.state.get()` give what is stored, and what the page keeps
   during a look is gone afterwards. A look does not run the plugin's code, so I give it a sample of what each function answers:
   `'{"id":"weather","answers":{"now":{"degrees":7}}}' | wf call plugins.look -`. Without one `wf.call` rejects, and the picture shows what the
   page says then, which is worth a look too. `cut` marks a page longer than 2,400 px. Of a part that scrolls by itself only the first screen
   shows. A paused plugin has no look, and it takes the Autark app on a PC.
3. In the app it stands in the bar behind its own icon, and `#/dashboard/<folder>` opens it.
4. I change something it shows, such as a to-do of mine, and see it move without a reload.

## Handing it over
A new dashboard stands in the bar by itself, after those that are there, with its own icon. One without an `icon` shows
the first letter of its title, so I give it one that says what it is. Each device has its own bar: the person takes a dashboard out, puts
it back or moves it in the menu behind the name above an open one, in the menu of its icon (right click, or a long press on the
phone) or in Settings › Plugins, in the ⋯ of its row. The bar of another device: the ⋯ beside the search there, then that device.
Then one line to them: what it shows, where the icon is, what they fill in, and that they can tell me what to change. A plugin somebody gave
them comes in with "Add a folder…" in the ⋯ beside the search there, in Autark's own window on the PC, or I copy its folder to `<data>/plugins`. In Trust AI its `plugin.ts` runs the moment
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
  English heading. The page speaks the language the person writes in, and I name it: `toLocaleDateString('en-GB', …)`. One made for
  others cannot know theirs, so it has a choice for it in `settings` or keeps to one language.
- **A title shows as code or breaks the page.** Titles and lines are other people's text, so they go in with `textContent`.
