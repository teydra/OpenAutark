// RPC handlers: the spend journal and stored secrets.
// Owns: param checks and scope rules. Phones reach secrets metadata and spend only on a secure transport (every method
// here is `secure`); there they also edit/remove catalog entries, including grouped fields; colleague sessions have no such variant. The plaintext export file stays
// on the PC. Every secret is for every agent (no access lists); secrets.save carries the purpose (`description`);
// secrets.folder names the metadata files without a value and their quiet notices (secrets/files.ts).
// Owner 04.11.2026: secrets.export (like secrets.delete – 16.11.2026 from the owner's own phone too) writes the chosen entries with their values into one CSV file on this PC (secrets/export.ts) – only its path and
// counts come back. B-078 (D20): secrets.fillChoices lists the catalog's logins for a page (its registrable domain
// first, a suggestion only) and secrets.fillLogin hands one login's username and password to the owner's own desktop
// browser (main/workspace-fill.ts types them into the page) – main's own link only (fromMain), never logged.
// Never: returns or logs secret values (only SecretInfo metadata leaves the runtime – the one exception is the
// owner's own fill answer).

import { WorkforceError } from '../../../shared/errors.ts';
import type { SecretInfo, SpendEntry } from '../../../shared/model/security.ts';
import type { SecretGroup, SecretGroupFieldInput, SecretGroupKind } from '../../../shared/model/security.ts'; // X05
import { bad, id, ids, input, oneOf, onlyKeys, optId, optIds, optNum, optOneOf, optStrings, optText, text, type Obj } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { importSecrets, importParsed, startReview, type SecretImportResult } from '../../secrets/import.ts';
import { MAX_IMPORT_CHARS, MAX_IMPORT_ROWS } from '../../secrets/import-parse.ts';
import { exportSecrets } from '../../secrets/export.ts';
import { heldByApp } from '../../secrets/units.ts';
import { registerChatCapture } from '../../secrets/chat-capture.ts';
import '../../contracts/secret-files.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { LoginChoice, LoginFill } from '../../../shared/model/login-fill.ts';
import type { ClientScope } from '../../../shared/api/protocol.ts';
import { registrableDomain } from '../../secrets/service.ts';
import { securityOf } from '../../../shared/model/system.ts';
import { browserTmpDir } from '../../secrets/browser-copy.ts';
import { findSource, listBrowserSources, readSource, thisPc } from '../../secrets/browser-import.ts';
// The one kind list (groups.ts): secrets.save takes every kind – an input recording's only to rename or describe one that
// exists (its value is recorded on a device) –, a login's or card's field every kind but an input recording.
import { FIELD_KINDS, SECRET_KINDS } from '../../secrets/groups.ts';

const GROUP_KINDS: readonly SecretGroupKind[] = ['login', 'card', 'other'];
const SPEND_LIMIT = 1000;

const isPlain = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Projection that can never carry a value or cipher, whatever the service returns. */
function publicSecret(info: SecretInfo, held?: ReadonlySet<string>): SecretInfo {
  const out: SecretInfo = { id: info.id, label: info.label, kind: info.kind, createdAt: info.createdAt };
  if (held?.has(info.id)) out.usedByApp = true; // B-075: Settings starts it unselected, so a bulk Delete leaves the app's own
  if (info.hint !== undefined) out.hint = info.hint;
  if (info.source !== undefined) out.source = info.source; // 29.10.2026: where it was saved from (provenance)
  if (info.route !== undefined) out.route = info.route; // owner 29.10.2026: its catalog route
  if (info.tags?.length) out.tags = [...info.tags];
  if (info.lastUsedAt !== undefined) out.lastUsedAt = info.lastUsedAt;
  if (info.group) out.group = { id: info.group.id, label: info.group.label, kind: info.group.kind };
  if (info.field !== undefined) out.field = info.field;
  if (info.description !== undefined) out.description = info.description;
  if (info.conversationId !== undefined) out.conversationId = info.conversationId;
  // who made it (an agent id, or SYSTEM_ID for the app's own – a calendar link's address, which Settings › Secrets leaves out)
  if (info.createdBy !== undefined) out.createdBy = info.createdBy;
  return out;
}

/** X05: a group's metadata only, whatever the service returns. */
function publicGroup(group: SecretGroup, held?: ReadonlySet<string>): SecretGroup {
  const out: SecretGroup = { id: group.id, label: group.label, kind: group.kind, createdAt: group.createdAt };
  if (held?.has(group.id)) out.usedByApp = true;
  if (group.route !== undefined) out.route = group.route;
  if (group.description !== undefined) out.description = group.description;
  if (group.tags?.length) out.tags = [...group.tags];
  if (group.source !== undefined) out.source = group.source;
  if (group.lastUsedAt !== undefined) out.lastUsedAt = group.lastUsedAt;
  return out;
}

