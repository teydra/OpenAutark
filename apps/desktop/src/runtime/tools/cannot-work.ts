// Why a tool that exists is not offered here. In a file of its own, because a wait's source asks for it too (waits/source.ts),
// and the phone and PC tools look through such a source: tools-meta.ts reaches those tools itself, so importing it there is a circle.
// Owns: this sentence. Never: decides whether the tool is offered (registry.ts).

import type { ToolDef } from './types.ts';

/** Why a registered tool is not offered here, with the reason the registry judged by (`tool`: the registered definition –
 *  what it needs here says why itself, its worksWhen). */
export function cannotWork(name: string, tool?: Pick<ToolDef, 'modes' | 'worksWhen'>): string {
  const why = tool?.worksWhen?.why;
  if (why) return why(name);
  if (tool?.modes?.length) return `${name} works in mode ${tool.modes.join(' or ')}.`;
  return `${name} cannot work here right now.`;
}
