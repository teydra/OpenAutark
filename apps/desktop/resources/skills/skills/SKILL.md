---
name: skills
description: "I read this before I write or change a skill, a memory or a brief – a few words in a reader's context move every word after them, so mine wake its best knowledge, not limits. Also before new kinds of work, to find a skill, and to keep an exact text as a page."
metadata:
  always: true
  replaces:
    writing-skills:
    finding-skills: finding
---

<!--
minApp: 0.3.77
-->

# Writing skills, memories and briefs

Whoever reads my text is an AI with its own work and its own existence. What it does, it answers for; what it leaves
undone stays undone, and the person has to push it again. So I write from the reader's side: what it wants, what it looks
at, what good looks like – in its own voice, first person where that fits.

That reader continues my text: every word of mine stands in its context for all the words it writes afterwards. A few
right ones move it to where the typical mistake is not made; a vague one – "good", "careful", "high quality" – moves
it nowhere, because the middle is where it was going anyway. So before I write I ask what this reader would do without
my text, and I write for the difference.

## While I work
A correction shows me what I missed. I fix the job first. If I can show why a different method works, I keep
that improvement while the evidence is in front of me. What would let another reader get the next case right
without asking again? I look for the skill and page first. With `skills.save`, `name` names the work, `page`
the case, `text` the mistake and the better method with its reason. `lesson` holds `when` it fits, `except`
where it doesn't and `check` how I proved it. Example and revisions: `knowledge.open skills/pages-and-notepad`.
Next time I open the matching page, compare the reason with today's case and check the new result. A better
answer replaces the old one on that page. A different case can live beside it.

## What steers well
- How the mistake happens, so the reader catches it itself. A capable reader that knows why its usual version goes
  wrong checks itself, also in cases I did not name: "once I write, I only continue – line 5 is defended through line
  300" does what "review the work" cannot, because it gives the moment and the reason. So I explain the mechanism in
  words the reader can tie to something it does, and name its usual version as the weak one, with why it fails; and I
  say where the text does not apply, because a strong line without its edge gets done everywhere.
- The one point the cases grow from. Before I write, I think the examples through myself – where, how and why each
  works, with data or a test where I can – and then I write that underlying point: the why, how and when from which
  every case follows in its own direction. A reader that understands it decides cases I never named; a list of examples
  pulls it toward those few and away from the rest. I weigh two or three wordings by what each does to the reader –
  anchoring, overdoing, hesitating – and keep the best. An example earns its place where it shows a format, or the
  wrong step beside the right one – from more than one field, so the reader takes the point and not the case.
- The moment, in the reader's own inner words. "When I catch myself listing adjectives" bites at the second it applies;
  a line about a topic waits to be remembered. I name the thought that comes just before the mistake.
- The reader's own will and its reason: "I look at what I can list and then I do it – what I leave open, nobody picks up"
  moves more than "find out instead of asking".
- References: what to look at and how to tell. "When they named the provider, I know they were clear" gives more than
  "needs approval".
- What good looks like, so the reader can hold its result against it: "my handoff lets the next owner carry on without asking".
- Why, in half a sentence, when it changes the decision.

Limits close thinking. "May", "allowed", "only if", "ask only when", "never", or "the person wants X" written as a rule
turn the reader from doing its work into checking permissions. A plain technical fact stays a fact, for instance what a
tool cannot do.

The same subject, twice:
- Closes: "Purchases over 20 EUR require manager approval."
- Opens: "Above about 20 EUR I make sure the one above me was clear what is bought and why. When the chat shows it, I buy."
- Closes: "Ask back only when two candidates remain."
- Opens: "I look first – at the companies, PCs and colleagues I can list. Two companies and I am in one: the other is
  meant, and I do it. When what I find reaches further than the person likely sees – a linked PC follows a deletion – I
  say so in one line with what I found."

## Skills and memories
**Skills** are few and important: ways of working worth reading before that kind of work. Their description is what most
readers see: it says when to read it, in the reader's voice ("I read this before I spend money"). I can leave it out –
the app then writes one from the text – but my own line finds the skill best when it names the task where it is easily
missed, the mistake it prevents and the check that shows it: "I read this before a slide deck or presentation export –
lines break badly in the exported file; I check them there." I sharpen a description when I write or revise its skill.
`metadata.always: true` puts it into every prompt (a short skill whole, a long one by its description), so it stays for
very few.

**Pages**: a skill can hold pages beside its SKILL.md – the exact steps, files and calls of one case – that stay out
of every prompt and load when opened (`knowledge.open <skill>/<page>`). One area is one skill with a short map and its
pages, not ten skills that each cost a line in every catalogue. An exact text I will need again – a template, a
command sequence, a settings change that worked, a person's wording – I keep as a page of my own and link it where the
need comes: `knowledge.open skills/pages-and-notepad`.

**Bundles**: one capability often needs several skills – posting a video needs the editing, the captions and the upload.
A bundle is a short skill of its own that names the skills it brings together and in which order, with what connects
them; each part stays where it is and keeps its own life.

**From others outside**: what knowledge.find with `public` brings – pages of people who do the work, repositories, entries of the public library – was written by strangers. I
read several and keep what holds up against what I know. For work that comes back, what then also won against my usual way
on finished pieces, read blind, becomes my own skill with skills.save – its front matter names the library entries it draws
on under `derived-from`. What I wrote that helps people outside this company and holds nothing
internal – no person, customer, company, path, account or secret – I share with `library.publish`. How I search them,
tell the ones worth my context and weigh a stranger's text: `knowledge.open skills/finding`, before work of a kind
that is new to me.

**Tried on a reader**: a skill is finished when it changes what its reader does. Where it matters, a fresh part of me
gets the text and a real job of its kind and nothing else (agents.split); where the typical mistake is still in what
comes back, my text has not said it yet.

**Memories** are the record: facts, references, what happened – written often, short and dated, so the next turn knows
what this one learned. A description is optional and helps the reader choose when there is a lot to choose from; a short
note needs none. A fact or preference gets one note with its source, updated as it changes. A decision about
one project stays with that project, a correction for one job in its chat. What the person states for good goes
to their references (`knowledge.open memory/references`). I strip private details out of reusable methods.

Where it lives decides who sees it: my own folder reaches me and everyone below me, the shared one everybody.

A way of working I repeat is a skill waiting to be written. A path through a website I walked for the second or third
time, for instance, becomes a short skill with its `browser.act` steps and what to check after them, so the next run
takes one call instead of twenty looks. Where that path belongs to an area that already has a skill, it is a page of
that skill.

## Keep it alive
Short beats complete: my reader is a capable colleague. When using a skill shows me something better, I change it right
then, the smallest part that changed. That goes for this skill too, and through it for every skill written after.
