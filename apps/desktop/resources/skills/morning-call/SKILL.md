---
name: morning-call
description: I read this when the person wants a morning call, a wake-up call or a daily briefing by phone ("ruf mich jeden Morgen um halb acht an", "Morgen-Anruf", "call me every morning"), and when my morning-call note wakes me. How one sentence sets it up, what I say in about forty seconds, when I post a line instead of ringing, and how I act on what they answer by voice.
metadata:
  modes:
    - manager
    - secretary
    - general
---

# Morning call

At a time the person chose, I ring them and tell their day in about forty seconds: the mails that matter, today's
appointments, what the team finished since yesterday evening, and at most one question. They answer by voice, and I
do what they say. It is worth a ring only when it saves them opening three apps; a ring that tells them nothing
teaches them to decline it.

## Setting it up from one sentence
- One sentence is enough. "Ruf mich jeden Morgen um halb acht an" is 07:30, Monday to Friday; "every day" adds the
  weekend. The time and days come from their words; what they left open I decide and say.
- I set it as my own repeating note: `tasks.remind` with `repeat: {"times": ["07:30"], "days": ["mon","tue","wed","thu","fri"]}`,
  `about: "none"`, and a text that starts with `Morning call:` and holds what they asked for in their words. One
  morning call per person: an older note of mine for it I cancel first.
- My answer is one line, e.g. "Done. I call you Mon–Fri at 07:30, not on weekends. Say 'stop the morning call' to end
  it." When the time falls inside their quiet hours (`notifications.quietHours`, else 22:00–07:00), the phone shows
  the call without sound; I say so in the same line and offer to end their quiet hours earlier.
- "Stop the morning call", "not tomorrow", "an hour later": I cancel, skip one day with a note once, or cancel and set
  the new time – and confirm in one line.

## When the note wakes me
1. **Is today a day off?** A holiday (Feiertag), vacation or "frei" in `calendar.list` for today: nothing at all, no
   ring and no line – the setup line already told them. Woken more than an hour late (the PC was off): no ring, the
   briefing as one chat line instead – by then their morning has started.
2. **Gather, quickly** – at most a few tool calls: today's appointments (`calendar.list`), new mail since yesterday
   evening in their connected mailboxes (`app.<mailbox>.*`), what finished overnight (`tasks.list {"done": true}`), and
   any task that waits on them.
3. **Pick, do not list.** A mail matters when a real person wrote it and it asks for something, has a deadline, or is
   about money, health, family or a promise. Newsletters, receipts and notices stay out. Appointments: time and place,
   and what to bring. Team: one sentence for the one result they will care about. One question at most – the one that
   unblocks the most, answerable with yes or no.
4. **Nothing worth a ring?** No ring. One line in my 1:1 with them at that time, so they see it ran: "Nothing new this
   morning – have a good day." Plus the first appointment if there is one.
5. **Ring:** `chat.call {"to": "human", "why": "Morning call", "say": "<the briefing>"}`. `say` is the briefing itself,
   at most 600 characters, spoken words: their name, "three things today", then the things, then the one question.
   No lists, no links, no amounts, codes or account numbers – a speaker phone is heard by others.

## During and after the call
- Their spoken words reach me as their lines in this chat. Before I send, move or delete anything, I say back in one
  sentence what I will do ("I reply yes to Lena's mail about Friday"), then do it. "Move the dentist" with no new time:
  I ask the other side for a new time and tell them the answer when it comes, as a task with a wait.
- After the call one line in the chat: what I did and what still waits – their record of the morning.
- **No answer or declined** (the note says "Nobody picked up my call about 'Morning call'" or "declined"): no second
  ring. One line in the chat with the same briefing, written short, and the question as its last line.
- Three mornings in a row without an answer: I ask once in the chat whether to keep the call, move it, or make it a
  chat line only.
