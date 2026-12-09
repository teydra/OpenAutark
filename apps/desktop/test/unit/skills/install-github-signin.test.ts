// The person's GitHub sign-in on skill installs (src/runtime/skills/install-github.ts withSignIn): sent only to GitHub's
// API and raw host; a refusal (HTTP 401/403) reads once without it; any other error stands, with no second call.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicFetch } from '../../../src/runtime/http/public-fetch.ts';
import { withSignIn } from '../../../src/runtime/skills/install-github.ts';

function recorder(fail?: (auth?: string) => Error | undefined) {
  const calls: Array<{ host: string; auth?: string }> = [];
  const fetch: PublicFetch = async (url, _limit, _signal, auth) => {
    calls.push({ host: url.host, auth });
    const error = fail?.(auth);
    if (error) throw error;
    return Buffer.from('ok');
  };
  return { calls, fetch };
}

const signal = new AbortController().signal;

test('the token goes to api.github.com and raw.githubusercontent.com only', async () => {
  const { calls, fetch } = recorder();
  const get = withSignIn(fetch, 'tok');
  for (const url of ['https://api.github.com/repos/a/b', 'https://raw.githubusercontent.com/a/b/x', 'https://example.com/x']) {
    await get(new URL(url), 10, signal);
  }
  assert.deepEqual(calls.map((c) => c.auth), ['Bearer tok', 'Bearer tok', undefined]);
});

test('a refused token (401/403) reads once without it', async () => {
  for (const status of [401, 403]) {
    const { calls, fetch } = recorder((auth) => (auth ? new Error(`Download returned HTTP ${status}.`) : undefined));
    assert.equal((await withSignIn(fetch, 'tok')(new URL('https://api.github.com/x'), 10, signal)).toString(), 'ok');
    assert.deepEqual(calls.map((c) => c.auth), ['Bearer tok', undefined]);
  }
});

test('any other error stands: no second call without the token', async () => {
  for (const message of ['Download exceeds its size limit.', 'This operation was aborted', 'Download returned HTTP 404.']) {
    const { calls, fetch } = recorder(() => new Error(message));
    await assert.rejects(withSignIn(fetch, 'tok')(new URL('https://api.github.com/x'), 10, signal), { message });
    assert.equal(calls.length, 1, message);
  }
});
