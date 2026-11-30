// RPC handlers: agents.export ("Export" – one file) and the installation's backup/restore (a copy of the data
// folder, put back at the next start). Duplicating an agent is the skill agent-duplicate, not a method.
// Owns: param checks. Agent export needs the 'manage' capability (like hiring); backup/restore take paths on this PC
// (absolute so they never resolve against the runtime's cwd) – the owner and, since 16.11.2026, the owner's own phone on
// a secure transport ('settings': Settings › About on the phone; its pane reads the same paths, files-path.ts).
// Never: portability logic (Portability via extras.portability).

import path from 'node:path';
import { bad, id, input, onlyKeys, optBool, optText, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';


function absolute(value: string, key: string): string {
  if (!path.isAbsolute(value)) bad(key, 'an absolute path');
  return value;
}

export function register(table: HandlerTable): void {
  table.add('agents.export', { agent: 'open', params: {
    type: 'object',
    description: 'an agent (+ optionally its knowledge) as a portable file in the blob store. Owner scope.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, includeKnowledge: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.extras.portability.exportAgent(id(o), { includeKnowledge: optBool(o, 'includeKnowledge') ?? true });
  });

  table.add('system.backup', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'consistent copy of the database + blobs into `dir` (default chosen by the runtime). Owner scope.',
    properties: { dir: { type: ['string', 'null'], maxLength: 4096 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const dir = optText(o, 'dir', { max: 4096 });
    return ctx.extras.portability.backup(dir === undefined ? undefined : absolute(dir, 'dir'));
  });
  table.add('system.restore', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'stages a backup; it replaces the data on the next start (applyPendingRestore). Owner scope.',
    properties: { path: { type: ['string', 'null'], maxLength: 4096 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return ctx.extras.portability.restore(absolute(text(o, 'path', { max: 4096 }), 'path'));
  });
}
