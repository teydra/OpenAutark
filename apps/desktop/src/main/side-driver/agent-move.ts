// An agent's cursor goes along a path in a side tab: drawn in the page with its lean (cursor-script.ts) and reported to the
// runtime's pointer hub (surface side:<tab>), for a step of an act and for a Moonwalk job alike.
// Owns: these two from one path. Never: moves the real mouse (hand.ts, shared/model/moon-pointer.ts).

import { cursorColor, tilted } from '../../shared/model/agent-cursor.ts';
import { thinSteps, type MotionStep } from '../../shared/model/pointer-motion.ts';
import { POINTER_PATH_MAX, surfaceKey, type PointerAction } from '../../shared/model/pointers.ts';
import type { SideDriverDeps } from './surface.ts';
import type { SideTab } from './tab.ts';

/** `ref`: the element the step means, named in the report. */
export function agentMoved(pointer: SideDriverDeps['pointer'], tab: SideTab, agent: { id: string; name: string }, path: MotionStep[], action: PointerAction, ref?: string): void {
  const last = path[path.length - 1];
  if (!last) return;
  const drawn = JSON.stringify(tilted(thinSteps(path, 80)).map((s) => ({ x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10, t: Math.round(s.t), r: s.r })));
  void tab.cdp.inWorld(`__wfSide.cursor(${JSON.stringify(agent.id)}, ${JSON.stringify(agent.name.slice(0, 40))}, ${JSON.stringify(cursorColor(agent.id))}, ${drawn}, ${action === 'click'})`).catch(() => {});
  const info = ref ? tab.refs.get(ref) : undefined;
  pointer?.({
    surface: surfaceKey('side', tab.id), actor: { kind: 'agent', id: agent.id, name: agent.name }, x: last.x, y: last.y, action,
    ...(ref ? { target: { ...(info?.role ? { role: info.role } : {}), ...(info?.name ? { name: info.name.slice(0, 80) } : {}), ref } } : {}),
    path: thinSteps(path, POINTER_PATH_MAX),
  });
}
