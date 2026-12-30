// computer.moonwalk: an agent gives one job in words, and Moonwalk works the programs of this PC until it has the answer.
// Owns: the tool's words and inputs, the job's place in the live list with its Stop, the result an agent reads.
// Never: works a linked PC or for another company's agent, or judges a press (the working model does, moon-rules.ts).

import { excerpt } from '../../shared/text/chat-names.ts';
import { moonLiveOf } from '../browser/moon-live.ts';
import { UNTRUSTED } from '../browser/place.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { report } from '../moonwalk/job-result.ts';
import { moonActive, moonSafe, moonSeats, moonWords } from '../moonwalk/work.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { text, type ToolDef } from '../tools/types.ts';
import { callerOf } from './lease.ts';
import { PC_READING } from './moon-person.ts';
import { workPcMoon, type PcMoonComputer } from './moon-work.ts';
import { deviceAction } from './seen.ts';

type Job = { job: string; app?: string };

export function pcMoonTool(computer: PcMoonComputer, options: MoonLineOptions = {}): ToolDef {
  return defineTool<Job>({
    name: 'computer.moonwalk',
    description: 'For several steps in a program on this PC, or whenever asked to use Moonwalk there, I give it the whole job. It opens the program, reads, clicks, types and scrolls in app or the window in front, and lets the person\'s mouse go first. Say the goal and where to stop. What the job orders it does to the end, also sending, deleting or paying; before such a step the job does not order it stops and brings me the question. Model calls may cost money. Returns steps, quotes and an answer or where it stopped, not proof of a final action. For a website: browser.moonwalk.',
    category: 'device', localAgentOnly: true, remote: true,
    needs: { gate: 'computer', app: true }, waitsOn: 'screen',
    inputSchema: {
      type: 'object',
      properties: {
        job: { type: 'string', minLength: 1, maxLength: 4000 },
        app: { type: 'string', minLength: 1, maxLength: 100, description: 'The program to begin in, by its name in the start menu or words of an open window\'s title. Default: the window in front.' },
      },
      required: ['job'], additionalProperties: false,
    },
    describe(args, ctx) {
      moonWords(ctx.services, args.job, args.app ?? '');
      return deviceAction(`PC job with Moonwalk in ${args.app ? excerpt(args.app, 60) : 'the window in front'}: ${excerpt(args.job, 300)}`, ctx, false, args.app);
    },
    async run(args, ctx) {
      moonActive(ctx.signal);
      moonWords(ctx.services, args.job, args.app ?? '');
      ctx.status(args.app ? `Moonwalk works in ${args.app}` : 'Moonwalk works on this PC');
      moonSeats(ctx.services);
      const first = args.app ? `opening ${excerpt(args.app, 48)}` : PC_READING;
      const live = moonLiveOf(ctx.services).begin({ agentId: ctx.agent.id, agent: ctx.agent.name, program: args.app ?? '', run: ctx.runId, step: first });
      let said = first;
      ctx.doing?.(first);
      try {
        const { result, screen, dollars, basis } = await workPcMoon(ctx.services, {
          job: args.job, app: args.app, computer, caller: callerOf(ctx), live,
          signal: AbortSignal.any([ctx.signal, live.signal]), story: live.story, payer: ctx.agent.id, ref: ctx.runId,
          onStep: (step) => { ctx.status(step); live.step(step); if (step !== said) { said = step; ctx.doing?.(step); } },
        }, options);
        const { end, ms, calls } = result;
        // Whoever goes on after a job looks at the window first: this look comes along. A job that only read is told by its answer.
        const below = screen && (result.did.length || end !== 'answer') ? `THE WINDOW NOW: ${screen}` : '';
        const timing = `The PC · ${ms} ms · $${dollars} in priced calls (${basis})`;
        return {
          ...text([timing, UNTRUSTED, moonSafe(ctx.services, [report(result, 'PC', !!below), below].filter(Boolean).join('\n'))].join('\n')),
          structured: { end, ms, dollars, calls, finalAction: 'unconfirmed' },
          // No receipt comes from a program. An answer never becomes one in the journal.
          effect: { status: 'unknown' },
        };
      } finally {
        ctx.doing?.(undefined);
        live.end();
      }
    },
  });
}
