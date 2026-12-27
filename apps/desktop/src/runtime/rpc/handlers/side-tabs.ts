// RPC handlers (B-076, "auch am Handy"): the side pane of this PC for its phone – tabs.get and tabs.set
// (devices/sync/tabs.ts; the event tabs.changed comes with every change of <data>/side-tabs.json) – and where a tab is
// scrolled to – tabs.position and tabs.positions (devices/sync/positions.ts). For the owner and 'manage' devices.
// Owns: param checks. Never: decides what a space holds or where a value goes.

import '../../../shared/api/methods-tabs.ts';
import { positionOf, tabPositions } from '../../devices/sync/positions.ts';
import { paneTabs, setPaneTabs } from '../../devices/sync/tabs.ts';
import { bad, capJson, input, obj, optStrings } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { personsTabs } from './side-view.ts';

/** A phone's spaces in one call (side-tabs.json holds a few dozen tabs per space). */
const SPACES_MAX = 400_000;

export function register(table: HandlerTable): void {
  table.add('tabs.get', { agent: 'open', params: { type: 'object', properties: {} } }, (_params, ctx) => paneTabs(ctx.services));
  table.add('tabs.set', { agent: 'open', params: {
    type: 'object',
    properties: { spaces: { type: ['object', 'null'] }, closed: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 200 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    personsTabs(ctx); // the whole call: a space that leaves out a linked PC's tab closes it there, as `closed` does here
    const o = input(params);
    const spaces = obj(o, 'spaces');
    capJson('spaces', spaces, SPACES_MAX);
    setPaneTabs(ctx.services, spaces, optStrings(o, 'closed', { maxItems: 200, max: 700 }) ?? []);
    return { ok: true as const };
  });
  table.add('tabs.position', { agent: 'open', params: {
    type: 'object',
    properties: {
      tab: { type: ['string', 'null'] },
      fraction: { type: ['number', 'null'] },
      line: { type: ['number', 'null'] },
      time: { type: ['number', 'null'] },
      from: { type: ['string', 'null'] },
    },
  } }, (params, ctx) => {
    const position = positionOf(params);
    if (!position) bad('params', 'a tab position {tab, fraction, line?, time?, from}');
    tabPositions(ctx.services).report(position);
    return { ok: true as const };
  });
  table.add('tabs.positions', { agent: 'open', params: { type: 'object', properties: {} } }, (_params, ctx) => tabPositions(ctx.services).list());
}
