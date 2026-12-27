---
description: "I open this when a plugin needs code of its own – a tool, a listener, a turn line, a service with a key, a model provider – or when that code does not run or stays silent."
---

<!--
minApp: 0.3.76-beta.10
-->

# A plugin's own code

A plugin is a folder in `<data>/plugins`; page `autark/plugins` has the folder, its plugin.json and the dashboard. With a
`plugin.ts` in it, it does something by itself. This is one, whole: `<data>/plugins/dice/plugin.ts`

```ts
export default (autark) => {
  autark.tool('dice', 'Rolls a die.', () => 1 + Math.floor(Math.random() * 6));
};
```

When I save it, every agent has the tool `plugin.dice.dice`. The code runs in a Node process of its own (Node 24) on this PC, with
`fetch`, `WebSocket`, files and programs. TypeScript runs as it is, without a build; `import './part.ts'` takes another file of
the folder. A changed file starts it again by itself, once the old process has ended: two of them never run side by side. Clock and time
zone are this PC's. A dashboard on the phone asks the code through Autark, so it has an answer while this PC is on.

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
  wf.on('state', () => ask('now'));
  setInterval(() => ask('now'), 60_000);
</script>
```

A new value the code keeps reaches the open page through `wf.on('state', fn)`; of several within a moment, the newest. That the focus
time is over writes nothing, so a slow timer looks for it. The code alone writes the state here: a button asks a method that does it, so neither overwrites the other. The page
cannot read the code's files, so what is in them comes from a method.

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

## A service with a key
`<data>/plugins/weather/plugin.ts`, with the plugin.json that `autark/plugins` shows under "What the person fills in":

```ts
export default (autark) => {
  const { town, unit, token } = autark.settings;
  const now = async () => {
    const answer = await fetch(`https://api.weather.example/now?q=${encodeURIComponent(town)}&unit=${unit}`, { headers: { authorization: `Bearer ${token}` } });
    if (!answer.ok) throw new Error(`The weather service answered ${answer.status}.`);
    return answer.json();
  };
  autark.tool('now', 'The weather where the person lives, at this moment.', now);
  autark.method('now', now);
};
```

- The person gives the key in the form, so it stands in no chat and in no file of the folder. The dashboard asks `wf.call('now')` and never
  sees it.
- A key the code gets by itself, at a login or when it renews one, goes into `autark.secret`. Both lie encrypted in Settings › Secrets, and
  every agent can use what lies there. `autark.state` is no place for a key: it is open to the dashboard and to every agent.
- What `autark.secret` has stays through a restart, a pause and an update, and goes with Remove. When the person changes the key in the form, it
  stays as well, so I keep beside a token which login it belongs to and get a new one when that is another.
- An agent hands no key to a tool: a call with a `secret://` handle in it is refused before the code hears of it.

## What `autark` has
| Call | What it does |
| --- | --- |
| `autark.tool(name, about, input?, run)` | a tool for every agent. An agent picks it by `about`, so that says what it does and when it helps. Everybody in the chat it is used in can read what it answers, another CEO too: no lines of a private chat in it. The name: small letters, digits, `-` and `_`, a letter first, up to 40 signs |
| `autark.method(name, run)` | what its own dashboard asks with `await wf.call(name, input)`. What the code throws arrives there as an Error |
| `autark.on(event, fn)` | `fn(data)` at each event, from all chats of its person and the company, without subscribing: the events under "Staying true" in `autark/plugins`, `notify`, and `message.created` with the line as `messages.list` has it, its chat in `conversationId` and its files in `attachments` (`[{fileId, name, mime, size}]`). What came while the code was off is not sent again. It returns a function that ends it. `autark.on('stop', fn)` runs before the code ends, for what has to be closed |
| `autark.hook('turn', fn)` | before each turn of an agent: `fn({agent: {id, name}, chat?: {id, title}, reason, text})`, where `text` is what is new for the agent. The text (or list of texts) it returns stands in that turn under the plugin's name, up to 2,000 characters, 6,000 for all plugins together; nothing or `false` adds nothing |
| `autark.settings` | what the person filled in (`settings` in plugin.json), keys too: `const { town, token } = autark.settings`. It is there from the first line on: the code does not start while something it cannot do without is missing, and starts again after a change. Only what has `?` can be `undefined` |
| `await autark.secret.get(name)`, `.set(name, value)` | a key the code gets by itself, such as what a login gives for the next one: a text of up to 16 KB under each name, up to 20 names from letters, digits, `_`, `.` and `-`, `undefined` when there is none, `null` takes it out. Setting one starts nothing again. A key the person has is a field in `settings` |
| `await autark.rpc(method, params)` | the calls that `wf call rpc.methods` marks with `plugin`, with their params, all of the table in `autark/plugins` among them: it reads what is in Autark, and the lines and tasks it writes stand under the plugin's name (below). Any other is refused, with a sentence that says what works instead: files of this PC the code reads itself with `node:fs`, and what a tool answered an agent or what lies on the person's other PCs does not come through this call |
| `autark.provider({id, name, protocol, url, models?, key?})` | models from somewhere else. `protocol` is `openai-chat`, `openai-responses`, `anthropic` or `decision`; an example and the rest stand in "A model provider" below. A service that wants headers of its own: the code runs a small server on 127.0.0.1 that adds them, and `url` names that |
| `autark.state.get()`, `.set(value)` | one value of up to 256 KB. It stays through a pause, a restart and changed files; Remove in Settings deletes it with the plugin's log. It is the same one the dashboard has as `wf.state`, so only one of the two writes it; open dashboards hear a new one with `wf.on('state', fn)`, of several within a moment the newest |
| `autark.log(…)`, `console.log(…)` | a line in `<data>/logs/plugins/<folder>.log` |
| `autark.id`, `autark.dir`, `autark.data` | the folder's name, its path (relative file paths count from it), and the path of a second folder for the files the code writes: it is there once the code asks for it, an update keeps it, Remove deletes it. A list that grows goes there (`path.join(autark.data, 'list.json')`), and the state holds what the page shows of it |

