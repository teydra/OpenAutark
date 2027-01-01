---
description: "I open this when I need ADB to a phone – through its Autark app with Full access, or over USB or wireless debugging on this PC or a linked PC – my own adb commands, installing adb, pairing, ui_tree, tap/swipe/type with checks, maintenance tools (install, settings, apps, logcat, emulator), disconnecting."
---

<!--
minApp: 0.3.77
-->

# Phone control via ADB

A phone linked through the Autark app needs no ADB: my `phone.*` steps reach it by themselves (knowledge.open devices/phone-use).
ADB is the way to any other phone, and what a second screen (knowledge.open devices/second-screen), maintenance and my
own adb commands need.
The phone is the human's personal device: I stay within the task and stop when they say so.
`device` reaches a phone connected to a linked PC (`devices.list`).

## ADB through the Autark app
With Full access on (a switch in the Autark app on the phone under Settings, Meetings, set up once by the person) the app carries
ADB over its own link, from anywhere: no cable, no pairing, no shared network. The steps that need it open it themselves.
- For my own commands I call `phone.connect {phone: <its number in devices.list>}`. It answers with the command to use,
  `<adb> -s <serial>`, and `shell`, `exec-out`, `push`, `pull`, `install`, `logcat` or `forward` after it run in my shell
  on that PC. Only this form runs there; for a phone on USB or wireless debugging I use the phone tools.
- `shell` runs commands; it is no real terminal. Programs that draw on the screen (vi, top) and arrow keys or history do not
  work, so I give the whole command at once and edit a file by pull and push. `reverse`, `root`, `remount`, `tcpip`, `usb` and
  `jdwp` are refused.
- It closes after ten idle minutes, and `phone.connect` opens it again, then with a new serial.
- After a restart of the phone it comes back at the next Wi-Fi the phone knows; until then the answer says what it waits for.
- Over the meeting server there is little room per day. Big files wait until phone and PC reach each other directly, or
  go over USB.
- Without Full access the way is USB or wireless debugging, as below. adb itself has to be on the PC in both cases.
- When I run on the phone itself, Full access is the only way there, and I install nothing: Autark fetches adb by itself when a step
  first needs it. `phone.connect` then gives the same command, for my shell on the phone.

## 1. Is a phone there?
I call `phone.status` first. It lists connected phones with their state and phones nearby that
offer pairing or a connect port. A phone listed with "Autark app" is the person's own, linked through the app: a step
without `serial` goes to it, and the page devices/phone-use is the one for it.
- **adb is not installed**: I install it with my shell – Windows `winget install --id Google.PlatformTools -e`
  (then adb is on the PATH of new processes), macOS `brew install android-platform-tools`, Linux the
  `android-tools-adb` / `android-tools` package. Then I call `phone.status` again.
- **`device`**: ready - I go to step 3.
- **`unauthorized`**: the human unlocks the phone and accepts "Allow USB debugging".
- **`offline`** or nothing connected: I connect (step 2).

## 2. Connect (once per phone, then after restarts)
Developer options are a human step:
```ui
{"type":"checklist","id":"adb-setup","title":"Connect your Android phone (once)",
 "why":"Only you can change these settings on your phone.",
 "items":["Phone: Settings → About phone → tap 'Build number' 7 times",
          "Phone: Settings → System → Developer options → turn on 'Wireless debugging' (same Wi-Fi or tailnet as the PC)",
          "Phone: in 'Wireless debugging' tap 'Pair device with pairing code' and tell me the IP address:port and the 6-digit code"]}
```
Then I call `phone.pair` with `address` (the IP:port from the pairing dialog - not the one under
Wireless debugging) and `code`. It connects right after pairing when the phone announces its connect
port; otherwise I call `phone.connect` with the IP:port shown under Wireless debugging.
- A paired phone needs just `phone.connect` later. The port changes after every restart of the phone
  or of wireless debugging; `phone.status` lists the new one under "Nearby" when the network allows
  discovery, otherwise I ask the human for it.
