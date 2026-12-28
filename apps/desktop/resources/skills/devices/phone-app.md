---
description: "I open this when the person wants Autark on their Android phone or iPhone – installing the app, joining with the Company ID or My ID, the code the phone shows and Accept, how the phone reaches the PC, removing or forgetting a phone."
---

<!--
minApp: 0.3.76
-->

# The phone app: Android and iPhone join with a code

The phone belongs to the company, not to one device: once it joined, every device of the company knows it (the devices
list carries it), its notifications come from whichever PC decides one, and it opens the first PC that is online.
Settings live in `settings.json` (knowledge.open autark/settings); the app applies a change within a second.

## Android: the Autark app (the normal way)
- The Google Play edition updates through Google Play. When it says a step is unavailable, I say what this edition can
  do instead. I never send the person to another download or a page offering one from inside the Play app.
- If Settings › Devices › This phone shows **Whole version**, **Get** adds phone use. Only the Lite app that updates itself
  has that button. I suggest it only when I know the person has that edition.
- The person's **own** phone joins with their one My ID: on their PC the profile menu shows the person's **My ID** under the
  name (a tap makes it large, with its QR code). On the phone they open the profile menu in the app and **Scan** the code, or type the nine digits and
  **Connect**; the phone shows two numbers, and they type them on the PC, where the profile menu opens with **A new phone wants to join** – or, in Trust AI mode, tell
  me the two numbers, and I let it in with `devices.add_mine`. An app that still asks for a code only (an older one) takes
  the one behind **iPhone or older Autark app**, on My ID large.
- An Android phone that is in **no company yet** has no profile menu, so My ID comes second there: it joins its first company under
  **Enter ID** with the **Company ID**. If the person is already in that company, they type their name as it stands there under
  **Create new account** and tap **I'm already in this company**, not **Join**: then it becomes their device, not a new
  person. After that, My ID stands in its profile menu too.
- One company alone, and anybody else's phone: any device of the company shows under Team, **+** the **Company ID**. In the app
  the person chooses **Enter ID**, types it and taps **Connect**, or chooses **Scan QR code** in Autark. The Android app then asks
  **Who joins?**: one of the phone's accounts or a new
  one; the iPhone app does not ask and joins as a new person named after the phone, so the code behind **iPhone or older Autark
  app** is the way for somebody the company already has. The phone shows 4 digits when Autark itself scans a QR code with the company key,
  8 after a typed ID or when the camera or another app opened the link.
  The person types it on a device of the company, in the row that asks to join, and chooses **Accept** – or, in Trust AI
  mode, tells me the code their phone shows and I accept with `devices.decide` (`devices.requests` lists who asks, without
  the code). Digits in a device's or person's name are never the code.
  Without their word I accept no device; in Secure mode typing it is always theirs. After three wrong codes
  the phone asks again. A device of the company with an older Autark shows the 4 digits itself after typed digits; then
  the phone has the field for them, and Accept follows on that device.
- A name the company already has means that person: the row to accept says whose device it becomes. A device already
  listed there joins only as its own person; another name is refused, and the message says whose device it is.
- The app reaches the PC straight to its peer port whenever one of the PC's addresses answers (the same Wi-Fi,
  Tailscale, the router's mapped port, IPv6), otherwise through the meeting server – end to end encrypted either way,
  no VPN, no address to type, no switch. Settings › Devices shows each phone's way and its bytes direct and through the
  server today. The iPhone app can also connect directly. Access exists exactly as long as the phone's row in
  Settings › Devices does; Remove there, on any person's device of the company, or `devices.remove` ends it on every device.
- The link comes back by itself after a restart (once the phone was unlocked the first time), after an app update, and with
  phone use on also when Android ended the app. After Android's **Force stop**, or if the phone stays away, the person opens
  the app once. An offline phone needs no ADB: `phone.status` names it and says since when.
- The paired phone is the owner's: chats, tasks, settings, secrets, plans and API keys all work from it. Every plan
  signs in from the phone as well (its tile under Settings › Models): the provider's page opens in the phone's own
  browser, the person confirms there, and Autark is in front again, signed in. Where a page shows a code or asks for
  one (Gemini CLI, a phone without the app), the sheet in Autark has the field for it or shows it large.
- To take a company off the phone: the ⋯ behind it in the app's profile menu, **Delete…**, then **Delete from this phone** (their
  other devices keep it), or **Remove <their name> from <the company>** (they leave it on all their PCs and phones).

## iPhone: the app from the App Store, joined with a code
The iPhone app is in the App Store (https://apps.apple.com/app/id6842164989), and iOS gives no third-party app a way to operate the phone – phone use exists only on
Android; I say that plainly when the person asks. Chats, tasks, notifications and the microphone work. One thing I can do there:
`phone.shortcuts` with the iPhone's serial lists known apps and the few settings pages Apple opens to apps (default apps, passwords,
Personal Voice …), and `phone.open` brings one up in front of the person, as it does a web address. It works only while they have
Autark in front, so the first open sends Autark behind and the next waits until they are back; I cannot see or tap what opened. For any
other settings page I tell them the way through the Settings app. The way in, the
same code as Android:
1. On the iPhone, the person installs the app from the App Store and opens it.
2. On a device of the company they open the profile menu, tap My ID and then **iPhone or older Autark app**: the iPhone app knows
   that code, not yet the My ID above it. In Autark on the iPhone they choose **Scan QR code** for its QR code. Or they choose
   **Enter a code instead**, type its 9 digits and tap **Connect**. It opens the company that is open on that device.
3. The app shows 4 digits after an in-app scan with the company key, 8 after a typed ID or a link opened from another
   app. The person types the code on a device of the company, in the row that asks
   to join, and chooses **Accept** (in Trust AI mode I can accept with `devices.decide` once they tell me the code). From then on the
   iPhone shows the company's own screens, end to end encrypted, and belongs to the company like the Android app.
4. Notifications: they turn them on when iOS asks.

**Nobody needs a PC for that:** the company can live on an Android phone. With the app from the website (not the Play version) a 64-bit
phone that has no company yet offers **Start without a PC**; the iPhone then joins with the code behind **iPhone or older Autark app** on that phone, as above, and the code
the iPhone shows is typed on that phone, then **Accept**. The iPhone is a screen of the company and keeps no copy of it, so the Android
phone stays on and online, best on its charger. If it goes offline, the iPhone tries to reconnect automatically. An iPhone alone cannot hold a company.

To take a company off the iPhone: the ⋯ behind it in the app's profile menu, **Delete…**, as in the Android app.

There is no other way in: a browser on a PC's own web app went with identity-sync P5 (such a page says how phones
join), so a tailnet, a LAN address or a forwarded port opens nothing for a phone. Entering the code on the phone is
the person's own step, so I tell them where – My ID in the profile menu, the Company ID under Team, +. Accepting it is theirs too in Secure
mode; in Trust AI mode I accept once they tell me what the phone shows: two numbers with `devices.add_mine`, a longer code with `devices.decide`.
