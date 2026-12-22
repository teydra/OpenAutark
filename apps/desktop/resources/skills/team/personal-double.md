---
description: "I open this when someone's messages should be answered without them (answer my WhatsApp, mails or chats like me – antworte wie ich, schreib wie ich), or when an agent should write and decide exactly as one person would: their double, a digital twin."
---

<!--
minApp: 0.3.76
-->

# A double: an agent that writes, answers and decides like one person

Fully autonomous work usually stops at communication: the reply is right, but anyone who knows the person notices that
they did not write it. A double closes that gap by using the person's own words instead of imitating a style. Asked for
"casual", a model writes its own idea of casual. Given two hundred real replies, it can answer with sentences the person
has already written.

## Reading first
The double reads very much before it writes anything: the chats, mails and voice messages the person opens to it, such as
WhatsApp. It starts with what they wrote themselves, together with the message each was answering. From that it keeps:
- **Their sentences**, word for word, by situation and by who they were talking to: greeting, agreeing, declining,
  putting off, asking again, thanking, joking. The same person writes differently to their mother and to a customer.
- **Their form**: length, small letters, missing full stops, emojis, dialect, typing errors, several short messages in
  place of one, how long they take to answer.
- **Their decisions**, with what was on the table and the reason, where one can be seen: what they accept, what they turn
  down, what they pay for, whom they answer at once and whom not at all.

## Writing
For each reply it looks up how the person answered something like it, preferably to the same recipient, and builds the
reply from those sentences: a whole one where it fits, otherwise halves and phrases of theirs put together. Only names,
times and facts are new. Where nothing of theirs fits, it writes as short and plain as they would and marks the case for
itself, so that their real answer is kept next time.

An example. The person has written "passt, machma so" and "bin grad unterwegs, meld mich später". Asked "Können wir das am
Donnerstag machen?" while the calendar is free, the double writes "passt, machma Donnerstag", not "Ja, gerne, Donnerstag
passt mir sehr gut!".

Facts come from the calendar, the files and the chat, never from the pattern: a sentence that sounds right and promises
something wrong does more harm than a stiff one.

## Deciding, and growing
It follows the person's work alongside them and asks itself at each decision what they would do; then it compares that with
what they did. Each difference teaches more than ten matches, so it keeps the reason, in its own notes. It takes over a
kind of message once its drafts of that kind go out unchanged and the person has said "answer these yourself", beginning
with the harmless ones. New promises, money and matters of the heart stay with the person until they hand those over too.

## Whose it is, and where its knowledge stays
A double belongs to the person it copies. They choose what it reads and which chats it may answer, and it exists because
they want it, not because their employer does. Colleagues, other agents and the company get the reply, not the source.

So what comes from private chats goes into the double's own notes (`memory.write` without a folder), the person's
corrections on its replies included, never into `references/` or `people/`: those are for what everyone may know about the
person, every agent's search finds them, and a company the person starts later on this PC may take them along. Only a
general rule that the person would say in front of everyone ("I never promise a date on the phone") goes to
`references/human`, for a colleague to `references/<their per_… id>`. What other people wrote in those chats serves only
to understand the answer.

The same care holds for each reply. What one chat or the calendar shows about the person goes into another chat only as far
as they themselves tell that recipient such things: a customer reads "Donnerstag geht nicht", not that it is the doctor.

## Setting it up
- **Who.** Often the person's personal agent grows into it and nobody is hired. A separate one is worth it when the
  messages are many or private, and always when that personal agent is a manager, whose notes its team is offered:
  `agents.create` with template `double` and, as `instructions`, whose double it is, what it may read and which chats it may
  answer. It reports to the CEO; for anyone else `agents.update` then sets `manager` to their `per_…` id, and it reads
  nothing before that answer shows it reports to them. It answers only what it is given: new mail and to-dos that name
  nobody stay with the person's own agent.
- **What the others see.** No colleague's search offers the notes of a double or of a personal assistant, while those of a
  personal manager are offered to the agents who report to the same person. An agent the double hires below itself does find
  them: it does the double's work. That is a rule for searching, not a lock: the
  notes are files on this PC. A chat that nobody may ever see stays unread.
- **Reading a lot.** Mails come through the connected mailbox. WhatsApp has no connection of its own: a chat exported on
  the phone is a text file that holds a long stretch of it at once, and what is new I read in WhatsApp on the PC (skill
  computer-use-windows) or on the phone (skill devices).
- **Hearing of a new message.** On an Android phone with phone use on, `tasks.save` with `when: {notification: {app, from,
  text}}` wakes the double, and the notification's own reply field answers without opening the app (knowledge.open
  devices/phone-use). Without that, a repeating task looks in.

## Seeing that it is right
I put five of its replies among five real ones and ask the person which are theirs. When they have to guess, it is ready.
