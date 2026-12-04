// The one command that sends feedback from the runtime – the agent's tool feedback.report (tools/builtin/feedback.ts) calls
// nothing else. Einfach-Runde 29.11.2026: feedback goes one way – each device (and an agent through its tool) writes ONE new row
// directly into the team's write-only mailbox; nothing is kept as a list of reports on the PC and nothing goes through another
// device. The row is the same letter a page writes (ui/feedback/direct.ts): shared/feedback/payload.ts builds the JSON (every
// text redacted – here also with the vault's values), seal.ts seals it for the team's key, drop.ts creates feedback/<id>
// (document id = a fresh id; the rules allow only this create). Images arrive as stored file ids, already covered by the
// agent's blocks (feedback-images.ts) – only those bytes go. 04.12.2026 (owner: "dass es dann später wirklich noch einmal
// probiert wird"): the sealed letter goes through the outbox (outbox.ts) – kept on disk first, then sent; without a
// connection it stays and goes by itself (`queued`). A refusal throws a WorkforceError (details.reason: refused | not_set_up).
// Owns: building and sealing one row. Never: reads or lists letters (inbox.ts, team only), keeps a readable report, sends
// an image whose blocks were not painted, or reaches a host other than the mailbox.

import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { RuntimeServices } from '../contracts.ts';
import type { FeedbackKind } from '../../shared/model/system.ts';
import { FEEDBACK_IMAGE_TYPES, FEEDBACK_SEALED_LIMIT, type FeedbackImageType } from '../../shared/model/feedback-delivery.ts';
import { letterJson, REPORT_TOO_LARGE } from '../../shared/feedback/payload.ts';
import { redactText } from '../../shared/secrets/redact-text.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { NOT_SET_UP } from './drop.ts';
import { feedbackOutbox } from './outbox.ts';
import { readReceiver, type ReceiverConfig } from './receiver.ts';
import { sealReport } from './seal.ts';

const IMAGES_TOO_LARGE = 'The images are too large to send; use fewer or smaller images.';

export interface FeedbackRow {
  kind: FeedbackKind;
  text: string;
  /** Stored image files in order. */
  imageFileIds?: string[];
  view?: string;
  /** Redacted log lines the sender may add (optional). */
  diagnostics?: string;
  company?: string;
  /** The task from Autark this report belongs to (its feed path), set by the app, never by the model. */
  task?: string;
  /** Tests: the OS label. */
  os?: string;
}

async function imagesOf(s: RuntimeServices, ids: readonly string[]): Promise<{ mime: FeedbackImageType; base64: string }[]> {
  const images: { mime: FeedbackImageType; base64: string }[] = [];
  let total = 0;
  for (const id of ids) {
    const file = s.files.get(id);
    if (!file) throw new WorkforceError('not_found', 'An attached image was not found.');
    if (!(FEEDBACK_IMAGE_TYPES as readonly string[]).includes(file.mime)) throw new WorkforceError('bad_request', 'Attach PNG, JPEG or WebP images.');
    total += file.size;
    if (total * 4 / 3 > FEEDBACK_SEALED_LIMIT) throw new WorkforceError('bad_request', IMAGES_TOO_LARGE); // not even read
    images.push({ mime: file.mime as FeedbackImageType, base64: Buffer.from(await s.files.read(id)).toString('base64') });
  }
  return images;
}

/**
 * Writes one agent report as one new row; answers its id (the row's document id – reportNumber() of it is the short number)
 * and `queued` when there is no connection now (the outbox sends it later).
 * `config`/`run`: the receiver and fetch (default: the shipped receiver, global fetch; tests pass their own).
 */
export async function sendFeedback(s: RuntimeServices, row: FeedbackRow, config: ReceiverConfig | undefined = readReceiver(s), run?: typeof fetch): Promise<{ id: string; queued?: true }> {
  if (!config) throw new WorkforceError('unavailable', NOT_SET_UP, { details: { reason: 'not_set_up' } });
  const clean = (value: string) => { let out = value; try { out = s.secrets.redact(out); } catch { /* pattern redaction still runs */ } return redactText(out); };
  const id = randomUUID();
  let json: string;
  try {
    json = letterJson({
      id, createdAt: s.clock.now(), kind: row.kind, text: row.text, fromAgent: true, appVersion: s.host.app.version,
      os: row.os ?? `${process.platform} ${os.release()} ${process.arch}`,
      ...(row.view ? { view: row.view } : {}), ...(row.company ? { company: row.company } : {}), ...(row.diagnostics ? { diagnostics: row.diagnostics } : {}), ...(row.task ? { task: row.task } : {}),
      images: await imagesOf(s, row.imageFileIds ?? []),
    }, clean);
  } catch (error) {
    if (error instanceof Error && error.message === REPORT_TOO_LARGE) throw new WorkforceError('bad_request', (row.imageFileIds?.length ? IMAGES_TOO_LARGE : REPORT_TOO_LARGE));
    throw error;
  }
  const sealed = sealReport(config.publicKey, Buffer.from(json, 'utf8'));
  if (sealed.length > FEEDBACK_SEALED_LIMIT) throw new WorkforceError('bad_request', row.imageFileIds?.length ? IMAGES_TOO_LARGE : REPORT_TOO_LARGE);
  return (await feedbackOutbox(s, config, run).send(id, sealed)) === 'queued' ? { id, queued: true } : { id };
}
