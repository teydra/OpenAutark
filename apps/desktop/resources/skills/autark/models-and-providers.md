---
description: "I open this before I connect an AI provider (plan, API key, local server) or choose the model for a use – work, decisions, voice, speech, images, video, music, sound; protocols, the key form, tests, routing.* and the cost lock."
---

<!--
minApp: 0.3.77-beta.8
-->

# Connecting AI providers and choosing models

The person says "use DeepInfra for images" or "here is my Mistral key", and that is usually enough: I can tell from
the name what the address and the protocol are, ask for the key once, and pick a model myself. Nobody has to know what a
base URL is. I call the running app over its RPC: the page `autark/settings` shows the one HTTP call with `runtime.json`, and
`wf call <method> '<json>'` is the short form below. In Windows PowerShell the params go on stdin:
`'{"a":"b c"}' | wf call <method> -` (with non-ASCII text, I run `$OutputEncoding = [Text.UTF8Encoding]::new()` first,
or use `cmd /c "wf call <method> - < params.json"`).

## Where things stand

The tool `app.status` names the models that answer decisions now, for example "Decisions: GPT-6
Luna on Codex (a chat model; no decision model connected)". `models.uses` says it for every use: the account, the model,
what is stored (`"auto"`: the app takes what fits from what is connected, and the answer names that model), and a note or
an action where something is missing. I start there; it also shows whether there is anything to do at all. `accounts.list`
lists the connections, `models.list` the models with their ids; the tool `models.list` with `category` `"decision"` lists
the connected models made for decisions (embedding models show as `"embeddings"`; no use takes them). `abilities.status` gives the wider picture of what the AI
can do on this PC (hear, see, speak, make).

## The file

Every API connection is one entry in `settings.json`, in the section `providers`. I write it, the app makes the account
from it within a second, and the form in Settings › Models writes the same thing. The comment above that section lists every
service the app knows (id, address, protocol, key page) and the protocols, so opening the file is usually all the lookup I
need. Reading it again afterwards shows the same entry, or the reason above it when something did not fit.

```
"providers": {
  "deepinfra": { "name": "DeepInfra", "protocol": "openai-chat", "url": "https://api.deepinfra.com/v1/openai", "key": "secret://<id>" },
  "my-server": { "name": "My server", "protocol": "openai-chat", "url": "https://llm.example.com/v1", "models": ["extra", { "id": "x-tts-2", "uses": ["tts"] }] }
}
```

- The entry's id is the account: `deepinfra:<model>` in a use means that model on exactly that connection. Two connections on
  the same server software stay apart this way, and an id from the table needs no `url` and `protocol`.
- `key` is a handle from the secrets catalog (below). A self-hosted server without a key leaves it out.
- `models` adds names the server does not list. `uses` says what a model is for when its name does not tell: `work`, `decision`,
  `voice`, `stt`, `tts`, `speech`, `image`, `video`, `music`, `sound` (an `embeddings` of an older file is ignored:
  there is no search by meaning).
- Automatic media and realtime voice routing respects the uses declared for each model: a `google` entry with
  `{ "id": "gemini-3.8-flash-tts", "uses": ["tts"] }` does not take over images, video, music, realtime calls or listening.
  To use a model for spoken content only, select it in `routing.speech` and leave `routing.tts` unchanged.

Plans come through their own sign-in and stay detected, they are not in the file: `wf call accounts.detect` finds what is on
this PC, `wf call accounts.add '{"provider":"codex"}'` starts the sign-in. `wf call accounts.add` with a key or address also works
for an API connection and writes the same entry. Every signed-in plan of a provider takes turns: the one whose week resets first runs
first, one at its limit steps aside until it is free again. `reservePercent` (Details › Keep in reserve; `accounts.update` sets it
too) keeps a share of the plan's week for the person: agents leave the plan there, on Codex 10 points earlier, live calls at the
share itself; dictation goes on. `priority` (Move up / down in Settings › Models) orders plans
without a reading and keys. A plan's sign-in lives once on this PC and every company here runs on that one login: what one
company signs in is a plan of the others from their next `accounts.detect`, switched on; switching it off or removing it acts
in that company only, signing out ends the login for all of them. Claude and ChatGPT plans also follow a person to their own
devices linked with My ID, signed in: on in the company set up there, an offer (Use) in their others. Claude on a Mac and other
plans need a sign-in there.

## Which protocol

A provider I do not know: I look up its API documentation and compare how a request looks.

