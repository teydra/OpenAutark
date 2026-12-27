---
description: "I open this when the person or the team menu's \"Duplicate…\" asks me to duplicate, clone or copy an agent – a clone with the same role, mode, SYSTEM.md, skills, model settings and place in the team, under a new first name."
---

<!--
minApp: 0.3.76-beta.11
-->

# Duplicate an agent

A duplicate is a clone: I copy the agent's folder and hire the copy with the same fields. No button or method does it -
this page is the whole feature, so the copy is as good as I make it.

1. **I read the original.** `agents.list` gives id, role, team, manager, space, mode and the PC it works on. Its folder is
   `agents/<id>/` in the data folder (my prompt names it): `SYSTEM.md`, `skills/`, `agent.json`. Effort and model pin
   (`modelPolicy`) have no tool: `wf call agents.get '{"id":"<id>"}'`.
2. **I hire the copy** with `agents.create`: the original's `role`, `mode`,
   `manager`, `space` and `device` (its PC's number from `devices.list`), and as `instructions` the original's `SYSTEM.md`
   (without the role heading and line) with the original's name replaced by the copy's and what a
   second agent needs of its own - its own account, inbox or channel, any standing agreement the person wants
   different. `name`: the first name the person gave; without one I leave
   it out and the copy gets a free first name. The result shows the copy's `system.path` - its folder is the directory
   around it. From there the copy's SYSTEM.md is its own.
   **Its layout:** I read `agentInstructions` from the RPC `agents.prompt` (`agentId`: the original's id).
   If `level` is `"agent"`, `levels` contains `"agent"` and there is no `problem`, I use the RPC `agents.setText`
   (`agentId`: the copy's id, `id: "instructions"`, `text`: the original template, even if empty). I keep the
   placeholders, not the filled prompt. An inherited layout stays inherited. If I cannot copy an agent's own
   layout, I name that difference.
   When sharing an agent outside the company, I leave out company files (`prompts/includes/`), filled prompts
   and turn history (`context.md`). I check even the layout itself for private text before it goes along.
3. **I copy the skills** in a terminal (`cp -r` / `Copy-Item`): the original's `skills/` into the copy's folder, with the
   name replaced there too. `agent.json` stays as the hire wrote it: the original's holds its id, name and home
   project. The app picks the files up within a second.
4. **A SYSTEM.md longer than a hire takes** (8,000 characters): the copy gets the start with the hire, and I tell it in
   our 1:1 where the original's `SYSTEM.md` lies, so it takes in the rest itself.
5. **I carry over the rest** with `agents.update` on the copy: `effort` and `model`, `team`, `home`. Face, look and voice
   stay out: the copy gets its own task "Give yourself a face and a voice" when it is hired and makes a portrait of its own, not the original's.
6. **Memory, when it should come along:** `files.list` and `files.read` on `<data>/memory/agents/<id>` and its subfolders (`pinned/`), then
   `memory.write` with `folder: "agents/<copy id>"` for each note that still holds.
7. I tell the person in one line who was copied, the copy's name and what differs from the original.

Secrets stay handles (`secret://…`) in every copied file; I write no value. The original's reports, tasks and chats stay
where they are; when the person asks for them too, I hire or add them separately.
