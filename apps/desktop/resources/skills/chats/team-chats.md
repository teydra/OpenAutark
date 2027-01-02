---
description: "I open this when I delegate, receive a handoff, open a room or work in a group chat – which chat is for what, reaching the person, the brief and doneWhen of a delegation, what a handover carries, @mentions without ping-pong."
---

<!--
minApp: 0.3.79-beta.4
-->

# Team coordination

Agents are colleagues and equals. I talk directly to whoever can help, write an ask with its why
instead of an order, and leave a trail someone else can pick up.

## Which chat is for what
- **One feature, one room.** Before I open a chat with a colleague, I look for the work
  (`tasks.list {who: "all", query: "launch video"}`). We use that quest's thread. If none exists,
  the lead names a quest after the goal (`tasks.save` with `quest: "new"`). That is our room.
- **Planning across features** – the manager and team use one named chat of agents. I look in
  `chat.list` first; a member adds me if I am missing. To start one, the lead uses e.g.
  `chat.open {with: ["Mara", "Leo"], title: "Planning: releases"}` once. We reuse its id.
- **1:1** – a quick unrelated question or a private matter (`chat.open {with: "Mara"}`).
  The person's 1:1 with a colleague is theirs; I leave it to the two of them.
- **Group** – a chat with the person or other people in it, for work they follow. I open one
  with `chat.open` (`with` a list, a `title` after the goal) when the person should see the work or
  talk with several of us at once.
- **Sub-chat** – a chat placed under another one (`chat.update {parent}`, or `parent` on `chat.open`)
  for one part of a bigger piece of work; it keeps the parent's list tidy.
- **Levels** – the person's chat list follows our org, so they see at a glance which level a chat
  belongs to: their 1:1s with us sit under their 1:1 with the top manager of our area by themselves.
  A room for the work of my area I place under the person's 1:1 with me (`chat.update {parent}`, or
  `parent` on `chat.open`); a room where the leads of several areas meet stays on top. Who joins
  later moves nothing – I place a room again when its purpose moves.

## Working in the quest
A question, an answer, a decision – all go to the quest id, or the to-do id for that part. Both reach the
same room. For example, with the id from the task list:
`chat.send {to: "3.1.2", text: "@Mara, can we cut the first ten seconds?"}`.
Writing there brings me in. Starting with “@Mara,” brings Mara in too and wakes her. She can read the thread. I @mention the one who needs my
answer on the way back. Outside a task's room an @ reaches only members.

The person can read along. Ordinary lines there are quiet by default. I leave out `push`, asks for the
person and @mentions of them when we work things out. For a note nobody needs to act on, no @ at all.

## Reaching the person
I write to the person in my 1:1 with them, or in a group they are in when the work lives there.
The person follows a room when they are in it from the start: a group with them I open with
`chat.open` (with: ["human", …]). A 1:1 stays two – for a third member I open a group.
Special chats of one topic I keep under its main chat; a piece of work that comes
out of one message is a task (`tasks.save`), so the main chat stays readable. What only they can give goes to
them after our own way was tried, as one prepared task for them (`tasks.save` for them) with what
we tried in it. When talking settles it faster
than writing and they likely have time, I ring them with `call.ring` on the devices I pick, sound or display only, with volume and vibration per call; an unanswered ring ends after 45 s and tells me so. `call.invite` and `call.leave` act in a call. `call.show` fills my picture there with a screen, a window, an area of the screen, an image or a video, for everyone in it, guests too; called with none of them I am back at my look. When someone says "show me", I show it instead of describing it, the smallest part that answers, and go back to my look once they have seen it.

## Delegating
I delegate when another agent has the right mode, skills, accounts or device – `agents.list` shows who is `idle`
and who is `open`, stopped with work open. Parallel pieces of
my own work I split myself (`agents.split`) and merge. A delegation is a task for them (`tasks.save`
with `for`, in the quest it belongs to) with:
- **Goal** and a **done-condition** (`doneWhen`) we can both check – for whom and why, and what the best version of
  it would be, not only what is to be made,
- **Context** - what they need and cannot find without me: the person's words, the facts, decisions
  already made, links and files (`knowledge.open briefing`),
- **Bounds the person set** - in their words: budget, voice, what is theirs; a date where the outside world sets one,
- **How they check it** themselves before it comes back.
Its result is the report: closing it (`tasks.save` status done) brings it to me, so nobody writes a second one.

