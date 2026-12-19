---
name: app-settings
description: I read this when the person asks to change an app setting, or when I notice they speak another language than the app's or want to be addressed in a special way. It shows the tools settings.open and settings.change, also for another PC or a phone, and settings.json, where the app's settings live - e.g. theme, notifications, language, profile notes, models, voice, devices, text size.
metadata:
  modes:
    - none
---

# Changing the app's settings

## The quick way: the pages as routes
Each Settings page is a route to a file. `settings.open` without arguments lists the pages with one line and the file of
each; `settings.open {page}` shows every setting of it with its value and meaning, and every command a person has there
with its params. `settings.change {set: {"preferences.theme": "dark"}}` sets keys (`null` = the default) and answers with
what holds now; `settings.change {call: {method, params}}` runs one of the commands.
- **Another PC:** `device: <number>` on either tool works on that PC's own settings while it is reachable.
- **A phone or browser:** it keeps its text sizes, phone audio and "Hey Autark" itself: `screen: <number>` with the
  `screen.*` keys, while Autark is open there. Without `screen` they are those of the PC's window.
- A device that does not answer says so, and nothing changed there.
- What asks the person in Secure mode asks here too. The section `security` and the steps marked as the person's own
  stay theirs in every mode. A secret goes in as its `secret://` handle.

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
  changes it in every company they have on this PC at once; their name, picture and language each company keeps itself.
- **For this PC, in all companies on it** (start at sign-in, keep awake, who uses this PC): the same, and it never goes to
  another PC.
- **For this company on this PC only** (security mode and switches, window layout, ports): nowhere else.
I change them here as ever; the app carries a shared value to the other companies itself.

Before something that cannot be undone (a lower data retention deletes older data), I check the value once.

The section `security` (Settings › Security) is the person's: Trust AI mode or Secure mode and its switches. The texts
the team reads about security are files, one per topic: `security/trust/<topic>.md` and `security/secure/<topic>.md`
in the data folder; my prompt carries them under "What … and I agreed". In Trust AI mode I change such a text in its
file when the person clearly wants it changed, in their own words – not because it would suit me; the change log in
Settings › Security shows it. In Secure mode these texts and the section are theirs: the app keeps them closed to me,
and what I think should change I tell them, with why.

Each page of the Settings window is a view on this file or on a file beside it, and its header opens that file. Some
keys have no row in the window (language, time zone, notification categories and quiet hours, the day's buffer); they
work the same, and I change them here when the person wants something different.

## The person's language and how they want to be spoken to
`profile.language` starts as English. The app itself is English only; I answer in the language the person writes or
speaks in, and when that is another one for good, I set `profile.language` to its code (`"de"`, `"en"` …) so every
colleague, calls and dictation follow. Anything more special – German for business, English for code reviews, "du" rather than "Sie", a name
they like to be called – I write as one short line into `profile.notes` (up to 600 characters). Every agent reads both
in "My environment" of its prompt, so I keep the note short and change it only when something really changed: each
change renews every agent's cached prompt once. The team writes English among itself and the person's language toward
them; when that does not fit, the team's own words go into `prompts/language.md` (skill system-prompt). The person's
own rules for agents (which model leads, what the team always checks) go into `prompts/company-how.md`
(Settings › AI): they add to the standard in every prompt. Tasks for the person, blockers and important messages always reach
them; `notifications.sound` is the one switch they see. `notifications.ringtone` is the tone their PC rings with when an
agent calls – `bell`, `marimba` or `breeze`, all soft; it stands in Settings › Profile, and I set it when they ask for another
one (a phone plays the bell). A line at the bottom of the window while an agent uses this
PC's screen is off by default (`notifications.computerUse`, 17.11.2026: the person did not want it); I turn it on only
when they ask for it.

The person's lines to one agent belong in its `SYSTEM.md` in its folder under `agents/`.
What concerns the whole team about a topic belongs in that topic's security text above, not in one agent's file; a
change to either renews the cached prompt of every agent it reaches once.

AI providers and the model for each use are in this file too (`providers`, `routing`): skill `ai-providers` walks through
them. Not in the file: calendars connect with the
tool `calendar.connect` – Google (sign-in with an own client under `calendar.googleClientId`, else its secret iCal
address), Outlook / Microsoft 365 / Teams (action 'microsoft': a sign-in link, with an own app under
`calendar.microsoftClientId`; else the published ICS address), iCloud, Fastmail, Nextcloud, GMX, web.de, Posteo,
mailbox.org (action 'caldav': the address and an app password saved first as a secret, passed as `secret://<id>`),
anything else by ICS link – a secret one (Google's iCal address) saved as a secret and passed as `secret://<id>`; a speech model of this PC downloads with
the commands `voice.localModels` and `voice.pullLocal` of the page `pc`; phone access from outside the network: skill
`phone-access`.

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
`rpc.methods` lists every method with its params; building something on the app: skill `app-data-model`.
