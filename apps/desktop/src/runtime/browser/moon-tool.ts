// Moonwalk in one of an agent's open tabs. The normal web gate checks a start site; later visits go through the tab's gates.
// Owns: the agent's tool – its inputs, the tab it takes, its place in the person's list of running jobs (moon-live.ts) and the
// report. Never: works the job itself (moon-work.ts), lends files, credentials, another PC or a person's Chrome.

import { readingStep, openingStep } from '../moonwalk/job-steps.ts';
import { report } from '../moonwalk/job-result.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { moonActive, moonSafe, moonSeats } from '../moonwalk/work.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { text, type ToolDef } from '../tools/types.ts';
import { moonGate } from './moon-gate.ts';
import { moonLiveOf } from './moon-live.ts';
import { ownMoon } from './moon-own.ts';
import { sideMoon } from './moon-side.ts';
import { moonStart, workMoon } from './moon-work.ts';
import { type On, PLACE_NAMES, type Places, sideOn, TAB_PROP, UNTRUSTED, WHERE_PROP } from './place.ts';
import type { BrowserService } from './service.ts';

type Job = On & { job: string; url?: string; human?: boolean };

export function moonTool(browser: BrowserService, places: Places, options: MoonLineOptions = {}): ToolDef {
  return defineTool<Job>({
    name: 'browser.moonwalk',
    description: 'For several clicks, or whenever asked to use Moonwalk, I give it the whole job in one open PC tab. No tab yet: browser.open first. With url it visits that page. Say the goal and where to stop. What the job orders it does to the end, also sending, deleting or paying; before such a step the job does not order it stops and brings me the question. No uploads or automatic sign-in. Its model calls may cost money. Returns steps, quotes and an answer or where it stopped, not proof of a final action.',
    category: 'device', localAgentOnly: true, hideArgs: ['job', 'url'],
    needs: { gate: 'web', web: 'show' },
    inputSchema: {
      type: 'object',
      properties: {
        job: { type: 'string', minLength: 1, maxLength: 4000 },
        url: { type: 'string', minLength: 1, maxLength: 4000 },
        tab: TAB_PROP, where: WHERE_PROP,
        human: { type: 'boolean', description: 'Move the pointer and type at a human pace.' },
      },
      required: ['job'], additionalProperties: false,
    },
    describe(args, ctx) {
      const url = moonStart(ctx.services, args);
      const resource = url && new URL(url).hostname;
      return { summary: 'Run a browser job with Moonwalk' + (resource ? ' starting at ' + resource : ''), resource, reversible: false, external: true };
    },
    async run(args, ctx) {
      moonActive(ctx.signal);
      const url = moonStart(ctx.services, args);
      const place = places.of(ctx, args);
      moonSeats(ctx.services);
      const first = url ? openingStep(url) : readingStep('');
      const live = moonLiveOf(ctx.services).begin({ agentId: ctx.agent.id, agent: ctx.agent.name, step: first });
      let said = first;
      ctx.doing?.(first);
      try {
        const run = place === 'own' ? ownMoon(ctx, browser, args.tab) : sideMoon(ctx, sideOn(ctx, place, args), { onTab: live.tab });
        // The gate waits minutes for the person's yes. Their Stop has to end that wait too, not only the job around it.
        const signal = AbortSignal.any([ctx.signal, live.signal]);
        const { result, dollars, basis } = await workMoon(ctx.services, {
          job: args.job, url, human: args.human, signal,
          run, gate: moonGate({ ...ctx, signal }), story: live.story, payer: ctx.agent.id, ref: ctx.runId,
          onStep: (step) => { ctx.status(step); live.step(step); if (step !== said) { said = step; ctx.doing?.(step); } },
          opened: () => places.use(ctx, { where: place }),
        }, options);
        const { end, ms, calls } = result;
        const timing = PLACE_NAMES[place] + ' · ' + ms + ' ms · $' + dollars + ' in priced calls (' + basis + ')';
        return {
          ...text([timing, UNTRUSTED, moonSafe(ctx.services, report({
            ...result, answer: moonSafe(ctx.services, result.answer), claim: result.claim && moonSafe(ctx.services, result.claim),
          }))].join('\n')),
          structured: { end, ms, dollars, calls, finalAction: 'unconfirmed' },
          // The preview has no delivery receipt. Never promote an answer into one in the journal.
          effect: { status: 'unknown' },
        };
      } finally {
        ctx.doing?.(undefined);
        live.end();
      }
    },
  });
}
