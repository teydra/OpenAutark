// A member's copy of a company agent may have no setup (employee.ts). A local edit changes the feed version,
// but the table triggers leave h alone: remember there the version still owed, across edits and restarts. A full
// row clears it by the usual write. Until then this copy cannot stand for a CEO's, even on another newly promoted PC.
// Owns: this mark and completing the row. Never: decides who may have an agent or changes its origin.

import { OWNER_ALIAS } from '../../../shared/model/people.ts';
import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Entry, Version } from './feed.ts';
import type { State, Wire } from './kinds/kind.ts';

export const SHORT = 'agent:';
const columns = ['model_policy', 'permissions', 'budget'];
export const complete = (row: State): boolean => columns.every((key) => typeof row[key] === 'string');

/** To the member's other PC: don't turn the defaults in this table back into a choice. */
export function withoutSetup(row: State): State {
  const copy = { ...row };
  for (const key of columns) delete copy[key];
  return copy;
}

interface Missing extends Version { model: unknown; manager: unknown; editedFrom?: string }

export function missingAt({ l, at, by }: Version, here: State, editedFrom?: string): string {
  return SHORT + JSON.stringify({ l, at, by, model: here.model_policy, manager: here.person_manager_id, editedFrom } satisfies Missing);
}

/** Once on upgrade: earlier apps kept the origin but not the mark. The empty defaults of a remote company
 * agent can be the member's copy. A previous CEO can have older settings instead, with the member's
 * spelling of the founder. An incoming move here included the setup, but a local move here says nothing
 * about it. A local edit replaced the company's version; the old app kept no record of that clock. */
export function markEarlier(db: Db, now: () => number): void {
  const kv = new KvRepo(db);
  if (kv.has('sync.feed', 'agentSetup')) return;
  db.tx(() => {
    const rows = db.all<Entry & State & { device_id: string | null }>(
      `SELECT f.*, a.model_policy, a.person_manager_id, a.device_id, f.by = me.id AS edited
       FROM feed f JOIN agents a ON a.id = f.id LEFT JOIN devices me ON me.self = 1
       JOIN kv k ON k.ns = 'sync.origin' AND k.key = 'agents/' || f.id
       WHERE f.kind = 'agents' AND f.gone = 0 AND f.h NOT GLOB ? AND (a.device_id IS NOT NULL OR f.by = me.id)
       AND (a.created_by = ? OR a.person_manager_id = ? OR (a.model_policy = '{}' AND a.permissions = '{}' AND a.budget = '{}'))`,
      [SHORT + '*', OWNER_ALIAS, OWNER_ALIAS]);
    for (const row of rows) {
      // Older apps also recorded the sender of a skipped row. Prefer the agent's home when a
      // local rename left it in place. After a move here the old origin is all that remains.
      const source = row.edited ? row.device_id ?? kv.get<string>('sync.origin', 'agents/' + row.id) : undefined;
      db.run("UPDATE feed SET h = ? WHERE kind = 'agents' AND id = ?", [missingAt(row, row, source), row.id]);
    }
    kv.set('sync.feed', 'agentSetup', true, now());
  });
}

/** The company's copy must reach at least the version heard as a member. If this PC edited it since,
 * keep the winning profile and lease as in tables.ts, with the missing settings and company ids filled in.
 * The joined row goes out as a new edit: other PCs may already be past the one that waited here. */
export function filledAgent(
  db: Db, line: Entry, wire: Wire, here: State, from: string,
  canFill: (id: string) => boolean, later: (base: Entry) => boolean, edit: () => Version,
): Wire | undefined {
  const row = wire.s!;
  if (wire.o || !complete(row)) return undefined;
  const missing = JSON.parse(line.h.slice(SHORT.length)) as Missing;
  const matches = (v: Version) => v.l === missing.l && v.at === missing.at && v.by === missing.by;
  const origin = () => new KvRepo(db).get<string>('sync.origin', 'agents/' + line.id);
  if (!matches(wire) && !later({ ...line, ...missing })) {
    // Only an earlier local edit lost the exact clock. Prefer its home even when offline, but
    // a member's PC cannot supply the settings: wait for the recorded company PC instead.
    const source = missing.editedFrom;
    if (!source) return undefined;
    if (source !== from && (canFill(source) || origin() !== from)) return undefined;
  } else if (wire.by !== from && !wire.agentSetup && origin() !== from) {
    // At promotion even the same member's other PC sends its defaults as a CEO, without o.
    // Wait for the writer, the original company PC or a relay that withholds such copies.
    return undefined;
  }
  const lease = (!!missing.editedFrom || !matches(line)) && !later(line);
  const profile = Number(here.updated_at) > Number(row.updated_at) || (lease && Number(here.updated_at) === Number(row.updated_at));
  if (!lease && !profile) return wire;
  const state = { ...(profile ? here : row), device_id: lease ? here.device_id : row.device_id, homes: lease ? here.homes : row.homes };
  if (profile) {
    Object.assign(state, {
      created_by: row.created_by, permissions: row.permissions, budget: row.budget,
      model_policy: here.model_policy === missing.model ? row.model_policy : here.model_policy,
      person_manager_id: here.person_manager_id === missing.manager ? row.person_manager_id : here.person_manager_id,
    });
  }
  return { ...wire, ...edit(), s: state };
}
