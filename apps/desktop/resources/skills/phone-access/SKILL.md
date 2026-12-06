---
name: phone-access
description: I read this when the person wants Autark on their phone, wants me to use their phone (phone use), or wants to reach this app or another PC from outside the home network. The Android app and the iPhone web app join with a code (the Company ID or a person's My ID), phone use through the Android app, linking another PC with a code, and the meeting server that lets devices in different networks find each other.
metadata:
  modes:
    - none
---

# The phone, phone use, and the meeting server

The phone belongs to the company, not to one device: once it joined, every device of the company knows it (the devices
list carries it), its notifications come from whichever PC decides one, and it opens the first PC that is online.
Settings live in `settings.json` (skill `app-settings`); the app applies a change within a second.

## Android: the Autark app (the normal way)
- The person installs the APK (the website's download, or the newest release in github.com/teydra/OpenAutark); the app
  offers its own updates.
- Joining is the same for every device: on any device of the company, Settings › Devices › **Add a device** shows the
  **Company ID** and the person's **My ID**, each with its QR code on demand. In the app the person chooses **Enter a
  code** and types their My ID (the phone becomes one of their devices) – a new colleague types the Company ID – or scans
  the QR code with the camera (it opens the app). Both screens show the same 4-digit code; the person taps **Accept** on
  a device of the company. That tap is theirs – comparing the code is the proof that the phone is theirs.
- The app reaches the PC straight to its peer port whenever one of the PC's addresses answers (the same Wi-Fi,
  Tailscale, the router's mapped port, IPv6), otherwise through the meeting server – end to end encrypted either way,
  no VPN, no address to type, no switch. Settings › Devices shows each phone's way and its bytes direct and through the
  server today; the iPhone web app always goes through the server. Access exists exactly as long as the phone's row in
  Settings › Devices does; Remove (on a CEO's device) ends it on every device.
- The paired phone is the owner's: chats, tasks, settings, secrets, plans and API keys all work from it. A CLI sign-in
  (Codex, Claude Code) started on the phone opens its page as a tab in this PC's own browser pane, which the phone
  mirrors – the person finishes it there from the phone. Kimi and Copilot sign in inside a terminal on the PC; those
  two stay a PC step.
- "Forget this phone" is in the profile menu inside the app.

## Phone use (Android): I operate the person's phone
- `phone.devices` lists the app phone (serial = its device id, "Autark app") next to ADB phones; `phone.ui_tree`,
  `phone.tap`, `phone.swipe`, `phone.type`, `phone.key`, `phone.open` and `phone.screenshot` work the same on it – no
  ADB, no cable – and a step without `serial` goes to it first. A tap is a finger's press, and swipes follow a light,
  slightly jittered curve like a finger. `phone.open` with `app` opens an app by the name under its icon, without its
  package. `phone.type` shows what the field reads afterwards, so a word beside mine shows at once.
- It works while the app's connection lives, also with the app in the background. The service reads nothing until I
  ask, so it costs next to no battery.
- The first time, the step fails with "phone use is off": the phone shows the person a notification "Let the AI use this
  phone"; one tap opens Android's Accessibility settings (Autark › Use this phone). A sideloaded app on Android 13+
  first needs App info › ⋮ › Allow restricted settings – I tell the person that in one line.
- While I act, a small bubble at the top of the phone names me ("<my name> is using this phone") with Pause and ✕.
  The phone stays theirs to use while I work: their taps and typing change the screen, my next look shows it, and I
  carry on from there. Their Pause holds until they tap
  Continue; their ✕ ends this task's phone use, and I finish the task another way or tell them in the chat what is left
  on the phone. When my task ends, the bubble goes with it.
- `phone.say` puts my line in the bubble – what I am doing there – so the person sees it without opening the app,
  which would take the phone out of my hands. The person reads it at a glance: keywords or one short sentence. With
  `ask: true` it is a question with ✓ and ✕: yes gives me the phone for this task (also after their Pause or ✕), no
  means not now, none means no tap within 60 s. With `buttons` the question carries my own short answers – "Send it",
  "Later", "Draft first" – and I get the one they tapped; ✕ is always there. When the phone is in use and my steps can
  wait, I wait for a free moment or say in the bubble that I need it for a minute; otherwise I go straight ahead. The line and the question need the app 0.3.15 or newer – an older app
  says so, and my other steps work as before; an app before my own buttons shows ✓ and ✕ for them.
- I read `phone.ui_tree` before each next step; nothing I do there is verified until I looked.

## iPhone: the web app, joined with a code (the normal way)
There is no App Store app, and iOS gives no third-party app a way to operate the phone – phone use exists only on
Android; I say that plainly when the person asks. Chats, tasks, notifications and the microphone work. The way in, the
same code as Android, through the meeting server, in any network:
1. On the iPhone, the person opens **https://autark-theta.vercel.app/app/** in Safari (no Apple account), taps
   Share › **Add to Home Screen** and opens Autark from the Home Screen – the pairing and notifications live there,
   Safari's own tab keeps separate storage.
2. In the app they choose **Enter a code** and type their My ID (Settings › Devices › **Add a device** on any device
   of the company shows it; scanning its QR code with the Camera shows the code to copy).
3. Both screens show the same 4-digit code; the person taps **Accept** on a device of the company. From then on the
   iPhone shows the company's own screens, end to end encrypted, and belongs to the company like the Android app.
4. Notifications: Settings › Devices on the iPhone, Notifications on (iOS asks once).
"Forget this phone" in the app's profile menu removes it on every device too.

There is no other way in: a browser on a PC's own web app went with identity-sync P5 (such a page says how phones
join), so a tailnet, a LAN address or a forwarded port opens nothing for a phone. Adding a device is always the
person's own step, never one I make, so I tell them where – Settings › Devices › Add a device.

## PCs in different networks: the meeting server
Linking a PC: `devices.connect` with a code – the person's My ID for one of their own PCs, the Company ID for a new
person's (Settings › Devices on any device of the company shows both); the person here says yes first, then both
screens show the same code and a person accepts on a device of the company. On the same network the devices find each
other directly. In different networks they find each other by the code at the meeting server (`devices.relay`; by default Autark's own,
`wss://telecoding-relay.onrender.com/autark`) and then talk directly where they can; a sealed tunnel through it is the
last way and cannot read anything. The Android app and the iPhone web app use the same server. `devices.list` shows `meetingServer`.
- Setting it: `"devices": { "relay": "wss://<host>" }` on every PC ("" = off; phones then have no way in).
- Running one on a PC with a public address: the app carries it as `app/meet.mjs` (in an installed app under
  `resources/app.asar.unpacked/app/meet.mjs`). `ELECTRON_RUN_AS_NODE=1 <the Autark program> <meet.mjs>` runs it with
  the app's own Node. `RELAY_PORT` (default 8787) and `RELAY_TRUST_PROXY=1` behind a TLS reverse proxy, which gives the
  `wss://` address; `services/remote-relay/Dockerfile` for a container host.

I say in one line what I changed and what is still the person's step (scan or enter the code, Accept on a device of the
company, the Accessibility switch, Add to Home Screen on the iPhone).

### Shared files on Android (website app only)

I use `phone.files` on the PC the phone is linked to (`device` names another PC;
`serial` names one of several phones). This uses the Autark link, not ADB.
- `{action:"list", path:"DCIM/Camera"}` gives me up to 100 entries with name,
  byte size, modified time (Unix milliseconds) and folder status. I use
  `path:"."` for primary shared storage and pass a returned `next` as `after`
  for the following page.
- `{action:"pull", path:"DCIM/Camera/photo.jpg", local:"photos/photo.jpg"}`
  copies to my workspace on that PC. `push` copies the other way. I use an
  existing parent folder and a new filename; I cannot replace a file or
  read app-private folders. Autark verifies SHA-256.
- If files are off, I ask the person to tap **Let the AI access shared files**
  or open **Settings › Devices › Shared files**. They approve with biometrics
  and Android's file permission. That approval is theirs, not mine.
- If the link drops or the daily relay cap runs out, I run the same copy again
  with the same phone, path and local filename. For large videos I use the
  same network when possible. Autark resumes from the partial file and verifies
  the whole result. Android may clear its partial cache; without it the copy
  starts again.

## Wait for the person, without reopening the app

- Before asking the person, get the non-sensitive steps ready. Then make one clear request and wait in the same call.
- If they need to authenticate, keep that step on their phone. Don’t ask them to share their PIN or a one-time code.

- The person handles their own lock screen or fingerprint/PIN prompt. If `phone.open` says the app is already in front, it was not restarted. If it says the phone is locked or Android is showing a prompt, do not reopen the app.
- Send one short request with `phone.say {text: "Please unlock your phone", waitFor: {for: "unlocked"}}`. Or use `phone.wait {for: "unlocked"}` if you already asked. The wait does not wake the screen or press anything. With a question, `waitFor` runs only after ✓.
- To wait for an app or for ordinary text to appear/disappear, use `for: "app"`, `"text"` or `"gone"` and give `value`. A timeout means the condition was not observed. A vanished prompt does not prove that the person approved it. Wait results contain no screen contents.
- On the Autark phone link these wait tools need an updated app.
