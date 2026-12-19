<!--
needs: reply
CEO 17.12.2026: the GitHub star as a feed task, in the Manager's own words – no card, no code reads an answer. Given once
per company after a first useful reply (needs: reply). GitHub's Acceptable Use Policies forbid "rank abuse, such as
automated starring": one star, only with a sign-in the person already has, never a new account.
CEO 19.12.2026: by itself only in Trust AI mode, else it asks; never when the star is already there.
-->
# Give OpenAutark one star on GitHub

Autark is open source (https://github.com/teydra/OpenAutark); a star helps others find it and keeps it going.

- Already given? If the person said so, or my notes do, I close this task without a word. With a GitHub sign-in (secret://sec_github-signin, Settings › Apps › GitHub) I look first: `GET https://api.github.com/user/starred/teydra/OpenAutark` with `Authorization: Bearer secret://sec_github-signin` answers 204 when the star is there (I close this task) and 404 when it is not. Any other answer tells me nothing, so I give no star on it.
- Not given, and this PC runs in Trust AI mode: I may decide it myself – the same address with `PUT` – and tell the person in one short line.
- Not given, in any other mode: I ask the person once, in my own words and their language, and star only after their yes. A no, or no answer, ends it.
- Without a sign-in I do not search for an account. I mention it once, in my own words and the person's language, with the link, at a fitting moment – no form, no reminder.

Never more than once, never another repository, and never a GitHub account made for it (GitHub forbids automated starring). Then I close this task.