// Feedback: the desktop window, the phone, a browser and an agent's tool all send with this one function – plain fields
// straight into the maker's Firebase (resources/feedback/firestore.rules: anyone may create one, nobody may read one).
// The developer company picks new reports up and turns each into a task (runtime/feedback/receive.ts).
// Owns: the one send and its limits. Never: storage, retry or UI.

import { redactText } from './secrets/redact-text.ts';

export const TEXT_MAX = 20_000;
/** Longest screenshot data URL: a Firestore document holds 1 MiB (the rules check the same number). */
export const IMAGE_MAX = 950_000;

export interface FeedbackTarget { project: string; apiKey: string; /** Tests: a loopback fake instead of Google. */ endpoint?: string }

export interface FeedbackReport {
  /** The document id: trying again never makes a second report. */
  id: string;
  at: number;
  text: string;
  /** data:image/…;base64 */
  image?: string;
  appVersion?: string;
  device?: string;
  company?: string;
}

// The shared types know neither the DOM nor Node: the little of fetch that is used.
export type Fetch = (url: string, init: any) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const web = globalThis as unknown as { fetch: Fetch; AbortSignal?: { timeout?(ms: number): unknown } };

/** The documents URL of the project's Firestore. */
export function documentsUrl(to: Pick<FeedbackTarget, 'project' | 'endpoint'>): string {
  return `${to.endpoint ?? 'https://firestore.googleapis.com'}/v1/projects/${encodeURIComponent(to.project)}/databases/(default)/documents`;
}

/** Resolves once Firebase holds the report; throws with the real reason. */
export async function sendFeedback(to: FeedbackTarget, report: FeedbackReport, run: Fetch = web.fetch): Promise<void> {
  const fields: Record<string, object> = {
    text: { stringValue: redactText(report.text.trim()).slice(0, TEXT_MAX) },
    at: { integerValue: String(report.at) },
  };
  if (report.image && report.image.length <= IMAGE_MAX) fields.image = { stringValue: report.image };
  for (const name of ['appVersion', 'device', 'company'] as const) {
    const value = report[name];
    if (value) fields[name] = { stringValue: value.slice(0, 200) };
  }
  const url = `${documentsUrl(to)}/feedback?documentId=${encodeURIComponent(report.id)}&mask.fieldPaths=at&key=${encodeURIComponent(to.apiKey)}`;
  const response = await run(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }),
    credentials: 'omit', redirect: 'error', signal: web.AbortSignal?.timeout?.(30_000),
  });
  if (response.ok || response.status === 409) return; // 409: an earlier try had arrived
  const why = await response.json().then((body) => (body as { error?: { message?: string } } | null)?.error?.message, () => undefined);
  throw new Error(`Firebase answered ${response.status}${why ? `: ${why}` : ''}`);
}