/** X05: the fields of secrets.saveGroup (shape checks; names, kinds and keys are the vault's job). */
function groupFields(o: Obj): SecretGroupFieldInput[] | undefined {
  if (o.fields === undefined || o.fields === null) return undefined;
  if (!Array.isArray(o.fields) || o.fields.length > 20 || !o.fields.every(isPlain)) bad('fields', 'a list of at most 20 fields');
  return (o.fields as Obj[]).map((field) => {
    onlyKeys(field, ['id', 'field', 'kind', 'value'], 'fields[]');
    return {
      id: optId(field, 'id'), field: text(field, 'field', { max: 40 }), kind: oneOf(field, 'kind', FIELD_KINDS),
      value: field.value === undefined || field.value === null ? undefined : text(field, 'value', { max: 4096, multiline: true, allowEmpty: true }),
    };
  });
}

interface SpendRow { id: string; agent_id: string; amount: number; currency: string; kind: SpendEntry['kind']; ref: string | null; created_at: number }

export function register(table: HandlerTable): void {
  registerChatCapture(table);
  // ---------------------------------------------------------------- money
  table.add('spend.list', { agent: 'open', secure: true, params: {
    type: 'object',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 }, since: { type: ['integer', 'null'], minimum: 0 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const agentId = optId(o, 'agentId');
    const since = optNum(o, 'since', { min: 0 });
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (agentId) { where.push('agent_id = ?'); args.push(agentId); }
    if (since !== undefined) { where.push('created_at >= ?'); args.push(since); }
    const rows = ctx.services.db.all<SpendRow>(
      `SELECT id, agent_id, amount, currency, kind, ref, created_at FROM spend${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ${SPEND_LIMIT}`,
      args,
    );
    return rows.map((row): SpendEntry => {
      const entry: SpendEntry = { id: row.id, agentId: row.agent_id, amount: Number(row.amount), currency: row.currency, kind: row.kind, createdAt: Number(row.created_at) };
      if (row.ref !== null) entry.ref = row.ref;
      return entry;
    });
  });

  // ---------------------------------------------------------------- secrets (metadata only)
  table.add('secrets.list', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => { const held = heldByApp(ctx.services); return ctx.services.secrets.list().map((info) => publicSecret(info, held)); });
  table.add('secrets.save', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: '`description` = its purpose (B-044); a new `id` (PC only) stores the value of a metadata file that has none yet.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      label: { type: ['string', 'null'], maxLength: 120 },
      kind: { type: 'string', enum: [...SECRET_KINDS, null] },
      value: { type: ['string', 'null'], maxLength: 16384 },
      hint: { type: ['string', 'null'], maxLength: 40 },
      route: { type: ['string', 'null'], maxLength: 40 },
      tags: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 12 },
      description: { type: ['string', 'null'], maxLength: 4000 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
     // nobody restricts a secret to sites or agents
    const kind = oneOf(o, 'kind', SECRET_KINDS);
    if (kind === 'input-sequence') {
      const target = optId(o, 'id');
      const stored = target ? ctx.services.secrets.list().find((info) => info.id === target) : undefined;
      if (stored?.kind !== 'input-sequence' || (o.value !== undefined && o.value !== null && o.value !== '')) {
        throw new WorkforceError('bad_request', 'An input recording is made on the device (an agent asks you to record it); here only its name and purpose change.');
      }
    }
    const saved = await ctx.services.secrets.save({
      id: optId(o, 'id'),
      label: text(o, 'label', { max: 120 }),
      kind,
      value: o.value === undefined || o.value === null ? undefined : text(o, 'value', { max: 16_384, multiline: true }),
      hint: optText(o, 'hint', { max: 40, allowEmpty: true }),
      route: optText(o, 'route', { max: 40 }), tags: optStrings(o, 'tags', { maxItems: 12, max: 120 }),
      description: optText(o, 'description', { max: 4000, multiline: true, allowEmpty: true }),
    });
    return publicSecret(saved);
  });
  // 29.10.2026: a browser's or password manager's export, read and stored in the runtime; the Manager gets the review task.
  table.add('secrets.import', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'imports a password export (browser or password-manager CSV, Bitwarden JSON) or the secrets of a .env or flat JSON file (plain settings skipped) into the catalog; the top Manager gets a task to describe them. Never returns a value.',
    properties: { text: { type: ['string', 'null'] }, fileName: { type: ['string', 'null'], maxLength: 260 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const content = text(o, 'text', { max: MAX_IMPORT_CHARS, multiline: true });
    const fileName = optText(o, 'fileName', { max: 260 });
    let result: SecretImportResult;
    try {
      result = await importSecrets(ctx.services.secrets, content, { ...(fileName ? { fileName } : {}), now: ctx.services.clock.now() });
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('bad_request', (error as Error).message);
    }
    return startReview(ctx.services, result);
  });
  // B-044: the metadata files without a value ("value missing") and the files' quiet notices.
  table.add('secrets.folder', { agent: 'open', secure: true, params: { type: 'object', description: 'the metadata files without a stored value ("value missing") and the files\' quiet notices.', properties: {} } }, (_params, ctx) => ({ missing: ctx.services.secretFiles?.missing() ?? [], notices: ctx.services.secretFiles?.notices() ?? [] }));
  // owner 06.12.2026: who recorded or replayed an input recording, when, where and with what result (Settings › Secrets).
  table.add('secrets.inputLog', { agent: 'open', secure: true, params: { type: 'object', description: 'an input recording\'s status and record/replay log – never its points or labels.', properties: { id: { type: 'string', maxLength: 128 } }, required: ['id'], additionalProperties: false } }, async (params, ctx) => {
    const vault = ctx.services.secrets;
    if (!vault.inputLog) throw new WorkforceError('unavailable', 'This PC cannot read input recordings.');
    return vault.inputLog(id(input(params), 'id'));
  });
  // The person's OK only (person-secure): an agent never allows its own next try after a replay that seemed to fail.
  table.add('secrets.inputApprove', { agent: 'person-secure', secure: true, params: { type: 'object', description: 'the person allows one more replay of an input recording marked check needed.', properties: { id: { type: 'string', maxLength: 128 } }, required: ['id'], additionalProperties: false } }, async (params, ctx) => {
    const vault = ctx.services.secrets;
    if (!vault.inputLog) throw new WorkforceError('unavailable', 'This PC cannot read input recordings.');
    return vault.inputLog(id(input(params), 'id'), true);
  });
  table.add('secrets.delete', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'The PC, or the owner\'s phone over a secure link (permissions): deletes a secret – or the file of a metadata entry without a value – and its file <data>/secrets/<id>.md.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => {
    ctx.services.secrets.remove(id(input(params)));
    return { ok: true };
  });
  table.add('secrets.export', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Owner 04.11.2026, PC only: writes the entries `ids` names (a single secret, a login or card; all when absent) with their values into one CSV (~/Downloads/autark-secrets-<date>.csv, mode 0600) that secrets.import reads back. Returns the pat…',
    properties: { ids: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 200 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const chosen = optIds(o, 'ids', MAX_IMPORT_ROWS);
    return exportSecrets(ctx.services, chosen ? { ids: chosen } : {});
  });

  // ---------------------------------------------------------------- 15.12.2026: browser passwords (Settings › Secrets)
  // Declared 'person' (the person's own step in EVERY mode, also Trust AI – security review 09.12.2026: "read all my
  // browser passwords" is the one call an agent's wf must never make) and secure: only the person's click starts a
  // read; these are no agent tools either. Trust-gated on top (the product rule): offered only in Trust AI mode.
  table.add('secrets.browserSources', { agent: 'person', secure: true, params: { type: 'object', description: 'The browsers on this PC with a saved-password store, and how many logins each holds. Never a value: the count is a row count, nothing is decrypted.', properties: {} } }, async (_params, ctx) => {
    requireTrust(ctx.services);
    return listBrowserSources({ ...thisPc(), tmp: browserTmpDir(ctx.services.paths.temp) });
  });
  table.add('secrets.browserImport', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner only, Trust AI mode only: imports the ticked browser sources\' logins into the catalog (host only, no title or tag) and starts the Manager\'s review. A locked row is not dropped silently: it is counted and named with why.',
    properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 40 } },
    required: ['ids'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    requireTrust(ctx.services);
    const o = input(params);
    const wanted = ids(o, 'ids', 40);
    const env = { ...thisPc(), tmp: browserTmpDir(ctx.services.paths.temp) };
    const results: SecretImportResult[] = [];
    for (const wantedId of wanted) {
      const source = findSource(env, wantedId);
      if (!source) continue;
      const parsed = await readSource(env, source);
      const result = await importParsed(ctx.services.secrets, parsed, { now: ctx.services.clock.now(), fromBrowser: true });
      results.push(startReview(ctx.services, result));
    }
    return { results };
  });

  // ---------------------------------------------------------------- X05: grouped secrets (metadata only)
  table.add('secrets.groups', { agent: 'open', secure: true, params: { type: 'object', description: 'the stored groups (metadata only; their fields come with secrets.list).', properties: {} } }, (_params, ctx) => { const held = heldByApp(ctx.services); return ctx.services.secrets.groups().map((group) => publicGroup(group, held)); });
  table.add('secrets.saveGroup', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'creates or edits a group and its fields at once; a device may only create (no group or field ids, no remove).',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      label: { type: ['string', 'null'], maxLength: 120 },
      kind: { type: 'string', enum: ['card', 'login', 'other', null] },
      description: { type: ['string', 'null'], maxLength: 500 },
      route: { type: ['string', 'null'], maxLength: 40 },
      tags: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 12 },
      fields: { type: ['array', 'null'] },
      remove: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 20 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const fields = groupFields(o);
    const saved = await ctx.services.secrets.saveGroup({
      id: optId(o, 'id'), label: optText(o, 'label', { max: 120 }), kind: optOneOf(o, 'kind', GROUP_KINDS),
      description: optText(o, 'description', { max: 500, multiline: true, allowEmpty: true }),
      route: optText(o, 'route', { max: 40 }), tags: optStrings(o, 'tags', { maxItems: 12, max: 120 }), fields,
      remove: o.remove === undefined || o.remove === null ? undefined : ids(o, 'remove', 20),
    });
    return { group: publicGroup(saved.group), fields: saved.fields.map((info) => publicSecret(info)) };
  });
  table.add('secrets.deleteGroup', { agent: 'accounts', secure: true, params: { type: 'object', description: 'deletes a group with all its fields.', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    ctx.services.secrets.removeGroup(id(input(params)));
    return { ok: true };
  });

  // ---------------------------------------------------------------- B-078 (D20): Fill login in the person's browser
  table.add('secrets.fillChoices', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Owner: the catalog\'s logins for the page at `url` (suggested first, then all by label; no values).',
    properties: { url: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const site = registrableDomain(pageUrl(o));
    const choices: LoginChoice[] = ctx.services.secrets.groups().filter((group) => group.kind === 'login').map((group) => {
      const suggested = Boolean(site && group.source && registrableDomain(group.source) === site);
      return { id: group.id, label: group.label, ...(group.source ? { site: group.source } : {}), ...(suggested ? { suggested: true as const } : {}) };
    });
    return choices.sort((a, b) => Number(Boolean(b.suggested)) - Number(Boolean(a.suggested)) || a.label.localeCompare(b.label)).slice(0, 500);
  });
  table.add('secrets.fillLogin', { agent: 'accounts', secure: true, params: {
    type: 'object',
    description: 'Owner (the desktop\'s own browser): login `id`\'s username and password for the page at `url`; never logged.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, url: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    // The values go to main's own link only (it types them into the page) – never to the window, the CLI or a loopback client.
    if (!fromMain(ctx.scope)) throw new WorkforceError('forbidden', 'Logins are filled in the PC\'s own browser.');
    const groupId = id(o);
    const domain = registrableDomain(pageUrl(o));
    const fields = ctx.services.secrets.list().filter((info) => info.group?.id === groupId && info.group.kind === 'login');
    if (!fields.length) throw new WorkforceError('not_found', 'Login not found.', { details: { id: groupId } });
    const out: LoginFill = {};
    for (const name of ['username', 'password'] as const) {
      const field = fields.find((info) => info.field === name);
      if (field) out[name] = await ctx.services.secrets.use(field.id, HUMAN_ID, domain); // the vault logs the domain, never the value
    }
    return out;
  });
}

/** Browser-password reading is offered only in Trust AI mode (the product rule, on top of the 'person' caller gate above). */
function requireTrust(services: RuntimeServices): void {
  if (securityOf(services.settings.get()).mode !== 'trust') throw new WorkforceError('forbidden', 'Browser passwords are read only in Trust AI mode.');
}

/**
 * Main's own RPC link (Electron main, which drives the integrated browser): an owner scope marked `main: true`, set only
 * where the runtime entry serves the port main asked for as 'main' (entry-electron.ts). Every other owner client
 * (the window, the CLI, loopback HTTP with the launch token) has no mark.
 */
export function fromMain(scope: ClientScope): boolean {
  return scope.kind === 'owner' && scope.main === true; // set by entry-electron for main's own port only
}

/** The page's http(s) address (for its registrable domain only). */
function pageUrl(o: Obj): string {
  const value = text(o, 'url', { max: 4000 }).trim();
  try { if (/^https?:$/.test(new URL(value).protocol)) return value; } catch { /* below */ }
  return bad('url', 'the page\'s http(s) address');
}
