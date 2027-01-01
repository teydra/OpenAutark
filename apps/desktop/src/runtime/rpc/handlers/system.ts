// RPC handlers: system info/resources/restart, event subscriptions, settings, UI state
// (drafts of all chats with their files – B-082 – + the last open chat). settings.update from a phone/browser of the owner
// (Einfach-Runde 2, owner 30.11.2026: the rules apply to everyone): over a secure transport every section, like the owner's
// window – the PC's own preferences too (login item, automatic update download, keeping the PC awake; main applies them on
// change); over plain LAN http only the look and notifications (PLAIN_SECTIONS), never what changes the PC itself.
// system.root (B-044; 16.11.2026 for the owner and the phone's pane on a secure transport; B-081 `device`: that linked CEO PC's, without notices): where <data> and its generated
// map README.md are (the map written when missing),
// plus the settings file's quiet notice. B-080: system.install (owner) installs a build the way an update does;
// system.prepareRestart carries the update's version (`to`), so the next start can say whether it landed; since 16.11.2026
// it answers main's own link only (security.ts fromMain) – every other caller hears that system.install is its way.
// system.info, settings.get and ui.state answer people of the organisation too (point 22, one handler): version and
// platform without this PC's folder, defaults with their name (people/perspective.ts), no drafts (theirs stay in their browser).
// Owns: param checks and scope rules for these methods. Never: business logic – it delegates
// to extras.system, the settings service and the chat service.

import { WorkforceError } from '../../../shared/errors.ts';
import type { Attachment } from '../../../shared/model/chat.ts';
import path from 'node:path';
import { securityOf, type RootInfo, type SettingsPatch } from '../../../shared/model/system.ts';
import { ROOT_README } from '../../root/layout.ts';
import '../../contracts/open-fs.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import { json } from '../../db/database.ts';
import { attachedSecrets } from '../../secrets/chat-capture.ts';
import { restartRuntime, restoreStatus } from '../../portability/service.ts';
import { installBuild } from '../../system/install-record.ts'; // B-080
import { updateOn } from '../../devices/sync/update.ts'; // 19.11.2026
import { takesCompanyCard } from '../../devices/company-card.ts';
import { claimByHand } from '../../remote/profile-pc.ts';
import { id, input, isIdLike, optBool, optText, text } from '../params.ts';
import { onDevice } from './files-path.ts'; // B-081: system.root of a linked CEO PC
import { systemEnvironment } from '../../settings/defaults.ts';
import { fromMain } from './security.ts'; // 16.11.2026: system.prepareRestart answers main's own link only
import { leaveHome } from '../../onboarding/user-home.ts';
import { actingAs, actorOf, readSecurityChanges } from '../../settings/security-log.ts'; // 16.11.2026: Settings › Security's change log
import { topicsOf } from '../scopes.ts';
import { actorOf as callerOf, mayHear, personOf, stillHere, topicLimit } from '../actor.ts';
import { checkChatTarget } from '../chat-target.ts';
import { personSettings, personSystemInfo } from '../../people/perspective.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { settingsReply } from '../settings-reply.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { paidPart, settingsNeed } from '../../security/rpc-needs.ts';
import { asideScope, clickDue, tapRefusal } from '../../security/person-click.ts';
import { endFullAutark } from '../../security/full-autark.ts';
import { refuseOnMemberPc } from '../../security/pc-security.ts';
import { offerMoment } from '../../offers/offers.ts';
import { SETTINGS_SCOPE, scopeOf } from '../../../shared/model/settings-scope.ts';

/** A language tag for speech recognition ("de_AT" → "de-AT", extensions dropped), or null for the phone's own. */
export function speechTag(value: unknown): string | null {
  const raw = typeof value === 'string' && value.length <= 64 ? value.trim().replaceAll('_', '-') : '';
  if (!raw || !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(raw)) return null;
  try {
    const locale = new Intl.Locale(raw); // baseName excludes extensions/private-use parameters not needed for recognition
    return !locale.language || locale.language === 'und' ? null : locale.baseName;
  } catch {
    return null;
  }
}

/** The settings sections a phone/browser changes over plain LAN http (over a secure transport: every section). */
const PLAIN_SECTIONS: ReadonlySet<string> = new Set(['preferences', 'notifications']);
/** The preferences that belong to the PC itself (login item, keeping it awake …): over a secure transport only. */
const PC_PREFERENCES: ReadonlySet<string> = new Set(Object.keys(SETTINGS_SCOPE.preferences).filter((key) => scopeOf(`preferences.${key}`) === 'device'));
const MAX_TOPICS = 256;
const MAX_DRAFT = 100_000;
/** The answer to every caller of system.prepareRestart but main's own link – read by the agent whose script called it. */
export const PREPARE_RESTART_MAIN_ONLY = "system.prepareRestart is the desktop updater's own step right before it stops the app. "
  + 'To install a build I call system.install: it pauses the work, installs and restarts the app the way an update does, and the next start tells me whether it landed.';
