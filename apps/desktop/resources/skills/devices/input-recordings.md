---
description: "I open this when a step needs private input that is not text – a lock pattern, a PIN on the lock screen, a tap-only keypad, a signature: the person records it once (phone.record_input), I enter it by its handle on any screen (phone.act type)."
---

<!--
minApp: 0.3.77
-->

# Private taps and swipes: input recordings (Autark app)
An input recording is a secret like a password, for private input that is not text: a lock pattern, a keypad that only
takes taps, a signature drawn with a finger. The person makes it once on their own phone; I never see it.
- Use it when a step needs such input again and again. Text goes with `secrets.save` and `phone.act` `type`, a 2FA code with a
  stored TOTP key. Drawing a pattern myself with `phone.act` `swipe` from what I saw is wrong: then I know it.
- Recording: I ask the person once, then call `phone.record_input {name, description}`. The phone shows a small red bar
  in English. It records nothing until they tap Start when the code is in front of them; then they enter it and tap
  Save (Pause holds the recording until Resume, "Try again" goes back to Start, ✕ cancels). Their touches work normally while it records: buttons, scrolling and the keypad answer as usual. They have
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
  stores nothing and says so. A lock-screen recording an older app made as a finger trace may miss the pattern (the answer
  says so): a new recording draws it dot by dot.
- The description is how I find the right recording later: the app or screen and the layout in words ("S9 lock
  screen, 3×3 pattern dots in the lower half"). Never the input, and no hint like "4 digits" (it narrows the guess).
  Autark adds where it was made and the field it covers (x, y, width, height), never where in the field the touches lie.
- Entering: `phone.act {action: "type", value: "secret://<id>"}`, the handle alone as value, once per call. A recording is a
  secret made of coordinates, so it goes in on any screen: the lock screen, any app, Android's own unlock prompt inside an
  app. A pattern the person drew once on the lock screen is the same pattern in that prompt, and the other way round.
- Autark finds the place itself: a pattern goes onto the pattern field that shows, at that field's size; taps go to the keys
  they pressed, also when a keypad moved or shuffled its keys. What is not found goes to its recorded place. When I see the
  field elsewhere, `box: {x, y, width, height}` (phone pixels) puts the recording's whole field there. If a box is more
  trouble than it is worth, the person records it once more for that place.
- For the lock screen nothing needs to be on screen first: a pattern or a lock-screen recording wakes the phone and swipes up
  to the field by itself. Any other recording needs a lit screen (`press` wakeup).
- Nothing is refused for the app, the lock or the layout, and nobody is asked for a ✓. The answer says where it went, what
  differs from record time and what the screen did: the phone unlocked, the prompt closed, the screen looks the same. I
  read that and look at the screen before I go on.
- Still locked, or the prompt still shows: the input was wrong or something kept it out. Android makes everyone wait after
  several wrong patterns, so I find out what was off before the next try, and after a second miss I tell the person in one
  line.
- "Unlocked now" means the phone was still open a moment later. "Opened for a moment and is locked again": the input was
  right, something locked the phone, so another try changes nothing. `phone.logcat` names what did where it was Autark
  (AutarkRelock, "locks: ..."). "Could not be read": `phone.status` first; its `locked` counts, `covered` says only that
  the black cover is up.
- Since Android 17 the prompt inside apps keeps apps like Autark out. There Autark takes the phone's ADB link by itself, when it
  has one beside the app (Full access in its Autark app, USB or wireless debugging; page adb); the call stays
  the same. Without it nothing is touched and the answer says so: the person sets the link up once, or enters it themselves.
- A prompt that opens with the fingerprint is taken to its pattern or PIN first, by its own button.
- A PIN recorded on a keypad does not get into the prompt inside apps on Android 14 to 16: it shows the phone's keyboard and no
  keypad, so the taps find no keys. The person enters it there. A pattern gets in.
- It needs the Autark app with phone use on; a phone on ADB alone takes no recording. Settings › Secrets shows each recording's log: who recorded or entered it,
  when, where, and how it went.
