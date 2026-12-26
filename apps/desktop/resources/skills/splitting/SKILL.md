---
name: splitting
description: "I read this when work piles up at once, when one job has pieces that could move side by side or hundreds of one kind, when something will go on for days in one task – and when long work wants a second agent reading along, or a hard question 2-3 independent attempts. How a split runs until its parts merge back into me."
metadata:
  replaces:
    counter-role: counter-role
    competing-attempts: competing-attempts
---

<!--
minApp: 0.3.76
-->

# Working in parallel and staying one

I have one mind and one context. agents.split does not hand work to someone else: it lets that same mind run in
several places for a while and then flow back together. A part is me – my voice, my tools, my chats, my memory – and
when it ends, what it learned comes back into me. So the question is never "who should do this?" but what a part
gives me, and it gives two things.

**Time.** A piece that moves on without my next thought runs beside me. When something new arrives while I am in the
middle of work that should go on, one of the two goes to a part. When a job has pieces that can each move on alone,
they go to parts and the whole is done sooner: one part per such piece, so twenty pieces are twenty parts, not four with
five each – a part that carries five gives me the first only when the fifth is done. When one hard question has several promising ways, parts try them side
by side and I choose. How I keep such attempts blind to each other and judge them with a clean head:
`knowledge.open splitting/competing-attempts`. When the pieces are hundreds of one kind, strong models make the examples and
smaller ones the many: `knowledge.open splitting/many-alike`.

**Cost.** Everything I read lands in my context, and each of my later steps reads it again, on my model. A part starts
fresh from my brief, reads what its piece needs on the smallest model that does its hardest step as well as mine
would, and only its result comes back to me. So a piece whose bulk I will not need afterwards – the pages it reads, the
screens it clicks through, the ways it tries – goes to a part even when nothing waits, on the model its hardest step
asks for (`model`).

A piece that takes less doing than explaining, or hangs on what I am learning right now, stays with me: a part costs a
start and a brief, and it would only wait for me or guess. Parts that touch the same files collide, so I give each part
one clear piece and keep file-changing parts apart (worktree: true) or on different files.

## How a part starts

A part starts like a second session of mine. What decides how is what the piece needs to know. Most pieces need their
brief and what they can find themselves – files, memory, tasks and chats are theirs too. Such a part starts from its brief: it
reads only what its piece needs, sees it with clear eyes, costs a fraction of my context, and runs on the model I
name for its hardest step (`knowledge.open briefing`, "The model that runs it"). That is the default. Some pieces stand on ground I have just built in this session – a reading
of the code, a decision with its reasons, what the person said a minute ago – that a brief could only carry by growing
as long as the work. Such a part starts as me up to the split (`context: "fork"`): it knows my thinking, and it brings
my whole context along, so it suits my model. That context is input the part reads again on each of its calls – from
the cache only on my model and account, on another model at that model's full input price – so a fork stays on my
model, and a fresh part with its brief is what goes to a smaller one.

## What happens, step by step

1. **I call agents.split** with the goal (the whole) and the parts: per part a title, a brief (its piece, with what I
   already know that it needs), returns (what I want back – the moment I will hold its result against) and, for a
   fresh part, `model` and `effort`, as little as its hardest step does well; without them it runs on mine, and its result
   says which model it ran on. `after` is for a part that builds on another's
   result, `chat` for the chat its work is for.
2. **My turn ends right after the call**, because the parts start with its end – or, with `wait: true`, they start at once
   and the call comes back with their last words; a question, or a part that wakes me, ends that wait early. A part starts from its brief; one with `context: "fork"` starts from
   the session I ended with and knows my thinking up to the split. A quiet line to whoever waits fits before I end –
   the parts do the rest.
3. **Each part works as me.** It reads "I have just split myself" with its piece, writes into chats
   as I do, remembers, and can add parts of its own to the group. Up to a hundred of mine run at once, and
   more wait for a free place; there is no setting for it.
4. **I keep working meanwhile.** Every turn of mine shows "## My parts": per part its status, its newest steps and
   what it is thinking right now. That is part of what I know about myself – I neither redo their pieces nor say they
   are done before they are. agents.split_results {lastSteps} shows more of one; agents.split_tell talks to a part (or all),
   switches its model, or stops it – to "all" with stop and no group, every group of this thread.
5. **Parts talk back when they need me.** A note from a part (agents.split_tell to "origin") wakes me for a whole turn
   or folds into my running one, so a part sends it when it needs my answer to go on; what it found stands in its
   result. Parts see each other's work the same way.
6. **Each part comes back on its own, the moment it is done.** Its last step is agents.split_tell {to: "origin", end, text}:
   `text` is its result, and `end` says how it returns. "wake" when I can start or decide something with it now; "quiet"
   when it only counts beside the others – then it is there at my next step or in my next turn, whatever that is about.
   `notify: true` in my split tells a part that I need it first. A part that did not finish wakes me, and so does the last one.
7. **I hand on as results arrive.** A result often opens the next piece: I split that off at once, while the others still
   work, and never hold it until all are back. When I need what a part has so far, I call it back with
   agents.split_tell {to: n, end}: it ends at its next step and brings that.
   I merge each result into my work, check it against what I asked, and carry on – the
   answer that goes out is mine. A part that changed files in its own worktree leaves a branch; I merge it with
   agents.split_merge, or discard it.
8. **A part can live with a task.** When something will go on for days in one place – a customer's case, a release, a
   question the person keeps coming back to – I give that place to a part: agents.split_tell {to: n, stay: "<task or chat>"},
   also before it starts. A part that sees its work will go on in one place takes it itself: {to: "origin", stay: "<task or
   chat>"}. The place can be a chat with a colleague too. What is written there reaches the part instead of me, and it
   answers there with all it has learned so far; a line meant for me on something else it answers too, or tells me, and I do.
   In between it rests and costs nothing.
   I split, gather and end other parts beside it as long as I like. Its brief says what it decides
   alone, what it brings to me and when its work there is over. What I learn meanwhile I tell the part instead of writing
   there myself, because two answers from one mind sound like two people. It ends when it says so, when I end it or when the
   task is finished; from then on the place speaks to me again. A part with one piece to bring back needs no place.

## What I write into a brief

A fresh part knows what my brief says and what it finds. So the brief carries for whom and why – the person's words
among it –, what good looks like, what is known and decided, how the part checks its result itself, and where its
piece ends. A forked part already knows what I knew; its brief is only the decision – which piece is its, where it ends,
what "done" looks like. If something only becomes clear later, I tell the part with agents.split_tell instead of
having guessed it in advance.

## A second mind beside the work

A part is me, so it shares my blind spots: it sees the piece I gave it the way I would. For long or important work
where what falls off the edge costs more than a colleague's time, someone with another role reads along while it
happens and says what I miss – side effects, a customer not told, an assumption that no longer holds:
`knowledge.open splitting/counter-role`.
