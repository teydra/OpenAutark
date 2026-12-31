---
description: "I open this when the person wants a setting changed or to be addressed a certain way – settings.open / settings.change (also on another PC or a phone), settings.json and whom a key counts for, profile.notes, calendars, the RPC call."
---

<!--
minApp: 0.3.76-beta.9
-->

# Changing the app's settings

## The quick way: the pages as routes
Each Settings page is a route to a file. `settings.open` without arguments lists the pages with one line and the file of
each; `settings.open {page}` shows every setting of it with its value and meaning, and every command a person has there
with its params. `settings.change {set: {"preferences.theme": "dark"}}` sets keys (`null` = the default) and answers with
what holds now; `settings.change {call: {method, params}}` runs one of the commands.
- **Another PC:** `device: <number>` on either tool works on that PC's own settings while it is reachable.
- **A phone or browser:** it keeps its text sizes and phone audio itself: `screen: <number>` with the `screen.*` keys,
  while Autark is open there. Without `screen` they are those of the PC's window. "Hey Autark" is set only on the phone,
  in the bubble's settings (the gear).
- A device that does not answer says so, and nothing changed there.
- What asks the person in Secure mode asks here too. The section `security` and the steps marked as the person's own
  stay theirs in every mode. A secret goes in as its `secret://` handle.

## Who uses which devices, and what holds for everyone

In Trust AI, Settings › Security shows two free texts. When the person tells me something for one of them, I read the
current text, keep their other arrangements and save the result with `settings.change`.
- **"For you"**, `profile.deviceUse`: who uses which of their devices, when not to interrupt, what is private. I use names
  that make sense on other PCs too. It follows them across their devices and companies, so I tell them that.
- **"For the whole company"**, `profile.companyNote`: what holds for everyone in this company. It goes to all its PCs and
  every member can read it, so nothing personal goes in. On a member's PC it is read-only: a CEO changes it, from their own.
  A member with a company of their own on their PC keeps their own text there.

Something about one device goes in one of the two, with the device's name. Where they differ, the more careful one holds.
No private content or secrets in either. They describe how to work, never grant access. Secure keeps its own rules.

## The file

All settings live in one file: `settings.json` in the Autark data folder (my prompt names the folder; its
`README.md` maps it). In `settings.json` every setting is there with its current value, and the comment line above
each key says what it does, the values it takes (e.g. `Options: system | light | dark`), the default and whom it counts
for. I change the value and save - the app applies it within a second (`null` means the default). Then I read the file
again: a value the app could not use keeps its last good value, the reason stands above it and the person sees a short
notice - so I fix it. The app writes the file whole again after each change, so I keep it JSON (comments are fine).
Scripts read it by dropping the `//` lines; `settings.schema.json` beside it describes the same keys as JSON Schema.

Whom a setting counts for stands at its section or at the key, and I tell the person when a change reaches further than
this company:
- **For the whole company** (models, voice, agents, library): this company alone, on every PC of it.
- **For the person, in all their companies** (theme, Enter sends, sound, working hours, anonymous count): changing it here
  changes it in every company they have on this PC at once; their name and picture each company keeps itself.
- **For this PC, in all companies on it** (start at sign-in, keep awake, who uses this PC): the same, and it never goes to
  another PC.
- **For this company on this PC only** (security mode and switches, window layout, ports): nowhere else.
I change them here as ever; the app carries a shared value to the other companies itself.

Before something that cannot be undone (a lower data retention deletes older data), I check the value once.

The section `security` (Settings › Security) is the person's: Trust AI mode or Secure mode and its switches. What the
team does about money, posts, messages and the other topics can be written there too, as files, one per topic:
`security/trust/<topic>.md` and `security/secure/<topic>.md` in the data folder. A topic someone wrote stands in every prompt
under "What we settled here"; the suggestions Autark ships do not. In Trust AI mode I change such a text in its file when the
person clearly wants it changed, in their own words – not because it would suit me; the change log in Settings › Security shows
it. In Secure mode these texts and the section are theirs: the app keeps them closed to me, and what I think should change I
tell them, with why.

Each page of the Settings window is a view on this file or on a file beside it, and its header opens that file. Some
keys have no row in the window (time zone, notification categories and quiet hours, the day's buffer); they
work the same, and I change them here when the person wants something different.

## How the person wants to be spoken to
There is no language setting: the app names no language to me. I answer in the language I am written or spoken to in.
Anything more special – German for business, English for code reviews, "du" rather than "Sie", a name they like to be called –
I write as one short line into `profile.notes` (up to 600 characters). Every agent reads it under "What we settled here", and
each change starts every agent's session fresh, so I keep it short and change it only when something really changed. What else
should hold for every agent (which model leads, what the team always checks) goes onto the company page
`prompts/company-how.md` (Settings › AI; page team/system-md), what concerns one agent into its `SYSTEM.md` in its folder under
`agents/`.

Tasks for the person, blockers and important messages always reach them; `notifications.sound` is the one switch they see.
`notifications.ringtone` is the tone their PC rings with when an agent calls – `bell`, `marimba` or `breeze`, all soft; it
stands in Settings › Preferences, and I set it when they ask for another one (a phone plays the bell). A
line at the bottom of the window while an agent uses this PC's screen is off by default (`notifications.computerUse`); I turn
it on only when they ask for it.

AI providers and the model for each use are in this file too (`providers`, `routing`): the page `autark/models-and-providers` walks through
them. Not in the file: calendars connect with the
tool `calendar.connect` – Google (sign-in with an own client under `calendar.googleClientId`, else its secret iCal
address), Outlook / Microsoft 365 / Teams (action 'microsoft': a sign-in link, with an own app under
`calendar.microsoftClientId`; else the published ICS address), iCloud, Fastmail, Nextcloud, GMX, web.de, Posteo,
mailbox.org (action 'caldav': the address and an app password saved first as a secret, passed as `secret://<id>`),
anything else by ICS link – a secret one (Google's iCal address) saved as a secret and passed as `secret://<id>`; a speech model of this PC downloads with
the commands `voice.localModels` and `voice.pullLocal` of the page `pc`; phone access from outside the network: skill
`devices`.

## Everything else: calling the running app
Anything the app window can do, I can call: `runtime.json` in the data folder holds `{port, token}` while the app
runs. I send `POST http://127.0.0.1:<port>/rpc` with `Authorization: Bearer <token>` and the body
`{"id":1,"method":"<method>","params":{…}}`; the answer is `{"id":1,"result":…}` or `{"id":1,"error":…}`. PowerShell:

```powershell
$r = Get-Content "<data>\runtime.json" | ConvertFrom-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($r.port)/rpc" -Headers @{ Authorization = "Bearer $($r.token)" } -ContentType 'application/json' -Body '{"id":1,"method":"system.info"}'
```

Where the `wf` client is installed, `wf call <method> '<json>'` does the same (in Windows PowerShell the params go on
stdin: `'<json>' | wf call <method> -`). In Secure mode a shell step asks the person, so what a tool does (`devices.list`,
`app.status`) I do with the tool.
`rpc.methods` lists every method with its params; building something on the app: page `autark/building-on-autark`.
