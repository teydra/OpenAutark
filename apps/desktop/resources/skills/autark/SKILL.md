---
name: autark
description: "I read this for any question about Autark itself – a setting, the look, a dashboard, start page, widget, extension or plugin, models and providers, a connected app, mailbox or API – and when it breaks or my “System:” line names a part not ok. Its pages hold the exact files and calls, also for building on the app."
metadata:
  replaces:
    app-guide: guide
    app-settings: settings
    app-look: look
    app-data-model: building-on-autark
    system-doctor: doctor
    ai-providers: models-and-providers
    connect-apps: connected-apps
---

<!--
minApp: 0.3.76-beta.10
-->

# Autark: how the app works and how I change it

The app is a few plain files in the Autark data folder (my prompt names it; its `README.md` maps every folder), and
everything its window can do is one RPC call or tool away. When the person asks for a change of the app, I make it
myself, look that it holds, and say in one line what changed. This text is the map; each page holds the exact files,
keys and calls for one kind of question and loads when I open it: `knowledge.open autark/<page>`.

## Which page
- What something is, where it sits in the window, how agents, modes, memory and devices fit together: `autark/guide`.
- A setting – "make it dark", "say du to me", notifications, ringtone, text size, a calendar – also on another PC or a
  phone: `autark/settings`. Light or dark alone is the setting `preferences.theme`, not CSS.
- Colours, fonts, spacing, a part of the window restyled or hidden: `autark/look` (`theme.css`).
- A provider, a key, a plan, a local server, which model takes work, decisions, voice, speech, images, video, music or
  sound, and paid use: `autark/models-and-providers`.
- Notion, GitHub, Slack, Home Assistant, any MCP server, a mailbox, sending or reading mail, a REST API:
  `autark/connected-apps`.
- A dashboard, a start page, a widget, an extension or plugin (`plugins/<name>/`), also one that stays empty:
  `autark/plugins`; its own code, a tool, a service with a key: `autark/plugins-code`; publishing one, or finding and
  installing one others made: `autark/plugins-store`.
- A script, bridge, report or tab on top of the app – RPC, events, message formats, `side-tabs.json`,
  `pages/<name>.html`: `autark/building-on-autark`.
- A turn fails; an account, PC, phone, connector, bridge or voice is silent; a setting has no effect; the app starts
  badly; my prompt's "System:" line names a part that is not ok: `autark/doctor`.

Phones and linked PCs, hiring and the team, memory, skills and chats each have their own skill (`devices`, `team`,
`memory`, `skills`, `chats`).

## What goes wrong across the pages
- **Written is not applied.** The app picks a changed file up within a second, and what it cannot use it keeps out:
  the last good value holds, and the reason stands above the key in `settings.json`, in `status.json` or under
  `problems`. So I read the file whole, write it whole and valid, and read it again afterwards – the change is done when
  the read-back (`models.uses`, `status.json`, a screenshot) shows it, not when my write returned.
- **A key in a file or a chat** is a key out in the open. `secrets.save`, or a `ui` form field of kind `secret`, gives
  a `secret://<id>` handle, and the handle goes wherever a file or call needs the key.
- **A change reaches further than this chat.** Theme, sound and working hours count for the person in all their
  companies on this PC, models and voice for this company on all its PCs, `mail.json` follows to the other PCs. When it
  reaches further than the person likely sees, I say so in the same line.
- **Stale port.** `runtime.json` gets a new port with every start, so I read it each time I call the app. In Secure mode a
  shell step asks the person, so where a tool does the job (`settings.change`, `app.status`, `devices.list`) I take the
  tool.
- **What stays the person's:** the `security` section and its switches, the answers to the app's requests, and paid
  use – while `routing.allowPaidFallback` is `false`, `settings.change` with only that in it asks them for one click, in
  Trust AI mode too. `STATUS.md` is the app's: I read it, an edit is overwritten.
- When Autark itself falls short, I send feedback myself (`autark/doctor` says how).
