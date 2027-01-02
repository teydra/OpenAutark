# What a plugin can reach in Autark

Autark is an app for the PC, the phone and the browser. In it, people and AI agents work together as a company. They write in the same chats and share the same tasks.

A plugin adds something of your own to it. Three examples:

- a page that shows your day: appointments, open to-dos, unread chats
- a tool your agents can use, such as "look up the stock in my shop"
- a small helper that makes a to-do for you when a new invoice lands in a folder

A plugin is a folder of files on your PC. It can have two halves, and you can start with either one:

| | The dashboard | The program |
| --- | --- | --- |
| What it is | a page with its own place in Autark's bar | code that works in the background |
| The file | `dashboard.html` | `plugin.ts` or `plugin.js` |
| Where it is | on your PC, your phone and in the browser | only on the PC that has the folder |
| Good for | showing things | watching, reacting, connecting |
| What it may do | only what is on a fixed list: read Autark and show it | everything you can do on that PC |

**The last row matters most.** A program runs with your own rights. It can open, change and delete your files, use the internet and read all of Autark. So add only plugins you trust.

The rest of this page goes through Autark's systems one by one. Pick the one your idea needs and skip the others.

## The systems at a glance

| System | The dashboard | The program |
| --- | --- | --- |
| Chats | reads | reads, listens, writes under the plugin's name |
| Tasks | reads | reads, listens, makes and changes its own |
| Calendar | reads | reads, listens, adds a to-do with a time |
| Agents at work | reads | reads, listens, tells them something before they start |
| Tools for agents | – | brings its own |
| AI models | reads the list | reads the list, brings its own |
| AI plans | reads what is left | reads what is left |
| Notes, skills, media | reads | reads |
| People | reads | reads |
| Devices, calls, notices | – | reads or listens |
| What the person fills in | reads all but keys | reads all, keys too |
| Its own memory | one value | the same value, files, keys of its own |
| Internet | when the plugin asks for it | yes |
| The PC and its files | – | yes |

A dashboard also listens, so it can stay up to date while it is open. When it should *do* something, it asks its own program, or it opens the right chat or task and you do it there.

## For those who write the code

The how-to explains each step. It has two pages in Autark's own skill `autark`: [Plugins and dashboards](../apps/desktop/resources/skills/autark/plugins.md) and [A plugin's own code](../apps/desktop/resources/skills/autark/plugins-code.md). The lines below that start with "How-to" lead to the right part of them.

- In the dashboard, `wf` is there by itself: `wf.rpc(method, params)` reads, `wf.listen(event, fn)` hears, `wf.call(name, input)` asks the plugin's program.
- In the program, you get `autark`: `autark.rpc(method, params)` reads and writes, `autark.on(event, fn)` hears.
- An agent can run `wf call rpc.methods`, which lists the calls. Those marked `page` are for a dashboard, those marked `plugin` for a program. That list is the one that counts.

Below, "not through Autark's calls" means: `autark.rpc` refuses it. These rules keep it clear who said or did something. They are not a wall around the program. A dashboard's list is shorter still: its own calls only read.

### Chats and lines

People and agents talk in chats. One message is called a line.

| | |
| --- | --- |
| Read | `chats.list`, `messages.list`, `chats.search`; files with `files.read` |
| Do (program) | `messages.send`, and `messages.edit` or `messages.delete` for its own lines |
| Listen | `message.created`, `message.updated`, `conversation.upserted` |
| Not through Autark's calls | write as you, change somebody else's line, open a new chat |

A line from a plugin carries the plugin's name. Agents read it as a quote from a program, not as your word. It can still wake an agent, and that uses up your AI plan. So there is a limit: while no person joins in, all lines and tasks of one plugin wake agents 60 times an hour and 200 times a day. After that a line still stands in the chat, but wakes nobody, and a task that would wake an agent is refused. A single chat has a lower limit of its own.

A dashboard hears the lines of a chat only after it asked for that chat: `wf.rpc('events.subscribe', { topics: ['chat:<id>'] })`. A program needs no such step.

*Idea: a page that shows only the chats with unread important lines.*

