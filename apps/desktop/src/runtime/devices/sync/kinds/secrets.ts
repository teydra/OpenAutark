// Secrets as a kind of the version-vector sync (identity-sync P6b; owner 04.11.2026: "auch sowas wie Passwörter …
// API-Keys"): one unit per single secret or whole group (a login, a card), keyed by its id – its metadata and its values,
// decrypted with this device's keychain when the unit is read and travelling only inside the encrypted, key-pinned mesh
// channel; the receiver stores them under the same id with its own keychain through the vault (save / saveGroup – its
// redactor learns them there). What counts as a change is the metadata and a hash of the stored ciphers – never a value
// (a cipher has a fresh nonce each save, so its hash says nothing about the value). A removal is a tombstone. Both
// devices held an entry under one id before they ever synced (both at 0, e.g. `sec_github` made from the same name) and
// the values differ: this device's own stays, under a new id, and travels like a new one. Only CEO users' PCs exchange
// secrets (access.ts). A value that arrives here is no key swapped on this PC (`synced`): the accounts on it keep their credits mark
// and the person's yes, and lose them only by their own row, from the PC where the value was changed (accounts/new-key.ts, 3.1.44).
// Only where it takes the place of another value of this PC's own (first sync, below) it is one. An error is logged by its code only – its text could quote a value. An entry this PC's keychain cannot
// decrypt although it works is Unreadable: not asked for again until it reads (stuck.ts); a keychain that fails altogether
// is a fault that passes. A key the app holds for one agent (secrets/app-key.ts, owner 24.12.2026) travels the same way, so
// the agent has one voice on all of them; two made before the first sync become the arriving one, without a copy.
// Owns: reading and writing a secret unit. Never: logs, journals or returns a value, or keeps one outside the vault.

import type { RuntimeServices } from '../../../contracts.ts';
import type { Db } from '../../../db/database.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { SecretGroupKind, SecretInfo } from '../../../../shared/model/security.ts';
import { APP_KEY } from '../../../secrets/app-key.ts';
import { fieldRows, groupRow } from '../../../secrets/groups.ts';
import { newEntryId } from '../../../secrets/entry-id.ts';
import { readUnit, type SecretUnit } from '../../../secrets/units.ts';
import { hashOf } from '../feed.ts';
import { Refused, Unreadable, type Changed, type Ctx, type Kind, type State } from './kind.ts';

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
  const keychainWorks = async () => {
    try { return await s.host.decrypt(await s.host.encrypt('keychain probe')) === 'keychain probe'; } catch { return false; }
  };
  const read = async (id: string): Promise<SecretUnit | undefined> => {
    let sealedHere = false;
    const once = () => readUnit(db, async (cipher) => { try { return await s.host.decrypt(cipher); } catch (error) { sealedHere = true; throw error; } }, id);
    try { return await once(); } catch (error) {
      if (!sealedHere || !await keychainWorks()) throw new Error(`secret not read (${code(error)})`); // its text could quote a value
    }
    sealedHere = false;
    try { return await once(); } catch (error) { // once more: the keychain may have opened between the two
      throw sealedHere ? new Unreadable('secret not readable on this PC') : new Error(`secret not read (${code(error)})`);
    }
  };
  const common = (unit: SecretUnit) => ({ label: unit.label, description: unit.description, tags: unit.tags, source: unit.source ?? '', // none there: taken off here too
    ...(unit.route ? { route: unit.route } : {}) });

  /** The first sync and both devices hold this id with other values: this device's own stays under a new id – one it cannot read now too, as it is stored. */
  const keepOwn = async (id: string, incoming: SecretUnit): Promise<boolean> => {
    let own: SecretUnit | undefined;
    try { own = await read(id); } catch (error) {
      if (!(error instanceof Unreadable) || !s.secrets.setAside) throw error;
      s.log.info('own unreadable secret kept beside the linked device\'s', { id, copy: s.secrets.setAside(id) });
      return true;
    }
    if (!own || own.kind === APP_KEY || valuesOf(own) === valuesOf(incoming)) return false;
    const vault = s.secrets;
    const copy = newEntryId(vault.list(), vault.groups(), own.label);
    if (own.group) {
      const fields = (own.fields ?? []).map((field) => ({ field: field.field, kind: field.kind, ...(field.value !== undefined ? { value: field.value } : {}) }));
      await vault.saveGroup({ id: copy, kind: own.kind as SecretGroupKind, ...common(own), fields });
    } else {
      await vault.save({ id: copy, kind: own.kind as SecretInfo['kind'], ...(own.value !== undefined ? { value: own.value } : {}), ...common(own) });
    }
    s.log.info('own secret kept beside the linked device\'s', { id, copy });
    return true;
  };

  const write = async (id: string, state: State, ctx: Ctx) => {
    const unit = unitOfState(state);
    const vault = s.secrets;
    try {
      // No version here although it exists: it could not be read when the sync looked, so nothing says the arriving one is newer.
      const moved = (!ctx.local || (ctx.local.at === 0 && ctx.at === 0)) && existsHere(db, id) && await keepOwn(id, unit);
      const synced = { synced: !moved };
      if (!unit.group) {
        await vault.save({ id, kind: unit.kind as SecretInfo['kind'], ...(unit.value !== undefined ? { value: unit.value } : {}), ...common(unit) }, unit.kind === APP_KEY ? { ...synced, app: true } : synced);
        return;
      }
      const local = fieldRows(db, id);
      const fields = (unit.fields ?? []).filter((field) => field.value || local.some((row) => row.id === field.id));
      await vault.saveGroup({
        id, ...(groupRow(db, id) ? {} : { kind: unit.kind as SecretGroupKind }), ...common(unit), fields,
        remove: local.filter((row) => !fields.some((field) => field.id === row.id)).map((row) => row.id),
      }, synced);
    } catch (error) {
      const why = `secret not stored (${code(error)})`; // its text could quote a value
      throw error instanceof WorkforceError && error.code === 'bad_request' ? new Refused(why) : new Error(why); // the vault refused the entry itself: the same entry is refused again; a keychain or database fault is not
    }
  };

  return {
    name: 'secrets',
    async: true,
    backsOff: true,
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
