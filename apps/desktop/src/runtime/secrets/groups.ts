// Grouped secrets (X05) for the vault (service.ts): a login or card is a `secret_groups` row and
// each field a `secrets` row with its own handle. Round Schlank 27.11.2026 (owner: one source of truth per thing): what
// describes an entry – name, description, route, tags, source – lives only in its route file (files.ts, file-format.ts
// SecretMeta); the rows hold the value side: kind, cipher, hint, a group's fields, created_at/created_by, uses. Here: the
// rows and their SecretInfo/SecretGroup shape with the entry's description, the facts the route files show (kind,
// fields), the checks of secrets.saveGroup before anything is written (names, kinds, <= 20 fields, <= 1 2FA key, values
// <= 4096 characters, a description <= 4000 characters like a single secret's – B-080, a 2FA key that parses, a route
// name, <= 12 tags), the write in one transaction, the hints, what the leak redactor learns per kind, and the one-time
// move of the descriptions the table held before (tableMeta, clearTableMeta). Owner 29.10.2026 (secrets as a catalog
// like skills, with its Nachtrag): the store is a catalog like a skill with ZERO restrictions – no site binding for
// anything, card data included; the site a value came from is its `source` (provenance only), the route its catalog
// area, the tags information only. `created_by` names the agent that created a group or single secret (information
// only); every agent uses and changes every entry. The `agents`, `domains`, `label`, `description`, `source`, `route`,
// `tags` and `path` columns are no longer read. `uses` (migration 103) is read here and counted only by the vault's use():
// a write of a group – the person's, an agent's, the device sync's – leaves it.
// Owns: that SQL and those rules. Never: encrypts, decrypts, logs or returns a value (the vault
// does the crypto; hints show at most the last 4 card digits – and a text field, which is no secret, itself: owner
// 04.11.2026, he wants to see which email belongs to an entry).

import type { Db } from '../db/database.ts';
import { json, toJson } from '../db/database.ts';
import {
  autoSecretRoute, MAX_GROUP_FIELDS, MAX_SECRET_TAG, MAX_SECRET_TAGS, SECRET_FIELD_NAME, SECRET_ROUTE,
  type SecretGroup, type SecretGroupInput, type SecretGroupKind, type SecretInfo,
} from '../../shared/model/security.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { newId } from '../../shared/ids.ts';
import { parseTotp, readTotp, seedPattern, serializeTotp, type TotpParams } from './totp.ts';
import type { SecretFacts, SecretMeta } from './file-format.ts';

export const SECRET_KINDS: readonly SecretInfo['kind'][] = ['api_key', 'password', 'card', 'token', 'note', 'totp', 'text'];
const GROUP_KINDS: readonly SecretGroupKind[] = ['login', 'card', 'other'];
export const MAX_FIELD_VALUE = 4096;

export interface SecretRow {
  conversation_id?: string | null;
  id: string; kind: string; cipher: Uint8Array | null; hint: string | null;
  created_at: number; last_used_at: number | null; group_id?: string | null; field?: string | null; created_by?: string | null;
  uses?: number | null;
}

export interface GroupRow {
  id: string; kind: SecretGroupKind; created_at: number; last_used_at: number | null; created_by?: string | null; uses?: number | null;
}

const bad = (message: string): never => { throw new WorkforceError('bad_request', message); };
const clip = (value: string, max = 40) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** What describes an entry: its route file's section, else (no file lists it yet) its id as the name and a chosen route. */
export function describedAs(meta: SecretMeta | undefined, id: string, kind: string, groupKind?: string): SecretMeta {
  return meta ?? { name: id, purpose: '', route: autoSecretRoute(kind, id, groupKind), tags: [] };
}

