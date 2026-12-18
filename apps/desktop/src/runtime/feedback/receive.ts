// Receiving, in the developer company only: the company whose secrets hold the Firebase service account (its key file,
// saved as a secret with the id "feedback-service-account", or "sec_feedback-service-account" after a secrets export/import) asks every few minutes for new reports, makes one task of each and
// deletes it in Firebase. No inbox of its own – the tasks are the list.
// The setting feedback.receive (on unless set to false) switches this off while the key stays, so another company can take over.
// Owns: picking reports up and turning each into a task. Never: sending.

import { createPrivateKey, sign } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { documentsUrl } from '../../shared/feedback.ts';
import { readReceiver } from './receiver.ts';
import { request } from './transport.ts';

/** Its secret's id as saved by hand, and as a secrets export/import names it. */
export const SERVICE_ACCOUNT_IDS = ['feedback-service-account', 'sec_feedback-service-account'] as const;
export const POLL_MS = 5 * 60_000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const b64url = (value: string) => Buffer.from(value).toString('base64url');

/** A datastore access token for the service account key file `account` (a JWT signed with its key). */
async function token(account: { client_email: string; private_key: string }, now: number, url: string, run: typeof fetch): Promise<string> {
  const iat = Math.floor(now / 1000);
  const claims = { iss: account.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: TOKEN_URL, iat, exp: iat + 3600 };
  const input = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  const assertion = `${input}.${sign('RSA-SHA256', Buffer.from(input), createPrivateKey(account.private_key)).toString('base64url')}`;
  const reply = await request(run, url, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  }, 16 * 1024);
  if (reply.status !== 200) throw new Error(`Google refused the service account (${reply.status})`);
  return (JSON.parse(reply.body.toString('utf8')) as { access_token: string }).access_token;
}

interface Doc { name: string; fields?: Record<string, { stringValue?: string; integerValue?: string } | undefined> }

/** Fetches the new reports, one task each; answers how many. 0 where this company holds no service account or has feedback.receive off. */
export async function receiveFeedback(s: RuntimeServices, run: typeof fetch = fetch): Promise<number> {
  if (s.settings.get().feedback.receive === false) return 0; // before the key is read: nothing is fetched or deleted
  const to = readReceiver(s);
  const held = new Set(s.secrets.list().map((entry) => entry.id));
  const id = SERVICE_ACCOUNT_IDS.find((candidate) => held.has(candidate));
  if (!to || !id) return 0;
  const account = JSON.parse(await s.secrets.use(id, SYSTEM_ID)) as { client_email: string; private_key: string };
  const headers = { authorization: `Bearer ${await token(account, s.clock.now(), to.endpoint ? `${to.endpoint}/token` : TOKEN_URL, run)}` };
  // Ordering by `at` leaves out every document without it (the sealed letters of apps before 14.12.2026).
  const list = await request(run, `${documentsUrl(to)}/feedback?orderBy=at&pageSize=20`, { method: 'GET', headers }, 25 * 1024 * 1024);
  if (list.status !== 200) throw new Error(`Firebase answered ${list.status}`);
  const docs = (JSON.parse(list.body.toString('utf8')) as { documents?: Doc[] }).documents ?? [];
  for (const doc of docs) {
    const id = doc.name.slice(doc.name.lastIndexOf('/') + 1);
    const field = (name: string) => doc.fields?.[name]?.stringValue?.slice(0, name === 'image' ? undefined : 20_000) ?? '';
    const text = field('text').trim() || '(no text)';
    // A report leaves Firebase only once it is a task; one that cannot become one stays for the next fetch and never holds back the ones after it.
    try {
      const image = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(field('image'));
      const file = image ? await s.files.put(Buffer.from(image[2]!, 'base64'), `feedback-${id}.${image[1] === 'jpeg' ? 'jpg' : image[1]}`, `image/${image[1]}`) : undefined;
      const at = Number(doc.fields?.at?.integerValue);
      const from = [field('device'), field('appVersion'), field('company'), Number.isFinite(at) && at > 0 ? new Date(at).toISOString() : '', `report ${id}`].filter(Boolean).join(' · ');
      // The client id makes a second fetch of the same report (a delete that failed) the same task.
      const made = s.tasks.create({
        title: `Feedback: ${text.split('\n')[0]!.slice(0, 100)}`, notes: `${text}\n\n— ${from}`, assigneeKind: 'team', createdBy: SYSTEM_ID,
        ...(file ? { files: [{ fileId: file.id, name: file.name, mime: file.mime, size: file.size }] } : {}),
      }, { clientId: `feedback:${id}` });
      void s.ownership?.place?.(made.id); // made here, placed here
    } catch (error) {
      s.log.warn('feedback report kept in Firebase: no task made', { report: id, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    await request(run, `${documentsUrl(to)}/feedback/${encodeURIComponent(id)}`, { method: 'DELETE', headers }, 0);
  }
  return docs.length;
}

/** Asks now and then every POLL_MS. Returns the stop. */
export function startFeedbackReceiver(services: () => RuntimeServices, run: typeof fetch = fetch): () => void {
  let busy = false;
  const poll = () => {
    if (busy) return;
    busy = true;
    receiveFeedback(services(), run)
      .catch((error: unknown) => services().log.warn('feedback fetch failed', { error: error instanceof Error ? error.message : String(error) }))
      .finally(() => { busy = false; });
  };
  const first = setTimeout(poll, 15_000);
  const every = setInterval(poll, POLL_MS);
  first.unref?.();
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
}