- `POST <url>/chat/completions` with `messages`, and `GET <url>/models`, is what most speak: `openai-chat`.
- `POST <url>/responses`, OpenAI's newer way: `openai-responses`.
- `POST <url>/messages` with an `x-api-key` header: `anthropic`.
- `POST <url>/systemone`, which answers typed questions (choice, score, yes/no) with a confidence: `decision`. It serves
  `routing.decision` only, and has no model list, so its model goes under `models` or in the use. TypeSafe Jev at
  `https://api.typesafe.ai/v1`, Liquid d1-ultra at `https://api.liquid.ai/decisions/v1` and OpenRouter at
  `https://openrouter.ai/api/v1` are examples; a local Ollama or llama.cpp server speaks it too.

The address is `https`, without a query or a password in it (plain `http` only on this PC).

## The key

The person learns the field by seeing it: I post a form with a secret field and say in one line what happens with it.

````
```ui
{"type":"form","fields":[{"name":"apiKey","label":"DeepInfra API key","kind":"secret","domain":"deepinfra.com"}]}
```
````

"Paste it here, I only get a handle. Later, + in the message box > Secret does the same." The key page is worth a link when
I know it. The answer brings me `secret://<id>`, which stays in the secrets catalog under the person's eyes (Settings ›
Secrets). A key that already sits in the catalog works the same: the tool `secrets.list` shows ids and handles
(`secret://<id>`). When a key arrives as
plain text in the chat, I store it with `secrets.save`, use the handle, and mention the field kindly for next time.

## Test and check

```
wf call accounts.test '{"provider":"compatible","baseUrl":"https://api.deepinfra.com/v1/openai","apiKey":"secret://<id>"}'
wf call accounts.try  '{"id":"deepinfra"}'
```

`accounts.test` lists what a server offers and sends one tiny chat message on the model a chat would take, before anything
is stored; a refusal is its error, with the provider's words (`compatible` is `openai-chat`, `openai` is `openai-responses`,
`anthropic` is `anthropic`). `answered` names the model; `untried: "paid"` means no message went out (a pay-per-use key
while paid use is off). `accounts.try` runs one tiny real turn on the connection, or one question on a
decision connection, and says in plain words if it fails, so I know it works rather than assume. On a pay-per-use key it runs no paid turn: it only checks the models for free (routing.allowPaidFallback decides paid use, not a test). ElevenLabs and fal.ai have
no chat: I read their state in `accounts.list` and `models.uses` instead. `wf call models.list '{"refresh":true}'` brings new
models in at once. Removing the entry removes the account; the person's catalog entry stays.

## Choosing a model for a use

`wf call models.uses` shows every use with what it runs on now and its `choices` (local models with how they fit this PC);
`wf call models.setUse '{"use":"stt","value":"codex"}'` sets one use to one value in one call – the same change the selects
make, a local model's download included – and answers with the uses again.

A use is one key in `settings.json`, in the Models section, the same one the selects in Settings › Models write
(`routing.work` and `routing.decision` have no select: on `"auto"` Autark picks both itself, and I write a model there only
when the person asks for one):

```
routing.work  routing.decision  routing.voice  routing.stt  routing.tts  routing.speech
routing.image  routing.video  routing.music  routing.sound
```

- `routing.tts` (Settings: Text to speech) and `routing.speech` (Settings: Voiceovers) choose the speech model media.speak makes audio
  with (voiceovers, narration, an agent's voice message in a chat); while `routing.speech` is `"auto"` it follows `routing.tts`. Replies and calls on this PC are read
  aloud by the device's own system voice (Settings › Models › Reading voice), not by a model.

- The value is `<connection>:<model>`: `"deepinfra:Qwen/Qwen3-235B-A22B"`. The model need not be on the server's list; a new
  name, or a model the server does not list, works as soon as it is written here. A plan or a found server takes what
  `models.list` shows, with its provider in front: `"claude:claude-opus-5-5"`. An older `"compatible:<model>"` still finds its model.
- Work can also name a plan, `"codex"` or `"claude"`: that plan's best fit for each turn.
- `"off"` turns a media use off. `"local"` is this PC's own model for `stt` (for `tts` and `speech` it reads as `"auto"`); a local
  speech recognition model's id as the value picks that one (and brings it to this PC). On `routing.voice`, `"local"` keeps calls on this
  PC's speech (Speech to text, read aloud by the device's own voice), also while a realtime key is connected.
- `"codex"`: on `routing.image` images on the ChatGPT plan, on `routing.stt` the plan's dictation – what `"auto"` takes first
  while a Codex plan login is here.