/** A row as the UI and the tools see it; `about` describes the single secret or, for a grouped row, its group. */
export function toInfo(row: SecretRow, about: SecretMeta, group?: GroupRow): SecretInfo {
  const info: SecretInfo = {
    id: row.id, label: group ? `${about.name} · ${row.field ?? ''}`.slice(0, 120) : about.name, kind: row.kind as SecretInfo['kind'], hint: row.hint ?? undefined,
    route: about.route, createdAt: row.created_at, lastUsedAt: row.last_used_at ?? undefined,
  };
  if (about.tags.length) info.tags = about.tags;
  if (row.uses) info.uses = Number(row.uses);
  if (!group && about.purpose) info.description = about.purpose;
  if (row.conversation_id) info.conversationId = row.conversation_id;
  if (row.created_by) info.createdBy = row.created_by;
  if (about.source) info.source = about.source;
  if (group) Object.assign(info, { group: { id: group.id, label: about.name, kind: group.kind }, field: row.field ?? undefined });
  return info;
}

export function toGroup(row: GroupRow, about: SecretMeta): SecretGroup {
  const group: SecretGroup = { id: row.id, label: about.name, kind: row.kind, route: about.route, createdAt: row.created_at };
  if (about.purpose) group.description = about.purpose;
  if (about.tags.length) group.tags = about.tags;
  if (row.last_used_at !== null) group.lastUsedAt = row.last_used_at;
  if (row.uses) group.uses = Number(row.uses);
  if (row.created_by) group.createdBy = row.created_by;
  if (about.source) group.source = about.source;
  return group;
}

const ORDER = ['username', 'password', 'totp', 'number', 'expiry', 'cvc', 'holder'];

/** What the route files show of each entry with a stored value: its kind and a group's fields (the template's first, then by creation). */
export function factsOf(db: Db): SecretFacts[] {
  const rows = db.all<SecretRow>('SELECT id, kind, group_id, field, created_at FROM secrets ORDER BY created_at, rowid');
  const rank = (row: SecretRow) => { const at = ORDER.indexOf(row.field ?? ''); return at < 0 ? ORDER.length : at; };
  const groups = db.all<{ id: string; kind: string }>('SELECT id, kind FROM secret_groups').map((group) => {
    const fields = rows.filter((row) => row.group_id === group.id).sort((a, b) => rank(a) - rank(b));
    return { id: group.id, kind: group.kind, fields: fields.map((row) => `${row.field ?? ''} · ${row.kind} · secret://${row.id}`), fieldIds: fields.map((row) => row.id) };
  });
  return [...rows.filter((row) => !row.group_id).map((row) => ({ id: row.id, kind: row.kind, fields: [], fieldIds: [] })), ...groups];
}

interface TableMetaRow { id: string; label: string; kind: string; description: string | null; source: string | null; route: string | null; tags: string | null }

/**
 * Round Schlank 27.11.2026, one-time: the descriptions the table held before they moved into the route files (a name not
 * yet cleared) – files.ts start writes those no file lists; clearTableMeta then empties the columns, so a second start
 * finds nothing. Can go once every installed PC has started a version with this step.
 */
export function tableMeta(db: Db): Map<string, SecretMeta> {
  const out = new Map<string, SecretMeta>();
  const add = (row: TableMetaRow, groupKind?: string) => {
    const tags = json<string[]>(row.tags ?? '[]', []);
    out.set(row.id, {
      name: row.label, purpose: row.description ?? '', route: row.route || autoSecretRoute(row.kind, `${row.label} ${row.description ?? ''}`, groupKind),
      tags: Array.isArray(tags) ? tags.map(String) : [], ...(row.source ? { source: row.source } : {}),
    });
  };
  for (const row of db.all<TableMetaRow>("SELECT id, label, kind, description, source, route, tags FROM secrets WHERE group_id IS NULL AND label <> ''")) add(row);
  for (const row of db.all<TableMetaRow>("SELECT id, label, kind, description, source, route, tags FROM secret_groups WHERE label <> ''")) add(row, row.kind);
  return out;
}

/** Empties the description columns of `ids` once their route file holds them (tableMeta). */
export function clearTableMeta(db: Db, ids: readonly string[]): void {
  db.tx(() => {
    for (const id of ids) {
      db.run("UPDATE secrets SET label = '', description = '', source = NULL, route = NULL, tags = '[]' WHERE id = ?", [id]);
      db.run("UPDATE secret_groups SET label = '', description = NULL, source = NULL, route = NULL, tags = '[]' WHERE id = ?", [id]);
    }
  });
}

