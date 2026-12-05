// A2A activation gate (Felix #441, 05.12.2026): no Autark from before A2A ever gets a foreign agent's request. Such a PC
// knows no intake mark and no fence – it would run the request, its parts and the intake agent as ordinary work with
// ordinary tools. What protects against it is not a guess from an assignment or an agent's row but the version every link
// names in its handshake: a PC that holds A2A or is about to raises its version floor to A2A_FLOOR for good
// (devices/mesh.ts raiseFloor), and from then on a linked PC below – an older Autark, one that names no version, one that
// comes back from being offline, one paired later, one an agent moved to, one installed back to an older build – links
// for its update only: no unit of the sync, no tool call and no takeover, in either direction. The floor is told first
// along every link at or above it, so a PC that syncs with this one raises its own before anything from here arrives, and
// so on through the company. When it is raised:
// - before the door serves anything: `enabled()` of the HTTP routes (http/server.ts) – the switch on counts only once the
//   floor stands;
// - before a request is made: core.ts make, ahead of ensureIntake – no row of A2A exists on a PC whose floor is not raised;
// - at every start, before the mesh links (main.ts), when this PC holds any trace of A2A (holdsA2a) – a PC that got such
//   rows from code without this gate, or lost its kv.
// What it does not cover is named in docs/A2A.md (an older build started on data that already holds A2A, a hostile linked
// PC, a network attacker who rewrites the unsigned `p` of a handshake, raw edits of the database).
// Owns: when the floor is raised for A2A and the trace that says so at a start. Never: links, refuses calls or decides a
// link's floor itself (devices/mesh.ts, devices/floor.ts).

import type { RuntimeServices } from '../contracts.ts';
import { A2A_FLOOR } from '../devices/floor.ts';
import { INTAKE_MARK } from './identity.ts';
import { KV_NS } from './marks.ts';

export { A2A_FLOOR };

type Devices = Partial<Pick<RuntimeServices, 'devices' | 'log'>>;

/**
 * Raises this PC's floor for A2A and answers whether it stands now: raised and held by the store, read back (Felix #444 – a write\n * that failed or did not stick answers false, and the next call writes again). True also when this runtime has no device service at
 * all (no linked PC can exist). A device service that cannot raise it, or a raise that fails, answers false – the caller
 * then serves and makes nothing (fail-closed).
 */
export function raiseA2aFloor(s: Devices, why: string): boolean {
  const devices = s.devices;
  if (!devices) return true;
  if (typeof devices.raiseFloor !== 'function') return false;
  try { return devices.raiseFloor(A2A_FLOOR, why) >= A2A_FLOOR; } catch (error) {
    try { s.log?.warn('A2A: the version floor could not be raised – the door stays closed', { error: String((error as Error)?.message ?? error) }); } catch { /* no log */ }
    return false;
  }
}

/**
 * Whether this PC holds any trace of A2A: the switch on, an agent with the intake mark, a foreign agent's request (in any
 * state, its parts below it) or anything in the A2A kv namespace (the intake agent's id, a pending lineage, a former holder).
 * A store that cannot be read counts as a trace (fail-closed: the floor is raised).
 */
export function holdsA2a(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'settings'>>): boolean {
  try {
    if (s.settings?.get().a2a?.inbound === true) return true;
  } catch { return true; }
  try {
    return Boolean(
      s.db.get('SELECT 1 FROM agents WHERE template = ? LIMIT 1', [INTAKE_MARK])
      ?? s.db.get(`SELECT 1 FROM tasks WHERE source LIKE 'a2a:%' LIMIT 1`, [])
      ?? s.db.get('SELECT 1 FROM kv WHERE ns = ? LIMIT 1', [KV_NS]),
    );
  } catch { return true; }
}

/** At a start, before the mesh links: a PC that holds A2A raises its floor (main.ts). Answers whether it did. */
export function raiseFloorAtStart(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'settings' | 'devices' | 'log'>>): boolean {
  return holdsA2a(s) ? raiseA2aFloor(s, 'this PC holds A2A') : false;
}
