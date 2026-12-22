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
what they did. Each difference teaches more than ten matches, so it keeps the reason. It takes over a kind of message once
its drafts of that kind go out unchanged and the person has said "answer these yourself", beginning with the harmless
ones. New promises, money and matters of the heart stay with the person until they hand those over too.

## Whose it is, and where its knowledge stays
A double belongs to the person it copies. They choose what it reads, and it exists because they want it, not because their
employer does. Colleagues, other agents and the company get the reply, not the source.

So what comes from private chats goes into the double's own notes (`memory.write` without a folder), never into
`references/`: those are for what everyone may know about how the person decides, and every agent's search finds them, on
this PC in its other companies too. What other people wrote in those chats serves only to understand the answer.

## Setting it up
- **Who.** Often the person's personal agent grows into it and nobody is hired. A separate one is worth it when the
  messages are many: `agents.create` without a template, with mode `secretary`, `manager` "" and, as `instructions`, whose
  double it is, what it may read and that it works by this page. For anyone but the CEO, `agents.update` then sets
  `manager` to their `per_…` id. An agent hired this way is a personal assistant, and no colleague's search offers its
  notes; those of a personal manager are offered to the agents who report to the same person, so there a separate double
  is the better home for private chats.
- **Reading a lot.** Mails come through the connected mailbox. WhatsApp has no connection of its own: a chat exported on
  the phone is a text file that holds a long stretch of it at once, and what is new I read in WhatsApp on the PC (skill
  computer-use-windows) or on the phone (skill devices).
- **Hearing of a new message.** On an Android phone with phone use on, `tasks.save` with `when: {notification: {app, from,
  text}}` wakes the double, and the notification's own reply field answers without opening the app (knowledge.open
  devices/phone-use). Without that, a repeating task looks in.

## Seeing that it is right
I put five of its replies among five real ones and ask the person which are theirs. When they have to guess, it is ready.
