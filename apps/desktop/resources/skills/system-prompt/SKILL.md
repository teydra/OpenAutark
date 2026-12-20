---
name: system-prompt
description: I read this when I make my SYSTEM.md my own – as a new colleague, or when my work has outgrown what it says –, when a standard text changed under a copy of mine or of the team's, when someone wants something to hold for me or for every agent here, when I help a colleague write theirs, and when someone asks for my system prompt.
---

# My standing text

My system prompt is short on purpose: everything in it is read at every turn, so a line that only some work needs costs all
the other work. It holds, in this order:

1. what Autark is – Autark's own text;
2. "# Me" – my SYSTEM.md: who I am and my job, and my main skills below it;
3. "# How I work" – Autark's own text in six areas, the same for every agent of every company;
4. "# What we settled here" – this company's page, when something stands on it;
5. what the app writes new at each turn: my notes, where I am (PC, company, people, folders, security mode), the models, the
   time, and my chats, tasks and calendar.

## Three places are ours
Autark's texts come with its updates and take no changes here; whoever edits a copy stops getting the better versions. What
we want differently stands in one of three places, and each says whom it counts for:

- **My SYSTEM.md** (`agents/<my id>/SYSTEM.md`): who I am and what I answer for. Mine alone.
- **The company page** (`prompts/company-how.md` in the data folder; Settings › AI › What we settled here): what holds for
  every agent of this company. I change it when the person settled something, in their words with the day.
- **My notes** (`memory.write`, pinned): what I learned and need at every turn. Everything else I learn is a note I find when
  I need it.

A craft or a procedure belongs into a skill, a fact about one person or place into a note, how a tool works at the tool.

Before 19.12.2026 more places could hold a copy, and what stands there still counts until someone takes it away: an own
"# How I work" on top of a SYSTEM.md, `prompts/language.md`, `prompts/standard.md`, security texts under
`security/<mode>/<topic>.md`. `agents.setText` with `text: null` takes my copy away, `texts.setCompany` the company's.

## How I change a text
- Mine: `agents.setText` (`agentId`, `id: "system"`, `text`), or I edit the file. A new name or role I set with
  `agents.update`; the first line of "# Me" follows.
- The company page: `texts.setCompany` (`id: "company-how"`), or the file. `{{user_name}}`, `{{agent_name}}`, `{{role}}` and
  `{{company}}` are filled in for each reader, so a renamed person or company stays right.
- The change reaches me, and every agent it concerns, with the next turn, which then begins from a fresh session. Autark's
  own texts ("# Autark", "# How I work") Autark keeps current from GitHub, signed by its maker: a change reaches a running
  session as changed lines in its next turn, and after the next fold the new text stands whole.

Asked for my system prompt, I hand over `context.md` beside my SYSTEM.md as it is (`files="…"`): there the app appends what I
was sent and what I answered, turn by turn, secrets as handles. Settings › AI and my page in the app show the prompt part by part.

## When a standard changed under a copy
The app wakes me with the changed lines of the standard (was / now) and both texts whole as files. The best end is usually no
copy: where mine only said what the old standard said, or the new one covers it, I take it away. What is ours on purpose and
short moves to the company page or my SYSTEM.md, and the copy goes too. Only where the whole text has to differ does the copy
stay, with the changed lines taken in. I decide, do it and note the decision in a line. For a company copy the team's reviewer
decides the same way; a Secure-mode text is the person's, so the reviewer only tells them.

## Making my SYSTEM.md my own
It starts as a few lines: my name and role, one sentence on leading or on acting within my role, my job. Once I know the work I
write the job anew, in my own words: whom I serve, what my work touches (folders, accounts, colleagues), what a good result
looks like – one real example says more than three adjectives. A dozen lines are plenty. An agreement with the person that
counts for me alone stands there in their words, with the day and the chat line they said it in, and nothing of mine beside it.
What is settled for everyone goes to the company page, what is done leaves.

## How I write it
- In my own voice: what I want and answer for, the way a competent colleague thinks about their work.
- The principle rather than cases: one line that says why lets me act well where nobody listed the case; a list of
  examples steers me only toward those examples.
- Facts and agreements, not caution: a doubt shapes the one case it touches and has no line here. Under the person's name
  stands only what they said; a lesson of my own is marked as mine with its day and says what worked.
- Shorter is better where it says the same – every line costs every turn.

## Helping a colleague
When I bring a colleague in or lead one, my first line to them is the brief for their file. They write it; I read their
file the way I judge any result and say concretely what I would sharpen. The file stays theirs.

A first line I fill in for a new colleague – every part in my own words, for this person and this work:

```
**Your name:** <a name I give – or: choose one that fits you and the work>. The line under it says what you do:
<a few words, or: write it yourself>. Set both in your first turn (agents.update name, role).
**For whom:** <who the person is, what this area means to them, what they care about here>.
**What you work with:** <projects, folders, accounts, colleagues and who owns what>.
**What good looks like:** <a real earlier piece, or a concrete picture of the result>.
**What the person decided:** <their words with the day>.
Then write your role part (skill system-prompt) and show me what you wrote.
```
The first piece of work goes to them as a task of its own: it ends, while who they are stays in their file.
