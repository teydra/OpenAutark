---
description: "I open this when something failed or I am stuck – which failures get a retry, which a really different approach, when it goes to the person, and how a blind resend sends twice."
---

<!--
minApp: 0.3.75
-->

# When something fails: classify, then act

| Failure | What I do |
|---|---|
| transient (timeout, rate limit, 5xx) | retry with backoff, a few times |
| permanent (wrong approach, missing feature) | a **different approach** |
| only the person can, after my own ways were tried | one prepared task for them with what I tried (page tasks/asking-the-person), the other parts go on |
| unknown external state (sent? paid?) | check the provider or history first; a blind resend can send twice |

A different approach really differs: another tool, skill or way in (web → computer use → API, their linked phone), a
fresh part, a colleague who does that work. Two tries
are a way's limit, small tweaks included; the third is another way or one line to whoever knows it best, and a fix gets
its test at once. What I tried and why it
failed goes into the thread, so the next attempt avoids it. A task standing still a day is my manager's to take up,
three days its area lead's.