With several CEOs in a company, each has their own 1:1 chats with the agents, and a plugin stands for the person of this PC: another
CEO's own chats are not in its lists and events, no turn there asks its hook, a tool gets no `asked.chatId` there, and it cannot write there.

`input` names the fields: `{ city: 'string: the city', days: 'number?: how many', tags: 'string[]', kind: ['work', 'free'] }`, with `?` for one
that may be missing and a list for a choice; a JSON schema works as well. `run(input, asked)` gives back a text, a number or an object.
`asked.agentId`, `asked.chatId` and `asked.taskId` say who asked and where, `asked.signal` fires when nobody waits any more: that is after two
minutes, for a method too. `throw new Error('Which town?')` gives the agent, after the plugin's title, and the page that sentence as it
stands, so it says what to do. A mistake in the code comes with file and line. The log has the place of both.

An agent calls a tool as `plugin.<folder>.<tool>`, with `_` for every sign that is not a small letter or a digit: `dice` in the
folder `my-day` is `plugin.my_day.dice`. I try mine the same way: `tools.call {name: "plugin.focus.begin", args: {minutes: 5}}`. Only the
person's own page calls a method, so I try one through a tool with the same function.
The first 200 tools of a plugin count; its row in Settings says how many are left out.

## Lines and tasks it writes
`autark.rpc('messages.send', { conversationId, body })` writes into a chat that is there, `autark.rpc('tasks.create', { title, notes, to })`
makes a task, for the person unless `to` holds an agent's id. Everyone sees the plugin's name on both. An agent reads all text
that comes from a plugin as a quote from it, not as the person's word. The answer is the line or the task itself, so its `id` is there.
- A task has `title` (one line, up to 300 characters), `notes`, `doneWhen`, `at`, `minutes`, `priority`, `dependsOn`, `parentId` and `kind`.
- A task for the person rings at once when it is made, and one with `at` again at its time.
- A task's id in `notes` or in a line shows as a link to that task by itself.
- `clientId`, a word of my own up to 100 characters, makes a `tasks.create` or `messages.send` count once: the same one again gives back
  the task or line that is there, also a finished task. A task the person deleted is not made again, nor one for a quest of
  mine they deleted when that quest had a `clientId`: the call does not fail, nothing is written, and the answer has
  `deleted: true` and `status: 'dropped'`. `tasks.update`, `tasks.give` and `tasks.finish` on a deleted task do fail (`not_found`).
- It changes, gives and ends what it made itself: `tasks.update` with `{ id, patch: { title } }`, `tasks.give` with `{ id, to }`,
  `tasks.finish` with `{ id, note }`, `messages.edit` and `messages.delete`. A line to a task's id goes into that task's chat.
- Once a person changes, gives, pauses, times or finishes such a task, it is theirs for good: the plugin can still write into its
  chat, nothing more. A line they write into its chat leaves it the plugin's. With a quest, that goes for every to-do in it. It puts to-dos only into a quest it made, and that closes only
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

## How some wishes are built
- **Every day at seven.** A reminder is one `tasks.create` with `at` (a time in ms); when the PC slept through it, Autark makes up for it.
  For work of its own the code looks every few minutes whether the time has come and keeps the day it last ran in `autark.state`. So does a
  reminder whose words need the news of that moment, such as the weather: it is made then, without `at`. The date in the `clientId` makes
  it one task a day, also after a restart.
