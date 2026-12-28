// RPC handlers: incoming phone and app calls in Meetings. appCalls.report and .here come only from a linked phone app (secure
// transport, a paired phone row with its key) and count for that phone's own person. list, choose, set, helper and act are the
// person's own window or device, and act only for the call of the one who asks. No agent and no guest reaches any of them; an
// agent changes the switches only with the tool call.apps (tools/builtin/call-apps.ts).
// Owns: param checks and who is asking. Never: decides what a call becomes (calls/app/).

import '../../../shared/api/methods-app-calls.ts';
import { APP_CALL_ACTIONS, APP_CALL_MAX, APP_CALL_MODES, APP_CALL_STATES, APP_CALL_TALK } from '../../../shared/model/app-calls.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { callChoice, callHelper, helperSettings, setChoice, setHelper } from '../../calls/app/helper.ts';
import { appCallsOf } from '../../calls/app/meetings.ts';
import { callExceptions, listRules, sawWatch, setRule } from '../../calls/app/rules.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { personOf } from '../../devices/phones/whose.ts';
import { actorOf } from '../actor.ts';
import { input, onlyKeys, oneOf, optBool, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const refused = (): never => { throw new WorkforceError('forbidden', 'Only the person’s own window or phone can do this.'); };

/** Whose phone or window asks: 'human' is this PC's user, else the other person's id. */
function askerOf(ctx: HandlerContext): string {
  const { scope } = ctx;
  if (scope.kind === 'person') return actorOf(ctx).id;
  if (scope.kind === 'owner') return scope.person && !scope.agentId && !scope.guest ? HUMAN_ID : refused();
  if (scope.kind !== 'device') return refused();
  const whose = personOf({ db: ctx.services.db, numbers: () => ctx.services.numbers }, scope.deviceId);
  if (whose === undefined) return refused();
  return whose === '' ? HUMAN_ID : whose;
}

/** The phone app itself: a paired phone with its own key on a secure transport, never a browser. */
function phoneOf(ctx: HandlerContext): string {
  const { scope } = ctx;
  const link = scope.kind === 'device' || scope.kind === 'person' ? scope : undefined;
  const record = link?.secure === true ? new DevicesRepo(ctx.services.db).get(link.deviceId) : undefined;
  if (!record?.publicKey || record.revokedAt || record.kind !== 'phone') throw new WorkforceError('forbidden', 'Only the phone app reports calls.');
  return record.id;
}

const KEYS = ['key', 'call', 'app', 'label', 'caller', 'state', 'incoming'] as const;
/** How many calls one phone can say it shows at once. */
const HERE_MAX = 100;

export function register(table: HandlerTable): void {
  table.add('appCalls.report', {
    agent: 'open', secure: true, person: 'member', personSecure: true,
    params: {
      type: 'object',
      properties: {
        key: { type: 'string' }, call: { type: 'string' }, app: { type: 'string' }, label: { type: 'string' },
        caller: { type: 'string' }, state: { type: 'string', enum: [...APP_CALL_STATES] }, incoming: { type: 'boolean' },
      },
      required: ['key', 'call', 'app', 'label', 'state'], additionalProperties: false,
    },
  }, (params, ctx) => {
    const phone = phoneOf(ctx);
    const o = input(params);
    onlyKeys(o, KEYS);
    const caller = optText(o, 'caller', { max: APP_CALL_MAX.caller, allowEmpty: true })?.trim();
    const incoming = optBool(o, 'incoming');
    sawWatch(ctx.services, phone);
    return appCallsOf(ctx.services).report(askerOf(ctx), phone, {
      key: text(o, 'key', { max: APP_CALL_MAX.key }),
      call: text(o, 'call', { max: APP_CALL_MAX.call }),
      app: text(o, 'app', { max: APP_CALL_MAX.app }),
      label: text(o, 'label', { max: APP_CALL_MAX.label }),
      ...(caller === undefined ? {} : { caller }),
      state: oneOf(o, 'state', APP_CALL_STATES),
      ...(incoming ? { incoming } : {}),
    });
  });

  table.add('appCalls.here', {
    agent: 'open', secure: true, person: 'member', personSecure: true,
    params: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } } }, required: ['keys'], additionalProperties: false },
  }, (params, ctx) => {
    const phone = phoneOf(ctx);
    const o = input(params);
    onlyKeys(o, ['keys']);
    const { keys } = o;
    if (!Array.isArray(keys) || keys.length > HERE_MAX || !keys.every((key) => typeof key === 'string')) {
      throw new WorkforceError('bad_request', `keys must be a list of at most ${HERE_MAX} texts.`);
    }
    sawWatch(ctx.services, phone);
    appCallsOf(ctx.services).here(phone, keys as string[]);
  });

  table.add('appCalls.list', {
    agent: 'person', person: 'member',
    params: { type: 'object', properties: {}, additionalProperties: false },
  }, (_params, ctx) => {
    const person = askerOf(ctx);
    const settings = helperSettings(ctx.services, person);
    const choice = callChoice(ctx.services, person);
    return { apps: listRules(ctx.services, person, settings.helperId), ...settings, choice, exceptions: callExceptions(ctx.services, person, choice, settings.helperId) };
  });

  table.add('appCalls.choose', {
    agent: 'person', person: 'member',
    params: { type: 'object', properties: { choice: { type: 'string' } }, required: ['choice'], additionalProperties: false },
  }, (params, ctx) => {
    const person = askerOf(ctx);
    const o = input(params);
    onlyKeys(o, ['choice']);
    const choice = text(o, 'choice', { max: 128 });
    if (choice !== 'off' && choice !== 'me' && !ctx.secure) throw new WorkforceError('forbidden', 'Choose an agent on a secure connection.');
    setChoice(ctx.services, person, choice);
    appCallsOf(ctx.services).settingsChanged(person);
  });

  table.add('appCalls.helper', {
    agent: 'person', secure: true,
    params: { type: 'object', properties: { agentId: { type: 'string' } }, required: ['agentId'], additionalProperties: false },
  }, (params, ctx) => {
    const person = askerOf(ctx);
    const o = input(params);
    onlyKeys(o, ['agentId']);
    const agentId = text(o, 'agentId', { max: 128, allowEmpty: true });
    if (agentId) setChoice(ctx.services, person, agentId);
    else setHelper(ctx.services, person, agentId);
    appCallsOf(ctx.services).settingsChanged(person);
  });

  table.add('appCalls.set', {
    agent: 'person', person: 'member',
    params: {
      type: 'object',
      properties: { app: { type: 'string' }, mode: { type: 'string', enum: [...APP_CALL_MODES] }, title: { type: 'string' } },
      required: ['app', 'mode'], additionalProperties: false,
    },
  }, (params, ctx) => {
    const person = askerOf(ctx);
    const o = input(params);
    onlyKeys(o, ['app', 'mode', 'title']);
    const helperId = callHelper(ctx.services, person);
    const mode = oneOf(o, 'mode', APP_CALL_MODES);
    if (mode === 'agent' && (!ctx.secure || !helperId)) {
      throw new WorkforceError('forbidden', 'Choose a call agent on a secure connection first.');
    }
    setRule(ctx.services, person, text(o, 'app', { max: APP_CALL_MAX.app }), mode, optText(o, 'title', { max: APP_CALL_MAX.title, allowEmpty: true }));
    appCallsOf(ctx.services).settingsChanged(person);
    return { apps: listRules(ctx.services, person, helperId) };
  });

  table.add('appCalls.act', {
    agent: 'person', secure: true, person: 'member', personSecure: true,
    params: {
      type: 'object',
      properties: { meetingId: { type: 'string' }, action: { type: 'string', enum: [...APP_CALL_ACTIONS, ...APP_CALL_TALK] } },
      required: ['meetingId', 'action'], additionalProperties: false,
    },
  }, async (params, ctx) => {
    const person = askerOf(ctx);
    const o = input(params);
    onlyKeys(o, ['meetingId', 'action']);
    await appCallsOf(ctx.services).act(person, text(o, 'meetingId', { max: 64 }), oneOf(o, 'action', [...APP_CALL_ACTIONS, ...APP_CALL_TALK]));
  });
}
