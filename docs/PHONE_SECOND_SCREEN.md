# The agent's second screen on an Android phone

When an agent opens an app on an Android phone, the app opens on a display of its own (a *virtual display*, which exists
only in the phone's memory). The person keeps their screen, keyboard and focus. The phone may be locked and dark
meanwhile, and its lock screen stays closed the whole time.

- The rules (which step goes to which screen, when it ends): `apps/desktop/src/runtime/phone/second-screen.ts`.
- The wire to the helper: `second-screen-helper.ts` beside it, started by `AdbPhone.startDisplay`.
- The helper on the phone: `apps/desktop/resources/phone-display/PhoneDisplay.java`. It runs as adb's own user (`shell`)
  through `app_process`, as [scrcpy](https://github.com/Genymobile/scrcpy) does, and needs no root and no installation.
  `build.ps1` builds the jar; a test compares source and jar with `build.sha256`, so neither changes without the other.
- What an agent reads about it: the skill page `devices/second-screen`.

## What works in which state

Run on emulators with Android 13, 14, 16 and the newest image offered (API 37, a development build of December 2026).
Android 15 was not run; the source it rests on is the same there.

| State of the phone | Android 13 and older | Android 14 to 17 |
| --- | --- | --- |
| Unlocked, the person is using it | Main screen, the answer says why | Second screen. The person types on; focus, keyboard and the app in front stay theirs |
| Locked with a PIN, lock screen lit | Nothing is opened, the answer says the phone is locked | Second screen: open, read, tap, type, picture |
| Locked with a PIN, screen off | The same | The same as lit. The person's display stays off, `deviceLocked=1` |
| Screen times out or is switched off mid-work | – | The agent's app goes on, the phone locks as always |
| Somebody wakes the phone meanwhile | – | They stand before the lock screen and see nothing of the agent's app |
| Restarted and not unlocked once | Nothing is opened | Nothing is opened: app data is still encrypted |
| Cable or Wi-Fi link gone | – | The second screen and its apps end; nothing moves to the person's screen |

It needs an ADB link (USB or wireless debugging). Without one the app opens in front of the person as before.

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
  group ([PowerManagerService][power], [KeyguardServiceDelegate][delegate]), so they work as without it.
- `ALWAYS_UNLOCKED` applies to this one display ([KeyguardController][keyguard]); `deviceLocked` stays 1, and apps that
  tie a key to an unlocked phone do not get it.
- The helper sends every touch and key to its own display number and cannot send one to display 0. No code here
  unlocks, holds or replays anything on the lock screen.
- Autark's own app never runs there. Its touch guard tells the AI's fingers from the person's on their own screen only, so
  an agent could otherwise answer its own request.
- It gives nobody a new way in: whoever has the phone's adb link is `shell` already.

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
| The same app lying in the background moves to the second screen and ends with it | Works | [ActivityStarter][starter] |
| The person opens an app that is open on the agent's screen only: it goes to them. If they have it open themselves, both keep their copy | The agent's next look finds its screen empty | tried on the emulator |
| Sound comes out of the phone, and calls stay on the person's screen | `tel:` opens the dialer in front of them | one speaker, one microphone |
| While the agent works in the dark, Android calls the phone awake (`isInteractive()` is true when any group is): apps are not told "screen off" and the phone does not doze | Costs battery. The PC closes the second screen after 10 minutes without a step; when the PC sleeps or is gone, the helper on the phone ends itself after 11 | [PowerManagerService][power] |
| Samsung's Auto Blocker and Android's Advanced Protection may forbid adb | No ADB link, so the main screen | settings of the phone |
| Recorded touches, the unlock and authenticator codes of a locked phone | Belong to the person's screen | `personStep` in `step.ts` |
| Swiping the notice away ends the second screen on 16 and 17, not on 14 | A tap ends it on all of them, and the notice says so | tried on the emulator |
| An app goes on in a window on the person's screen, wherever it is started | Unlocked: the steps follow it there, and the answer says so. Locked: that window is taken away again, what the person left in front stays in front, and the answer says that the phone is locked | tried on the emulator |
| Some apps crash or refuse other displays | "opened no window", or `screen: "main"` with the reason | [scrcpy, virtual displays][scrcpy], issues [4467](https://github.com/Genymobile/scrcpy/issues/4467), [6331](https://github.com/Genymobile/scrcpy/issues/6331) |

## What only a real phone can show

The emulator runs Google's Android. Samsung's One UI has its own window manager parts (DeX, edge panels, its keyboard), its
own launcher and its own battery rules. Two minutes on the phone settle it (Android 14 or newer, wireless debugging on):

1. Open a chat or a note on the phone and start typing. Ask the agent on the PC: "Open the clock on my phone and tell me
   which alarms are set." Type on. *Right:* your screen and keyboard do not move, a notification "… works on a second screen"
   appears, the answer comes.
2. Switch the phone off with the side key. Ask: "Open Settings on my phone and tell me the battery level." *Right:* the
   screen stays dark and the answer comes.
3. Wake the phone. *Right:* it asks for the PIN or finger, and behind it is the app you left.
4. Tap the notification. *Right:* it goes, and the agent says that you ended it.

If a step goes differently, that step, the phone's One UI version and the log line `second screen` are enough to find it.

## The phone without a PC

The helper needs somebody who can start a process as `shell`. On the phone alone that is its own wireless debugging, the way
[Shizuku](https://shizuku.rikka.app/) and LADB take it. The helper reads one JSON request per line from its input, so the same
jar can be started from there; nothing in it knows of the PC.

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
