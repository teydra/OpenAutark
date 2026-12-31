// RPC handlers: Moonwalk for the person (shared/model/moonwalk.ts). They start a job of their own in the PC's side panel, in
// the PC's programs (its words decide which: computer/moon-place.ts) or, from Autark's app on a phone, on that phone; see what every running job does at this moment, an agent's too, and stop
// it. The owner's phone reaches them over a secure transport and works the same panel. An agent has its own tool for this (browser.moonwalk), with its own gates: these calls
// skip them because the person sits in front of the job, so they are the person's alone in every mode.
// Owns: the param checks and who may call. Never: runs a job (browser/, computer/ and phone/moon-person.ts) or keeps the list (browser/moon-live.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { moonLiveOf } from '../../browser/moon-live.ts';
import { startPersonMoon } from '../../browser/moon-person.ts';
import { dropAhead, hearAhead, listPrograms } from '../../computer/moon-ahead.ts';
import { glanceAhead } from '../../computer/moon-early.ts';
import { startPcMoon } from '../../computer/moon-person.ts';
import { PC_RULES } from '../../computer/moon-rules.ts';
import { placeNow } from '../../computer/moon-place.ts';
import { maybePart, startInParts } from '../../computer/moon-start.ts';
import { overAfter } from '../../moonwalk/cut.ts';
import { moonMarksOf } from '../../moonwalk/marks.ts';
import { PC_PLACE, wordFell, wordsTaken } from '../../moonwalk/still-speaking.ts';
import { canMoon, warmMoon } from '../../moonwalk/warm.ts';
import { appAhead, keepApps } from '../../phone/moon-ahead.ts';
import { startPhoneMoon } from '../../phone/moon-person.ts';
import { PHONE_RULES } from '../../phone/moon-rules.ts';
import { callerDeviceName } from '../device-name.ts';
import { input, oneOf, onlyKeys, optBool, optId, optNum, optOneOf, optStrings, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { openInPane, personsTabs } from './side-view.ts';

const NONE = { type: 'object', properties: {}, additionalProperties: false } as const;

/** The phone a call comes from: the paired one, or the one this runtime itself lives on (Autark's Linux on a phone). */
function callersPhone(ctx: HandlerContext): { id: string; name: string } {
  const { scope, services } = ctx;
  if (scope.kind === 'device') return { id: scope.deviceId, name: callerDeviceName(ctx) ?? 'this phone' };
  const own = services.host.noScreen ? services.phones?.here?.().app ?? [] : [];
  if (own.length !== 1) throw new WorkforceError('bad_request', 'A job for a phone starts in Autark on that phone.');
  return { id: own[0]!, name: services.devices.list().find((device) => device.id === own[0])?.name ?? 'this phone' };
}

export function register(table: HandlerTable): void {
  table.add('moonwalk.state', { agent: 'person', secure: true, params: {
    ...NONE, description: 'The Moonwalk jobs this PC runs right now, in a browser tab, a program or on a phone, and how the person\'s own ended.',
  } }, (_params, ctx) => {
    personsTabs(ctx);
    return moonLiveOf(ctx.services).state();
  });

  table.add('moonwalk.start', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Starts the person\'s own Moonwalk job on this PC. Its words decide between a tab of the side panel and the PC\'s programs; `pc` true or false decides it. `tab` = the tab they look at; without it a browser job opens one. `phone`: it works the apps of the phone this call comes from instead. `earlier`, with `phone`: what the person ordered before in the bubble\'s open session, [] for its first job; the bubble shows the answer, so no notice comes.',
    properties: { job: { type: 'string', minLength: 1, maxLength: 4000 }, url: { type: ['string', 'null'], maxLength: 4000 }, tab: { type: ['string', 'null'], maxLength: 128 }, phone: { type: ['boolean', 'null'] }, pc: { type: ['boolean', 'null'] }, earlier: { type: ['array', 'null'], maxItems: 3, items: { type: 'string', maxLength: 4000 } } },
    required: ['job'], additionalProperties: false,
  } }, async (params, ctx) => {
    personsTabs(ctx);
    const o = input(params);
    onlyKeys(o, ['job', 'url', 'tab', 'phone', 'pc', 'earlier']);
    const job = text(o, 'job', { max: 4000, multiline: true });
    const url = optText(o, 'url', { max: 4000 });
    const tab = optId(o, 'tab');
    const pc = optBool(o, 'pc');
    const earlier = optStrings(o, 'earlier', { maxItems: 3, max: 4000 });
    if (earlier && !optBool(o, 'phone')) throw new WorkforceError('bad_request', '`earlier` belongs to a session in a phone\'s bubble: name `phone` too.');
    if (pc && (url || tab || optBool(o, 'phone'))) throw new WorkforceError('bad_request', '`pc` works the PC\'s programs, `url` and `tab` a browser tab, `phone` a phone: name only one.');
    if (optBool(o, 'phone')) {
      if (url || tab) throw new WorkforceError('bad_request', '`phone` works the phone\'s apps, `url` and `tab` a browser tab: name only one.');
      const phone = callersPhone(ctx);
      wordsTaken(ctx.services, phone.id);
      void startPhoneMoon(ctx.services, job, phone, {}, earlier && { earlier });
      return moonLiveOf(ctx.services).state();
    }
    if (pc) wordsTaken(ctx.services, PC_PLACE);
    const openTab = (address: string): Promise<string | undefined> => openInPane(ctx.services, address);
    const place = await placeNow(ctx.services, { job, url, tab, pc });
    if (place === 'pc') void startPcMoon(ctx.services, job);
    else if (!place && maybePart(job)) {
      void startInParts(ctx.services, job, {
        pc: (whole, begun) => startPcMoon(ctx.services, whole, { begun }),
        tab: (whole, begun) => startPersonMoon(ctx.services, { job: whole }, { openTab, begun }),
      });
    } else void startPersonMoon(ctx.services, { job, ...(url ? { url } : {}), ...(tab ? { tab } : {}) }, { openTab });
    return moonLiveOf(ctx.services).state();
  });

  table.add('moonwalk.warm', { agent: 'person', secure: true, params: {
    type: 'object', description: 'The person opened the moon: the model of the job they are about to say gets ready, for a phone or with `pc` for this PC\'s programs. `look`, with `pc`: they pause, so the window in front is read ahead for it. `words`, with `pc`: what they said so far of a sentence that may go on; a program it surely asks for is opened already; empty: they put the moon away, so nothing opens any more. Without `pc`, from a phone: `apps` = the names under its icons, and `words` brings back `app`, the one of them they surely ask for, for the phone to open. `ends`, with `words`: nothing gets ready or opens, it only brings back `over`, the ms of silence after which the command in them is finished, or nothing where it may go on. ready false: no account here can work.',
    properties: { pc: { type: ['boolean', 'null'] }, look: { type: ['boolean', 'null'] }, words: { type: ['string', 'null'], maxLength: 4000 }, apps: { type: ['array', 'null'], maxItems: 400, items: { type: 'string', maxLength: 80 } }, ends: { type: ['boolean', 'null'] } }, additionalProperties: false,
  } }, async (params, ctx) => {
    personsTabs(ctx);
    const o = input(params ?? {});
    onlyKeys(o, ['pc', 'look', 'words', 'apps', 'ends']);
    const pc = optBool(o, 'pc');
    const words = optText(o, 'words', { max: 4000, multiline: true, allowEmpty: true });
    const apps = optStrings(o, 'apps', { maxItems: 400, max: 80 });
    if (pc && apps) throw new WorkforceError('bad_request', '`apps` are a phone\'s: leave out `pc`.');
    if (optBool(o, 'ends')) {
      if (!words) throw new WorkforceError('bad_request', '`ends` asks about `words`: give them.');
      if (!canMoon(ctx.services)) return { ready: false }; // the job runs elsewhere, and so do these words
      wordFell(ctx.services, pc ? PC_PLACE : callersPhone(ctx).id);
      // An answer to a job's question is no command: "yes" may be all of it or the beginning.
      const over = moonLiveOf(ctx.services).mine()?.ask ? undefined : overAfter(ctx.services, words);
      return { ready: true, ...(over === undefined ? {} : { over }) };
    }
    if (apps) keepApps(ctx.services, callersPhone(ctx).id, apps);
    if (pc && optBool(o, 'look')) glanceAhead(ctx.services);
    if (pc && words === '') { dropAhead(ctx.services); wordsTaken(ctx.services, PC_PLACE); return { ready: false }; }
    if (pc && words) hearAhead(ctx.services, words);
    else if (pc) listPrograms(ctx.services);
    const ready = warmMoon(ctx.services, pc ? PC_RULES : PHONE_RULES);
    const app = !pc && words ? await appAhead(ctx.services, callersPhone(ctx).id, words) : undefined;
    return { ready, ...(app ? { app } : {}) };
  });

  table.add('moonwalk.stop', { agent: 'person', secure: true, params: {
    type: 'object', description: 'Ends one Moonwalk job, an agent\'s too; without an id all of them.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } }, additionalProperties: false,
  } }, (params, ctx) => {
    personsTabs(ctx);
    const o = input(params ?? {});
    onlyKeys(o, ['id']);
    const live = moonLiveOf(ctx.services);
    live.stop(optId(o, 'id'));
    return live.state();
  });

  table.add('moonwalk.say', { agent: 'person', secure: true, params: {
    type: 'object', description: 'Words the person adds to a running Moonwalk job that takes them (`hears`).',
    properties: { id: { type: 'string', maxLength: 128 }, text: { type: 'string', minLength: 1, maxLength: 4000 } }, required: ['id', 'text'], additionalProperties: false,
  } }, (params, ctx) => {
    personsTabs(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'text']);
    const live = moonLiveOf(ctx.services);
    const id = text(o, 'id', { max: 128 });
    wordsTaken(ctx.services, live.state().jobs.find((one) => one.id === id)?.device ?? PC_PLACE);
    if (!live.say(id, text(o, 'text', { max: 4000, multiline: true }))) throw new WorkforceError('conflict', 'This job is over or takes no more words.');
    return live.state();
  });

  table.add('moonwalk.heard', { agent: 'person', secure: true, params: {
    type: 'object', description: 'How the person\'s words for a Moonwalk job were heard, for its log: never the words. `firm`, `ago`: ms from the end of their speech until the words stood, and until this call.',
    properties: { id: { type: 'string', maxLength: 128 }, way: { type: 'string', enum: ['line', 'pieces', 'typed'] }, read: { type: ['string', 'null'], enum: ['whole', 'line', null] }, firm: { type: ['number', 'null'], minimum: 0, maximum: 600000 }, ago: { type: ['number', 'null'], minimum: 0, maximum: 600000 } },
    required: ['id', 'way'], additionalProperties: false,
  } }, (params, ctx) => {
    personsTabs(ctx);
    const o = input(params);
    onlyKeys(o, ['id', 'way', 'read', 'firm', 'ago']);
    const time = { min: 0, max: 600_000 };
    moonLiveOf(ctx.services).heard({
      id: text(o, 'id', { max: 128 }), way: oneOf(o, 'way', ['line', 'pieces', 'typed'] as const), read: optOneOf(o, 'read', ['whole', 'line'] as const),
      firm: optNum(o, 'firm', time), ago: optNum(o, 'ago', time),
    });
  });

  table.add('moonwalk.marks', { agent: 'person', secure: true, params: {
    ...NONE, description: 'What Moonwalk writes and draws over this PC\'s screen right now.',
  } }, (_params, ctx) => {
    personsTabs(ctx);
    return moonMarksOf(ctx.services).state();
  });

  table.add('moonwalk.unmark', { agent: 'person', secure: true, params: {
    type: 'object', description: 'Takes one text, circle or arrow of Moonwalk off this PC\'s screen; without an id all of them.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } }, additionalProperties: false,
  } }, (params, ctx) => {
    personsTabs(ctx);
    const o = input(params ?? {});
    onlyKeys(o, ['id']);
    const id = optId(o, 'id');
    const marks = moonMarksOf(ctx.services);
    marks.clear(id ? { id } : {});
    return marks.state();
  });

  table.add('moonwalk.clear', { agent: 'person', secure: true, params: {
    ...NONE, description: 'The person has read how their job ended; it leaves the list.',
  } }, (_params, ctx) => {
    personsTabs(ctx);
    const live = moonLiveOf(ctx.services);
    live.clear();
    return live.state();
  });
}
