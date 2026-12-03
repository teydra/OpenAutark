// 03.12.2026 (a one-time sign-in link of a mail reached a run journal row; the opaque "/magic-link#…" form shows no secret name and
// no key shape): what a tool prints and what the journal keeps hides the credential of a web address – a presentation rule, never
// a change of what a call does.
//  - a secret query or fragment value ("?token=…", "#access_token=…", "#/login?code=…") reads "hidden"; so does a password in the
//    address, the token after "/magic-link/" and an opaque fragment behind a sign-in path ("/magic-link#opaque");
//  - every other address – plain, with an ordinary query, a fragment anchor, a trailing dot, in prose or in JSON – comes out byte for byte;
//  - masking twice changes nothing;
//  - through the real Registry: a result, a thrown error, a refusal (with and without a call id), the journal's call args, preview and
//    stored output hold the mask, never the value – and the tool itself still receives the address exactly as the agent wrote it.
// Owns: these assertions. Never: a real address, a real journal or a real provider – invented example.invalid addresses and values only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { defineTool, internal } from '../../../src/runtime/tools/builtin/util.ts';
import { failure, text } from '../../../src/runtime/tools/types.ts';
import { maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const VALUE = 'Qm4xT8vLk2ZrN7wBc5Hd'; // invented, 20 characters, no key shape
const SIGNED_IN = [
  [`https://app.example.invalid/auth/callback?token=${VALUE}`, 'https://app.example.invalid/auth/callback?token=hidden'],
  [`https://app.example.invalid/cb?page=2&code=${VALUE}&x=1`, 'https://app.example.invalid/cb?page=2&code=hidden&x=1'],
  [`https://app.example.invalid/cb?a=1&amp;access_token=${VALUE}`, 'https://app.example.invalid/cb?a=1&amp;access_token=hidden'],
  [`https://app.example.invalid/cb#access_token=${VALUE}&state=s1&lang=de`, 'https://app.example.invalid/cb#access_token=hidden&state=hidden&lang=de'],
  [`https://app.example.invalid/#/login?token=${VALUE}`, 'https://app.example.invalid/#/login?token=hidden'],
  [`https://app.example.invalid/magic-link#${VALUE}`, 'https://app.example.invalid/magic-link#hidden'],
  [`https://app.example.invalid/account/Verify-Email#${VALUE}`, 'https://app.example.invalid/account/Verify-Email#hidden'],
  [`https://app.example.invalid/magic-link/${VALUE}`, 'https://app.example.invalid/magic-link/hidden'],
  [`https://app.example.invalid/reset_password/${VALUE}?lang=de`, 'https://app.example.invalid/reset_password/hidden?lang=de'],
  [`https://someone:${VALUE}@host.example.invalid/path`, 'https://hidden@host.example.invalid/path'],
] as const;

const PLAIN = [
  'https://example.invalid',
  'https://example.invalid/',
  'https://Example.invalid:8443/a%20b/c?x=1&y=%C3%A4#section-2',
  'http://example.invalid/docs/page.html?lang=de&page=2',
  'https://example.invalid/verify/email', // a sign-in word, but no token behind it
  'https://example.invalid/login#top',    // an anchor behind a sign-in path is no token (16+ characters of one are)
  'https://user@example.invalid/x',       // user name without a password
  'https://example.invalid/a/b?empty=&flag&=odd',
  'wss://example.invalid/socket',
] as const;

test('a credential of an address reads "hidden" in every form', () => {
  for (const [raw, masked] of SIGNED_IN) {
    const out = maskLinksInText(`see ${raw} for the rest`);
    assert.equal(out, `see ${masked} for the rest`, masked);
    assert.ok(!out.includes(VALUE), `no part of the value stays in ${masked}`);
    assert.equal(maskLinksInText(out), out, 'idempotent');
  }
});

test('an address of no credential keeps every byte – alone, in prose, in JSON, with a trailing dot', () => {
  for (const raw of PLAIN) {
    assert.equal(maskLinksInText(raw), raw, raw);
    assert.equal(maskLinksInText(`Open (${raw}), then ${raw}.`), `Open (${raw}), then ${raw}.`, `in prose: ${raw}`);
    const json = JSON.stringify({ url: raw, nested: [{ href: raw }] });
    assert.equal(maskLinksInText(json), json, `in JSON: ${raw}`);
  }
  assert.equal(maskLinksInText('no address here: token=abc and a://b'), 'no address here: token=abc and a://b');
});

test('the same text twice: credentials hidden, the ordinary address beside it untouched', () => {
  const normal = 'https://example.invalid/docs?lang=de#faq';
  const out = maskLinksInText(`${normal}\nlogin: https://app.example.invalid/magic-link#${VALUE}.\n${normal}`);
  assert.equal(out, `${normal}\nlogin: https://app.example.invalid/magic-link#hidden.\n${normal}`);
});

const tool = (seen: string[]) => defineTool<{ url: string }>({
  name: 'probe.open',
  description: 'Opens an address (test tool).',
  inputSchema: { type: 'object', properties: { url: { type: 'string' }, fail: { type: 'boolean' } }, required: ['url'], additionalProperties: false },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Open ${args.url}`),
  async run(args) {
    seen.push(args.url);
    if ((args as { fail?: boolean }).fail) return failure(`could not open ${args.url}`); // a tool's own error text quotes the address
    return text(`opened ${args.url}`);
  },
});

function rig() {
  const h = setup();
  const services = h.services as RuntimeServices;
  const journal: Array<{ kind: string; name?: string; data: unknown }> = [];
  services.runs = { item: (_runId: string, item: { kind: string; name?: string; data: unknown }) => { journal.push(item); return { id: `ri_${journal.length}` }; }, updateItem: () => undefined } as unknown as RuntimeServices['runs'];
  const seen: string[] = [];
  const registry = new Registry({ services: () => services });
  registry.register(tool(seen));
  const base: Omit<ToolContext, 'services'> = { agent: h.org.require('ag_tom'), runId: 'run_1', conversationId: h.chat.id, mode: 'general', signal: new AbortController().signal, status: () => {} };
  let serial = 0;
  const call = (name: string, args: Record<string, unknown>, withId = true) => registry.call(name, args, base, withId ? `c${++serial}` : '');
  return { seen, journal, call };
}
const textOf = (output: { content?: Array<{ type: string; text?: string }> }): string => (output.content ?? []).map((part) => part.text ?? '').join('\n');

test('through the registry: result and journal hide the credential, the tool receives the address as written', async () => {
  const r = rig();
  const [raw, masked] = SIGNED_IN[5];
  const result = await r.call('probe.open', { url: raw });
  assert.deepEqual(r.seen, [raw], 'execution address unchanged, byte for byte');
  assert.equal(textOf(result), `opened ${masked}`);
  assert.ok(!JSON.stringify(r.journal).includes(VALUE), 'no journal row holds the value (call args, summary, preview, stored output)');
  assert.ok(JSON.stringify(r.journal).includes(masked), 'the masked address is journaled');
});

test('through the registry: a failure that quotes the address is masked too', async () => {
  const r = rig();
  const [raw, masked] = SIGNED_IN[0];
  const result = await r.call('probe.open', { url: raw, fail: true });
  assert.equal(result.isError, true);
  assert.equal(textOf(result), `could not open ${masked}`);
  assert.deepEqual(r.seen, [raw]);
  assert.ok(!JSON.stringify(r.journal).includes(VALUE));
});

test('through the registry: a refusal that quotes the address (with and without a call id) is masked, answered and journaled alike', async () => {
  const r = rig();
  const [raw, masked] = SIGNED_IN[3];
  for (const withId of [true, false]) {
    const result = await r.call(raw, {}, withId);
    assert.equal(result.isError, true);
    assert.ok(textOf(result).includes(masked), `refusal names the masked address (call id: ${withId})`);
    assert.ok(!textOf(result).includes(VALUE), `refusal never shows the value (call id: ${withId})`);
  }
  assert.ok(!JSON.stringify(r.journal).includes(VALUE), 'the journaled refusal holds no value');
  assert.equal(r.seen.length, 0, 'nothing ran');
});

test('through the registry: an ordinary address passes result and journal byte for byte', async () => {
  const r = rig();
  const raw = 'https://Example.invalid:8443/a%20b/c?x=1&y=%C3%A4#section-2';
  const result = await r.call('probe.open', { url: raw });
  assert.deepEqual(r.seen, [raw]);
  assert.equal(textOf(result), `opened ${raw}`);
  assert.ok(JSON.stringify(r.journal).includes(JSON.stringify(raw).slice(1, -1)), 'the journal keeps it whole');
});