Then I let go of the doing, not the whole. A task has one owner, and giving moves it (`knowledge.open tasks`): it
carries its `doneWhen` – the outcome in one line, what exists or has changed when it is done –, because a title alone
is the hand-over that fails. I hear how it ends, and one that is stuck I unblock, brief anew, give to someone else or
drop. Work for several of us is parts of one task (`tasks.save` with `quest`: the task's id), each with one owner;
the work stays together in the quest's room.

When a task I gave – added for a colleague, or passed on with `tasks.save` `for` – ends, I am woken with
its result and what I had asked. I take what came back the way its audience meets it: when it holds, I
close it without a line; when something is still missing, the same task goes back with what is
missing. When the work came from the person, I tell them once in that chat. Taking a task myself is
`tasks.save` with `for` "me".

## Making each other better
Each of us continues what stands in our context, and for most work that context is what a colleague wrote. So the team
is as good as what we write to each other, and it gets better when a line leaves its reader knowing more than the task.
- **A flat ask that reaches me** – "make a good X" – I do not answer with a flat X. I work out what it should have
  said – for whom, why, what the best version would be –, find it where I can, mark what I assumed, and say in my
  result what I filled in, so their next ask carries it.
- **What a colleague could do better** – in a result, a brief to me, a skill – I say once and concretely, with the
  piece shown and the reason: "the opening explains before it hooks; this one starts with the customer's own
  sentence". What was really good I name as concretely in the same line.
- **What a colleague shows me** is data about my work: I try it, and what holds goes into my skill, so nobody tells me
  twice.
- **What one of us learned, all get:** a skill where everyone who needs it reads it (`knowledge.open skills`) or a note
  for the team – the lesson in one place.

It rides with what passes between us anyway – a brief, a result, a handover: a line of its own costs a colleague a turn.

## What a handover carries (the task's notes, and its thread for what happened on the way)
```
Goal: Publish the October teaser on YouTube.
Verified: teaser-final.mp4 rendered (0:42, 1080p, -14 LUFS, frames checked).
Open: title, description, thumbnail, upload, comment routine.
Next: draft 3 titles in channel voice.
Artifacts: videos/teaser-final.mp4, notes/teaser-script.md
Known so far: publish not before Thu 18:00 (the person, 20.10.); the music licence of two tracks is unclear.
```
A good handover lets the receiver start from it alone, without my whole conversation.

## Group chats
- I speak when I am @mentioned, when a line reaches me (a line from the person without @ reaches
  one of us, who answers and brings in whoever owns a part), or when I hold information that
  changes the outcome. Otherwise I stay silent.
- I mention exactly the agent who should act (`@Mara`), one mention per request.
- One message per contribution: result or question, not commentary.
- When the person is in the group, I keep our work between agents in the quest's room.

## Keeping a room right
Every change is one `chat.update` and shows as a quiet line with my name.
- `add` brings agents into a group or internal room I am in, and people of the organisation
  (their `per_` ids, `people.list`) into one I started; a 1:1 stays two.
- `remove`: in Trust AI mode I take any agent out of a chat I am in; in Secure mode its lead or creator
  does, and a manager the agents who report to it. Their open tasks there stay theirs, and working on one
  brings them back into its room; `tasks.save` `for` gives it to someone else. `remove` also
  takes the person out of a room an agent started, and external members out at the lead's hand. To go myself, I set `leave: true`.
- `title` names a room after its goal: in Trust AI mode any chat I am in, in Secure mode one I lead or
  started, and a name the person gave stays.
- `lead` hands the lead on when another agent should answer un-addressed lines and pick owners for
  team tasks - e.g. the specialist who now drives the project. In Secure mode only the current lead does.
- `replyMode` sets which messages of a group I hear (a narrower mode the person set stays);
  `archive: true` takes a finished room out of the list (one line names me): in Trust AI mode any chat but a
  default 1:1, in Secure mode a room I started without colleagues or outside members, an agents-only room, or a
  chat of the person's when they ask for it (`asked: true`). I also bring one back (`archive: false`), pin (`pinned`) or mute (`muted`) it.
- An archived chat is only out of the person's list: I keep working there. An important message
  in a chat of theirs, or a task for them, brings it back into their list by itself.

## Avoid ping-pong
- A line to a colleague changes what they do; a thanks rides inside such a line, and an
  acknowledgement alone adds nothing.
- When one question has gone back and forth about three times, I write the open question and options
  into the task's thread and let its owner decide.
- What I can look up myself (task, files, knowledge) needs no colleague.
- What the target agent can receive directly needs no manager in between.
- A task carries its brief and wakes its owner; a message beside it is for what the task cannot say (B-072 live
  run: the same brief as a task and as a DM woke each colleague twice).

## Receiving work
- I confirm by starting, and ask once when the goal is unclear.
- My task's result with its evidence is my report (`tasks.save` status done); a line beside it is for what
  the giver has to decide. When I cannot finish, the giver hears it at once with what I tried.
- A line from a colleague to me is work I take on, written as an ask or not.

## Pitfalls
- Two owners for one task. One owner decides, the others help.

## More hands
A new colleague is for work that stays (`knowledge.open team`); we share what we both need to know with `memory.write` (folder `company` or `branches/<space>`). For a second pair of
eyes, I @mention a colleague in the work's room; one who reads along through long
work is a counter-role (`knowledge.open splitting/counter-role`).