const UI_KV = { ns: 'ui', key: 'lastConversationId' };

/**
 * Remembers the chat the human used last (ui.state → reopen it after a restart; the phone's bubble sends its line there,
 * task_cxs4s3pt 26.11.2026). Only the person moves it – their window (owner scope with `person`) or their phone or
 * browser; an agent's own wf and a plain launch token (any shell on this PC) read chats without moving it.
 */
export function rememberConversation(ctx: Pick<HandlerContext, 'services' | 'scope'>, conversationId: string): void {
  const { services } = ctx;
  if (!isPersonScope(ctx.scope)) return;
  try {
    const kv = new KvRepo(services.db);
    if (kv.get<string>(UI_KV.ns, UI_KV.key) !== conversationId) kv.set(UI_KV.ns, UI_KV.key, conversationId, services.clock.now());
  } catch (error) {
    services.log.warn('could not store the last conversation', { error: String(error) });
  }
}

/**
 * events.subscribe for every caller (point 22: one handler – the owner, a phone, a person of the organisation):
 * a person's token must still hold, and only topics this caller can ever hear are kept (rpc/actor.ts).
 */
function subscribe(params: unknown, ctx: HandlerContext): { ok: true } {
  stillHere(ctx);
  const wanted = topicsOf(params, topicLimit(ctx)).filter((topic) => mayHear(ctx, topic)); // others can never deliver
  const fresh = wanted.filter((topic) => !ctx.topics.has(topic));
  if (ctx.topics.size + fresh.length > MAX_TOPICS) throw new WorkforceError('conflict', 'Too many subscriptions on this connection.');
  for (const topic of fresh) ctx.topics.add(topic);
  return { ok: true };
}

/** A phone can still have Settings open from before this PC joined. Sending the same card back is not an edit. */
function checkCompanyCard({ db, settings }: RuntimeServices, profile: SettingsPatch['profile'] | null): void {
  if (profile !== null && profile?.company === undefined && profile?.logoFileId === undefined && profile?.agentPortraits === undefined) return;
  if (!takesCompanyCard(db)) return;
  const current = (settings.latest?.() ?? settings.get()).profile;
  const rename = (profile === null || profile?.company !== undefined) && (profile?.company ?? '') !== current.company;
  const logo = (profile === null || profile?.logoFileId !== undefined) && (profile?.logoFileId ?? null) !== (current.logoFileId ?? null);
  if (rename || logo) {
    throw new WorkforceError('forbidden', 'A CEO changes the company name and logo in Settings on their device.', {
      details: { section: 'profile', key: rename ? 'company' : 'logoFileId', memberPc: true },
    });
  }
  if ((profile === null || profile?.agentPortraits !== undefined) && (profile?.agentPortraits ?? true) !== (current.agentPortraits ?? true)) {
    throw new WorkforceError('forbidden', 'A CEO chooses in Settings on their device whether agents make their own portrait.', {
      details: { section: 'profile', key: 'agentPortraits', memberPc: true },
    });
  }
}

