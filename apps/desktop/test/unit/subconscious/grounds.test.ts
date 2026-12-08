// The rule of what the subconscious may claim about a go-ahead (subconscious/grounds.ts, 08.12.2026, feedback 23.1.6).
// Owns: these assertions only. Never: real models, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantsPermission, grounded } from '../../../src/runtime/subconscious/grounds.ts';

test('grantsPermission: a go-ahead given, in its usual forms – and nothing that only waits for one, needs one or names one to come', () => {
  for (const given of [
    "The lead passed on the owner's OK – the post may go out now.",
    "The lead ended the wait after the owner's OK.",
    'The owner approved the first public post.',
    'The owner gave the go-ahead for the launch.',
    'Go ahead and publish.',
    'I have seen the draft. Post it.',
    'You can now send the invoice.',
    'Der Beitrag ist freigegeben.',
  ]) assert.equal(grantsPermission(given), true, given);
  for (const pending of [
    "The first public post goes to the owner as a finished piece before it goes out.",
    "The post waits for the owner's OK.",
    'The draft goes to the owner later.',
    "It may go out only after the owner's OK.",
    'The post is not approved yet.',
    'The lead ended my wait on them – it is mine to move again.',
    'Open again: first public post.',
    'Needs the owner\'s approval.',
    'Der Beitrag darf erst nach der Freigabe raus.',
    '',
  ]) assert.equal(grantsPermission(pending), false, pending);
});

test('grounded: a text without a go-ahead always stands; one with a go-ahead only on a ground that states one', () => {
  assert.equal(grounded('The post goes to the owner first.', ''), true);
  assert.equal(grounded("The lead passed on the owner's OK.", "The post waits for the owner's OK."), false);
  assert.equal(grounded("The lead passed on the owner's OK.", ''), false);
  assert.equal(grounded('The owner approved the post.', 'Post it.'), true);
});
