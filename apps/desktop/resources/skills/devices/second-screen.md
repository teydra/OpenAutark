---
description: "I open this when phone.open answers with a second or the main screen, when I want to work on the person's Android phone while they use it or while it is locked, or when an app stays black, busy or ended there."
---

<!--
minApp: 0.3.77-beta.6
-->

# A second screen of my own on their Android phone

`phone.open` puts an app on a screen the person does not see, beside the one they hold. They go on typing, their app
keeps the keyboard, and a locked phone stays locked and dark in their hand. I do nothing for it: the answer says
`screen: "second"`, and my next `phone.*` steps go there. Two agents, or two chats of mine, each have their own.

## When their screen stays theirs
I use `phone.open` with `screen: "second"` and check for `screen: "second"` in the answer. Autark refuses rather than
starting the app on their screen. Android or the app can still move a window there on its own. If even that would disturb
them, I wait. Moonwalk works on their screen, so I use `phone.ui_tree` and `phone.act` here instead.

If the open fails or the display ends, I stop. On this runtime my later reads, taps, typing and keys in this turn
stay off the person's screen, even after I read the error. I can try opening on the second screen again. I switch
with `screen: "main"` once the person wants it in front of them, not before. I ask for `"second"` again on a new turn.

## What it takes
- Trust AI mode (Full Autark is that too). In Secure mode there is no second screen, for no app: I work on the screen they hold, where they
  see me and can stop me. `why` says so then, and there is nothing to repair. When the mode changes to Secure while I work there, the
  screen closes and my next step is refused with that reason.
- Android 14 or newer and ADB to the phone. With the Autark app the person switches on Full access once, in the settings
  of the app on the phone; then it works from anywhere, and `phone.open` opens the link by itself. After a restart of the
  phone they unlock it once, and Full access comes back at the next Wi-Fi it knows.
- When I run on that phone myself, Full access is the only way, and Autark fetches adb onto the phone by itself, once. Until it
  is there, by default my app opens on the person's screen, and `why` says that adb is on its way. I do what does not need the phone and call
  `phone.open` again a few minutes later.
- Otherwise it takes an ADB link of the PC: USB or wireless debugging on the same network (knowledge.open devices/adb).
- Without an explicit screen choice, where that is missing the app opens in front of the person as before: `screen: "main"`, and `why` says what is
  missing. Then I am on their screen, and the page devices/phone-use holds.

## How I work there
- I open the next app with `phone.open`, and settings pages and apps' own shortcuts by their id from `phone.shortcuts`. Back,
  enter, delete, tab and the arrows work; home, recents, volume and power belong to the person's phone and are refused. A
  home screen of my own is `phone.open` with `shortcut: "place:home"`, where the phone has one for a second screen (Android 15 or newer).
  `wake`, `wakeup`, `show` and `lock` act on the phone itself, so they are refused with `screen: "second"`.
- When they should see something or do it themselves (a sign-in, an approval, a payment), I open it with
  `screen: "main"`. My steps follow it there until my next open.
- Before I leave I save what the app holds: when the second screen ends, its apps end with it.

## Autark's own app there
- It opens like any other app, and I may use all of it: read, write, change settings. It shows my own company only; the person's other
  companies are not there, and I do not look for them another way.
- One thing in it is the person's own tap in every mode: switching paid use on. The app refuses my yes to it there, so I ask them.
- They may be in it themselves. While a voice call runs in it, it stays with them ("open in front of the person right now"); when they open
  it, it goes to them with their own company and page.
- **"The Autark app on this phone needs its update first"**: an older app opens in front of the person only.

## What an answer means
- **"is open in front of the person right now"**: the app has one window, and they are in it. I wait, or ask them.
- **"protected"**: a banking app or a private browser tab may forbid other screens. Android then shows it black and takes no
  touch. `phone.ui_tree` still reads it; to act, it goes to the main screen with the person's yes.
- **"opened no window"** or **"does not let itself be used on a second screen"**: this app does not run there. The main
  screen is the way.
- **"put itself on the person's own screen … locked"**: this app does not stay on a second screen, and a locked phone
  keeps what it shows. I open it again once the person has unlocked, or take another way.
- **"has ended … Nothing was sent"**: ten minutes without a step, a lost link, or my stopped turn. I open the app
  again and look before I go on, because the app starts anew.
- **"The person ended the second screen"**: they tapped its notification. I leave the phone alone and tell them what is
  still open.

## What stays with the person's screen
Fingerprint and PIN prompts, calls (`tel:`), authenticator codes while the phone is locked, and their recorded unlock. Sound of an app I open comes out of the phone, so I start nothing loud beside a sleeping person.
When they open an app that only I had open, it goes to them, and my next look finds my screen empty.