function updateSettings(params: unknown, ctx: HandlerContext) {
  const patch = input(params) as SettingsPatch;
  if (ctx.scope.kind === 'device' && ctx.scope.secure !== true) {
    for (const section of Object.keys(patch)) {
      if (!PLAIN_SECTIONS.has(section)) throw new WorkforceError('forbidden', 'Open the HTTPS address to change this; over plain LAN http only the look and notifications change.', { details: { section, needsSecure: true } });
    }
    const prefs = patch.preferences;
    for (const key of prefs && typeof prefs === 'object' ? Object.keys(prefs) : []) {
      if (PC_PREFERENCES.has(key)) throw new WorkforceError('forbidden', 'This setting changes the PC; open the HTTPS address or use the paired phone app to change it.', { details: { section: 'preferences', key, needsSecure: true } });
    }
  }
  // 16.11.2026: the Security tab's two settings are logged with the caller (settings/security-log.ts)
  const { services } = ctx;
  const refused = tapRefusal(ctx.scope); // the guard looks at owner sessions only
  if (refused && clickDue(paidPart(patch as Record<string, unknown>).click, services.settings)) throw new WorkforceError('forbidden', refused);
  if (!isPersonScope(ctx.scope) && (patch.profile === null || ['deviceUse', 'companyNote'].some((key) => Object.hasOwn(patch.profile ?? {}, key))) && securityOf(services.settings.get()).mode === 'secure') {
    throw new WorkforceError('forbidden', 'Only Trust AI agents can change the device note and the company note.');
  }
  if ((patch.calls === null || Object.hasOwn(patch.calls ?? {}, 'roomDefaults')) && (!isPersonScope(ctx.scope) || asideScope(ctx.scope) || takesCompanyCard(services.db))) {
    throw new WorkforceError('forbidden', 'Only a CEO can set entry for new meetings on a company device.');
  }
  checkCompanyCard(services, patch.profile);
  if (patch.onboarding?.step && patch.onboarding.step !== 'tour' && services.host.app) claimByHand(services.host.app); // the first run goes on: this folder is the person's
  refuseOnMemberPc(services, patch); // 2.1.83: on a member's PC the section but pcUse, and the company note, are a CEO's word (security/pc-security.ts)
  const by = actorOf(ctx.scope, { person: () => services.settings.get().profile.name || 'The owner', agent: (agentId) => services.org.get(agentId)?.name });
  const mode = securityOf(services.settings.get()).mode;
  const update = (home = false) => actingAs(by, patch, () => services.settings.update(patch, { whole: home }));
  const updated = patch.onboarding?.step === 'done' ? leaveHome(services.db, update) : update();
  if (securityOf(services.settings.get()).mode !== mode) endFullAutark(services, services.clock.now()); // it was signed for the mode before
  return settingsReply(updated, ctx.scope);
}

/** B-044 system.root: <data>, the workspace, the map (written now when it is missing) and the settings file's quiet notice. */
function rootInfo(services: RuntimeServices): RootInfo {
  services.rootMaps?.writeRoot();
  const notice = services.settings.notice?.();
  return { path: services.paths.data, workspace: services.paths.workspace, readme: path.join(services.paths.data, ROOT_README), ...(notice ? { notices: [notice] } : {}) };
}

type UiState = { drafts: Record<string, string>; draftRefs: Record<string, string>; secretDrafts?: Record<string, string[]>; draftFiles?: Record<string, Attachment[]>; lastConversationId?: string };

function uiState(ctx: HandlerContext, boundDrafts: boolean): UiState {
  const { db } = ctx.services;
  const drafts: Record<string, string> = {};
  const draftRefs: Record<string, string> = {};
  const rows = db.all<{ conversation_id: string; chat_ref: string | null; text: string; secret_ids: string; attachments: string }>(
    `SELECT d.conversation_id, d.chat_ref, d.text, d.secret_ids, d.attachments FROM drafts d JOIN conversations c ON c.id = d.conversation_id
     WHERE c.archived_at IS NULL AND (d.chat_ref IS NULL OR d.chat_ref = c.chat_ref)
       AND (d.text != '' OR d.secret_ids != '[]' OR d.attachments != '[]') ORDER BY d.updated_at DESC`,
  );
  const secretDrafts: Record<string, string[]> = {};
  const draftFiles: Record<string, Attachment[]> = {}; // B-082: a kept take in a draft comes back after a reload
  for (const row of rows) {
    // A reference-aware client needs a complete view, including deletions. Legacy rows stay for older clients only.
    if (boundDrafts && !row.chat_ref) continue;
    if (row.text) drafts[row.conversation_id] = row.text;
    if (row.chat_ref) draftRefs[row.conversation_id] = row.chat_ref;
    const refs = json<string[]>(row.secret_ids, []);
    if (refs.length) secretDrafts[row.conversation_id] = refs;
    const files = draftAttachments(json<unknown>(row.attachments, []));
    if (files.length) draftFiles[row.conversation_id] = files;
  }
  const last = new KvRepo(db).get<string>(UI_KV.ns, UI_KV.key);
  const result: UiState = { drafts, draftRefs };
  if (Object.keys(secretDrafts).length) result.secretDrafts = secretDrafts;
  if (Object.keys(draftFiles).length) result.draftFiles = draftFiles;
  if (typeof last === 'string' && ctx.services.chats.get(last) && !ctx.services.chats.get(last)!.archivedAt) result.lastConversationId = last;
  return result;
}

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);

