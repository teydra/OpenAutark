// feedback.report: an agent tells Autark's maker what does not work – its words, sent with the same function as a
// person's report (shared/feedback.ts). Trust AI mode only, and only while the person's feedback switch is not 'no'.
// Owns: the agent's tool and its switch. Never: its own way of sending.

import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { ToolDef, WorksWhen } from '../types.ts';
import { failure, json } from '../types.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { sendFeedback } from '../../../shared/feedback.ts';
import { FIRST_FOLDER } from '../../../shared/model/companies.ts';
import { feedbackOf } from '../../../shared/model/security-settings.ts';
import { readReceiver } from '../../feedback/receiver.ts';
import { clip, defineTool } from './util.ts';

/** Agents' reports may go: Trust AI mode and the switch not 'no' (an older stored 'ask' reads as no); unreadable settings count as no. */
function feedbackOpen(services: Pick<RuntimeServices, 'security'>): boolean {
  try { return feedbackOf(services.security?.current()) !== 'no'; } catch { return false; }
}

const TRUST_ONLY: WorksWhen = Object.freeze({ here: (services: RuntimeServices) => feedbackOpen(services) });

/** This company's folder name: 'first' or its id; undefined without companies. */
function company(s: RuntimeServices): string | undefined {
  const info = s.host.app.companies;
  if (!info) return undefined;
  return path.resolve(s.paths.data) === path.resolve(info.first) ? FIRST_FOLDER : path.basename(s.paths.data);
}

export function feedbackReport(run?: typeof fetch): ToolDef {
  return defineTool<{ text: string }>({
    name: 'feedback.report',
    description: 'Reports a problem with Autark itself to its developers. It says what I did, what happened and what I expected. It is for when something in Autark does not work, or the person says Autark cannot do something; once per problem. It leaves this company, so it holds nothing private: no names, e-mails, keys or file contents.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', minLength: 5, maxLength: 8000 } }, required: ['text'], additionalProperties: false },
    category: 'communicate', // it leaves the company
    needs: { gate: 'feedback' },
    worksWhen: TRUST_ONLY,
    describe: (args) => ({ summary: `Feedback to Autark's maker: ${clip(args.text, 60)}`, resource: 'Autark\'s maker', reversible: false, external: true }),
    async run(args, ctx) {
      const s = ctx.services;
      if (!feedbackOpen(s)) return failure('Feedback to Autark\'s maker is off here (Secure mode, or switched off), so nothing goes to the maker.');
      const to = readReceiver(s);
      if (!to) return failure('Not sent: this build has no feedback receiver.');
      let text = args.text;
      try { text = s.secrets.redact(text); } catch { /* the pattern redaction of sendFeedback still runs */ }
      const id = randomUUID(); // the maker's task names it ("report <id>")
      try {
        await sendFeedback(to, {
          id, at: s.clock.now(), text, appVersion: s.host.app.version,
          device: `agent · ${process.platform} ${os.release()}`, company: company(s),
        }, run);
      } catch (error) {
        return json({ ok: false, note: `Not sent: ${error instanceof Error ? error.message : String(error)}` });
      }
      return json({ ok: true, id });
    },
  });
}

export const feedbackTools: ToolDef[] = [feedbackReport()];