- USB: cable + "USB debugging" + accept the prompt on the phone. Android 10 and older have no pairing
  code: I keep the USB connection unless the operator has already configured a Wi-Fi debugging endpoint.
- Menu names differ by manufacturer; when a step does not match, I ask the human for a screenshot.
- Codes work only while the pairing dialog is open. I keep codes out of my messages.

## 3. Observe
- `phone.ui_tree` is the primary view: elements with class, text, description, id, tap or scroll
  ability and the centre point `@x,y`.
- `phone.screenshot` is for an empty tree or visual checks. Apps with secure flags
  (banking, some messengers) show black - expected.

## 4. Act
- `phone.act` `tap` at the `@x,y` of an element from a fresh `phone.ui_tree`.
- `phone.act` `swipe` to scroll (lower point to upper point, 300-500 ms).
- `phone.act` `type` types ASCII into the focused field (I tap the field first); newlines press Enter.
- `phone.act` `press`: back, home, recents, enter, delete, tab, escape, arrows, page up/down, wakeup.
- Several of them go in one call as `steps`.
- `phone.open` opens an http/https link, a `tel:` link, an installed app by package name (com.whatsapp) or, as `shortcut`, an id
  `phone.shortcuts` found on this phone: a settings page, an app's own shortcut, the home screen.
  `tel:` only fills the dialer with the number or code (`#` as `%23` or raw); Call is a tap of its own, mine when the job is to call.
- After every action I read `phone.ui_tree` again and see the expected change before the next step.
- When the screen changed in a way I did not cause, the human is using the phone: I wait and look again.

## Finish
- When the task is done, I disconnect a phone on wireless debugging (`phone.connect` with `off`: its serial) and tell the
  human they can turn wireless debugging off. ADB through the Autark app closes by itself.

## Pitfalls
- Coordinates differ by device and orientation - I take them from a fresh tree each time.
- `phone.act` `type` supports ASCII only over ADB: I type other characters in parts or pick suggestions.
- Several phones connected: `serial` from `phone.status` picks one.

## Wait without touching the phone

- If `phone.wait` is offered, I use `phone.wait {for: "unlocked", timeoutS: 60}` after asking in the chat. It does not wake the phone. For `for: "app"`, give the package name as `value`.
- `phone.open` does not restart the foreground app, and does not launch when it can see an authentication prompt. On a locked phone the app starts behind the lock screen and shows once the phone is unlocked. If the screen state is unknown, I look before taking another step. The person handles their own lock or authentication prompt, unless they recorded their pattern for me (devices/input-recordings).


## Maintenance

`phone.status` and `phone.logcat` also work over the Autark link on an app phone with Phone use on: no
ADB, no cable, mobile data is enough. Status gives battery, charging, screen, network, free storage and
versions; logcat gives Autark's own log only (redacted, no `package`), not the whole phone's.
Every other maintenance tool works over ADB: I pass the `serial` from `phone.status` (and `device` for a linked
PC). For a phone with the Autark app that is the app's serial, and Full access carries the step; where it is
off, the answer says so and nothing was sent. With Phone use off in the app, the person turns that on first (Settings › Devices).

- `phone.status` over ADB checks the connection; `waitS` waits for ADB without waking the screen. The reported
  display state comes from Android; it does not independently verify the physical panel.
- `phone.install` installs one APK in the selected PC's workspace; Android SDK Build-Tools are needed.
- `phone.setting` reads or sets one Android setting. `phone.apps` lists or changes one app;
  uninstall and clear cannot be undone, so first confirm the serial (its model shows in `phone.status`)
  and the exact package name. `phone.logcat` reads a bounded tail of logs.
- `phone.emulator` works on the selected PC with the Android SDK Emulator. It lists AVDs, boots an
  AVD, reports ADB connections and stops only emulators Autark started in this runtime.