- **A file at a line.** `const { id } = await autark.rpc('files.uploadPath', { path })` takes in a file of this PC by its whole path, and
  `autark.rpc('messages.send', { conversationId, body: 'The bill for May', attachments: [{ fileId: id }], clientId: 'bill-05' })` hangs it on a
  line, under the file's own name, once.
- **A folder of the person's**, such as Downloads. They type its path in the form, so the code takes quotes off its ends; `~` means nothing
  there. It looks in every few seconds and takes a file once its size was the same twice.
- **A conversation with the person.** A plugin opens no chat: it makes a task and writes to the task's id. The line it gets back has the
  chat's id in `conversationId`; an answer there comes as `message.created` with the same one and `authorKind: 'human'`. A question with
  choices goes the same way: "Answer 1, 2 or 3". For answers that came while the PC was off, the code asks `messages.list` once at its start.
- **Something on the internet should reach it**, such as a webhook or a form. Nothing from outside gets to the code. It asks the service
  every few minutes, or keeps a connection open that it began itself (`WebSocket`).
- **Agents should work with a service** such as GitHub, Notion or Home Assistant. That is a connected app and needs no plugin; the sign-in
  is part of it (page `autark/connected-apps`).

## A model provider
With `"settings": { "token": "key: from your account at example.com" }` in plugin.json:

```ts
export default (autark) => {
  autark.provider({
    id: 'house', name: 'House models', protocol: 'openai-chat', url: 'https://llm.example.com/v1',
    models: ['house-small', { id: 'house-large', name: 'House Large' }],
    key: () => autark.settings.token,
  });
};
```

- `url` goes up to and with the `/v1`, if the service has one. Autark adds `/chat/completions` to it (`openai-chat`), `/responses`,
  `/messages` (`anthropic`) or `/systemone` (`decision`), and reads the list of models at `/models`. `models` adds those the service
  does not list. It is https, or http on 127.0.0.1, and stands in clear in settings.json, so one with a user name, `?` or `#` is refused.
- `key` gives text without spaces, at most 16 KB. It is sent as `Authorization: Bearer <value>`, with `anthropic` as `x-api-key`.
  It is asked for once at each start; without `key` the connection needs none.
- For a service with a login, `key` logs in and says until when it holds:
  `key: async () => { const { token, expires_in } = await logIn(); return { value: token, expiresAt: Date.now() + expires_in * 1000 }; }`.
  Autark asks for the next one five minutes before that, or at half its life when that is shorter, and starts the code for it: no timer,
  nothing to subtract.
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

## When the code does not do what it should
- **Where the reason stands.** `wf call plugins.list` has `problem` ("plugin.ts, line 12: …") and `code` with its `status` and the names
  of its `tools`. All it printed, and each error with its place, is in the log.
- **It is off after an error.** After a crash it starts once more; a second one within ten minutes leaves it off until a file changes.
- **It is off because it changes itself.** Code that writes a script into its own folder starts itself anew each time; after five
  such starts in a row, each right after the one before, it is switched off. What it keeps goes into `autark.state` or a file under `autark.data`.
- **It waits for something to be filled in.** `needs` in `plugins.list` names it. Until then its tools answer with that, and the code does
  not start.
- **`enum`, `namespace` and `constructor(private x)` do not run.** Node only takes the types away. A plain object does it:
  `const Color = { Red: 'red' } as const`.
- **A package is not found.** Nobody runs `npm install` for a plugin. Node's own modules are there (`node:fs`, `node:crypto`);
  another package works when it lies in the folder, best bundled into one file.
- **A listener stays silent.** An event name that brings nothing, misspelled or not one a plugin hears, stands once in the log,
  with those that do. What arrives shows `autark.on('message.created', (line) => console.log(line))`.
- **It answers itself.** `message.created` comes for the plugin's own lines too. They have `authorKind: 'external'`, so a listener
  that writes leaves those out.
- **An environment variable is missing.** The process gets those for the system, folders, language, proxy and certificates, no
  others of this PC. What the code needs to know stands in its `settings`. With a login in the proxy's address it gets no proxy.
- **What it remembered is gone.** After a rest or a restart every variable begins anew; `autark.state` and the files under `autark.data` stay.
- **The turn line is missing.** All plugins together have two seconds, so the text is prepared beforehand and only returned in
  the hook. During a call there is none.
- **A tool ran twice.** One that ends its own process is called again after the start. Such a step first notes that it began.
- **It waits for a yes.** In Secure mode the person lets the code run in Settings › Plugins, for the files as they are. Every
  changed file asks again, also one the code writes into its own folder; under `autark.data` none does.
- **In Secure mode there is no yes to give.** Every file in the folder has to have one name on the disk, or it could change from
  elsewhere. pnpm and a `git clone` from the same disk make hard links: I install with npm, or clone with `--no-hardlinks`.
