// RPC handler of the agent core folder. B-044: agents.setHome (owner – a folder of this PC): sets or clears an
// agent's home project (agent-core/home.ts checks the folder; agents set their own through the agents.update tool).
// Main Skills are written with the agents' skills.save tool (main: true) or as files; removing one is skills.delete.
// Owns: param checks. Never: business logic (agent-core/service.ts); a runtime without the agent core answers
// 'unavailable'.

import { WorkforceError } from '../../../shared/errors.ts';
import '../../contracts/agent-core.ts';
import '../../../shared/api/methods-agent-core.ts'; // the method shape (module augmentation)
import { HOME_MAX_CHARS } from '../../../shared/model/agent-core.ts';
import { bad, id, input, optText } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { ownAgent } from '../../security/rpc-needs.ts';

export function register(table: HandlerTable): void {
  table.add('agents.setHome', { agent: ownAgent('setup'), secure: true, params: {
    type: 'object',
    description: 'sets (an absolute folder) or clears (null / \'\') the agent\'s home project.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 }, home: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    if (!('home' in o)) bad('home', 'a folder path, or null to clear it');
    const home = optText(o, 'home', { max: HOME_MAX_CHARS, allowEmpty: true });
    if (!ctx.services.agentCore) throw new WorkforceError('unavailable', 'Agent folders are not available in this runtime.');
    const set = ctx.services.agentCore.setHome(id(o, 'agentId'), home);
    return set ? { home: set } : {};
  });
}
