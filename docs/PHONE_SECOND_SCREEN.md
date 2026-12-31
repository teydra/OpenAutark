# The agent's second screen on an Android phone

When an agent opens an app on an Android phone, the app opens on a display of its own (a *virtual display*, which exists
only in the phone's memory). The person keeps their screen, keyboard and focus. The phone may be locked and dark
meanwhile, and its lock screen stays closed the whole time.

That holds in **Trust AI**, which Full Autark is too. In Secure mode an agent has no second screen, for no app ("Who gets one" below).

- The rules (which step goes to which screen, when it ends): `apps/desktop/src/runtime/phone/second-screen.ts`.
- The wire to the helper: `second-screen-helper.ts` beside it, started by `AdbPhone.startDisplay`.
- The helper on the phone: `apps/desktop/resources/phone-display/PhoneDisplay.java`, and `DeviceDisplay.java` beside it for
  the second way to a screen group (below). It runs as adb's own user (`shell`) through `app_process`, as
  [scrcpy](https://github.com/Genymobile/scrcpy) does, and needs no root and no installation.
  `build.ps1` builds the jar; a test compares source and jar with `build.sha256`, so neither changes without the other.
- What an agent reads about it: the skill page `devices/second-screen`.

## Who gets one

- **The mode decides, once, for the screen itself.** In Trust AI and Full Autark an agent opens any app there, Autark's own among
  them, with no further question. In Secure mode it works only on the screen the person holds, where they see it and can stop it
  (Stanislaus, 23 December 2026): `phone.open` opens the app in front of them, the answer says `screen: "main"` and names Secure mode, and
  neither an ADB link nor the helper is started for it. A mode that cannot be read counts as Secure.
- **It is asked again at every step.** When the company goes over to Secure mode while a second screen is open, that screen closes with its
  apps, and the next acting step is refused with the reason. It does not go to the person's screen instead.
- **It is the mode of the company whose agent works.** For a phone at a linked PC that PC's own mode counts, as for every other step there. An
  agent of another company on the same PC has no second screen: its app opens in front of the person, and the answer says why.

### Autark's own app on it

One phone can hold several companies, each with its own mode. So the app on an agent's screen is the app of that agent's company:

- The helper names the display `Autark <sign>`. The sign is a short hash of the company's public key (`companySign` in `second-screen.ts`,
  `Companies.signOf` in the app). It is no secret, and it says nothing about the company.
- On such a display the app shows that company alone and acts for no other: no switcher, no list of the others, no pairing. Where the
  company is not on this phone, a plain line stands there instead (`AgentScreen.closed`). The page starts anew at every change of screen, so
  nothing of the person's last page is there to read.
- What the person had open stays theirs: their company and their place in it. They open Autark on their own screen, it comes to them and
  opens that place again; a pairing screen with a code in it comes back too. If their Autark lay in the background when the agent
  opened it, the page loads anew there, so a text begun in a field is gone; if the agent's screen ended first, Autark starts anew,
  without that place.
- An Autark app from before this rule does not know it. The helper sees that in the app's manifest (`companyScreen`), and the app opens
  in front of the person until it has its update.
- **Paid use cannot be switched on from there, in any mode.** To the page a tap of the helper looks like a finger. So whatever the app sends while it is on
  another display than the phone's own reaches the PC marked `aside`, and a yes to paid use with that mark does not count: neither the switch, nor
  the request, its to-do, or a key that costs money (`security/person-click.ts`). A chat the agent opens there is not read by the person either: it stays unread for them. All else the app can do there counts as ever.
- **On the phone's own screen an agent and the person take turns.** During an agent's step even a tap on the glass may need a retry.
  Once the step ends you can tap with a finger or pen. If Autark cannot tell who tapped, the request stays open.
  Try again 10 seconds after the agent stops, or use your PC. This works with a screen reader, a mouse or a mirrored phone too
  (`LastTap.java`, `security/person-click.ts`).

## What works in which state

In Trust AI. Run on emulators with Android 13, 14, 16 and the newest image offered (API 37, a development build of December 2026).
Android 15 was not run; the source it rests on is the same there.

| State of the phone | Android 13 and older | Android 14 to 17 |
| --- | --- | --- |
| Unlocked, the person is using it | Main screen, the answer says why | Second screen. The person types on; focus, keyboard and the app in front stay theirs |
| Locked with a PIN, lock screen lit | Nothing is opened, the answer says the phone is locked | Second screen: open, read, tap, type, picture |
| Locked with a PIN, screen off | The same | The same as lit. The person's display stays off, `deviceLocked=1` |
| Screen times out or is switched off mid-work | – | The agent's app goes on, the phone locks as always |
| Somebody wakes the phone meanwhile | – | They stand before the lock screen and see nothing of the agent's app |
| Restarted and not unlocked once | Nothing is opened | Nothing is opened: app data is still encrypted |
| The link gone: cable, Wi-Fi or the app's | – | The second screen and its apps end; nothing moves to the person's screen |

It needs ADB, and there are two ways to it. Without either the app opens in front of the person as before.

1. **Through the Autark app**, from anywhere, once the person switched on "Full access" in it (next section). It comes first.
2. **The PC's own ADB link**: USB, or wireless debugging on the same network.

## ADB through the Autark app

A helper on the phone, kept by the app, speaks the phone's side of the ADB protocol. The app carries its bytes over the
encrypted link it already has, and the PC's own `adb` gets them as a device. So the second screen, the maintenance tools and
an agent's own `adb -s <serial> …` (`phone.connect {phone}` gives the serial) run unchanged.

- The calls between PC and phone: the step `shell` in `apps/desktop/src/shared/api/methods-phone.ts`.
- The PC's side: `apps/desktop/src/runtime/phone/app-shell.ts`, the bytes in `app-shell-stream.ts`, the choice of the way in
  `drivers.ts`.
- The port for `adb connect` listens on 127.0.0.1 during that one command and takes one connection.
- Where the runtime itself lives in the phone ([PHONE_RUNTIME.md](PHONE_RUNTIME.md)) there is no port: every app on a phone reaches
  127.0.0.1. adb's server and each door are files in a folder of the app, and Autark fetches adb itself (`adb-here.ts` beside it). Only
  `app-shell.ts` can hand adb such an address; what an agent names for `phone.connect` is still a host and a port, or a phone's number.
- It closes after ten idle minutes, when the phone leaves, when the person switches off phone use or the agents for that
  phone, and with Autark. All that runs on it ends then.
- The direct channel between phone and PC carries it where there is one. Through the meeting server one phone's ADB may move
  32 MB a day, and the second screen's pictures are smaller there.

What the phone itself reported while the agent typed on, locked and dark (Android 16):

```
display  mCommittedState=OFF
policy   showing=true  screenState=SCREEN_STATE_OFF  interactiveState=INTERACTIVE_STATE_SLEEP
trust    User "Owner" (id=0): trustState=UNTRUSTED, deviceLocked=1
window   second display: mCurrentFocus=Window{… com.autark.probe.agent/com.autark.probe.Main}
window   display 0:      mCurrentFocus=Window{… NotificationShade}      (the lock screen)
```

## Why the lock holds

- The virtual display is a display group of its own. The lock screen, the power key and the time-out belong to the default
  group ([PowerManagerService][power], [KeyguardServiceDelegate][delegate]), so they work as without it. A screen that got
  no group of its own is closed again before any app opens on it.
- `ALWAYS_UNLOCKED` applies to this one display ([KeyguardController][keyguard]); `deviceLocked` stays 1, and apps that
  tie a key to an unlocked phone do not get it.
- The helper sends every touch and key to its own display number and cannot send one to display 0. No code here
  unlocks, holds or replays anything on the lock screen.
- Autark's own app runs there in Trust AI, for the agent's own company ("Autark's own app on it" above).
- It gives nobody a new way in: whoever has the phone's adb link is `shell` already.

## A screen group of its own, two ways

The helper asks for the first and takes the second where the phone refuses it.

1. **A plain virtual display** with `OWN_DISPLAY_GROUP`. Every phone up to Android 16 as first released gives it.
2. **A display of a virtual device**, which Android has for sending apps to a car or a PC. Android 16's later releases and 17
   know a flag, `separate_timeouts` ([display_flags][display-flags]). Where it is on, `assignDisplayGroupLocked` puts every
   plain virtual display into the person's group, whatever it asks for ([17][mapper17], [16 QPR2][mapper16]). A Galaxy S23
   Ultra with Android 17 does (22 December 2026): "This phone gives a second screen without a screen group of its own". A
   trusted display of a virtual device that asks for neither `OWN_DISPLAY_GROUP` nor mirroring still gets a group
   ([VirtualDeviceImpl][device17]). By the source only 16 QPR1 with the flag on refuses both; there the app opens on the main
   screen.

Android ties a virtual device to a paired companion. The helper therefore pairs the shell with itself, by the phone's own
command `cmd companiondevice associate`, under an address no real device has (`02:41:55` and the number of its process), and
only while the screen is open. It searches for nothing and uses no radio. Closing takes the pairing back; the next start takes
back what a killed helper left, and touches no pairing with another address. The keyboard stays with the person's screen as on
a plain display.

A refusal is no final word: the PC asks the phone again after five minutes. The log lines `second screen open` and
`second screen did not open` carry `facts`: which way was tried, the flags, the screen group, Android and One UI.

## Why Android 14

Up to 12 the `shell` user may not make a trusted display. On 13 it may ([Shell manifest][shell]), but nothing there
keeps the display opened last from taking the focus, and with it the keyboard, from the person's app. `OWN_FOCUS` and
`STEAL_TOP_FOCUS_DISABLED` ([DisplayManager][flags]) do that and exist from 14 ([DisplayWindowSettings][settings]).

## Limits

| Limit | What the agent gets | Source |
| --- | --- | --- |
| Protected apps (`FLAG_SECURE`: many banking apps, private browser tabs) are black on a second screen, and Android drops touches and keys for them | "protected"; the tree is still readable, the main screen is the way | [LayerSnapshotBuilder][secure]; `shell` lacks `CAPTURE_SECURE_VIDEO_OUTPUT` ([manifest][shell]) |
| Fingerprint and PIN prompts show on the person's screen | The app waits; the person confirms | [AuthController][auth] (read, not tried) |
| An app with a single window that the person has open right now | "open in front of the person right now"; nothing moves | [ActivityStarter][starter] |
| Autark's own app while a live voice call runs in it | "open in front of the person right now": the call stays with them | `speaks` in `PhoneDisplay.java` |
| Autark's own app has one link to one company. While an agent has it open for another company than the person's | The person's company sends no notices or rings to the phone until the agent's screen ends or the person opens the app. The screen lives as long as the agent works on the phone and up to 10 minutes after its last step, so in a long job that can be hours | `MainActivity.link` |
| A person who uses Autark on another display (DeX, a monitor) switches paid use on there | "in Autark on the phone's own screen, or on a PC": the app cannot tell that display from an agent's | `AgentScreen.aside` |
| A person switches paid use on with a screen reader, a mouse or a mirrored phone within ten seconds of an agent's step on the phone's own screen | "Try again 10 seconds after the agent stops, or use your PC."; the request stays open | `LastTap.java` |
| The same app lying in the background moves to the second screen and ends with it | Works | [ActivityStarter][starter] |
| The person opens an app that is open on the agent's screen only: it goes to them. If they have it open themselves, both keep their copy | The agent's next look finds its screen empty | tried on the emulator |
| Sound comes out of the phone, and calls stay on the person's screen | `tel:` opens the dialer in front of them | one speaker, one microphone |
| While the agent works in the dark, Android calls the phone awake (`isInteractive()` is true when any group is): apps are not told "screen off" and the phone does not doze | Costs battery. The PC closes the second screen after 10 minutes without a step; when the PC sleeps or is gone, the helper on the phone ends itself after 11 | [PowerManagerService][power] |
| Samsung's Auto Blocker and Android's Advanced Protection may forbid adb | No ADB, on either way, so the main screen | settings of the phone |
| Recorded touches, the unlock and authenticator codes of a locked phone | Belong to the person's screen | `personStep` in `step.ts` |
| A video goes on in a small window (picture in picture) above what is opened next on the second screen | The app below it counts as the one on the screen, also for a wait for a text; a small window alone counts as none | `top` in `PhoneDisplay.java`, `phoneProbe` in `wait.ts`; YouTube on the emulator with Android 16 |
| Swiping the notice away ends the second screen on 16 and 17, not on 14 | A tap ends it on all of them, and the notice says so | tried on the emulator |
| An app goes on in a window on the person's screen, wherever it is started | Unlocked: the steps follow it there, and the answer says so. Locked: that window is taken away again, what the person left in front stays in front, and the answer says that the phone is locked | tried on the emulator |
| An app may forbid displays of a virtual device (`android:canDisplayOnRemoteDevices="false"`). On Android 14 it counts only on phones that need the second way, from 16 on for every second screen | "does not let itself be used on a second screen"; `screen: "main"` opens it | [the attribute][remote-attr], tried on the emulator |
| Some apps crash or refuse other displays | "opened no window", or `screen: "main"` with the reason | [scrcpy, virtual displays][scrcpy], issues [4467](https://github.com/Genymobile/scrcpy/issues/4467), [6331](https://github.com/Genymobile/scrcpy/issues/6331) |

## What only a real phone can show

The emulator runs Google's Android. Samsung's One UI has its own window manager parts (DeX, edge panels, its keyboard), its
own launcher and its own battery rules. A few minutes on the phone settle it (Android 14 or newer, ADB in one of the two ways):

1. Open a chat or a note on the phone and start typing. Ask the agent on the PC: "Open the clock on my phone and tell me
   which alarms are set." Type on. *Right:* your screen and keyboard do not move, a notification "… works on a second screen"
   appears, the answer comes.
2. Switch the phone off with the side key. Ask: "Open Settings on my phone and tell me the battery level." *Right:* the
   screen stays dark and the answer comes.
3. Wake the phone. *Right:* it asks for the PIN or finger, and behind it is the app you left.
4. Tap the notification. *Right:* it goes, and the agent says that you ended it.

5. In a company in Trust AI, ask: "Open Autark on my phone on your own screen and tell me which chats you see there." *Right:* your screen does not
   move, and the answer names chats of that company only. Then open Autark yourself. *Right:* it shows the company and the page you left.

If a step goes differently, that step and the log line `second screen` with its `facts` are enough to find it.

Full access through the app:

6. In the Autark app: Settings › Meetings › Full access on this phone, Turn on, finger (without a usable one: screen lock, then hold the button
   or a volume key for three seconds), "Open Wireless debugging". There: switch it on, allow
   the Wi-Fi with "Always", tap "Pair device with pairing code" and wait. *Right:* Autark comes to the front by itself and says
   "It is on", and Wireless debugging is off again. (Do the switches react, or did Auto Blocker grey them out?)
7. Switch Wi-Fi off, so that only mobile data is left. Repeat 1 and 2. *Right:* the same as before, a little slower.
8. Leave the phone dark for an hour, put a charger in and out, then repeat 2. *Right:* it still works. Samsung phones are said
   to end such helpers at screen off or when the cable changes; an emulator cannot show that.
9. Restart the phone at home and unlock it. Wait a minute, switch Wi-Fi off, repeat 2. *Right:* it works without a tap.

If one of these fails, the page says why, and the phone's log lines `AutarkFullAccess` and `AutarkHelper` say more.

## The phone without a PC

Android gives the rights of the user `shell` only to what its own debugging service `adbd` starts. An app may talk to that
service on the same phone, the way [Shizuku](https://shizuku.rikka.app/) and LADB take. "Full access" in the Autark app
(Settings › Devices, website version only, Android 12 and later) does it like this:

1. The person switches it on with their fingerprint (or [without one](#without-a-fingerprint)) and, once, opens Android's Wireless debugging and taps "Pair device with
   pairing code". Phone use reads the six digits in that window, so nobody carries them over. The key is made on the phone and
   stays in its key store.
2. The app starts one helper process (`shell/ShellHelper`) through `adbd` and switches wireless debugging off again.
3. The helper hands itself to the app over Binder and speaks the phone's side of the ADB protocol (`shell/AdbServer`). It opens
   no port. The app carries the bytes to the PC over the link it already has, or to the runtime inside this phone.

Tried on emulators only, on Android's "user" builds. The set-up (pairing, connecting, the helper's start) went through on Android
13, 14, 16 and 17. On Android 12 the pairing went through; the connection after it is not shown on such a build. Android 11 cannot
do it, and the page says so. On a real phone, a Samsung with Android 17, the set-up went through on 23 December 2026, at the second
pairing (why not at the first: below). A restart on a real phone and Android 15 are still to be tried.

### Why a helper, not a tunnel to adbd

A tunnel needs `adbd` to listen on the phone all the time, and neither of its two doors stays open safely:

| Door of adbd | Without Wi-Fi | Only on the phone itself | After a restart |
| --- | --- | --- | --- |
| Wireless debugging | Closes ([AdbDebuggingManager 16][adm16], [17][adm17]: Wi-Fi off, disconnected, a new access point) | No, it listens on every network the phone is in | Off |
| Classic TCP (`adb tcpip`) | Stays | No: `service.adb.listen_addrs` is refused to `shell`, so the port would be open to every network | Gone: `persist.adb.tcp.port` is refused to `shell` |

The refusals are Android's SELinux rules ([property_contexts][props], [shell.te][shellte]) and were tried on emulators with
Android 11, 12, 14, 16 and 17. Once it runs, the helper needs neither door.

### What it does not do

- `adb shell` runs commands but is no real terminal: no vi, no arrow keys, no history.
- `reverse`, `root`, `remount`, `tcpip`, `usb` and `jdwp` are refused.
- Autark leaves adb's burst mode (`delayed_ack`) off, because a PC has one adb server for all its phones and programs. The phone's
  side has it (Android 12, 16 and 17, 210 MB each way with equal checksums), for a PC where someone switches it on. Without it a
  transfer still reaches about 5 MB/s at a round trip of 150 ms, more than most mobile links carry.

### What it survives

Tried on emulators, "user" builds, Android 12, 14, 16 and 17:

| Event | The helper | Why |
| --- | --- | --- |
| Wi-Fi off, mobile data only | Lives | It is a process, not a connection |
| Wireless debugging off | Lives, as long as USB debugging is on | `adbd` stops only when both are off ([AdbService][adbservice17]) |
| USB debugging off | Ends | Android stops `adbd`, and init ends everything in its control group ([service.cpp][init]). `shell` may not leave that group |
| Autark crashes, is ended by Android, or is updated | Lives; after an update it starts itself anew from the new version | It belongs to `adbd`, not to the app |
| Autark is force-stopped or removed, or the person switches full access off | Ends itself | `ShellHelper.stay` |
| Restart of the phone | Ends | Every process does |

So full access needs USB debugging on: the set-up switches it on and switching off sets it back. That opens nothing by itself,
because a computer on the cable still has to be allowed on the phone.

If the person switches USB debugging off, that ends full access, and Autark does not switch it on again by itself. When an agent asks,
a notification says so; the person's tap on it switches it on and connects.

Up to Android 13 the phone's mDNS service ends ten seconds after the last search, and what `adbd` announced ends with it. `adbd`
announces its port once, when wireless debugging comes on. The app therefore keeps one search open while the person is on Android's
page (`AdbPort.awake`). Without it the pairing went through and the port was then not found (Android 13 on the emulator).

Before it connects, the app tries the port and hangs up again (`AdbPort.answers`). On Android 14 `adbd` can drop the connection
that follows at once together with that one. The app therefore tries a second time after 0.3 s (`AdbClient.connect`); before, it said
"Please try again" right after a pairing that had worked (Android 14 on the emulator).

Android writes a new key to its list a moment after the pairing has ended, and until then `adbd` refuses it (Android 14 and 17 on the
emulator; a Samsung with Android 17 refused it the same way). For ten seconds after a pairing the app therefore tries again every second
(`AdbFailure.tooSoon`) before it says that Android does not know the key.

### After a restart

| | What happens | Source |
| --- | --- | --- |
| Android 13 and later, on a Wi-Fi where it was used before | It comes back by itself, without a tap: the app switches wireless debugging on, connects with its key, starts the helper and switches it off again | The set-up gave the app `WRITE_SECURE_SETTINGS`, and the network is trusted already ([AdbDebuggingManager 16][adm16]) |
| The same on another Wi-Fi | Android would ask "Allow wireless debugging on this network?". The app does not cause that question by itself: when an agent needs full access, a notification asks the person. Their tap on it connects, they tap Allow, and from then on it comes back by itself there too (`ShellWhy.ELSEWHERE`) | as above |
| Android 12 | Its list of trusted networks does not last over a restart, so Android asks after each one: the tap on Autark's notification, then Allow. Within the same start it need not ask again, so the page says "If Android asks" | tried on the emulator |
| The beta after Android 17 (December 2026) | It lets no app switch wireless debugging on. The person does it once after each restart: Full access, Open Wireless debugging, switch it on. Autark sees that, connects, comes back to the front and has the helper switch it off again (`ShellPairing.connects`) | the refusal seen on the emulator; "What may stop it" |
| No Wi-Fi at all since the restart | **Impossible.** Wireless debugging does not start without Wi-Fi, classic TCP is gone, and no other door was found. The agent hears that Android starts it again only on Wi-Fi, and works in the app's way until then. No notification comes, because the person could do nothing | [AdbDebuggingManager 16][adm16], [17][adm17] |

Android forgets a paired key seven days after the pairing, however often it is used ([AdbDebuggingManager 17][adm17],
`adb_allowed_connection_time`). The helper therefore opens a new pairing once a day, without a window and with a code of its own,
and the same key pairs again. That happens inside the phone: Android's system process opens the port whether or not there is a
Wi-Fi, and wireless debugging stays off. Tried on emulators with Android 12, 13, 14, 16, 17 and the beta after it, also in airplane
mode: with a limit of 100 seconds in place of the week, a key renewed without Wi-Fi still opened the door after 143, and from Android 13
on one that was not renewed did not. Android announces that port only on a Wi-Fi, so the helper reads it from `/proc/net/tcp` and `tcp6`,
which `shell` may do (`ShellPorts`). The app looks every hour the phone is awake whether a day is over. The helper also tells
Android each further access point of an allowed Wi-Fi, because up to 16 Android trusts access points, not networks.

This has been seen on emulators only. Should a maker keep `shell` from reading those files, the helper sees no port and its log says so.
The app then looks for the port as Android announces it: on an allowed Wi-Fi, with wireless debugging on for these seconds, at most every
six hours (`ShellRule.announce`), and only once Android has been told the access point, because on a new one it would ask the person. Away from an allowed Wi-Fi such a phone cannot renew.

A renewal takes seconds, once a day, or once an hour until it works. The helper ends a pairing it opened. Autark also pairs anew when
someone removed it under Android's "Paired devices"; what ends it for good is "Turn off" in Autark.

One case stays with the person: after a restart the phone met no allowed Wi-Fi for about a week (six to seven days, counted from
the last renewal). The helper is gone, and by then so is the key. At the next allowed Wi-Fi the app tries once, sees that Android
refuses the key, and says so in a notification: "Android has forgotten Autark. Tap to pair it again." The page has the button.
Without the restart the helper is still there and renews the pairing itself, however long the phone is away.

### Wireless debugging never stays on

Autark needs it for seconds: at the set-up, after a restart, and up to Android 16 when it tells Android a further access point. It
goes off again right after, unless the person had it on for themselves (`ShellRule.stays`). The app can end in just these seconds. It therefore notes on
disk that the switch is its own before it touches it (`ShellState.wirelessOurs`), and its next start switches it off first. Where this
Android refuses the app the switch, the helper does it as soon as it is there. The helper also does it when the app does not come
back: within seconds after "Force stop", and after 30 s when nothing reaches the app, as behind Android's window "keeps stopping"; also
when the app ended while it renewed or told Android an access point (`LEND`). It then tells the app, so that an old note never switches off
what the person switched on for themselves since.
A helper that was started and has not come lives on and comes by itself, so the app starts no second one for it: wireless debugging
does not go on again until an agent or the person asks, the app starts anew, or at its next look after half an hour (a Wi-Fi it joins, else every six hours). When two looks in a row brought no helper, the person gets the notification
"Tap to connect again" as soon as an agent needs it, the agent hears the reason, and its next questions start a try after one minute, then two, four, up to 30 (`ShellRule`).
Where Android refuses the app the switch, a failed try tells the person that it is still on (`ShellReturn.leftOn`).
Stopped in the moment before the helper runs, the app leaves the switch on until it is opened again or the phone leaves the Wi-Fi.

### Who may use it

- Off until the person switches it on, on the phone, per company, with a strong biometric or [without one](#without-a-fingerprint)
  in two steps. An agent has no finger and no hand on the phone. The approval page closes on a second screen.
  Autark does not take pictures of the page for agents. The person can still take a screenshot with the phone.
- Every request asks again for this switch and for phone use. "Agents may work on this phone" off, phone use off, or the
  company gone ends at once what is open.
- What an agent put into the background (`nohup … &`) outlives its connection, as over a cable, but not the person's switch: every
  command of an agent carries a mark in its environment, and the helper ends all that have it when full access, agents or phone use
  is switched off, or when Autark is removed or force-stopped (`AgentProcesses`). Each time the helper comes back to the app it ends
  what belongs to a company that may not work here any more, so a switch in the seconds without it counts too. When that was
  the last company's switch, the app lets the helper in once more (`ShellReturn.undo`), which comes within twelve seconds of a new app process: only the helper
  can take Autark's key out of Android's list. Where it is also the only one that can take the right to settings from the app (Android 12,
  the beta after 17), the app goes on waiting for it until its own process has run awake for two minutes (`ShellGiveBack.LATE`),
  but not after a restart of the phone, which ends every helper (`ShellState.mayLive`). Not found is what a
  command starts with an emptied environment (`env -i`) or as another app (`run-as`). What was installed or changed stays, and the
  page says so.
- Pairing the same company again with a code makes the phone a new device there: the old switch goes, and the person switches full
  access on anew.
- The helper answers one app: it checks the caller's uid on every call. The app's door (`ShellDoor`) lets in the user `shell`
  alone. No port for adb is open on the phone, also where the runtime lives in it; on the PC there is one on 127.0.0.1, until adb
  has come through it or some seconds after an `adb connect` that did not.
- The key lies in the Android key store, not in a backup, a log or on the PC. Switching off takes it back from Android, gives
  the settings right back, sets USB debugging as it was, and ends the helper. When no helper runs at that moment (after a restart,
  away from Wi-Fi), USB debugging goes back at once, except in the two minutes a late helper is waited for, which would end with it. If Android
  refuses the app that, it stays owed too. The right only `adbd` can take, so the app still owes it (`ShellState.owes`): on the next Wi-Fi it knows it switches wireless debugging on
  for some seconds, has the right revoked, switches it off and deletes its key. No agent can use anything in between. The entry "Autark"
  in Android's list of paired devices then stays; without the key nobody can use it. The right stays with the app where this way needs the
  person (Android 12, the beta after 17) and no helper came, or when Android has forgotten the key before such a Wi-Fi came: until full
  access is set up and switched off again, or Autark is removed. As long as the app holds the right, the page says under "Turn on" how it goes
  (`ShellWords.off`).
- Switched on again while it is being given back: the helper takes the right first and the pairing last, and asks before each whether
  somebody has switched it on meanwhile. Up to the unpairing the person need not pair again; a right that was already gone the helper gives
  back to the app (`ShellReturn.care`).
- When the helper is there and the right does not go, it tries again every minute, and the page says so long that Autark is still giving back.
- Wireless debugging the person had on for themselves before the set-up stays on; what the set-up switched on goes off again.
- On the PC an agent's shell runs `adb` only as `adb -s <serial> <step>`, with a serial `phone.connect` gave to that agent
  (`runtime/files/shell-phone.ts`). Every other phone command from a shell is refused, as before. That rule reads the command as it
  is written and keeps agents on the right phone; it is no wall against a program that starts `adb` by itself.
- What it cannot keep apart: an agent with full access has the rights of `shell` on the whole phone, as over a cable. The page
  says so before the finger.

### Without a fingerprint

For a phone without a sensor, with a dead one or with no finger enrolled (`shell/ShellTwoSteps` the rule, `shell/ShellSetup` the
page). Without a usable fingerprint "Turn on" goes this way at once. With an enrolled one the finger is asked for as before; when
that ends without a finger, "Turn on without a fingerprint" stands below it.

1. **The screen lock**, asked by Android itself. It keeps a stranger out, but not an agent: an agent may know the PIN or pattern from
   unlocking the phone. A phone without a screen lock has nothing to ask, so there the page asks "Yes, go on".
2. **A hand on the phone**: hold a button on the page, or a volume key, for three seconds. Android names the device every touch and key
   came from. Only what the phone's own touch screen or keys report counts; what an accessibility service, another app or debugging's
   `input` sends has no such device. So this step is what keeps an agent out.

Both belong to one attempt: Cancel, leaving the page, turning the phone, another company, a lost link or two minutes without a hold end
it, and nothing is on; whoever lets go too early holds again. An agent that taps, types or opens something on the phone ends it too, and
its own tap begins none (`UseService.acted`, from the beginning of its step to the end, also of one that plays back many touches): so no
agent does the first step and waits until a person holds a volume key for the sound. While the page is open, Android hides other apps'
windows over it.

What to know about it:

- Whoever already has debugging rights on the phone (a cable or Wireless debugging to a PC, or Full access of another company) stands
  outside this protection: with these rights Android lets them do more than this page guards.
- With a screen reader on, the page asks to turn it off for this one hold: TalkBack keeps the volume keys to itself, and from late
  Android 16 on a finger under it reaches apps without its device. Holding a volume key needs no look at the screen.
- Keys and touch screens that are plugged in or paired do not count, so a switch for Switch Access does not either.

### What may stop it

- **Android's Advanced Protection** (17 QPR2) can forbid debugging for the whole phone, and restricts accessibility services.
  The page says when it is on.
- **Samsung's Auto Blocker** may grey the switches out; an app cannot read its state. The page names it on Samsung phones.
- Phones without a USB gadget service restart `adbd` when a cable changes the USB mode; "Default USB configuration" on "No data
  transfer" helps ([UsbDeviceManager][usb]). By the source, not tried.
- The beta after Android 17 (build DP21.261204.009, December 2026) refuses an app these settings even with the right to them: it
  asks for `MANAGE_DEBUGGING`, which an app cannot get (seen on the emulator, not on 13, 14, 16 and 17; also
  [Shizuku 2869](https://github.com/RikkaApps/Shizuku/issues/2869)). While the helper runs, it switches them for the app. After a
  restart there is no helper yet, so the person switches wireless debugging on, and Autark connects. The app remembers the refusal
  (`ShellState.byHand`), and its page says so already before the restart.
- **Google may close adbd to the phone itself.** Everything here needs `adbd` to accept a connection from the same phone. In July
  2026 an ADB maintainer asked in Google's issue tracker (526109803) whether to bind it to `wlan0` only
  ([Android Authority](https://www.androidauthority.com/google-android-on-device-adb-changes-discussion-3691371/),
  [Kitsumed](https://kitsumed.github.io/blog/posts/android-may-soon-restrict-on-device-adb/)). As of 23 December 2026 we found no
  decision; the tracker itself needs a sign-in and was not read. Android 17's `adbd` still listens on every interface
  (`daemon/adb_wifi.cpp`, `android17-release`). If it came, neither the set-up nor the return after a restart would work.
- From 17 on an app reads 0 for these settings whatever they are ([Settings][settings17]), so the app judges by what answers. When a
  search misses the port there, it tries three times as on the others, and then the page says that the phone's debugging does not answer,
  not that it is off (`ShellWhy.SILENT`; `LOST` is a helper that Android starts and that does not come). Whether the person has wireless debugging on is told there by a search alone in four places
  (`ShellReturn`): when the right goes back without the helper (`givenBack`, up to five seconds), at the return after a restart (`through`,
  up to five), at the tap on Connect (`through`, one, because the person waits), and at the tap that opens Android's page for the pairing
  (`pairing`, one). A search that misses the port there takes it for off, and it may be off afterwards. Trusting a further access point
  (`trustHere`) asks the helper, which reads the real value, and so does the renewal where it needs the switch at all.
- Announced for 2027: a permission for 127.0.0.1 between apps (`USE_LOOPBACK_INTERFACE`). The app names it already; whether
  `adbd` will hold it is not known. Without it the start after a restart would stop working.
- **Google Play**: "your app must not contain code that gains elevated privileges or breaks the Android security sandbox"
  ([policy][play]). The Play version holds none of this code.

[display-flags]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/services/core/java/com/android/server/display/feature/display_flags.aconfig
[mapper17]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/services/core/java/com/android/server/display/LogicalDisplayMapper.java
[mapper16]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android16-qpr2-release/services/core/java/com/android/server/display/LogicalDisplayMapper.java
[device17]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/services/companion/java/com/android/server/companion/virtual/VirtualDeviceImpl.java
[remote-attr]: https://developer.android.com/reference/android/R.attr#canDisplayOnRemoteDevices
[power]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android14-release/services/core/java/com/android/server/power/PowerManagerService.java
[delegate]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android14-release/services/core/java/com/android/server/policy/keyguard/KeyguardServiceDelegate.java
[keyguard]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android14-release/services/core/java/com/android/server/wm/KeyguardController.java
[shell]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android13-release/packages/Shell/AndroidManifest.xml
[flags]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android14-release/core/java/android/hardware/display/DisplayManager.java
[settings]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android14-release/services/core/java/com/android/server/wm/DisplayWindowSettings.java
[starter]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android14-release/services/core/java/com/android/server/wm/ActivityStarter.java
[secure]: https://android.googlesource.com/platform/frameworks/native/+/refs/heads/android14-release/services/surfaceflinger/FrontEnd/LayerSnapshotBuilder.cpp
[auth]: https://github.com/aosp-mirror/platform_frameworks_base/blob/android16-release/packages/SystemUI/src/com/android/systemui/biometrics/AuthController.java
[scrcpy]: https://github.com/Genymobile/scrcpy/blob/v3.3.4/doc/virtual_display.md
[adm16]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android16-release/services/core/java/com/android/server/adb/AdbDebuggingManager.java
[adm17]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/services/core/java/com/android/server/adb/AdbDebuggingManager.java
[adbservice17]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/services/core/java/com/android/server/adb/AdbService.java
[usb]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/services/usb/java/com/android/server/usb/UsbDeviceManager.java
[settings17]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/core/java/android/provider/Settings.java
[props]: https://android.googlesource.com/platform/system/sepolicy/+/refs/heads/android17-release/private/property_contexts
[shellte]: https://android.googlesource.com/platform/system/sepolicy/+/refs/heads/android17-release/private/shell.te
[init]: https://android.googlesource.com/platform/system/core/+/refs/heads/android17-release/init/service.cpp
[play]: https://support.google.com/googleplay/android-developer/answer/9888380
