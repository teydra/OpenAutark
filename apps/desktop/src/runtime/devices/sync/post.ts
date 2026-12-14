// Sends a queue step to a peer, with the compatibility view of the units and its closing claim.
// Owns: sending queued units and claims. Never: chooses the next queue step or applies a unit.
import { mayHave, reached, same, shapeOut, type Self } from './access.ts';
import { UNITS_METHOD, type SyncEngine } from './engine.ts';
import type { Link } from './link.ts';
import type { Wire } from './kinds/kind.ts';
import type { Vector } from './vector.ts';

/**
 * Sends units (in calls of at most MAX_CALL characters – isolate.ts cuts them) and the claim with the last, cut below a
 * unit held out there; each answer is a receipt. A call that fails ends the link (the next link-up sends again from the
 * vectors) and its units go in smaller calls of their own then, down to the one unit that breaks it (isolate.ts).
 */
export async function post(engine: SyncEngine, link: Link, self: Self, wires: Wire[], claim?: Vector): Promise<void> {
  const peer = link.peer.id;
  const allowLocal = link.draftLines === true && same(self, link.peer);
  const out = wires.flatMap((wire) => {
    const held = (wire.k === 'tasks' && wire.s?.status === 'draft') || engine.drafts.has(wire.k, wire.id);
    if ((held && (!allowLocal || !engine.drafts.local(wire.k, wire.id))) || engine.isolate.held(peer, wire) || !mayHave(engine.s, wire, self, link.peer)) return [];
    const { d: _private, ...publicWire } = wire;
    return [shapeOut(engine.s, held ? { ...publicWire, d: 1 } : publicWire, self, link.peer)];
  });
  const calls = engine.isolate.calls(peer, out);
  const seen = claim && engine.isolate.cut(peer, engine.drafts.cut(claim, allowLocal));
  if (!calls.length && seen) calls.push([]);
  for (let index = 0; index < calls.length; index++) {
    if (!link.alive) throw new Error('link gone'); // a replacement page or connection has not made this handshake
    const last = index === calls.length - 1;
    let answer: unknown;
    try { answer = await engine.s.devices.call(peer, UNITS_METHOD, { units: calls[index], ...(last && seen ? { seen } : {}) }); } catch (error) { engine.isolate.broke(peer, calls[index]); throw error; }
    engine.isolate.took(peer, calls[index]);
    engine.gossip.heard(link, answer as { seen?: unknown; failed?: unknown; refused?: unknown });
  }
  if (claim) link.claimed = JSON.stringify(claim);
  if (!link.steady) for (const wire of out) link.pushed.set(`${wire.k}/${wire.id}`, wire.v);
  if (out.length) reached(engine.s, out, self, link.peer);
}

