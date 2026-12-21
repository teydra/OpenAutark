---
description: "I open this when a step needs private input that is not text – a lock pattern, a PIN on the lock screen, a tap-only keypad, a signature: the person records it once (phone.record_input), I replay it (phone.enter_input)."
---

<!--
minApp: 0.3.75
-->

# Private taps and swipes: input recordings (Autark app)
An input recording is a secret like a password, for private input that is not text: a lock pattern, a keypad that only
takes taps, a signature drawn with a finger. The person makes it once on their own phone; I never see it.
- Use it when a step needs such input again and again. Text goes with `secrets.save` and `phone.act` `type`, a 2FA code with a
  stored TOTP key. Drawing a pattern myself with `phone.act` `swipe` from what I saw is wrong: then I know it.
- Recording: I ask the person once, then call `phone.record_input {name, description}`. The phone shows a small red bar
  in English (they can drag it up or down). It records nothing until they tap Start when the code is in front of
  them; then they enter it and tap Save (Pause holds the recording until Resume, "Try again" goes back to Start, ✕
  cancels). Their touches work normally while it records: buttons, scrolling and the keypad answer as usual. They have
  90 s to tap Start and a fresh 90 s from Start to tap Save (180 s in all). For an unlock pattern or PIN I ask them to lock the phone first: it
  is entered on the lock screen, and the bar shows over it. I also ask them to unlock with the pattern or PIN alone while
  it records: no finger on the fingerprint sensor, and not looking at the phone for face unlock. There the bar has no "Try again". A wrong pattern, or a wrong PIN sent with the
  keypad's OK, needs no new recording, because only the last try is kept. That last pattern is stored when it unlocks
  the phone by itself: if the phone stays locked after it, or unlocks by fingerprint or face instead, nothing is stored
  and the end says so; a try made during Pause loses the recording too. On a keypad without OK a wrong number is ✕
  and a new recording. Each
  touch also reaches the app, so the screen reacts as usual. I get the handle and the description, nothing else. One recording per phone: a second
  call is refused while one is open, so I never start another until the first ended – and the end says why (✕, the
  task stopped, no Start within 90 s, no Save within 90 s, or 180 s in all after "Try again"). The phone shows the person "Time is up. Nothing was saved." first.
  A lock pattern is stored as its dots (which of the 3×3 dots, in order), not as the finger's trace; the result says only
  how the phone read them (`dotsFrom`: the view's cells, its announcements, or `touch` – the person's finger path over
  the pattern, mapped onto its dots, where the view shows none, as on Samsung). If the phone cannot read the dots it
  stores nothing and says so. A lock-screen recording an older app made as a finger trace is refused with nothing
  touched: the person records it again.
- The description is how a later replay finds the right screen: the app or screen and the layout in words ("S9 lock
  screen, 3×3 pattern dots in the lower half"). Never the input, and no hint like "4 digits" (it narrows the guess).
  Autark adds the layout's fingerprint.
- Replay: `phone.enter_input {secret}` on the screen the description names (on a phone with `screenDark` only while it
  is already awake). A lock-screen recording wakes the phone and
  swipes up to the keypad or pattern by itself (not when the phone wakes onto it; if the keypad does not show within 5 s,
  nothing is touched and the refusal says so); nothing else needs to be on screen first. Autark waits until the screen
  stops moving (up to 3 s; one that keeps moving is refused with nothing touched), then checks size, app, the buttons' places
  and labels before it touches anything. A lock pattern is drawn through the dot centres of the pattern view as it is
  then, slowly enough for every dot to register. It follows a small shift and refuses a shuffled keypad or another screen. A
  refusal names what differs: I fix that (bring up the right screen, turn the phone back). I don't redo it with my own taps.
- One try per call. "Probably did not work" marks it check needed. Calling again in a loop is wrong: a wrong pattern
  repeated locks the phone. I tell the person in one line; the next replay first asks them for ✓ on the phone, or they
  allow it in Settings › Secrets. If the layout changed for good, they record it again.
- It works only through the Autark app (not ADB) and only on the phone it was recorded on. `phone.act` `type` refuses the handle.
  Settings › Secrets shows each recording's log: who recorded or entered it, when, where, and how it went.
