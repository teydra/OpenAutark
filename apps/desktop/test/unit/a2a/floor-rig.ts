// The rig of the A2A floor tests (a2a-floor.test.ts, a2a-floor-confirm.test.ts): fresh PCs of the real DeviceMesh over real
// encrypted channels (devices/mesh-nodes.ts), their pairing, and the raise as a2a/floor.ts does it. All names are invented.
// Owns: these helpers only. Never: asserts a result of its own (the update-only check below is a shared assertion).

import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { idOf, makeNode, nodes, settle, type Node } from '../devices/mesh-nodes.ts';

export const A2A = 4; // devices/floor.ts A2A_FLOOR, spelled out so the tests load on a head without the gate
export type Gate = { raiseFloor?(floor: number, why: string): number; floor?(): number };
export const gate = (node: Node) => node.mesh as unknown as Gate;
/** Raises `node`'s floor as a2a/floor.ts does – the mesh must be able to (red on a head without the gate, by assertion). */
export function raise(node: Node, floor = A2A): number {
  const mesh = gate(node);
  assert.equal(typeof mesh.raiseFloor, 'function', 'the mesh can raise its version floor (A2A activation gate)');
  return mesh.raiseFloor!(floor, 'test');
}
export const floorOf = (node: Node) => gate(node).floor?.() ?? 2;
export const statusAt = (node: Node, other: Node) => node.mesh.list().find((device) => device.id === idOf(other))?.status;
export const isOutdated = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /older than this PC links with/.test(error.message);
export const isTooOld = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /links only with an Autark of its release or newer/.test(error.message);
/** What a PC that plays the release before hears: the other PC's refusal – or, when it runs this code with a floor of its own (installed back), its own: it has no confirmation of the other PC then. */
const isRefusedThere = (error: unknown) => isTooOld(error) || (error instanceof WorkforceError && error.code === 'unavailable' && /has not confirmed this PC's raised version floor/.test(error.message));
let net = 0;
export const resetNet = () => { net = 0; };

/** Fresh PCs (none linked yet); `protocol` 3 plays the release before A2A, `old` one that names no version at all. */
export async function pcs(...specs: Array<{ name: string; protocol?: number; old?: boolean }>): Promise<Node[]> {
  if (net === 0) nodes.clear();
  const out: Node[] = [];
  for (const spec of specs) {
    const node = await makeNode(spec.name, `http://10.9.${++net}.1:47811`);
    if (spec.protocol !== undefined) node.protocol = spec.protocol;
    if (spec.old) node.old = true;
    node.mesh.updateSelf({ caps: { version: spec.old ? '0.3.21' : spec.protocol === 3 ? '0.3.29' : '0.3.30' } });
    node.mesh.register('echo', async (params) => params, ['ceo']);
    node.mesh.register('system.update', async () => ({ ok: true, status: 'downloading' }), ['ceo'], { floor: true });
    out.push(node);
  }
  return out;
}
/** `x` accepted `y`'s connect request; `y` dials (devices/mesh-nodes.ts linkedPair). */
export async function pair(x: Node, y: Node): Promise<void> {
  x.mesh.add(y.mesh.selfInfo(), { side: 'inviter' });
  y.mesh.add(x.mesh.selfInfo(), { side: 'joiner' });
  await settle();
  for (const node of [x, y]) node.clock.advance(60_000); // an older pairing (its first minute: mesh-race.test.ts)
}
/** Both directions refused on an update-only link; the update still goes. */
export async function updateOnly(raised: Node, older: Node, label: string): Promise<void> {
  assert.equal(raised.mesh.online(idOf(older)), false, `${label}: not online here – no sync, no tools, no takeover`);
  assert.equal(statusAt(raised, older), 'offline', `${label}: shown offline`);
  await assert.rejects(raised.mesh.call(idOf(older), 'echo', { unit: 'request' }), isOutdated, `${label}: nothing goes to it`);
  await assert.rejects(older.mesh.call(idOf(raised), 'echo', { unit: 'pull' }), isRefusedThere, `${label}: nothing it asks for is answered`);
  assert.deepEqual(await raised.mesh.call(idOf(older), 'system.update', {}), { ok: true, status: 'downloading' }, `${label}: its update still goes`);
}
