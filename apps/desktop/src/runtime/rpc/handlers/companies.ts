// B-072: companies.list and companies.open, the companies on this PC (shared/model/companies.ts) for the profile menu and
// for agents (wf call companies.list). The list comes from the data folders (runtime/root/companies.ts); opening one is
// main's (host op company.open, main/companies.ts). B-075: the list names the current company's role and linked PCs, and
// companies.tool runs one agent tool here for an agent of another company on this PC (tools/builtin/companies.ts) – only
// for that runtime over loopback with this company's owner token, never a phone or browser. The others are about this PC
// and the owner's phones reach them over a secure transport (Einfach-Runde 2: the rules apply to everyone).
// 16.11.2026: companies.list with facts (each other company's own, for the profile menu), companies.remove
// (main takes it off this PC: main/company-remove.ts), companies.export (this one here, another one by itself over
// loopback) and companies.import (portability/company.ts). 20.11.2026 (owner: "austreten"): the company taken off is this
// one (its folder is this runtime's data folder – from its window, or main asking it over loopback after writing the
// removal mark) – it first says its goodbye (company/leaving.ts alone()), so the other devices drop this PC and keep the
// company; 23.12.2026: one that does not run starts without a window for that. 21.12.2026 (owner:
// "nur auf diesem Gerät oder auf allen Geräten"): companies.leave – the person leaves on all their devices; this company
// does it here (runtime/company/leaving.ts), another one by itself over loopback, and one that does not run is started for it.
// 23.12.2026: companies.offers and companies.addHere – what the person has on their other devices, and one of it here at a
// tap (remote/company-offers.ts); nothing comes to this PC by itself.
// Which companies a call sees: the person's window, their phone and main all of this PC's; an agent, a script and another
// runtime those of this company's user (seen, root/local-users.ts) – any other company is not there for them.
// Owns: these registrations and their params. Never: the folder rule, starting or removing a company or running a tool itself.