How-to: [Reading from Autark](../apps/desktop/resources/skills/autark/plugins.md#reading-from-autark) · [Lines and tasks it writes](../apps/desktop/resources/skills/autark/plugins-code.md#lines-and-tasks-it-writes)

### Tasks and quests

A task is work with an owner: you, another person, an agent or the team. A quest is a goal with to-dos of its own.

| | |
| --- | --- |
| Read | `todos.list` (your open to-dos), `tasks.list`, `tasks.get` |
| Do (program) | `tasks.create`, `tasks.update`, `tasks.give`, `tasks.finish` |
| Listen | `task.upserted`, `task.removed` |
| Not through Autark's calls | change a task it did not make, answer a task for you, take on a task itself |

A new task goes to you unless `to` names somebody else. Once a person changes a plugin's task, it is theirs. The plugin can then only write into its chat. Give each task a `clientId` of its own: a second call with the same one makes no second task.

*Idea: a to-do for each task that has waited longer than three days.*

How-to: [Watching something over days](../apps/desktop/resources/skills/autark/plugins-code.md#watching-something-over-days) · [Lines and tasks it writes](../apps/desktop/resources/skills/autark/plugins-code.md#lines-and-tasks-it-writes)

### Calendar

Your appointments, the company's appointments, and your to-dos that have a time.

| | |
| --- | --- |
| Read | `calendar.list` with `from` and `to`, at most 62 days at once |
| Do (program) | `tasks.create` with a time in `at`: the to-do then shows in the calendar |
| Listen | `calendar.upserted`, `calendar.removed` |
| Not through Autark's calls | add, move or delete an appointment |

The links and notes of a meeting are left out of what a plugin gets here.

*Idea: your next appointment in very large letters, for a second screen.*

### Agents and their turns

An agent is an AI colleague with a name and a role. It works in turns: something wakes it, it works, it rests.

| | |
| --- | --- |
| Read | `agents.list`, `agents.activity` (who works right now), `agents.runs` (what one did) |
| Do (program) | `autark.hook('turn', fn)`: the text you return stands before the agent's turn |
| Listen | `agent.activity`, `agent.upserted`, `run.upserted` |
| Not through Autark's calls | create, change or stop an agent; read what a tool answered it |

The hook has two seconds and 2,000 characters. The agent sees the text under the plugin's name. It is not asked while the agent is in a call.

A dashboard hears `run.upserted` only after it asked for that agent: `wf.rpc('events.subscribe', { topics: ['runs:<agent id>'] })`. To get work done by an agent, send it a line or give it a task.

*Idea: tell every agent that you are in a meeting until three.*

How-to: [A tool, a method, a listener and a turn line](../apps/desktop/resources/skills/autark/plugins-code.md#a-tool-a-method-a-listener-and-a-turn-line)

### Tools an agent can call

A tool is something an agent can use while it works. A program brings its own, and every agent then has them.

```ts
export default (autark) => {
  autark.tool('dice', 'Rolls a die.', () => 1 + Math.floor(Math.random() * 6));
};
```

In the folder `dice`, this is the tool `plugin.dice.dice`. The agent chooses a tool by its description, so say what it does and when it helps. An answer may take two minutes. The agent reads it as data, not as an order.

When an agent puts a stored password into such a call, Autark refuses the call before your code hears of it. A key your tool needs comes from the person instead (see [What the person fills in](#what-the-person-fills-in)).

*Idea: a tool that looks up the stock in your shop.*

How-to: [What `autark` has](../apps/desktop/resources/skills/autark/plugins-code.md#what-autark-has)

### AI models and plans

Agents think with models. These come from the AI plans and keys a person has connected.

| | |
| --- | --- |
| Read | `models.list`, `usage.list` (how much of each plan is left); the program also `accounts.list` |
| Do (program) | `autark.provider({ … })` brings models from another service |
| Listen | `usage.updated`, `models.updated`; the program also `account.upserted` |
| Not through Autark's calls | see a key that was not given to this plugin, change your accounts or your choice of models |

A provider needs an `https` address, or a server on this PC. It then stands beside your other connections, with the plugin's name on it. When the plugin is paused, the connection goes.

*Idea: a gauge that shows how much of this week's plan is left.*

How-to: [A model provider](../apps/desktop/resources/skills/autark/plugins-code.md#a-model-provider)

### People and devices

A company can have several people, and each person can have several PCs and phones.

| | |
| --- | --- |
| Read | `people.list`; the program also `devices.list` |
| Listen | `person.upserted`; the program also `device.upserted` |
| Not through Autark's calls | invite or remove a person, link or remove a device |

The program runs on the PC that has the folder. The phone shows the dashboard and can use its buttons, but the work happens on that PC. Every device has its own bar, so you choose on each one which dashboards show.

*Idea: a list of your devices and when each was last there.*

### Notices and calls

A notice is what rings on your PC or phone. A call is a spoken talk with agents.

| | |
| --- | --- |
| Read (program) | `calls.state` |
| Listen (program) | `notify`, `calls.state` |
| Not through Autark's calls | send a bare notice, start or join a call |

To reach you, a program makes a task for you, and that rings. It rings at most 20 times an hour and 60 times a day. More tasks are made without a sound.

*Idea: a desk lamp that blinks when Autark has news for you.*

### Notes, skills and media

Notes are what the company knows. Skills are instructions agents follow for a kind of work. Media are pictures, sound and video.

Both halves read them: `knowledge.list`, `skills.list`, `media.list`. They hear `knowledge.upserted`, `skills.changed` and `media.upserted`. When a picture belongs to a chat, a dashboard hears of it only after it asked for that chat (see [Chats and lines](#chats-and-lines)). To have a note or a skill written, ask an agent with a line or a task.

*Idea: a wall of the newest pictures.*

### What the person fills in

A town, a unit, the key of a service: whatever differs from person to person. You name it in `plugin.json`, and Autark draws the form.

```json
{ "title": "Weather", "settings": { "town": "string: your town", "token": "key: from your account at weather.example" } }
```

| | |
| --- | --- |
| Read | the dashboard with `await wf.settings()`, without the keys; the program with `autark.settings`, with them |
| Where the person fills it in | Settings › Plugins, and in place of the dashboard while something needed is missing |
| Not through Autark's calls | change what the person filled in |

The program does not start before everything it needs is there. After a change it starts again by itself, so it has nothing to listen for. An open dashboard gets the new values the next time it asks.

A key lies encrypted in Settings › Secrets. Your program gets it and can use it as it likes. Agents can use what lies in Secrets too, so it is not the plugin's alone.

Whoever gets the plugin folder gets the questions, not your answers. Removing the plugin on one PC clears the form there. A key you picked from Secrets stays. A key you entered in the form can also stay, for example if another linked PC might use it or the plugin is set to install on future PCs.

*Idea: a weather page that anyone can install and that asks for their own town.*

How-to: [What the person fills in](../apps/desktop/resources/skills/autark/plugins.md#what-the-person-fills-in) · [A service with a key](../apps/desktop/resources/skills/autark/plugins-code.md#a-service-with-a-key)

### On a second PC or a phone

Choose the devices in Settings › Plugins when installing from the store. Each PC gets the same version from the store itself, even if it has to wait until it is back online. In Secure mode the person there confirms it. For a plugin outside the store, add a copy of its folder on each PC instead: in Settings › Plugins, open the ⋯ beside the search and choose "Add a folder…". The same menu shows the plugins and the bar of your other devices.

The order sends no answers or keys. Each PC has its own form, saved state and data folder. Fill in the form on each PC. If your key is already in Settings › Secrets on a linked PC, you can choose it there.

A phone shows the dashboard of the PC it connects to, using that PC's answers. To limit where your dashboard appears, put `"devices": "phone"` or `"devices": "pc"` in `plugin.json`. Leave it out for both. A browser counts as a PC. The program still runs on the PC with the folder.

### What the plugin keeps

Three places, each for its own kind of thing:

| | What goes there | Who has it |
| --- | --- | --- |
| `wf.state` and `autark.state` | one value of up to 256 KB: a filter, a date, what the page shows | the dashboard and the program, the same value; every agent can read it |
| `autark.data` | a folder for files, such as a list that grows | the program |
| `autark.secret` | keys the program gets by itself, such as after a login | the program; they lie in Settings › Secrets, where agents can use them |

Let only one of the two halves write the state. An open dashboard hears of a new value with `wf.on('state', fn)`, so it shows what the program just found without asking again and again. When values follow each other very fast, it hears the last one, not each.

Pausing or updating keeps all three. Remove in Settings › Plugins clears the saved state and data folder on that PC and removes the program's own keys unless they are still in use. Files the program put elsewhere are not part of this cleanup.

*Idea: a counter for a habit, kept with one click.*

### The internet

A dashboard loads nothing from the web until `plugin.json` says `"internet": true`. A person who installs the plugin sees that. In Autark's Secure mode (see [The PC itself](#the-pc-itself)), the page loads nothing from the web all the same.

This is not a promise that nothing gets out: a click in any dashboard can open a website, and the address can carry data. The program needs no switch and reaches the internet by itself.

*Idea: tomorrow's weather beside tomorrow's appointments.*

How-to: [From the internet](../apps/desktop/resources/skills/autark/plugins.md#from-the-internet)

### The PC itself

The program is ordinary code in Node, a common way to run JavaScript. It opens files, starts other programs and talks to devices in your network, as any program of yours can. It starts with Autark. If it only offers tools and methods, it rests after five minutes without use and wakes at the next call. If it crashes twice within ten minutes, it stays off; a change to its files starts it again.

Autark itself has two modes. In Trust AI mode, a program in the folder runs at once. In Secure mode, it waits until you say yes to exactly these files, and asks again when they change. The yes decides *whether* it runs. It does not make the program weaker.

*Idea: a to-do when the disk is almost full.*

How-to: [When the code does not do what it should](../apps/desktop/resources/skills/autark/plugins-code.md#when-the-code-does-not-do-what-it-should)

## Where to start

- **You want to see something:** a dashboard alone. It is one file. See [The smallest one](../apps/desktop/resources/skills/autark/plugins.md#the-smallest-one).
- **You want agents to be able to do something new:** a program with one tool.
- **You want something to happen by itself:** a program that listens or looks every hour, and makes a task.
- **You want a button that does something:** both halves. The button calls `wf.call`, the program does the work.

You can also let an agent build it. Tell it what you want to see or what should happen, and it writes the folder.
