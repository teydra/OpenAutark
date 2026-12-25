// Where the store's files lie and how they are read: plain files of raw.githubusercontent.com, never api.github.com, and never
// what an address leads on to. Each answer is read up to a size the caller names and not a byte further, and the bytes come
// back as they were served. In a test run (WORKFORCE_TEST_DATA) the same paths can lie at another address,
// WORKFORCE_TEST_PLUGIN_STORE; without that run the variable means nothing.
// Owns: the addresses, one request and its errors. Never: decides when to ask, or whether what came is right.

import { readUpTo } from '../../../shared/bytes.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { GITHUB_RAW } from '../../../shared/model/library.ts';

export const STORE_REPO = 'teydra/autark-plugins';
const TIMES = { list: 30_000, file: 120_000 } as const;

const testBase = (): string | undefined => (process.env.WORKFORCE_TEST_DATA ? process.env.WORKFORCE_TEST_PLUGIN_STORE || undefined : undefined);
const raw = (): string => testBase() ?? GITHUB_RAW;

export const listUrl = (): string => `${raw()}${STORE_REPO}/index/plugins.json`;
export const outUrl = (): string => `${raw()}${STORE_REPO}/main/out.json`;
export const filesUrl = (hash: string): string => `${raw()}${STORE_REPO}/index/files/${hash}.txt`;

const encoded = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

/** One file of a plugin at exactly the version's commit. */
export const fileUrl = (at: { repo: string; commit: string; path: string }, file: string): string =>
  `${raw()}${encoded(at.repo)}/${at.commit}/${at.path ? `${encoded(at.path)}/` : ''}${encoded(file)}`;

export type Fetched = { status: 'new'; bytes: Uint8Array; etag?: string } | { status: 'same' } | { status: 'missing' } | { status: 'over' };

/** Reads one file: at most `max` bytes of it (`over`: it is longer). With the `etag` of the copy at hand it may be the `same`. */
export async function fetchRaw(url: string, max: number, options: { etag?: string; signal?: AbortSignal; kind?: keyof typeof TIMES } = {}): Promise<Fetched> {
  const late = AbortSignal.timeout(TIMES[options.kind ?? 'list']);
  const signal = options.signal ? AbortSignal.any([options.signal, late]) : late;
  try {
    const answer = await fetch(url, { redirect: 'manual', signal, headers: options.etag ? { 'if-none-match': options.etag } : {} });
    if (answer.status !== 200) await answer.body?.cancel().catch(() => undefined);
    if (answer.status === 304 && options.etag) return { status: 'same' };
    if (answer.status === 404) return { status: 'missing' };
    if (answer.status === 429) throw new WorkforceError('rate_limited', 'GitHub is limiting downloads from this network. Try again in an hour.');
    if (answer.status !== 200) throw new WorkforceError('unavailable', `The plugin store cannot be read just now: GitHub answered ${answer.status}. Try again later.`);
    const { bytes, over } = answer.body ? await readUpTo(answer.body.getReader(), max) : { bytes: new Uint8Array(), over: false };
    if (over) return { status: 'over' };
    const etag = answer.headers.get('etag');
    return { status: 'new', bytes, ...(etag ? { etag } : {}) };
  } catch (error) {
    if (error instanceof WorkforceError) throw error;
    if (late.aborted) throw new WorkforceError('timeout', 'The plugin store took too long to answer. Try again later.');
    throw new WorkforceError('unavailable', 'The plugin store cannot be reached. Is this PC online?');
  }
}
