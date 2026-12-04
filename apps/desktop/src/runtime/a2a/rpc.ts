// A2A's RPC methods for the person: make a key for a foreign agent (its token is shown once), list the keys, take one back, and
// read or switch the door (settings a2a.inbound has its own route: settings.update). Minting a key is the person's own step in
// every mode ('person'), over a secure transport only – the token travels in the answer.
// Owns: those three methods and their parameter checks. Never: shows a token again, stores one, or lets an agent mint a key for itself.

import { WorkforceError } from '../../shared/errors.ts';
import { id, input, onlyKeys, text } from '../rpc/params.ts';
import type { HandlerTable } from '../rpc/table.ts';
import { createKey, listKeys, revokeKey } from './keys.ts';

export function registerA2a(table: HandlerTable): void {
  table.add('a2a.keys.create', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'A2A (Agent2Agent): a foreign agent may send this PC tasks with the new key – only for the skills named here (ids of a2a.json). The token is shown once; only its hash is stored. The door itself is settings a2a.inbound (off by default).',
    properties: { label: { type: 'string' }, skills: { type: 'array', items: { type: 'string' } } },
  } }, (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['label', 'skills']);
    const skills = Array.isArray(o.skills) ? o.skills.filter((skill): skill is string => typeof skill === 'string') : [];
    try { return createKey(ctx.services, { label: text(o, 'label', { max: 60 }), skills }); } catch (error) {
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('bad_request', error instanceof Error ? error.message : 'The key could not be made.');
    }
  });
  table.add('a2a.keys.list', { agent: 'person', params: { type: 'object', description: 'The A2A keys with their label, skills and last use – never a token.', properties: {} } }, (_params, ctx) => listKeys(ctx.services));
  table.add('a2a.keys.revoke', { agent: 'person', params: {
    type: 'object', description: 'Takes an A2A key back for good; its tasks stay, nothing new gets in with it.', properties: { keyId: { type: 'string' } },
  } }, (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['keyId']);
    return { revoked: revokeKey(ctx.services, id(o, 'keyId')) };
  });
}
