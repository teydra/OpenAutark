// feedback.report (owner 21.11.2026: the AI operates the feedback system itself): an agent sends a report about the app
// to Autark's maker right away – its text and kind, the current screen of this PC and further images, each with the
// agent's covering blocks painted solid black before anything leaves the PC (feedback-images.ts). Einfach-Runde 29.11.2026:
// feedback goes one way – the tool writes ONE new row straight into the team's mailbox through the runtime's one command
// (feedback/report.ts sendFeedback, the same letter a page writes); there is no kept report list: the answer is the report
// number – `queued` when there is no connection, and the outbox sends it later (04.12.2026) – or why it did not go. Text is redacted (pattern and vault); the same text
// within 24 h is counted, not sent again, and at most 5 new reports per agent per day go – then a short refusal (kept in
// memory only: a restart starts the count again). When something in Autark does not work, or the person says Autark cannot do
// something, I send feedback myself – anonymous, only what failed and how (the tool's description says so).
// Trust AI mode only (owner: "Nicht im Secure-Modus") and the person's own feedback switch (04.12.2026; the gate asks or
// refuses): feedbackOpen decides – the tool's worksWhen, so the registry offers
// it nowhere else –, and a call that still arrives – another company of this PC forwarding it – is refused.
// Review 21.11.2026: blocks are fractions 0..1 of their image (the size an agent sees an image at differs by engine); the
// screen is taken fresh when the report goes, so its blocks are fractions of the screen as it is then. The category is
// `communicate`; its `needs` declare the 'feedback' switch.
// Owns: the agent-facing tool and its texts (feedbackOpen: feedback/service.ts). Never: sends an image whose blocks were not painted, or
// pushes a notification to the person.
import type { ToolContext, ToolDef, WorksWhen } from '../types.ts';
import { failure, json } from '../types.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { FeedbackKind } from '../../../shared/model/system.ts';
import { FEEDBACK_IMAGES_MAX, reportNumber } from '../../../shared/model/feedback-delivery.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { companySlot, feedbackOpen } from '../../feedback/service.ts';
import { sendFeedback, type FeedbackRow } from '../../feedback/report.ts';
import { IMAGE_COVER_MAX } from '../../../shared/api/host-bridge.ts';
import { reclaimerOf } from '../../files/cleanup.ts';
import { clip, defineTool } from './util.ts';
import { askedImages, blockRefusal, prepareImages, SCREEN, type ImageAsk } from './feedback-images.ts';

export const FEEDBACK_TOOL = 'feedback.report';
const KINDS: FeedbackKind[] = ['bug', 'idea', 'change', 'praise'];

/** The tool is offered only in Trust AI mode with the feedback switch not 'no'. */
const TRUST_ONLY: WorksWhen = Object.freeze({ here: (services: RuntimeServices) => feedbackOpen(services) });

type Args = ImageAsk & { kind: FeedbackKind; text: string };

/** What the tool writes its row with (tests pass one with their own mailbox). */
export type FeedbackSend = (services: RuntimeServices, row: FeedbackRow) => Promise<{ id: string; queued?: true }>;

/** New reports one agent files per 24 h (repeats of the same text are counted instead). */
export const AGENT_REPORTS_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const sameKey = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Per agent, the reports of the last 24 h (memory only – no list of reports is kept). */
const filed = new Map<string, { at: number; key: string; id: string; count: number }[]>();

/** The same text again within 24 h: its earlier report (counted); a 6th new one is refused. */
function counted(agent: string, text: string, now: number): { id: string } | undefined {
  const recent = (filed.get(agent) ?? []).filter((entry) => now - entry.at < DAY_MS);
  filed.set(agent, recent);
  const same = recent.find((entry) => entry.key === sameKey(text));
  if (same) { same.count += 1; return { id: same.id }; }
  if (recent.length >= AGENT_REPORTS_PER_DAY) throw new WorkforceError('conflict', `I already filed ${AGENT_REPORTS_PER_DAY} feedback reports in the last 24 hours; I mention the problem in my reply instead.`);
  return undefined;
}

/** Forgets the day's count (tests). */
export function resetFiled(): void { filed.clear(); }

/** The feed path of the task from Autark the agent works on (its client id "feed:<path>"), if it is one. */
function feedTask(ctx: ToolContext): string | undefined {
  if (!ctx.taskId) return undefined;
  try {
    const key = ctx.services.db.get<{ client_id: string | null }>('SELECT client_id FROM tasks WHERE id = ?', [ctx.taskId])?.client_id;
    return key?.startsWith('feed:') ? key.slice('feed:'.length) : undefined;
  } catch { return undefined; }
}