/** A route name as stored (lower-case slug, checked); throws bad_request for one that cannot name a file. */
export function cleanRoute(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const route = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!route) return undefined;
  if (!SECRET_ROUTE.test(route) || route.endsWith('-rejected')) bad(`"${clip(value)}" is no route name (lower-case letters, digits and "-", at most 40).`);
  return route;
}

/** Tags as stored: one line each, no duplicates, at most MAX_SECRET_TAGS of at most MAX_SECRET_TAG characters. */
export function cleanTags(values: readonly string[] | undefined): string[] | undefined {
  if (values === undefined) return undefined;
  const out: string[] = [];
  for (const value of values) {
    const tag = String(value ?? '').replace(/\s+/g, ' ').replace(/;/g, ',').trim(); // ';' separates tags in the route files
    if (!tag) continue;
    if (tag.length > MAX_SECRET_TAG) bad(`A tag has at most ${MAX_SECRET_TAG} characters.`);
    if (!out.some((seen) => seen.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  if (out.length > MAX_SECRET_TAGS) bad(`An entry has at most ${MAX_SECRET_TAGS} tags.`);
  return out;
}

export const groupRow = (db: Db, id: string) => db.get<GroupRow>('SELECT * FROM secret_groups WHERE id = ?', [id]);
export const groupList = (db: Db) => db.all<GroupRow>('SELECT * FROM secret_groups ORDER BY id');
export const fieldRows = (db: Db, groupId: string) => db.all<SecretRow>('SELECT * FROM secrets WHERE group_id = ? ORDER BY created_at, rowid', [groupId]);

const DIGITS_ONLY = (value: string) => value.replace(/\D/g, '');

export function totpHint(params: Pick<TotpParams, 'digits' | 'period' | 'algorithm'>): string {
  return `${params.digits} digits · ${params.period} s${params.algorithm === 'SHA1' ? '' : ` · ${params.algorithm}`}`;
}

/** A text field's hint: the text itself on one line, clipped to 60 characters ("max@firma.de"). */
export const textHint = (value: string): string | undefined => {
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? clip(text, 60) : undefined;
};

/**
 * What is encrypted for a typed value (a 2FA key as canonical JSON; throws bad_request when it does
 * not parse) and its hint: "•••• 1234" for a single card or a group's `number`, the code format for
 * a 2FA key, the text itself for text (textHint).
 */
export function storedForm(kind: string, value: string, field?: string): { stored: string; hint?: string } {
  if (kind === 'totp') {
    const params = parseTotp(value);
    return { stored: serializeTotp(params), hint: totpHint(params) };
  }
  if (kind === 'card' && (field === undefined || field === 'number')) return { stored: value, hint: `•••• ${DIGITS_ONLY(value).slice(-4)}` };
  if (kind === 'text') return { stored: value, hint: textHint(value) };
  return { stored: value };
}

/** What the leak redactor learns from a stored value: never a text field (it shows on pages), a 2FA key in every spelling, never its JSON. */
export function redactionOf(kind: string, stored: string): { value?: string; pattern?: RegExp } | undefined {
  if (kind === 'text') return undefined;
  if (kind !== 'totp') return { value: stored };
  try { return { pattern: seedPattern(readTotp(stored)) }; } catch { return undefined; }
}

interface FieldPlan { id: string; field: string; kind: string; existing: boolean; stored?: string; hint?: string }

export interface GroupPlan {
  id: string;
  create: boolean;
  label: string;
  kind: SecretGroupKind;
  description: string | null;
  route: string;
  tags: string[];
  fields: FieldPlan[];
  remove: string[];
  /** The agent that creates the group (secrets.generate, browser.save_totp); null for the person. Kept on edits. */
  createdBy: string | null;
  /** The site it comes from (provenance); a stored one is kept unless the app gives a new one. */
  source: string | null;
}

/** Every check of secrets.saveGroup, before anything is encrypted or written (see the header). `about`: what describes the group now. */
export function planGroup(db: Db, input: SecretGroupInput, now: number, createdBy?: string, about?: SecretMeta): GroupPlan {
  const existing = input.id ? groupRow(db, input.id) : undefined;
  if (existing && input.kind !== undefined && input.kind !== existing.kind) bad('The kind of a group is fixed after creation.');
  const kind = existing?.kind ?? input.kind ?? 'other';
  if (!GROUP_KINDS.includes(kind)) bad('A group is a login, a card or another kind of group.');
  const label = (input.label ?? about?.name ?? '').trim();
  if (!label || label.length > 120) bad('A group needs a name of at most 120 characters.');
  const description = input.description !== undefined ? input.description.trim() || null : about?.purpose || null;
  if (description && description.length > 4000) bad('The description has at most 4000 characters.'); // B-080: as a single secret's (service.ts)
  const stored = existing ? fieldRows(db, existing.id) : [];
  const remove = [...new Set(input.remove ?? [])];
  if (remove.some((id) => !stored.some((row) => row.id === id))) bad('Only fields of this group can be removed.');
  const kept = stored.filter((row) => !remove.includes(row.id));
  const fields: FieldPlan[] = [];
  for (const entry of input.fields ?? []) {
    const name = typeof entry?.field === 'string' ? entry.field.trim() : '';
    if (!SECRET_FIELD_NAME.test(name)) bad(`Field names start with a lower-case letter and use a–z, 0–9, "_" or "-" (at most 40): "${clip(name)}".`);
    if (!SECRET_KINDS.includes(entry.kind)) bad(`Unknown type for the field "${name}".`);
    const target = entry.id ? kept.find((row) => row.id === entry.id) ?? adoptable(db, entry.id) : kept.find((row) => row.field === name);
    if (entry.id && !target && db.get('SELECT id FROM secrets WHERE id = ?', [entry.id])) bad(`The field "${name}" belongs to another group.`);
    if (target && target.kind !== entry.kind) bad(`The type of the field "${name}" is fixed.`);
    const value = entry.value ?? '';
    if (typeof value !== 'string' || value.length > MAX_FIELD_VALUE) bad(`"${name}" must be text of at most ${MAX_FIELD_VALUE} characters.`);
    if (!target && !value) bad(`The new field "${name}" needs a value.`);
    let form: ReturnType<typeof storedForm> | undefined;
    try { form = value ? storedForm(entry.kind, value, name) : undefined; } catch (error) { bad(`"${name}": ${(error as Error).message}`); }
    if (fields.some((plan) => plan.id === (target?.id ?? entry.id))) bad(`The field "${name}" is listed twice.`);
    fields.push({ id: target?.id ?? entry.id ?? newId('sec', now), field: name, kind: entry.kind, existing: Boolean(target), ...form });
  }
  const final = new Map<string, { field: string; kind: string }>(kept.map((row) => [row.id, { field: row.field ?? '', kind: row.kind }]));
  for (const plan of fields) final.set(plan.id, { field: plan.field, kind: plan.kind });
  const names = [...final.values()].map((entry) => entry.field);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined) bad(`Two fields are named "${clip(twice)}".`);
  if (final.size > MAX_GROUP_FIELDS) bad(`A group has at most ${MAX_GROUP_FIELDS} fields.`);
  if ([...final.values()].filter((entry) => entry.kind === 'totp').length > 1) bad('A group holds at most one 2FA setup key.');
  if (!existing && !final.size) bad('A group needs at least one field.');
  const money = kind === 'card' || [...final.values()].some((entry) => entry.kind === 'card');
  const route = cleanRoute(input.route) ?? about?.route ?? autoSecretRoute(kind, `${label} ${description ?? ''}`, money ? 'card' : kind);
  return {
    id: existing?.id ?? input.id ?? `sgr_${newId('sec', now).slice(4)}`, create: !existing, label, kind, description,
    route, tags: cleanTags(input.tags) ?? about?.tags ?? [], fields, remove,
    createdBy: existing ? existing.created_by ?? null : createdBy ?? null,
    source: input.source ?? about?.source ?? null,
  };
}

/** A single secret (no group) that a field id may move into the group. */
function adoptable(db: Db, id: string): SecretRow | undefined {
  return db.get<SecretRow>('SELECT * FROM secrets WHERE id = ? AND group_id IS NULL', [id]);
}

/** Writes a checked plan's rows with its ciphers (by field id) in one transaction – its description goes to its route file (the vault). */
export function writeGroup(db: Db, plan: GroupPlan, ciphers: ReadonlyMap<string, Uint8Array>, now: number): void {
  db.tx(() => {
    if (plan.create) {
      db.run(`INSERT INTO secret_groups (id, label, kind, agents, domains, created_at, created_by) VALUES (?, '', ?, '["*"]', '[]', ?, ?)`, [plan.id, plan.kind, now, plan.createdBy]);
    }
    for (const id of plan.remove) db.run('DELETE FROM secrets WHERE id = ? AND group_id = ?', [id, plan.id]);
    for (const field of plan.fields) {
      const cipher = ciphers.get(field.id) ?? null;
      if (field.existing) {
        db.run(`UPDATE secrets SET label = '', description = '', source = NULL, route = NULL, tags = '[]', cipher = COALESCE(?, cipher), hint = CASE WHEN ? IS NULL THEN hint ELSE ? END, agents = '[]', domains = '[]', group_id = ?, field = ? WHERE id = ?`,
          [cipher, cipher, field.hint ?? null, plan.id, field.field, field.id]);
      } else {
        db.run(`INSERT INTO secrets (id, label, kind, cipher, hint, agents, domains, created_at, group_id, field) VALUES (?, '', ?, ?, ?, '[]', '[]', ?, ?, ?)`,
          [field.id, field.kind, cipher, field.hint ?? null, now, plan.id, field.field]);
      }
    }
  });
}

/** Deletes a group with its fields; returns the field ids (their redaction is forgotten by the vault). */
export function deleteGroup(db: Db, id: string): string[] {
  return db.tx(() => {
    const ids = fieldRows(db, id).map((row) => row.id);
    db.run('DELETE FROM secrets WHERE group_id = ?', [id]);
    db.run('DELETE FROM secret_groups WHERE id = ?', [id]);
    return ids;
  });
}

/**
 * secrets.generate into a login (`groupId`) or a new one (`username`); an existing password or username is replaced only
 * with `replace`. `domain` becomes the login's source and a usage tag, never a restriction.
 */
export function generatedLogin(
  db: Db, input: { label: string; username?: string; groupId?: string; replace?: boolean },
  domain: string | undefined, password: string, source = domain, about?: SecretMeta,
): SecretGroupInput {
  const fields: NonNullable<SecretGroupInput['fields']> = [{ field: 'password', kind: 'password', value: password }];
  if (input.username !== undefined) {
    if (!input.username.trim()) bad('Give the username (or email) of the login.');
    fields.unshift({ field: 'username', kind: 'text', value: input.username.trim() });
  }
  if (input.groupId === undefined) return { label: input.label, kind: 'login', ...(source ? { source } : {}), tags: domain ? [`for the web at ${domain}`] : [], fields };
  const group = groupRow(db, input.groupId);
  if (!group) throw new WorkforceError('not_found', 'No stored login with that id (secrets.list shows them).');
  const name = about?.name ?? group.id;
  if (group.kind === 'card') bad(`"${name}" is a card, not a login.`);
  const stored = fieldRows(db, group.id);
  if (!input.replace && stored.some((row) => row.kind === 'password')) {
    throw new WorkforceError('conflict', `"${name}" already has a password. Pass replace:true to change it (the old one stops working once the site has the new one).`);
  }
  if (!input.replace && input.username !== undefined && stored.some((row) => row.field === 'username')) {
    throw new WorkforceError('conflict', `"${name}" already has a username. Leave out username, or pass replace:true to change it.`);
  }
  return { id: group.id, ...(about?.source || !source ? {} : { source }), fields };
}
