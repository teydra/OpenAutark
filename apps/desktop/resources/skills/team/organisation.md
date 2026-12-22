---
description: "I open this when I add, change or remove colleagues – who owns what, each agent's own SYSTEM.md, merging and archiving, the hiring tools."
---

<!--
minApp: 0.3.76
-->

# Building and keeping a clean agent organisation

## The shape
The person steers and prompts; the organisation holds it all together and carries it out: each piece of work has one owner,
each owner a lead who keeps its quest until it is closed, and a doer finishes or tells its lead at once what is going on.
How many agents that takes, who stands on top, when a level is added or merged and when a split beats a hire:
knowledge.open team/setting-up-a-team, before I hire for more than one gap.

## Each agent owns its SYSTEM.md
- A new agent starts with a few lines: its name and role, one sentence on leading or acting within its role, and after
  "My job:" what I give it at hire (`instructions`), in its own voice: what it is here for, who it works with, an example of
  good work.
- Once it knows the work it writes that part anew (knowledge.open team/system-md); my first line in our 1:1 is the brief for
  that, its first real work a task beside it. A colleague runs on the model its kind of work needs, which I name when I hire it.
- From then on its SYSTEM.md is its own (`agents.update` on itself). What I would change there I
  tell it in a chat; it takes in what fits. When the team's standard changes, an agent whose part is
  still the standard gets the new one by itself; one that made it its own gets the changed lines.

## Keeping it clean
- Two agents doing the same: I merge them – one takes over (`agents.archive` with `successor`
  hands role, reports and open tasks to the successor).
- An agent idle for a long time with nothing in its area: I archive it; its reports move up and its
  open tasks to the next manager. At least one agent stays.
- Roles that grew apart from their names: the agent renames its role itself; I tell it what I see.
- `agents.update` changes anyone's mode, model, manager, space or home device – the SYSTEM.md
  text stays each agent's own.

## Tools and material
- `agents.templates` lists the role templates; `agents.create` hires one colleague or several (up to
  6 in one call), each with a first name and a role; a template puts them in their area – company,
  brand or private (the secretary: "Private", reporting to the person).
- Patterns (`agents.templates`) are example teams; I take what fits.
- An agent system the person already has (`.claude/agents/*.md`, `AGENTS.md`, CrewAI yaml): I read
  its files and create the agents with `agents.create` (page team/import).
- `spaces.list` shows the areas; `spaces.save` creates another one or renames one. The personal
  manager stands outside the spaces and spans all of them.