function remember(agent: string, text: string, id: string, now: number): void {
  filed.set(agent, [...(filed.get(agent) ?? []), { at: now, key: sameKey(text), id, count: 1 }]);
}

const FRACTION = { type: 'number', minimum: 0, maximum: 1 };
const SIZE = { type: 'number', exclusiveMinimum: 0, maximum: 1 };
const COVER_BLOCK = {
  type: 'object',
  properties: {
    image: { type: 'string', minLength: 1, maxLength: 1024, description: `"${SCREEN}", or a fileId or path exactly as I pass it.` },
    x: FRACTION, y: FRACTION, width: SIZE, height: SIZE,
  },
  required: ['image', 'x', 'y', 'width', 'height'], additionalProperties: false,
};

/** feedback.report over `send` (default: the runtime's one command, which reads the shipped receiver). */
export function feedbackReport(send: FeedbackSend = (services, row) => sendFeedback(services, row)): ToolDef {
  return defineTool<Args>({
    name: FEEDBACK_TOOL,
    description: 'I read this when something in Autark does not work, or the person says Autark cannot do something: I send feedback myself – a bug, a missing ability, an idea, what works well – with the screen and images, anonymous and without private data (no names, e-mails, keys or file contents), only what failed and how. '
      + 'It reaches the developer with everything in it, personal data included: whatever private shows in an image I cover with blocks, painted black before anything leaves this PC. Up to 5 a day, each problem once.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: KINDS },
        text: { type: 'string', minLength: 5, maxLength: 8000 },
        screen: { type: 'boolean', description: 'The screen of this PC as it is when I send – I send right after looking at it.' },
        fileIds: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 1000 }, maxItems: FEEDBACK_IMAGES_MAX, description: 'Stored images.' },
        paths: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 1024 }, maxItems: FEEDBACK_IMAGES_MAX, description: 'Image files on this PC.' },
        cover: { type: 'array', items: COVER_BLOCK, maxItems: IMAGE_COVER_MAX, description: 'Blocks painted solid black, as fractions 0..1 of that image\'s width and height (x, y the top left corner).' },
      },
      required: ['kind', 'text'], additionalProperties: false,
    },
    category: 'communicate', // it leaves the company: the "messages" switch decides, as for the RPC path
    needs: { gate: 'feedback', files: ['paths'] },
    worksWhen: TRUST_ONLY,
    describe: (args) => ({ summary: `Feedback to Autark's maker (${args.kind}): ${clip(args.text, 60)}`, resource: 'Autark\'s maker', reversible: false, external: true }),
    async run(args, ctx) {
      if (!feedbackOpen(ctx.services)) return failure('Feedback to Autark\'s maker is off here (Secure mode, or switched off), so nothing goes to the maker.');
      const count = askedImages(args).length;
      if (count > FEEDBACK_IMAGES_MAX) return failure(`A report carries at most ${FEEDBACK_IMAGES_MAX} images; I send ${count}.`);
      const refused = blockRefusal(args);
      if (refused) return failure(refused);
      const unused = (ids: string[]) => { if (ids.length) reclaimerOf(ctx.services.files)?.reclaim(ids); };
      let repeat: { id: string } | undefined;
      try {
        repeat = counted(ctx.agent.id, args.text, ctx.services.clock.now());
      } catch (error) {
        if (error instanceof WorkforceError && error.code === 'conflict') return failure(error.message);
        throw error;
      }
      if (repeat) return json({ ok: true, number: reportNumber(repeat.id), note: 'Already reported in the last 24 hours; counted again – the earlier report with its images stands.' });
      if (count) ctx.status('preparing the images');
      const images = count ? await prepareImages(ctx, args) : { ids: [], dropped: [] };
      ctx.status('sending the report');
      let sent: { id: string; queued?: true };
      const task = feedTask(ctx);
      try {
        sent = await send(ctx.services, {
          kind: args.kind, text: args.text, imageFileIds: images.ids, company: companySlot(ctx.services), ...(task ? { task } : {}),
        });
      } catch (error) {
        unused(images.ids);
        const why = error instanceof Error ? error.message : String(error);
        return json({ ok: false, note: `Not sent: ${why}`, ...(images.dropped.length ? { notSent: images.dropped } : {}) });
      }
      unused(images.ids); // the originals and covered copies were only for this row
      remember(ctx.agent.id, args.text, sent.id, ctx.services.clock.now());
      return json({
        ok: true, number: reportNumber(sent.id), images: images.ids.length,
        ...(sent.queued ? { queued: true, note: 'No connection now: it is kept and goes by itself – I do not send it again.' } : {}),
        ...(images.dropped.length ? { notSent: images.dropped } : {}),
      });
    },
  });
}

export const feedbackTools: ToolDef[] = [feedbackReport()];
