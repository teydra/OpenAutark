// The one search and the one opener, in every mode: knowledge.find searches everything the agent may find again
// (knowledge/search.ts: notes, skills, documents, secrets' names, chats, earlier answers); without a query it lists the agent's
// skills. knowledge.open opens a hit, or a skill by its name, page by page; `home:<name>` is a skill of the home project.
// Owns: the tool wording and the result lines. Never: ranking (knowledge/search.ts) or what a hit reaches.

import type { RuntimeServices } from '../../contracts.ts';
import type { SearchHit } from '../../../shared/model/knowledge.ts';
import type { Agent } from '../../../shared/model/org.ts';
import type { ModeInfo, SkillInfo } from '../../../shared/model/knowledge.ts';
import { excerpt } from '../../../shared/text/chat-names.ts';
import { wallOf } from '../../../shared/text/when.ts';
import { profileZone } from '../../context/time.ts';
import { MAX_LIMIT } from '../../knowledge/search.ts';
import { loadHomeSkill } from '../../agent-core/home-read.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, text } from '../types.ts';
import { clip, defineTool, internal, readChat } from './util.ts';
import '../../contracts/agent-core.ts';

const hitLine = (hit: SearchHit, zone: string): string => `- [${hit.id}] ${hit.title}${hit.when ? ` (${wallOf(hit.when, zone).date})` : ''} – ${hit.line}`;

/** The agent's own main skills, then the mode's, one line each. */
function skillLines(services: RuntimeServices, agent: Agent, mode: ModeInfo): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  const add = (info: SkillInfo) => {
    if (seen.has(info.name) || !info.description.trim()) return;
    seen.add(info.name);
    lines.push(`- ${info.name} – ${excerpt(info.description, 240)}`);
  };
  for (const info of services.skills.list(agent.id)) if (info.main && info.ownerAgentId === agent.id) add(info);
  for (const info of services.skills.indexFor(agent, mode)) add(info);
  return lines;
}

const find = defineTool<{ query?: string; limit?: number }>({
  name: 'knowledge.find',
  description: 'One word search over my memory notes, skills, home-project files, secrets (names and handles), my chats and my earlier answers, split parts among them. Best first; knowledge.open opens a hit. Without query: my skills.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 1000 },
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(args.query ? `Find "${clip(args.query, 60)}"` : 'List my skills'),
  async run(args, ctx) {
    const query = args.query?.trim();
    if (!query) {
      const lines = skillLines(ctx.services, ctx.agent, ctx.services.modes.get(ctx.mode));
      return text(lines.length ? `My skills (knowledge.open <name> loads one):\n${lines.join('\n')}` : 'No skills for this mode.');
    }
    const found = await ctx.services.knowledge.search(query, args.limit ?? 8, { agentId: ctx.agent.id, conversationId: readChat(ctx) });
    const zone = profileZone(ctx.services);
    return text(found.length ? found.map((hit) => hitLine(hit, zone)).join('\n') : 'Nothing fits. Other words may.');
  },
});

function openHome(ctx: ToolContext, name: string, file: string | undefined) {
  const homes = ctx.services.agentCore?.homes;
  if (!homes) return failure('Home projects are not available in this runtime.');
  const read = loadHomeSkill(homes, ctx.agent.id, name, file);
  return 'error' in read ? failure(read.error) : text(read.text);
}

const open = defineTool<{ id: string; file?: string; page?: number }>({
  name: 'knowledge.open',
  description: "Opens what knowledge.find found by its id, or a skill by its name, page by page. Opening a skill loads it.",
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 1200, description: "An id from knowledge.find, or a skill's name." },
      file: { type: 'string', minLength: 1, maxLength: 512, description: "One file of a home:<name> skill's folder." },
      page: { type: 'integer', minimum: 1, maximum: 1000 },
    },
    required: ['id'], additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Open ${clip(args.id, 60)}${args.file ? ` (${clip(args.file, 40)})` : ''}`, args.id),
  async run(args, ctx) {
    const id = args.id.trim();
    if (id.startsWith('home:')) return openHome(ctx, id.slice(5), args.file);
    if (args.file) return failure('file only goes with a home:<name> id; open the skill by its id without file.');
    try {
      const opened = ctx.services.knowledge.open(ctx.agent.id, id, args.page);
      return text(opened.pages > 1 ? `${opened.text}\n\n(page ${opened.page} of ${opened.pages})` : opened.text);
    } catch (error) {
      return failure((error as Error).message);
    }
  },
});

export const findTools: ToolDef[] = [find, open];
