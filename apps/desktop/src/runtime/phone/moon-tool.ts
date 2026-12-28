// phone.moonwalk: an agent gives one job in words, and Moonwalk works the phone's own screen until it has the answer.
// Owns: the tool's words and inputs, the one app a job is held to while the person is asked, the job's place in the live list with
// its Stop, the result an agent reads.
// Never: works a phone of another PC or for another company's agent, or a second screen – the app's step works the main one.

import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { moonLiveOf } from '../browser/moon-live.ts';
import { UNTRUSTED } from '../browser/place.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { report } from '../moonwalk/job-result.ts';
import { PHONE_READING } from '../moonwalk/job-steps.ts';
import { moonActive, moonSafe, moonSeats, moonWords } from '../moonwalk/work.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { text, type ToolContext, type ToolDef } from '../tools/types.ts';
import type { PhoneDriver } from './driver.ts';
import { workPhoneMoon, type MoonDriver } from './moon-work.ts';
import { OWN_APP } from './old-app.ts';
import { personStep, phone } from './step.ts';

type Job = { job: string; app?: string; serial?: string };
type Driver = MoonDriver & Pick<PhoneDriver, 'appFor'> & Partial<Pick<PhoneDriver, 'devices'>>;

/** Whether the person is asked before phone steps. Unreadable settings count as yes. */
function asks(ctx: ToolContext): boolean {
  const { security } = ctx.services;
  if (!security) return false;
  try { return security.check({ agentId: ctx.agent.id, capability: 'phone', fingerprint: '' }) !== 'open'; } catch { return true; }
}

/** A person can judge a yes to one app, never to "anything on this phone" (security-settings.ts JobKind). */
async function oneApp(driver: Pick<PhoneDriver, 'appFor'>, args: Job, ctx: ToolContext): Promise<{ id: string; name: string }> {
  const app = await driver.appFor?.(args.serial, args.app ? { app: args.app } : undefined, personStep(ctx));
  if (!app || app.home || app.pkg.startsWith('name:')) throw new WorkforceError('bad_request', 'Give the app the job is for, by the name under its icon: here a phone job stays in one app.');
  if (OWN_APP.test(app.pkg)) throw new WorkforceError('forbidden', 'Moonwalk does not work in Autark\'s own app: its screen holds the person\'s answers and settings.');
  return { id: app.pkg, name: args.app ?? app.label ?? app.pkg };
}

/** The phone as the person knows it: the name it has in Autark, else its model. Unknown stays unsaid. */
async function nameOf(driver: Driver, serial: string | undefined, ctx: ToolContext): Promise<string | undefined> {
  const phones = await driver.devices?.() ?? [];
  const one = serial ? phones.find((it) => it.serial === serial) : phones.length === 1 ? phones[0] : undefined;
  return ctx.services.devices.list().find((device) => device.id === (serial ?? one?.serial))?.name ?? one?.model;
}

export function moonTool(driver: Driver, options: MoonLineOptions = {}): ToolDef {
  return defineTool<Job>({
    name: 'phone.moonwalk',
    description: 'Runs a whole job on the phone\'s own screen in one call (Moonwalk preview): it reads, taps, types and scrolls in the apps by itself. I say what to do, what to bring back and where to stop; with app it opens that app first. Needs the Autark app on a phone linked to this PC; model calls can cost money. Returns an answer, quotes from the screen, its steps and, when it did something, the screen as it stands now with the points for phone.act; none of it confirms a final action. What can\'t be taken back (send, delete, order, call, pay) it prepares and leaves to me: I check and press with phone.act. The models can make mistakes, so I keep high-risk steps out of the job.',
    category: 'device', localAgentOnly: true, remote: true, onPhone: true,
    // No job kind: a job types too, so where the person is asked, each job is its own question, held to one app.
    needs: { gate: 'phone' }, waitsOn: 'phone',
    inputSchema: {
      type: 'object',
      properties: {
        job: { type: 'string', minLength: 1, maxLength: 4000 },
        app: { type: 'string', minLength: 1, maxLength: 100, description: 'The app to begin in, by the name under its icon. Default: the one in front.' },
      },
      required: ['job'], additionalProperties: false,
    },
    describe(args, ctx) {
      moonWords(ctx.services, args.job, args.app ?? '');
      return phone(`Phone job with Moonwalk in ${args.app ? excerpt(args.app, 60) : 'the app in front'}: ${excerpt(args.job, 300)}`, ctx, false, true);
    },
    async run(args, ctx) {
      moonActive(ctx.signal);
      moonWords(ctx.services, args.job, args.app ?? '');
      const only = asks(ctx) ? await oneApp(driver, args, ctx) : undefined;
      ctx.status(args.app ? `Moonwalk works in ${args.app}` : 'Moonwalk works on the phone');
      moonSeats(ctx.services);
      const first = args.app ? `opening ${excerpt(args.app, 48)}` : PHONE_READING;
      const live = moonLiveOf(ctx.services).begin({ agentId: ctx.agent.id, agent: ctx.agent.name, phone: 'the phone', run: ctx.runId, step: first });
      let said = first;
      ctx.doing?.(first);
      void nameOf(driver, args.serial, ctx).then((name) => { if (name) live.phone(name); }, () => {}); // the job does not wait for a name
      try {
        const { result, screen, dollars, basis } = await workPhoneMoon(ctx.services, {
          job: args.job, app: args.app, only, phone: driver, serial: args.serial, step: personStep(ctx),
          signal: AbortSignal.any([ctx.signal, live.signal]), payer: ctx.agent.id, ref: ctx.runId,
          onStep: (step) => { ctx.status(step); live.step(step); if (step !== said) { said = step; ctx.doing?.(step); } },
        }, options);
        const { end, ms, calls, checks } = result;
        // Whoever goes on after a job looks at the phone first: this look comes along. A job that only read is told by its answer.
        const below = screen && (result.did.length || end !== 'answer') ? `THE SCREEN NOW, as phone.ui_tree writes it: ${screen}` : '';
        const timing = `The phone · ${ms} ms · $${dollars} in priced calls (${basis})`;
        return {
          ...text([timing, UNTRUSTED, moonSafe(ctx.services, [report(result, 'phone', !!below), below].filter(Boolean).join('\n'))].join('\n')),
          structured: { end, ms, dollars, calls, checks, finalAction: 'unconfirmed' },
          // No receipt comes from an app. An answer never becomes one in the journal.
          effect: { status: 'unknown' },
        };
      } finally {
        ctx.doing?.(undefined);
        live.end();
      }
    },
  });
}
