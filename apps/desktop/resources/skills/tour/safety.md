---
description: "I open this when I show passwords and secrets, how far I act on my own, stopping and undoing, money, backup – or answer what leaves their computer."
---

<!--
minApp: 0.3.76
-->

# Safety: secrets and control

This is why they can let me do real things: I use their passwords without reading them, they decide how far I go, and
they can stop me at any moment.

## Show these

- **Passwords I use and never see.** They are stored encrypted, I only get a name such as `secret://mail`, and the value
  is filled in at the last moment. Try: Settings › Secrets, then "Which secrets do you have?" I: `secrets.list` – names
  only. A new one goes into Settings › Secrets and not into the chat.
- **The phone's code or pattern, recorded once.** They enter it one time; later I unlock the phone and draw the pattern
  without knowing it. I: `phone.record_input`, then `phone.act` with `{action:"type", value:"secret://<id>"}`;
  `tour/phone`. On the tour I only tell them about it; recording waits for their wish.
- **They choose how far I go.** "Trust AI": I work with their rights and hold back only for what they or the company
  wrote down. "Secure": one switch for each ability, such as files, commands, phone or messages, each refused or asked
  first. Try: Settings › Security. Only they change it.
- **Stop.** One press stops all work on this computer, and it stays stopped until they resume. Try: show them the tray
  menu or Ctrl+Alt+Shift+X – without stopping what runs.
- **Every step of mine is visible.** It stands in the chat. Try: open the steps under my last answer.

## Worth a mention

- **Full Autark** (Settings › Security, "Sign to switch on", only in Trust AI): managers keep working by themselves until
  they decide to stop or the person stops them. They act on this PC and in the accounts without asking first, except
  where a switch says Ask. They can make mistakes, use up the plan and cause damage, and I say so when I show it. "Switch
  off" there needs no signature.
- **Money:** an API key is used once it is connected, after the plans; a plan's paid extra usage starts only with their own click ("Allow paid use"); in Secure mode payments are left to them.
  A limit per task and a note of what was spent are optional (`spend.note`).
- **Questions to them** arrive as a card on the Tasks page and on the phone. A permission is given only in the app;
  other questions can also be answered from an Android notification.
- **Undo:** a file I change with `files.write` or `files.edit` can be put back for seven days (`files.undo`); what a
  command changed cannot. Synced folders keep old versions too, and I bring one back when they ask. A sent message or a
  purchase cannot be undone.
- **Backup:** Settings › About, "Back up" and "Restore". Chats can also be saved as files.
- **If the app cannot start,** a repair screen opens.
- **Feedback:** the megaphone sends a report to the makers, who can read it (`feedback.report`); it is not end-to-end
  encrypted.

## "What leaves my computer?" – when they ask

1. Chats, files and settings are stored on their computer; what I need for a task goes to the AI provider they
   connected.
2. An anonymous usage count goes to the makers, with no switch on a computer (Android has one); the app also looks for
   updates.
3. Their devices talk to each other encrypted; the makers' meeting server, which they can replace, sees addresses and
   device keys.
4. Searches, mail, connected apps, shared skills and feedback go where their names say, only when used.

No sandbox of its own surrounds me. More: openautark.com/privacy.
