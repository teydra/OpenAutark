// Secrets as a kind of the version-vector sync (identity-sync P6b; owner 04.11.2026: "auch sowas wie Passwörter …
// API-Keys"): one unit per single secret or whole group (a login, a card), keyed by its id – its metadata and its values,
// decrypted with this device's keychain when the unit is read and travelling only inside the encrypted, key-pinned mesh
// channel; the receiver stores them under the same id with its own keychain through the vault (save / saveGroup – its
// redactor learns them there). What counts as a change is the metadata and a hash of the stored ciphers – never a value
// (a cipher has a fresh nonce each save, so its hash says nothing about the value). A removal is a tombstone. Both
// devices held an entry under one id before they ever synced (both at 0, e.g. `sec_github` made from the same name) and
// the values differ: this device's own stays, under a new id, and travels like a new one. Only CEO users' PCs exchange
// secrets (access.ts). An error is logged by its code only – its text could quote a value.
// Owns: reading and writing a secret unit. Never: logs, journals or returns a value, or keeps one outside the vault.

import type { RuntimeServices } from '../../../contracts.ts';
import type { Db } from '../../../db/database.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { SecretGroupKind, SecretInfo } from '../../../../shared/model/security.ts';
import { fieldRows, groupRow } from '../../../secrets/groups.ts';
import { newEntryId } from '../../../secrets/entry-id.ts';
import { readUnit, type SecretUnit } from '../../../secrets/units.ts';
import { hashOf } from '../units.ts';
import type { Changed, Ctx, Kind, State } from './kind.ts';

/** A unit's id: a grouped field belongs to its group. */
const unitOf = (db: Db, id: string) => db.get<{ group_id: string | null }>('SELECT group_id FROM secrets WHERE id = ?', [id])?.group_id ?? id;
const existsHere = (db: Db, id: string) => Boolean(groupRow(db, id) || db.get('SELECT 1 FROM secrets WHERE id = ? AND group_id IS NULL', [id]));
const code = (error: unknown) => (error instanceof WorkforceError ? error.code : 'failed');
/** What a unit holds, to compare two (memory only, never stored or logged). */
const valuesOf = (unit: SecretUnit) => hashOf(unit.group ? (unit.fields ?? []).map((field) => [field.field, field.kind, field.value ?? '']).sort() : [unit.kind, unit.value ?? '']);

/** The stored ciphers of a unit as one hash: changes with every save of a value, says nothing about it. */
function sealed(db: Db, id: string): string {
  const rows = groupRow(db, id) ? fieldRows(db, id) : db.all<{ id: string; cipher: Uint8Array | null }>('SELECT id, cipher FROM secrets WHERE id = ? AND group_id IS NULL', [id]);
  return hashOf(rows.map((row) => [row.id, row.cipher ? Buffer.from(row.cipher).toString('base64') : '']));
}

function unitOfState(state: State): SecretUnit {
  if (typeof state.label !== 'string' || typeof state.kind !== 'string' || typeof state.group !== 'boolean') throw new Error('not a secret unit');
  return state as unknown as SecretUnit;
}

export function secretKind(s: RuntimeServices): Kind {
  const db = s.db;
  const read = async (id: string): Promise<SecretUnit | undefined> => readUnit(db, (cipher) => s.host.decrypt(cipher), id);
  const common = (unit: SecretUnit) => ({ label: unit.label, description: unit.description, tags: unit.tags, ...(unit.source ? { source: unit.source } : {}), ...(unit.route ? { route: unit.route } : {}) });

  /** The first sync and both devices hold this id with other values: this device's own stays under a new id. */
  const keepOwn = async (id: string, incoming: SecretUnit) => {
    const own = await read(id);
    if (!own || valuesOf(own) === valuesOf(incoming)) return;
    const vault = s.secrets;
    const copy = newEntryId(vault.list(), vault.groups(), own.label);
    if (own.group) {
      const fields = (own.fields ?? []).map((field) => ({ field: field.field, kind: field.kind, ...(field.value !== undefined ? { value: field.value } : {}) }));
      await vault.saveGroup({ id: copy, kind: own.kind as SecretGroupKind, ...common(own), fields });
    } else {
      await vault.save({ id: copy, kind: own.kind as SecretInfo['kind'], ...(own.value !== undefined ? { value: own.value } : {}), ...common(own) });
    }
    s.log.info('own secret kept beside the linked device\'s', { id, copy });
  };

  const write = async (id: string, state: State, ctx: Ctx) => {
    const unit = unitOfState(state);
    const vault = s.secrets;
    try {
      if (ctx.local?.at === 0 && ctx.at === 0 && existsHere(db, id)) await keepOwn(id, unit);
      // A value this PC already holds is not sealed anew: what is bound to these bytes stays (a credit approval, #504).
      const own = existsHere(db, id) ? await read(id).catch(() => undefined) : undefined;
      const same = (held: { kind: string; value?: string } | undefined, given: { kind: string; value?: string }) => held?.kind === given.kind && held.value === given.value;
      if (!unit.group) {
        await vault.save({ id, kind: unit.kind as SecretInfo['kind'], ...(unit.value !== undefined && !same(own, unit) ? { value: unit.value } : {}), ...common(unit) });
        return;
      }
      const local = fieldRows(db, id);
      const fields = (unit.fields ?? []).filter((field) => field.value || local.some((row) => row.id === field.id))
        .map((field) => (same(own?.fields?.find((held) => held.id === field.id), field) ? { ...field, value: undefined } : field));
      await vault.saveGroup({
        id, ...(groupRow(db, id) ? {} : { kind: unit.kind as SecretGroupKind }), ...common(unit), fields,
        remove: local.filter((row) => !fields.some((field) => field.id === row.id)).map((row) => row.id),
      });
    } catch (error) {
      throw new Error(`secret not stored (${code(error)})`); // its text could quote a value
    }
  };

  return {
    name: 'secrets',
    async: true,
    read: async (id) => {
      const unit = await read(id);
      return unit ? { ...(unit as unknown as State), sealed: sealed(db, id) } : undefined;
    },
    compared: ({ value: _value, fields, ...rest }) => ({ ...rest, fields: (Array.isArray(fields) ? fields as Array<Record<string, unknown>> : []).map(({ value: _v, ...field }) => field) }),
    has: (id) => existsHere(db, id),
    keys: () => [...db.all<{ id: string }>('SELECT id FROM secret_groups ORDER BY rowid'), ...db.all<{ id: string }>('SELECT id FROM secrets WHERE group_id IS NULL ORDER BY rowid')].map((row) => row.id),
    write: (id, state, ctx) => write(id, state, ctx),
    drop: (id) => {
      if (groupRow(db, id)) s.secrets.removeGroup(id);
      else if (db.get('SELECT 1 FROM secrets WHERE id = ?', [id])) s.secrets.remove(id);
    },
    emit: () => {}, // the vault announces its own change (observe)
    listen: (changed: Changed) => s.secrets.observe?.((id) => { const unit = unitOf(db, id); changed('secrets', unit, !existsHere(db, unit)); }) ?? (() => {}),
  };
}