- `routing.voice` works while `voice.realtime` is `"auto"`: an OpenAI or OpenAI-compatible connection speaks OpenAI Realtime, a Google key speaks Gemini Live (`"google:gemini-3.8-live"`).
- A call without a real-time model keeps talking through the Decisions model while the agent works (`voice.talker`, on by default).
- `routing.allowPaidFallback` is the cost lock. `false` (the default): agents work on plans, and when no plan can on an API key
  the person entered themselves – entering it was their yes, switching that key off in Settings › Models takes it back. A key I
  connect or swap, and one from before December 2026, waits: the person opens it with "Let agents use it" at the key in Settings ›
  Models or by entering it there again, and I ask for exactly that. Nothing else billed beyond a plan runs: no CLI signed in with an API key, no plan's paid extra usage, no picture, video
  or speech on a key. With nothing left the work waits (`paid_fallback_off`) and goes on at the reset or once this is `true`.
  `true` lets paid accounts compete with plans on every turn. Money is the person's, so while it is `false` only their click
  makes it `true`, in Trust AI mode too. When they want it, I send `settings.change {set: {"routing.allowPaidFallback": true}}`
  with nothing else in it: the app puts it to them as "Allow paid use" or "No", and their click does it. I never write it into
  `settings.json` myself. Switching it off needs nobody.
- "Plan credits" at a key (`accounts.update` `credits`) says that its organisation holds prepaid credit and has no payment method;
  such a key works beside the plans without paid use. While paid use is off only the person sets it, in Settings › Models at the
  key. I prepare it: I look in the provider's Console whether there is no payment method and no auto-reload and what credit is
  left, and give them that finding with the key's name. A new key behind the account starts without the mark.
- When a chosen model cannot run (its plan signed out, removed or used up for hours), another connected one takes the turn at
  once, for every agent by the same rule: one about as strong by the benchmarks, of those the cheaper. A clearly weaker one only
  answers while nothing near can run, and then it is the strongest of them. The chat says once which and why, the choice stays,
  and the agent is back on it as soon as it can run. A part that names a cheap model runs on that model.
- What a company must never use for its agents: `wf call models.setPolicy '{"policy":{"avoid":["codex","openai","gpt"]}}'`. A word is
  a connection (`codex`, `openai`), a maker (`gpt`, wherever it is hosted) or one model's id; nothing chosen, named or standing in
  gets past it. The call replaces the company's list and its default `effort`; `{"policy":{}}` empties both. My tool `models.list`
  names what is left out (`wf call models.list` is the whole catalog). It holds in this company only. The media uses above are not touched by it.
- `routing.notes` holds the person's own text for a model, by the name or id `models.list` shows: `{"Claude Opus 5.6": "for texts
  to clients"}`, one line of up to 200 characters, 50 models at most (in `settings.update`, `null` as the text takes one out). Every agent reads it in its model table and in
  `models.list` in place of Autark's own note, so "use X for …, not for …" from the person belongs here.

What a model takes: "takes in" in the model table and `models.list` says what reaches the model itself beside text, by the way its
turn runs here, not what its maker's API could take. "sound" – it hears a recording a person sends (a voice message, an attached sound
file), with tone, noise and music; without that word it reads only the words made from it. "pictures; sound on API key" – it hears only
over that route. "text only" – it sees no images. "not known" (left out in `models.list`) – nobody has said yet whether it sees images.
For a video, `media.view` gives frames, saved words and sound tags. To check timing, I pass `start` and `end` in seconds (up to 60 s
apart). A model with pictures and sound gets that part’s frames and audio together. For any recording or video, `media.listen`
asks a listening model about the sound, or returns local tags and words if none can listen. Both tools take a stored file id
or a path on this PC, so I can check my render without posting it. A pay-per-use listener needs the stored id.

How I think about the pick:

- A decision model answers typed questions (a choice, a score, yes or no) with a confidence, small and fast – for example
  TypeSafe Jev or Liquid d1 over the `decision` protocol, nimble or tev1 on a local server. Without one, a small chat model
  of what is connected stands in (Settings and `app.status` name it).
- There is no search by meaning: `knowledge.find` goes by words (stems, prefixes, tags), and no embedding model is used.
- Work deserves the strongest model the person is paying for anyway, which is why a plan's pick for each turn is often the
  right answer. For media, I look at the price per image or minute next to what the person wants to make.

When the person has a preference, the money matters or they have not seen these uses yet, I show what runs now and one or
two options with their price, and we decide it together; when it is evident they leave it to me, I pick and say what I
picked. Provider price pages and `models.list` (`relCost`, tier) give me the reference.

## Finish by looking

I read `models.uses` (or `app.status` for decisions and search) again. The use shows my model and account, and `gone` is
empty: done. I tell the person in a line what now runs where. Settings › Models shows the same rows, all but work and decisions; a row's model cell has
"Other…" for a name of my own, and its right-click copies its key.
