// A passkey sign-in where the site names no passkey (main/workspace-passkeys.ts): one account is taken, several are the
// person's choice, and Electron hears exactly one answer. The whole sign-in: test/ui/site-passkeys-window.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Session, WebAuthnAccount } from 'electron';
import { boxHeight, specPage, type BoxSpec } from '../../../src/main/box-in-window.ts';
import { accountBox, answerPasskeyAccounts } from '../../../src/main/workspace-passkeys.ts';

const ann: WebAuthnAccount = { credentialId: 'a', name: 'ann@x.example', displayName: 'Ann' };
const ben: WebAuthnAccount = { credentialId: 'b', name: 'ben@x.example', displayName: 'ben@x.example' };

/** What Electron hears for these accounts when the box answers with `ask`. */
async function answers(accounts: WebAuthnAccount[], ask: (box: BoxSpec) => Promise<number>) {
  let listener: (...args: unknown[]) => void = () => {};
  const heard: unknown[] = [];
  answerPasskeyAccounts({ on: (_name: string, on: typeof listener) => { listener = on; } } as unknown as Session, ask);
  listener({}, { relyingPartyId: 'x.example', accounts, frame: null }, (id: unknown) => heard.push(id));
  await new Promise((resolve) => setImmediate(resolve));
  return heard;
}

test('one account signs in without a question', async () => {
  assert.deepEqual(await answers([ann], () => assert.fail('no box')), ['a']);
});

test('several accounts: the person\'s pick, and Cancel or a box that fails refuses the request', async () => {
  assert.deepEqual(await answers([ann, ben], async () => 1), ['b']);
  assert.deepEqual(await answers([ann, ben], async (box) => box.cancelId), [undefined]);
  assert.deepEqual(await answers([ann, ben], async () => { throw new Error('no window'); }), [undefined]);
});

test('the box names the site and each account, one under the other in the key\'s order, Cancel last', () => {
  const box = accountBox('x.example', [ann, ben, { credentialId: 'c' }]);
  assert.deepEqual(box.buttons, ['ann@x.example (Ann)', 'ben@x.example', 'Account 3', 'Cancel']);
  const page = specPage(box);
  assert.match(page, /<h1>Sign in to x\.example<\/h1>/);
  assert.match(page, /<div class="buttons stacked">/);
  assert.deepEqual([...page.matchAll(/<button[^>]*>([^<]*)</g)].map((one) => one[1]), box.buttons);
  assert.ok(!page.includes('class="main"') && !page.includes('autofocus'), 'no account is put forward, and Enter alone picks none');
  assert.ok(boxHeight(box) > boxHeight(accountBox('x.example', [ann, ben])), 'room for every account');
});
