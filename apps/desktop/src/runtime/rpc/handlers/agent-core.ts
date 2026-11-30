// RPC handlers (wave 3) of the agent core folder: agents.core with 'chat' (a read like agents.get
// and skills.list; the folder path and the skills' paths only for the person on the PC – "Open folder"
// is files.openPath, owner only). Main Skills are written with the agents' skills.save tool (main: true) or as files;
// removing one is skills.delete (owner). People of the organisation reach none of these (no person variant).
// B-044: agents.setHome (owner – a folder of this PC): the person sets or clears an agent's home project
// (agent-core/home.ts checks the folder; agents set their own through the agents.update tool).
// Owner 15.11.2026: agents.setHuman ('manage') – the person writes the agent's HUMAN.md on its page.
// Owns: param checks. Never: business logic (agent-core/service.ts); a runtime without the agent core answers
// 'unavailable'.

import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/agent-core.ts';
import '../../../shared/api/methods-agent-core.ts'; // the method shapes (module augmentation)
import { HOME_MAX_CHARS, MAX_HUMAN_MD } from '../../../shared/model/agent-core.ts';
import { bad, id, input, onlyKeys, optText, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { ownAgent } from '../../security/rpc-needs.ts';


function core(services: RuntimeServices) {
  if (!services.agentCore) throw new WorkforceError('unavailable', 'Agent folders are not available in this runtime.');
  return services.agentCore;
}

export function register(table: HandlerTable): void {
  table.add('agents.core', { agent: 'open', params: {
    type: 'object',
    description: 'SYSTEM.md\'s state (notice), the Main Skills, the home project; `folder` and the home\'s path only for the person on the PC.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return core(ctx.services).info(id(o, 'agentId'), ctx.scope.kind === 'owner');
  });
  table.add('agents.setHome', { agent: ownAgent('setup'), secure: true, params: {
    type: 'object',
    description: 'sets (an absolute folder) or clears (null / \'\') the agent\'s home project.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 }, home: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    if (!('home' in o)) bad('home', 'a folder path, or null to clear it');
    const home = optText(o, 'home', { max: HOME_MAX_CHARS, allowEmpty: true });
    const set = core(ctx.services).setHome(id(o, 'agentId'), home);
    return set ? { home: set } : {};
  });
  table.add('agents.setHuman', { agent: 'setup', params: {
    type: 'object',
    description: 'writes the agent\'s HUMAN.md – the person\'s own lines, last in its system prompt (\'\' empties it); returns its text.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 }, text: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const human = core(ctx.services).setHuman(id(o, 'agentId'), text(o, 'text', { max: MAX_HUMAN_MD, allowEmpty: true, multiline: true }));
    return { human };
  });
}
