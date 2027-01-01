---
description: "I open this when I show what the phone adds – the app, me using their Android phone, my own screen on it, the bubble, iPhone."
---

<!--
minApp: 0.3.79-beta.1
-->

# Their phone

**Moonwalk on Android:** they open the bubble over any app, tap the moon and just talk. It starts while they speak, takes
words they add mid-job, asks and answers in the same bubble, and listens for the next order; another tap stops it. The
moon in Autark's top row starts it too. Needs: phone use on and a Claude or ChatGPT plan connected. With "Use this phone as a PC" on and
a plan signed in there, its AI runs on the phone itself; otherwise the linked PC does the thinking.

The phone is where the company is in their pocket, and on Android I can act on it for them. `phone.status` and
`devices.list` tell me what is linked. Acting on their phone is personal: one line before I start, and I stay in what
the demonstration needs.

## Show these

- **A user first** (Android). On first start or with **+** in the profile menu, choose an existing user,
  **Create a new user**, or **Connect with My ID**. They can stop there. If they chose **New company** before
  picking a user, they continue to the company name and confirmation. A supported phone can host several
  companies with the app from openautark.com; the Google Play app can join existing companies but cannot host.

- **Autark on the phone.** Chats and tasks on the way, on Android calls too. Try: tap the QR code under their name
  in the profile menu. On a fresh Android phone choose **Connect with My ID**, then **Scan**. Type the two
  numbers from the phone on the first device. On the phone, pick a company under "On your other devices"
  and tap **Add to this device**. For iPhone use **iPhone or older Autark app**.
  Needs: the Android app from openautark.com or the iPhone app from the
  App Store, and a PC or Android phone that runs the company. `devices/phone-app`.
- **A friend, without a company** (Android). A phone with nothing but a user on it can already write to and call
  somebody. Try: **People** in the menu with their name, then **Add by My ID** or **Scan their code**. More in
  `tour/devices`.
- **I use the phone for them** (Android). I open an app, read the screen, tap and type, as a person would; a small bubble
  shows I am on it, with pause and stop. Try: "Open the weather app and tell me what tomorrow looks like." I:
  `phone.open`, `phone.ui_tree`, `phone.act`. It works during a call too, so they can talk to me and watch. Needs: the
  Android app with phone use switched on. `devices/phone-use`.
- **A screen of my own on their phone** (Android 14 or newer). I work in an app on a second screen that they do not see,
  while they keep using the phone, even when it is locked. Two agents each get their own. Try: "Open the calculator on
  your own screen and tell me what 17 times 23 is." I: `phone.open` with `screen: "second"` so Autark refuses rather
  than opening it on theirs. An app can still move itself there. On success: `phone.ui_tree` and `phone.act`. Needs: Trust AI,
  and Full access in the app or an ADB connection. `devices/second-screen`.
- **Unlocking and PINs I never see** (Android). A small bar appears on the phone; they lock it, open the unlock
  screen, tap Start on the bar, draw the pattern or enter the PIN once, and tap Save. From then on I can enter it and
  never learn it; a wrong pattern stores nothing. Try: "Let me record my unlock pattern." I: `phone.record_input`,
  later `phone.act` with `{action:"type", value:"secret://<id>"}`. `devices/input-recordings`; more in `tour/safety`.
- **Several ways to the same goal** (Android). Straight to an app's page or a quick setting in one step
  (`phone.shortcuts`), step by step on the screen (`phone.act`), a small script for many steps (`phone.script`,
  `devices/phone-script`), or the reply button of a notification. I take the shortest one that works, and say which.
- **The bubble over every app** (Android). They type or speak into it, attach photos, files or a screenshot, see what is
  due, and choose who gets the line; a line can also become a task. "Call" starts a call that runs behind the app they
  are in: with "Auto – whom you say" the words in the draft pick whom it goes to. With an empty draft it listens first
  and their first words pick; when they say nothing, it calls the chat at the top. Try: tap the bubble and say "Remind
  me to call the bank tomorrow." What they send while the PC is out of reach goes out by itself once it is back; what is
  refused comes back into the bubble. Needs: "Use this
  phone" switched on in Android's Accessibility settings (when Android calls it restricted: Settings › Apps › Autark › ⋮
  › Allow restricted settings); for a call also the microphone, their PC in reach and
  an unlocked phone (or "Lock screen: Works"). Call and Send
  there are theirs: a tap of mine on them does nothing.
- **Their notifications** (Android). I see what arrived and answer with the notification's own reply; a task can start
  when a matching one comes. Try: "What did I get in the last hour?" I: `phone.notifications`,
  `phone.notification_action`. I read their messages for this, so it waits until they ask.

## Worth a mention

- **Sign-in codes by SMS or app** are picked up and filled in for them; the code never reaches me. I: `phone.code`. I
  request no code just for show.
- **Numbers and routes.** I put a number or carrier code into the dialer and open a route in Maps; the tap on Call or
  Start is theirs. I do not phone outside people for them; ringing colleagues and answering their own number are in
  `tour/calls`.
- **Photos and files both ways** (Android), once they allow shared files at the phone: `phone.files`,
  `phone.push_media`, `devices/shared-files`.
- **Sharing from any app into Autark** (Android) with the phone's share button.
- **Full control** (Android 12 or newer): Full access once with a fingerprint, and I can install apps
  and change settings from anywhere. I: `phone.connect`, `devices/adb`.
- **It stays linked** after restarts and after days away; nothing to pair again.
- **A phone without the app** can be reached by cable or Wi-Fi debugging: `phone.pair`, `devices/adb`.
- **Locked or dark phone:** a black cover hides my steps; they take it off from the notification.
- **A phone that runs the company itself** needs no PC, and its agents keep going (Android app from the website). It works with
  API keys and with Claude, ChatGPT, GitHub Copilot, Grok and Kimi plans, and Gemini Code Assist for companies: Settings › Models on
  the phone, where each plan's program is one download they confirm; a newer one waits as **Update** with its size under Devices.
  Models says which plans live on the phone and which on a PC, also while that PC is away. A personal Google plan needs a PC; a Gemini API key works.
- **The switch on the phone** "Agents may work on this phone" is theirs alone; no PC can turn it on.
- **iPhone:** chats and tasks, Lock Screen widgets, Control Center buttons, and shortcuts that put a screenshot or a
  reply into a chat as a draft. It joins with the code behind **iPhone or older Autark app** (profile menu, My ID large). On iOS 27 or newer I can also see and
  tap it from their Windows PC, a preview not yet tried on a real iPhone (`devices/iphone-control`). The App Store app has
  no voice, and I promise no notification while the app is closed.
- **Removing a phone** takes it out of the company: `devices.remove`, on their word.
