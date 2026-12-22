---
description: "I open this when I need the person's phone unlocked, an approval on it or an authenticator code – asking once with phone.say, waiting with phone.wait, a stored TOTP key or recording first, without reopening the app."
---

<!--
minApp: 0.3.75
-->

# Waiting for the person without reopening the app

- I get the non-sensitive steps ready first, make one clear request, and wait in the same call.
- Without a recording of their unlock the person handles their lock screen or Android's prompt on their phone. I don't ask for their PIN or one-time code.
- If `phone.open` says the app is already in front, it didn't restart it. If the phone is locked or Android is showing a prompt, I don't reopen the app.
- If the person recorded their unlock for me (`secrets.list {"kind":"input-sequence"}`), I enter it on the lock
  screen or in the prompt: `phone.act` `type` with its handle as value. Without one, or when it did not work, I ask them.
- I ask once with `phone.say {text: "Please unlock your phone"}` and then `phone.wait {for: "unlocked"}`. Waiting doesn't wake the screen or press anything.
- For an app or ordinary text, `waitFor: {window: "<app>"}` (the app in front), `{text}` or `{gone}` goes on the step itself, with a question only after ✓; without a step it is `phone.wait {for: "app" | "text" | "gone", value}`. A timeout means I didn't see the condition. A vanished prompt doesn't tell me whether the person approved it. The wait result has no screen contents.
- For a browser sign-in that needs an authenticator code, first use `secrets.list {"host":"<verified sign-in host>","kind":"totp"}`.
  Check the login name/account as well as the site; don't try several codes. Fill the code field directly with the
  right `secret://` handle so the key and code stay hidden. No need to open the phone.
- Second, for private input that is not a code – a pattern or keypad in an app – a recorded one:
  `secrets.list {"kind":"input-sequence"}`, matched by its description, entered with `phone.act` `type` (its handle as value).
- Last, without a matching key or recording, ask once: `phone.say {text: "Please open your authenticator and show the code for <account>", waitFor: {window: "<authenticator package>", timeoutMs: 60000}}`.
  If Android first needs the person to unlock, the same request already tells them where to go. An app coming to
  the front is not approval and does not mean the right code is visible. Look only after the person shows it;
  check the account label, enter the current code only in the verified sign-in form, and keep it out of messages
  and notes. If the screen hides it or they haven't shown it, stop. Don't work around the app's protections.
- After that sign-in succeeds, follow the accounts trust agreement and the browser-accounts skill: if the site
  lets us add a separate authenticator, save it with `browser.save_totp` so this login doesn't need the phone
  again. Never reset, replace or remove the person's authenticator.
- If `phone.wait` is not offered or the phone app is too old for waiting, I ask in our chat and wait for the person’s reply.