import os from 'node:os';
import path from 'node:path';
import { profileEntries, createForProfile, createForLocalUser, joinForLocalUser, joinProfile, linkHome, localProfile, newForOwnUser, saveProfile } from '../../root/profiles.ts';
import { companiesOfUser, createLocalUser, listLocalUsers, oneLocalUser, openLocalUser, severalUsers } from '../../root/local-users.ts';
import { homeIn } from '../../../host/home-folder.ts';
import { verifiedBindings, type App } from '../../root/person.ts';
import { statFile } from '../../root/text-doc.ts';
import { fromMain } from './security.ts';
import { resumeLinkSetup } from '../../person/home.ts';
import { requireOwnScreen } from '../../person/own-screen.ts';
import { stopLoad } from '../../remote/load-rows.ts';
import { loadingOf } from '../../remote/loading.ts';
import '../../../shared/model/companies.ts'; // the method shapes (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import { pairText } from '../../../shared/company/index.ts';
import { isCompanyId, isCompanyStart, REMOVED_FILE, type CompanyEntry, type LocalProfile, type LocalUserCard, type LocalUserHome } from '../../../shared/model/companies.ts';
import { companiesOfPerson } from '../../person/companies.ts';
import { exportCompany, importCompany } from '../../portability/company.ts';
import { allFolders, callCompany, callResting, companyFolder, listCompanies, notThere, onceUp, START_MS, withOtherFacts, withPictures } from '../../root/companies.ts';
import { runCompanyTool, withOwnFacts } from '../../tools/builtin/companies.ts';
import { bad, input, optBool, optObj, optText, pairCode, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { crossCompany } from '../../security/rpc-needs.ts';
import { atThisPc, isPersonScope, trustsCaller } from '../../security/rpc-guard.ts';

/** How long companies.list with facts waits for each other company's own. */
const FACTS_MS = 3_000;
/** How long companies.leave waits for another company on this PC that leaves by itself (its offer, links and goodbye). */
const LEAVE_MS = 30_000;
/** How long a company that did not run has to start before it is taken off this PC (before it leaves: START_MS): longer, and it goes without a goodbye. */
const GOODBYE_MS = 30_000;

/** A company id from companies.list, or null for the first one. */
const companyId = (raw: unknown): string | null => (raw === null ? null : isCompanyId(raw) ? raw : bad('id', 'a company id from companies.list, or null for the first company'));

/** The person themselves, or main for them; an internal call has no session. */
const byPerson = ({ scope }: HandlerContext): boolean => !scope || isPersonScope(scope) || fromMain(scope);

/** A text as it was sent, an empty one too; null counts as not given. */
const words = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** This PC's companies as this session sees them. */
function seen(ctx: HandlerContext, profiles = false): CompanyEntry[] {
  const { app } = ctx.services.host;
  if (!byPerson(ctx)) return companiesOfUser(app, profiles);
  return profiles ? allFolders(app) : listCompanies(app);
}

function requireCompany(dir: string): void {
  if (homeIn(dir)) throw new WorkforceError('bad_request', 'This is not a company yet.');
}

/** Whether the company with this id is one this session does not see. */
function unseen(ctx: HandlerContext, id: string | null): boolean {
  return !byPerson(ctx) && severalUsers(ctx.services.host.app) && !seen(ctx).some((entry) => entry.id === id);
}

const noCompany = () => new WorkforceError('not_found', 'There is no company with this id on this PC (companies.list).');

/** Asks another company on this PC to do something itself; one that does not run starts without a window for it first. */
async function askCompany(ctx: HandlerContext, id: string | null, startMs: number, call: () => Promise<unknown>): Promise<void> {
  const { host } = ctx.services;
  try { await call(); return; } catch (error) { if (!notThere(error) || !host.openCompany) throw error; }
  await host.openCompany({ id, background: true });
  await onceUp(call, startMs, ctx.signal);
}

/** An absolute path param (paths on this PC never resolve against the runtime's cwd). */
function absolute(o: Record<string, unknown>, key: string): string {
  const value = text(o, key, { max: 4096 });
  return path.isAbsolute(value) ? value : bad(key, 'an absolute path');
}

/** An entry as an agent reads it: whose profile it is, without the picture's data and what only the window's forms ask. */
function forAgent({ userAdded: _added, ...entry }: CompanyEntry): CompanyEntry {
  if (!entry.profile) return entry;
  const { photo: _photo, ...profile } = entry.profile;
  return { ...entry, profile };
}

export function register(table: HandlerTable): void {
  registerLocalUsers(table);
  const desktop = (ctx: HandlerContext) => ctx.scope.kind === 'owner' && ctx.scope.desktop;
  table.add('profiles.save', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Renames the profile this company belongs to on this PC, or changes its picture, in all its companies; what is left out stays. From an agent only in Trust AI mode, when the person asked for it.',
    properties: {
      name: { type: 'string', maxLength: 120 }, photo: { type: ['string', 'null'], maxLength: 48000 },
      photoOf: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'The file of profile.avatarFileId the photo was made from.' },
    }, additionalProperties: false,
  } }, (params, ctx) => {
    if (!atThisPc(ctx)) throw new WorkforceError('forbidden', 'Edit profiles on the PC.');
    const { app } = ctx.services.host;
    const name = params.name ?? localProfile(app)?.name ?? ''; // 22.12.2026: a picture alone keeps the name in force
    // A thumbnail of a picture that is no longer this company's (a slow window) does not replace the current one's.
    const stale = params.photoOf !== undefined && params.photoOf !== ctx.services.settings.get().profile?.avatarFileId;
    const saved = stale ? saveProfile(app, name) : saveProfile(app, name, params.photo, params.photoOf);
    if (params.name !== undefined) ctx.services.settings.update({ profile: { name: saved.name } });
    return saved;
  });
  table.add('profiles.join', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'This company goes to another profile on this PC: its name, calendar, phones and plan sign-ins. profileId: profile.id in companies.list, checked by the companies that use it – names can be the same. The person does this themselves, in Autark on this PC.',
    properties: { profileId: { type: 'string', maxLength: 36 } }, required: ['profileId'], additionalProperties: false,
  } }, (params, ctx) => {
    if (!atThisPc(ctx)) throw new WorkforceError('forbidden', 'Join profiles on the PC.');
    // With My ID on, that profile's own devices can open this company from then on: a step for the person alone.
    if (ctx.services.myId) requireOwnScreen(ctx.scope);
    const { app } = ctx.services.host;
    requireCompany(app.dataDir);
    const choices = ctx.services.myId ? companiesOfPerson(app) : seen(ctx, true);
    const joined = joinProfile(app, profileEntries(app, choices), params.profileId);
    ctx.services.settings.update({ profile: { name: joined.name } });
    return joined;
  });
  table.add('profiles.createCompany', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'A new company on this PC for a profile (profileId, or name for a new one; own: true – the one this company belongs to, a name is then only theirs); start: join connects it to the company behind code. From an agent only in Trust AI mode, when the person asked for it.',
    properties: { start: { type: 'string', enum: ['join'] }, code: { type: 'string', maxLength: 200 }, company: { type: 'string', maxLength: 200 }, profileId: { type: 'string', maxLength: 36 }, name: { type: 'string', maxLength: 120 }, photo: { type: 'string', maxLength: 48000 }, own: { type: 'boolean' } }, additionalProperties: false,
  } }, (params, ctx) => {
    const { host } = ctx.services;
    if (!atThisPc(ctx) || !host.openCompany) throw new WorkforceError('forbidden', 'Create companies on the PC.');
    const wanted = params.code === undefined ? params : { ...params, code: pairText(pairCode(input(params), 'code')) };
    const id = createForProfile(host.app, profileEntries(host.app, seen(ctx, true)), wanted);
    // CEO 17.12.2026 (#281): "New company" goes straight into setting it up (--start=new); joining stays its own path
    return host.openCompany({ id, create: true, start: params.start === 'join' ? 'join' : 'new' });
  });
  table.add('companies.list', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'the companies on this PC, the first one first; empty where there are none (a test profile, headless). B-075: the current one with its role and linked PCs. 16.11.2026: `facts` – each other company says whether it runs, and a running one its…',
    properties: { facts: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const { app } = ctx.services.host;
    const entries = withOwnFacts(ctx.services, seen(ctx).filter((entry) => (!entry.home || desktop(ctx)) && (!entry.loading || entry.current)));
    // the pictures only for the profile menu, never an agent's answer; an agent that may join profiles sees which ones there are
    const companies = desktop(ctx) ? withPictures(app, profileEntries(app, entries)) : trustsCaller(ctx) ? profileEntries(app, entries).map(forAgent) : entries;
    return { companies: optBool(o, 'facts') === true ? await withOtherFacts(app, companies, { signal: ctx.signal, timeoutMs: FACTS_MS }) : companies };
  });
  table.add('companies.offers', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'the companies the person has on their other devices and not on this PC, each with the device that has it', properties: {}, additionalProperties: false,
  } }, async (_params, ctx) => {
    if (!atThisPc(ctx)) throw new WorkforceError('forbidden', 'Add companies on the PC.');
    return { offers: await ctx.extras.offers.forThisPc(!!desktop(ctx)) };
  });
  table.add('companies.addHere', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'adds a company of companies.offers (`key`) to this PC, without a code; `ask`: it was taken out on another device, and the code this one then shows is typed on a device of the company',
    properties: { key: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } }, required: ['key'], additionalProperties: false,
  } }, async ({ key }, ctx) => {
    if (!atThisPc(ctx)) throw new WorkforceError('forbidden', 'Add companies on the PC.');
    const answer = await ctx.extras.offers.addHere(key);
    const dir = 'ok' in answer && companyFolder(ctx.services.host.app, answer.id);
    return dir && loadingOf(dir) ? { ...answer, loading: true as const } : answer;
  });
  table.add('myId.stopLoad', { agent: 'person', params: {
    type: 'object', description: 'Stop adding this company to this PC. Keep an unanswered request for a retry, otherwise recycle the unfinished folder.',
    properties: { id: { type: 'string' }, key: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' }, operation: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
    required: ['id', 'key', 'operation'], additionalProperties: false,
  } }, async ({ id, key, operation }, ctx) => {
    requireOwnScreen(ctx.scope);
    const { host } = ctx.services;
    if (!host.removeCompany) throw new WorkforceError('unavailable', 'Stop adding a company on the PC.');
    await stopLoad(host.app, id, key, operation, (dir) => askCompany(ctx, id, GOODBYE_MS, () =>
      callCompany(dir, 'companies.list', {}, { signal: ctx.signal, timeoutMs: FACTS_MS })), async (self, stop) => {
      // main asks another company to do the same by itself (companies.remove with this `stop`); once decided, nothing takes it back
      if (self) await ctx.extras.company.leaveAlone(stop);
      await host.removeCompany!({ id, stop });
    });
    return { ok: true };
  });
  table.add('companies.remove', { agent: crossCompany, secure: true, params: {
    type: 'object',
    description: 'takes a company off this PC – id from companies.list, null = the first one. It stops, its start at sign-in goes, and its folder moves to the recycle bin (the first one\'s: its data, not the app\'s own profile; its workspace folder stays); li…',
    properties: {
      id: { type: ['string', 'null'] },
      stop: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'from this app itself: the add of this company that is being stopped; without that add nothing is removed' },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    if (!('id' in o)) bad('id', 'a company id from companies.list, or null for the first company');
    const id = companyId(o.id);
    const stop = optText(o, 'stop');
    const { host } = ctx.services;
    if (!host.removeCompany || !host.app.companies) throw new WorkforceError('unavailable', 'Companies are removed only in the desktop app.');
    const all = seen(ctx); // a company main already marked for removal is no longer in it
    const dir = companyFolder(host.app, id)!;
    requireCompany(dir);
    const self = path.resolve(dir) === path.resolve(host.app.dataDir); // by its folder: main asks a marked one over loopback
    if (!self && unseen(ctx, id)) throw noCompany();
    if (stop !== undefined) { // main asks for an add that was stopped (main/company-remove.ts): only the company itself decides that
      if (!/^[0-9a-f]{64}$/.test(stop)) bad('stop', 'the claim of an add that is being stopped'); // the table checks no pattern
      if (!self) bad('stop', 'only the company that is being added takes this');
      await ctx.extras.company.leaveAlone(stop);
      return host.removeCompany({ id, stop });
    }
    // this PC leaves the company: it says so before it stops, and it alone can (its key signs it); one that cannot start goes without
    const back = self ? await ctx.extras.company.leaveAlone() : undefined;
    if (!self) await askCompany(ctx, id, GOODBYE_MS, () => callCompany(dir, 'companies.list', {}, { signal: ctx.signal, timeoutMs: FACTS_MS })).catch(() => undefined);
    const name = all.find((item) => item.id === id)?.label;
    try {
      return await host.removeCompany({ id, ...(name ? { name } : {}) });
    } catch (error) {
      back?.(); // it stays here
      throw error;
    }
  });
  table.add('companies.leave', { agent: crossCompany, secure: true, params: {
    type: 'object',
    description: 'the person leaves a company on all their devices – id as in companies.remove. It goes here at once and from a device that is off when that one next connects. A member leaves it, the owner takes it off every device of theirs (the members keep it).',
    properties: { id: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    if (!('id' in o)) bad('id', 'a company id from companies.list, or null for the first company');
    const id = companyId(o.id);
    const { host } = ctx.services;
    if (!host.removeCompany || !host.app.companies) throw new WorkforceError('unavailable', 'Companies are removed only in the desktop app.');
    const entry = seen(ctx).find((item) => item.id === id);
    if (!entry) throw noCompany();
    const folder = companyFolder(host.app, id)!;
    requireCompany(folder);
    if (path.resolve(folder) !== path.resolve(host.app.dataDir)) { // another company leaves by itself: its devices and leave are its own
      await askCompany(ctx, id, START_MS, () => callCompany(folder, 'companies.leave', { id }, { signal: ctx.signal, timeoutMs: LEAVE_MS }));
      return { ok: true as const };
    }
    await ctx.extras.company.leaveAll();
    return { ok: true as const };
  });
  table.add('companies.export', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'exports a company (none = this one; another one exports itself while it runs or rests) into a new folder inside `dir` (none = the Downloads folder of this PC, as a phone asks): a backup (system.backup) plus secrets.csv with the secrets\' values readable (secrets.export), so another Autark opens it with com…',
    properties: { id: { type: ['string', 'null'] }, dir: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const dir = o.dir === undefined || o.dir === null ? path.join(os.homedir(), 'Downloads') : absolute(o, 'dir');
    const entries = seen(ctx);
    const id = o.id === undefined ? undefined : companyId(o.id);
    const entry = id === undefined ? entries.find((item) => item.current) : entries.find((item) => item.id === id);
    if (id !== undefined && !entry) throw noCompany();
    if (!entry || entry.current) requireCompany(ctx.services.host.app.dataDir);
    if (entry && !entry.current) { // another company exports itself: its data and secrets are its own
      const folder = companyFolder(ctx.services.host.app, entry.id)!;
      return callResting(ctx.services.host, { id: entry.id, dir: folder }, 'companies.export', { dir }, { signal: ctx.signal }) as Promise<{ path: string; bytes: number; secrets: number }>;
    }
    const name = entry?.label ?? ctx.services.settings.get().profile?.company ?? '';
    return exportCompany(ctx.services, (folder) => ctx.extras.portability.backup(folder), dir, name);
  });
  table.add('companies.import', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'makes an export (or any backup folder) a new company on this PC; its window opens and its first start puts the data in.',
    properties: { path: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return importCompany(ctx.services, absolute(o, 'path'));
  });
  table.add('companies.open', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'opens a company – id from companies.list, null or none = the first one – or starts a new one (create: true; with an id: that folder name). Its window opens beside this one, which stays open. B-078: `start` with create – \'join\' opens…',
    properties: { id: { type: ['string', 'null'] }, create: { type: ['boolean', 'null'] }, start: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const id = o.id === undefined ? null : companyId(o.id);
    const create = optBool(o, 'create') === true;
    const start = o.start === undefined ? undefined : isCompanyStart(o.start) ? o.start : bad('start', "'new' or 'join'");
    const { host } = ctx.services;
    if (!host.openCompany || !host.app.companies) throw new WorkforceError('unavailable', 'Other companies open only in the desktop app.');
    if ((!create || id !== null) && unseen(ctx, id)) throw create ? new WorkforceError('bad_request', 'Create the company without an id: it gets a folder of its own.') : noCompany();
    if (!create) return host.openCompany({ id });
    return host.openCompany({ id: newForOwnUser(host.app, id, start === 'join' ? start : undefined), create, ...(start ? { start } : {}) });
  });
  table.add('companies.tool', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'runs one agent tool here for an agent of another company on this PC (tools.call with company) and returns its output, values of this company\'s secrets masked; refused where the person is an employee of another firm.',
    properties: {
      name: { type: ['string', 'null'], maxLength: 120 },
      args: { type: ['object', 'null'] },
      agentId: { type: ['string', 'null'], maxLength: 200 },
      agentName: { type: ['string', 'null'], maxLength: 200 },
      runId: { type: ['string', 'null'], maxLength: 200 },
      callId: { type: ['string', 'null'], maxLength: 200 },
      mode: { type: ['string', 'null'], maxLength: 200 },
      from: { type: ['string', 'null'], maxLength: 200 },
      folder: { type: ['string', 'null'], maxLength: 200 },
      proof: { type: ['string', 'null'], maxLength: 200 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', "companies.tool carries another company's tool calls on this PC over loopback; a phone or browser asks an agent instead.");
    const o = input(params);
    const call = {
      name: text(o, 'name', { max: 120 }), args: optObj(o, 'args') ?? {}, agentId: text(o, 'agentId', { max: 200 }), agentName: optText(o, 'agentName', { max: 200 }),
      runId: text(o, 'runId', { max: 200 }), callId: optText(o, 'callId', { max: 200 }), mode: optText(o, 'mode', { max: 200 }), from: optText(o, 'from', { max: 200 }),
      folder: words(o.folder), proof: words(o.proof), // an empty one proves nothing, like a wrong one: one answer (root/company-caller.ts)
    };
    return runCompanyTool(ctx.services, call, ctx.signal);
  });
}

/** Main's own port, never the company window or a trusted agent. Only main knows the picker's selection. */
function pickerHost(ctx: HandlerContext) {
  const { scope } = ctx;
  if (!scope || scope.kind !== 'owner' || !fromMain(scope) || scope.person !== true || scope.desktop !== undefined
    || scope.agentId !== undefined || scope.agentName !== undefined || scope.guest !== undefined) {
    throw new WorkforceError('forbidden', 'Choose a user in the desktop app.');
  }
  const { host } = ctx.services;
  if (!host.app.companies) throw new WorkforceError('unavailable', 'Local profiles are unavailable on this PC.');
  return host;
}

function pickerCard({ id, name, photo }: LocalProfile): LocalUserCard {
  return { id, name, ...(photo ? { photo } : {}) };
}

function pickerHome(app: App, profileId: string): LocalUserHome {
  const { profile, companies } = openLocalUser(app, profileId);
  const home = companies.find(entry => entry.home && !entry.loading && homeIn(companyFolder(app, entry.id)!)?.user === profileId);
  return {
    ...(home ? { home: home.id } : {}),
    profile: pickerCard(profile),
    companies: companies.filter((entry) => !entry.home && !entry.loading).map(({ id, label, created }) => ({ id, label, ...(created !== undefined ? { created } : {}) })),
  };
}

/** A row may have changed since main showed it. The first folder needs the same check as any other. */
function stillListed(app: App, profileId: string, id: string | null): boolean {
  const home = openLocalUser(app, profileId);
  if (!home.companies.some((entry) => entry.id === id && !entry.home && !entry.loading)) return false;
  const dir = companyFolder(app, id);
  if (!dir) return false;
  try {
    const owner = verifiedBindings(app)(dir)?.id;
    return !!owner && oneLocalUser(app, owner, profileId) && !statFile(path.join(dir, REMOVED_FILE));
  } catch { return false; }
}

function registerLocalUsers(table: HandlerTable): void {
  const profileId = { type: 'string', minLength: 1, maxLength: 36 };
  table.add('localUsers.list', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Users in the desktop picker (main only).',
    properties: {}, additionalProperties: false,
  } }, (_params, ctx) => {
    const { app } = pickerHost(ctx);
    return { users: listLocalUsers(app).map(pickerCard) };
  });
  table.add('localUsers.create', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Add a local user without creating a company (main only).',
    properties: { name: { type: 'string', minLength: 1, maxLength: 120 }, photo: { type: 'string', maxLength: 48000 } },
    required: ['name'], additionalProperties: false,
  } }, (params, ctx) => {
    const { app } = pickerHost(ctx);
    const created = createLocalUser(app, params.name, params.photo);
    return pickerHome(app, created.id);
  });
  table.add('localUsers.link', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Open My ID in a fresh user home, or resume a selected home (main only).',
    anyOf: [
      { type: 'object', properties: { setup: { type: 'boolean' } }, required: ['setup'], additionalProperties: false },
      { type: 'object', properties: { profileId, home: { type: ['string', 'null'], minLength: 1, maxLength: 40 }, setup: { const: true } },
        required: ['profileId', 'home'], additionalProperties: false },
    ],
  } }, (params, ctx) => {
    const host = pickerHost(ctx);
    if (!host.openCompany) throw new WorkforceError('unavailable', 'Open a user in the desktop app.');
    if (!('profileId' in params)) return host.openCompany({ id: linkHome(host.app, params.setup) });
    const id = companyId(params.home);
    if (pickerHome(host.app, params.profileId).home !== id) throw new WorkforceError('not_found', 'Choose a listed user.');
    if (params.setup) resumeLinkSetup({ ...host.app, dataDir: companyFolder(host.app, id)! }, params.profileId);
    return host.openCompany({ id });
  });
  table.add('localUsers.home', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'The selected user and their companies here (main only).',
    properties: { profileId }, required: ['profileId'], additionalProperties: false,
  } }, (params, ctx) => pickerHome(pickerHost(ctx).app, params.profileId));
  table.add('localUsers.open', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Open a listed company of the selected user (main only).',
    properties: { profileId, id: { type: ['string', 'null'], minLength: 1, maxLength: 40 } },
    required: ['profileId', 'id'], additionalProperties: false,
  } }, (params, ctx) => {
    const host = pickerHost(ctx);
    if (!host.openCompany) throw new WorkforceError('unavailable', 'Other companies open only in the desktop app.');
    const id = companyId(params.id);
    if (!stillListed(host.app, params.profileId, id)) throw new WorkforceError('not_found', 'Choose a listed company.');
    return host.openCompany({ id });
  });
  table.add('localUsers.start', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Start a new company or Connect for the selected user (main only).',
    anyOf: [
      { type: 'object', properties: { profileId, company: { type: 'string', minLength: 1, maxLength: 200 } },
        required: ['profileId', 'company'], additionalProperties: false },
      { type: 'object', properties: { profileId, start: { type: 'string', enum: ['join'] }, code: { type: 'string', minLength: 1, maxLength: 200 } },
        required: ['profileId', 'start', 'code'], additionalProperties: false },
    ],
  } }, (params, ctx) => {
    const host = pickerHost(ctx);
    if (!host.openCompany) throw new WorkforceError('unavailable', 'Other companies open only in the desktop app.');
    // Main already looked up Connect. Both paths recheck the selected profile when reserving its new folder.
    const join = 'start' in params;
    const id = join
      ? joinForLocalUser(host.app, { profileId: params.profileId, start: 'join', code: pairText(pairCode(input(params), 'code')) })
      : createForLocalUser(host.app, params);
    return host.openCompany({ id, create: true, start: join ? 'join' : 'new' });
  });
}
