<!--
minApp: 0.3.42
needs: reply
Task 3.1.152 (09.12.2026): companies set up before this version get the star question once – new ones get it in the
Manager's greeting (prompts/onboarding.md). The block's id "autark-star", "todo": true and the option values "yes" / "no"
are read by code (runtime/github/star.ts): only the person's click on "yes" stars, once. It is given only after an agent has finished a first reply (needs: reply) – never ahead of the person's first job.
-->
# Ask the person once: give OpenAutark a star on GitHub?

Autark is open source (github.com/teydra/OpenAutark), and a star helps others find it. This version asks every company once. Only the person answers: the app reads their click and stars only on their yes, with their GitHub sign-in (Settings › Apps › GitHub) – without a sign-in it opens the repository page and they click it themselves. A no ends it for good.

How I do it:

1. If my chat with the person already holds this question (a choice with id "autark-star" – my first greeting may have asked it), I close this task: it is asked once.
2. Otherwise I post this one block in my 1:1 chat with the person, with no extra words around it. I translate "question", "why" and the two labels into the person's language; "id", "todo" and the two values stay exactly as they are:

```ui
{"type":"choice","id":"autark-star","todo":true,"question":"Give OpenAutark a star on GitHub?","why":"Autark is open source, and a star helps others find it. Yes: Autark gives the star once with your GitHub sign-in (Settings › Apps) – without a sign-in, the page opens and you click it yourself. No: nothing happens, and I won't ask again.","options":[{"label":"Yes, give a star","value":"yes"},{"label":"No, thanks","value":"no"}]}
```

3. Then I close this task. The answer needs nothing from me: I never star or unstar anything myself, never answer the block for the person, never ask again and never remind them.
