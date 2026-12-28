// RPC handlers: Moonwalk for the person (shared/model/moonwalk.ts). They start a job of their own in the PC's side panel,
// see what every running job does at this moment, an agent's too, and stop it. The owner's phone reaches them over a secure
// transport and works the same panel. An agent has its own tool for this (browser.moonwalk), with its own gates: these calls
// skip them because the person sits in front of the job, so they are the person's alone in every mode.
// Owns: the param checks and who may call. Never: runs a job (browser/moon-person.ts) or keeps the list (browser/moon-live.ts).

import { moonLiveOf } from '../../browser/moon-live.ts';
import { startPersonMoon } from '../../browser/moon-person.ts';
import { input, onlyKeys, optId, optText, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { openInPane, personsTabs } from './side-view.ts';

const NONE = { type: 'object', properties: {}, additionalProperties: false } as const;

export function register(table: HandlerTable): void {
  table.add('moonwalk.state', { agent: 'person', secure: true, params: {
    ...NONE, description: 'The Moonwalk jobs this PC runs right now, in a browser tab or on a phone, and how the person\'s own ended.',
  } }, (_params, ctx) => {
    personsTabs(ctx);
    return moonLiveOf(ctx.services).state();
  });

  table.add('moonwalk.start', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Starts the person\'s own Moonwalk job in this PC\'s side panel: `tab` = the tab they look at; without it the job opens one.',
    properties: { job: { type: 'string', minLength: 1, maxLength: 4000 }, url: { type: ['string', 'null'], maxLength: 4000 }, tab: { type: ['string', 'null'], maxLength: 128 } },
    required: ['job'], additionalProperties: false,
  } }, (params, ctx) => {
    personsTabs(ctx);
    const o = input(params);
    onlyKeys(o, ['job', 'url', 'tab']);
    const job = text(o, 'job', { max: 4000, multiline: true });
    const url = optText(o, 'url', { max: 4000 });
    const tab = optId(o, 'tab');
    void startPersonMoon(ctx.services, { job, ...(url ? { url } : {}), ...(tab ? { tab } : {}) }, { openTab: (address) => openInPane(ctx.services, address) });
    return moonLiveOf(ctx.services).state();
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

  table.add('moonwalk.clear', { agent: 'person', secure: true, params: {
    ...NONE, description: 'The person has read how their job ended; it leaves the list.',
  } }, (_params, ctx) => {
    personsTabs(ctx);
    const live = moonLiveOf(ctx.services);
    live.clear();
    return live.state();
  });
}