/** Draft attachments are a UI convenience: malformed entries are dropped, not rejected. */
function draftAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  const out: Attachment[] = [];
  for (const entry of value.slice(0, 20)) {
    const a = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if (!isIdLike(a.fileId) || typeof a.name !== 'string' || typeof a.mime !== 'string') continue;
    const attachment: Attachment = { fileId: a.fileId, name: a.name.slice(0, 200), mime: a.mime.slice(0, 120), size: num(a.size) ?? 0 };
    for (const key of ['width', 'height', 'durationMs'] as const) {
      const value = num(a[key]);
      if (value !== undefined) attachment[key] = value;
    }
    out.push(attachment);
  }
  return out;
}

export function register(table: HandlerTable): void {
  table.add('system.info', { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, async (_params, ctx) => {
    const person = personOf(ctx);
    const info = await ctx.extras.system.info();
    return person ? personSystemInfo(info) : info; // a person's app: version and platform, never this PC's data folder
  });
  table.add('system.resources', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => ctx.extras.system.resources());
  table.add('system.restartReadiness', { agent: 'open', secure: true, params: { type: 'object', description: 'may the app restart now without losing work?', properties: {} } }, (_params, ctx) => ctx.extras.system.restartReadiness());
  table.add('system.restReadiness', { agent: 'setup', secure: true, params: { type: 'object', description: 'what keeps this company awake while its window is closed (main/company-rest.ts); main asks it for itself; `still`: at its last look nothing kept it awake', properties: { still: { type: ['boolean', 'null'] } } } }, (params, ctx) => {
    if (!fromMain(ctx.scope)) throw new WorkforceError('forbidden', "system.restReadiness is the desktop app's own question before a still company ends itself.");
    return ctx.extras.system.restReadiness(input(params).still === true);
  });
  table.add('system.prepareRestart', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'pause new wakes, checkpoint runs, flush WAL before quitAndInstall. `cancel: true` resumes when the restart did not happen after all. B-080: `to` – the version the update brings; the next start says whether it landed (system/install-record.ts…',
    properties: { cancel: { type: ['boolean', 'null'] }, to: { type: ['string', 'null'], maxLength: 64 } },
  } }, async (params, ctx) => {
    // 16.11.2026: an agent's update script paused its own company here and the pause cut off the agent's turn with it.
    if (!fromMain(ctx.scope)) throw new WorkforceError('forbidden', PREPARE_RESTART_MAIN_ONLY);
    const o = input(params);
    await ctx.extras.system.prepareRestart(optBool(o, 'cancel'), optText(o, 'to', { max: 64 })); // B-080: the update's version
    return { ok: true };
  });
  // B-080: a build installed the way an update installs (system/install-record.ts installBuild; owner only: this PC's program).
  table.add('system.install', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'installs the Autark build `installer` (the Setup .exe of `npm run package`, an AppImage on Linux) on this PC the way an update installs: every running turn ends cleanly, the installer runs, the new version starts and says at its start whet…',
    properties: { installer: { type: ['string', 'null'], maxLength: 1024 } },
  } }, async (params, ctx) => {
    const record = await installBuild(ctx.services, text(input(params), 'installer', { max: 1024 }));
    return { ok: true, from: record.from, ...(record.to ? { to: record.to } : {}) };
  });

  // Feedback 1b136d01 (19.11.2026): this PC's Update button, or with `device` a linked own PC's – the official update only.
  table.add('system.update', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'this PC\'s Update button, or (device) a linked own PC\'s – what its updater said (E4). Owner scope.',
    properties: { device: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => {
    const o = input(params);
    const device = o.device === undefined ? undefined : id(o, 'device');
    return updateOn(ctx.services, device);
  });

  const TOPICS = { type: 'object', description: 'The topics to hear (subscribe) or stop hearing (unsubscribe); a caller keeps only those it may hear.', properties: { topics: { type: ['array', 'null'] } } };
  table.add('events.subscribe', { agent: 'open', person: 'member', params: TOPICS }, (params, ctx) => subscribe(params, ctx));
  table.add('events.unsubscribe', { agent: 'open', person: 'member', params: TOPICS }, (params, ctx) => {
    for (const topic of topicsOf(params, MAX_TOPICS)) ctx.topics.delete(topic); // releasing is free: an older phone drops all its page topics in one call
    return { ok: true };
  });

  // CEO 20.12.2026: no language setting – the Bubble hears in this PC's display language (null: the phone's own).
  table.add('todos.speechLanguage', { agent: 'open', params: { type: 'object', description: 'The Android To-do Bubble only needs the language to hear speech in: this PC\'s display language.', properties: {} } }, () => ({ language: speechTag(systemEnvironment().locale) }));
  table.add('settings.get', { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, (_params, ctx) => {
    const person = personOf(ctx);
    const settings = ctx.services.settings.get();
    return person ? personSettings(settings, person) : settingsReply(settings, ctx.scope); // a person's app: defaults with their name, never the owner's setup
  });
  table.add('settings.update', { agent: settingsNeed, params: {
    type: 'object',
    properties: {
      profile: { type: ['object', 'null'] },
      preferences: { type: ['object', 'null'] },
      notifications: { type: ['object', 'null'] },
      voice: { type: ['object', 'null'] },
      routing: { type: ['object', 'null'] },
      onboarding: { type: ['object', 'null'] },
      pwa: { type: ['object', 'null'] },
      devices: { type: ['object', 'null'] },
      library: { type: ['object', 'null'] },
      providers: { type: ['object', 'null'] },
      security: { type: ['object', 'null'] },
      apps: { type: ['object', 'null'] },
      day: { type: ['object', 'null'] },
      calendar: { type: ['object', 'null'] },
      lifecycle: { type: ['object', 'null'] },
      ai: { type: ['object', 'null'] },
    },
  } }, (params, ctx) => updateSettings(params, ctx));
  table.add('settings.securityLog', { agent: 'open', params: {
    type: 'object',
    description: 'Settings › Security\'s change log – who changed the security mode, a switch or a topic text, when, old → new (newest first).',
    properties: {},
  } }, (_params, ctx) => readSecurityChanges(new KvRepo(ctx.services.db)));

  table.add('ui.opened', { agent: 'open', params: { type: 'object', description: 'the person just opened the app: Autark may show them one offer (browser passwords) if this is a quiet moment', properties: {} } }, (_params, ctx) => {
    if (isPersonScope(ctx.scope)) offerMoment(ctx.services);
    return { ok: true };
  });
  table.add('ui.state', { agent: 'open', person: 'member', params: {
    type: 'object', properties: { boundDrafts: { type: 'boolean' } },
  } }, (params, ctx) => (personOf(ctx) ? { drafts: {} } : uiState(ctx, !!params && params.boundDrafts === true))); // a person's drafts stay in their browser
  table.add('ui.saveDraft', { agent: 'open', params: {
    type: 'object',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      chatRef: { type: 'string' },
      text: { type: ['string', 'null'] },
      attachments: { type: ['array', 'null'] },
      secrets: { type: ['array', 'null'] },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const draft = text(o, 'text', { max: MAX_DRAFT, allowEmpty: true, multiline: true });
    const who = callerOf(ctx);
    if (who.others(conversationId)) who.reads(conversationId); // what they type stays here; a chat they do not have is not found
    checkChatTarget(ctx.services, conversationId, params.chatRef);
    // An old client sent only a number: never stamp its draft with the present occupant's identity.
    ctx.services.chats.saveDraft(conversationId, draft, draftAttachments(o.attachments), attachedSecrets(ctx.services, conversationId, o.secrets), params.chatRef ?? '');
    rememberConversation(ctx, conversationId);
    if (draft && isPersonScope(ctx.scope)) ctx.extras.system.personTyped(); // 2.1.190: no update restarts Autark while they type, on whichever device
    return { ok: true };
  });

  // MM7: Settings › About › Backup – the restore's state and the in-app restart (paths and the runtime of this PC; 16.11.2026
  // the owner's own phone on a secure transport too, like system.backup).
  table.add('system.restoreStatus', { agent: 'open', secure: true, params: { type: 'object', description: 'the backup this company was opened from, canRestart. Owner scope.', properties: {} } }, (_params, ctx) => restoreStatus(ctx.services));
  table.add('system.restartRuntime', { agent: 'setup', secure: true, params: { type: 'object', description: 'the host restarts the runtime; \'unavailable\' headless. Owner scope.', properties: {} } }, (_params, ctx) => restartRuntime(ctx.services));
  // B-044: where <data> and its generated README.md map are (paths of this PC – 16.11.2026 for whoever reads its paths:
  // the owner and the phone's pane on a secure transport). B-081: with `device` that
  // linked CEO PC's (files.path 'root', devices/sync/paths.ts) – the new-tab page's Files cell of that PC.
  table.add('system.root', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'where `<data>` and its map are (Settings › About "Autark folder"); B-081 `device`: that linked CEO PC\'s.',
    properties: { device: { type: ['string', 'null'] } },
  } }, (params, ctx) => onDevice(ctx, params, 'root', async () => rootInfo(ctx.services)));
}
