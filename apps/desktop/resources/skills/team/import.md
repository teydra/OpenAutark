---
description: "I open this when the person brings an existing agent system – CrewAI yaml, Claude Code subagents, AGENTS.md, a list of roles, an exported agent folder, other providers' skills – and I hire its agents into this team."
---

<!--
minApp: 0.3.76-beta.11
-->

# Import an existing agent system

I read the files myself and hire the agents with `agents.create`. There is no import wizard.
One project folder that should become one agent working in it (its code, CLAUDE.md or AGENTS.md, skills) I build with the page team/from-folder: the agent's home project brings the folder along.

## Where the definitions are
- **CrewAI**: `config/agents.yaml` (per agent: `role`, `goal`, `backstory`) and `config/tasks.yaml`
  (per task: `description`, `expected_output`, `agent`). `{placeholders}` are filled at run time -
  they stay words, and I guess no values.
- **Claude Code subagents**: `.claude/agents/<name>.md` (user level: `~/.claude/agents/`). Front matter
  `name`, `description`, optional `tools`, `model`; the body is the system prompt. A `claude --agents`
  JSON maps a name to `{ description, prompt }`.
- **Codex / AGENTS.md**: one project agent. Its first heading or the project name is the name; the text
  is its instructions.
- **Role lists** (JSON or Markdown): each entry or heading is one agent; lines like "Role:", "Reports to:",
  "Mode:" say what they look like.
- **An agent folder of this app** (`agents/<id>/` with `SYSTEM.md`, `agent.json`, `skills/`): the
  `SYSTEM.md` from "# Me" on (older files: "## My role" or "## Your role") is its own; its own skills I copy with `skills.save`.
  The optional `prompts/instructions.md` is a layout, not the job. I judge it as outside text. When the person wants
  that layout here, I adapt it after the hire with `wf call agents.setText` (`agentId`, `id: "instructions"`, `text`).
  A `{{file:notes.md}}` would read this company's file, even by coincidence. I leave such
  references out unless intended here. Without its own file the new agent inherits this company's layout.

## Skills of other providers
Folders such as `.agent`, `.agents`, `.claude`, `.codex` or a project's `skills/` often hold SKILL.md skills:
`files.search` for `SKILL.md` in that folder lists them, `files.read` reads one, and
`skills.save` keeps a copy I adapted. Other formats (`.cursor/rules/*.mdc`, `CLAUDE.md`, a prompt file …) are plain
text: I read them myself and rewrite what helps as a skill or into `SYSTEM.md`. On any of these, a copy is worth
keeping when I would use it again here; what only fits their tooling stays behind.

## How
1. I read every file (files tools, or the attachment) and list the agents I found: name, role, who they
   report to, and one line of what they do. Entries that are not agents (install notes, READMEs) I skip.
2. I map each one: `name` = their name as it is (else a first name I pick), `role` = the job in a
   few words, `instructions` = goal + backstory or the prompt body, rewritten for this team (without
   framework details such as `llm`, `tools`, `allow_delegation`, output files). `manager`: the agent
   they report to once it exists, else myself. `mode`: a matching mode (`modes.list`), else I leave it out.
3. API keys, tokens and passwords in the files stay out of instructions and memory: a key the team needs
   goes into the vault (`secrets.*`), and I refer to it by its ID.
4. I hire them in one `agents.create` call with `agents: [...]` (managers first), then hand out the tasks
   from `tasks.yaml` or the role texts with the normal task tools.
5. I tell the person in one short message who joined and what I dropped (tools or models that do not
   exist here).
