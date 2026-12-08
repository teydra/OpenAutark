// The rule of what the subconscious may claim about a go-ahead (subconscious/grounds.ts, 08.12.2026, feedback 23.1.6).
// Owns: these assertions only. Never: real models, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantsPermission, grounded } from '../../../src/runtime/subconscious/grounds.ts';
import { waitEndedWords } from '../../../src/runtime/tasks/lifecycle.ts';

const is = (expected: boolean, sentences: string[]) => { for (const sentence of sentences) assert.equal(grantsPermission(sentence), expected, sentence); };

test('grantsPermission: a go-ahead given, in its usual forms – and nothing that only waits for one, needs one or names one to come', () => {
  is(true, [
    "The lead passed on the owner's OK – the post may go out now.",
    "The lead ended the wait after the owner's OK.",
    'The owner approved the first public post.',
    'The owner gave the go-ahead for the launch.',
    'Go ahead and publish.',
    'I have seen the draft. Post it.',
    'You can now send the invoice.',
    'Der Beitrag ist freigegeben.',
  ]);
  is(false, [
    "The first public post goes to the owner as a finished piece before it goes out.",
    "The post waits for the owner's OK.",
    'The draft goes to the owner later.',
    "It may go out only after the owner's OK.",
    'The post is not approved yet.',
    `The lead ${waitEndedWords('First public post')}`,
    'Open again: first public post.',
    'Needs the owner\'s approval.',
    'Der Beitrag darf erst nach der Freigabe raus.',
    '',
  ]);
});

test('grantsPermission: a "no" or "needed" that says nothing about the go-ahead does not hide it', () => {
  is(true, [
    'The owner approved the post, no changes needed.',
    'The owner approved the post – nothing else is needed.',
    'It is approved, but I have not sent it yet.',
  ]);
  is(false, [
    'If the owner agrees, it may go out.',
    'It may go out, but only if the owner agrees.',
    'The approval is still pending, the post can go out then.',
    'The post still needs the OK, then it may go out.',
    'Once the owner has given the OK, post it.',
    'Sobald der Chef das OK gegeben hat, kann der Post raus.',
    'Der Chef hat das OK noch nicht gegeben, der Post bleibt hier.',
    "Don't post it.",
    'Nobody approved it.',
    "The post isn't approved.",
  ]);
});

test('grantsPermission: what someone can do, how to send a thing and a shared folder are no go-ahead', () => {
  is(false, [
    'Mara can post on Instagram via the scheduling account.',
    'Send it as a PDF to the tax office.',
    'Release it through the store console.',
    'Der Ordner ist für Mara freigegeben.',
    'Die freigegebenen Ordner liegen auf dem Server.',
  ]);
  is(true, ['The post can go out.', 'The invoice can be sent.', 'Post it on Friday.', 'Yes, you can publish.', 'OK, send it to Maria.', 'Den Ordner kenne ich, der Beitrag ist freigegeben.']);
});

test('grantsPermission: German go-aheads', () => {
  is(true, [
    'Der Chef hat das OK gegeben, der Post kann raus.',
    'Ja passt, kann raus.',
    'Die Chefin gab grünes Licht.',
    'Die Freigabe wurde erteilt.',
    'Der Beitrag kann jetzt veröffentlicht werden.',
    'Schick es raus.',
    'Passt so, raus damit.',
  ]);
});

test('grantsPermission: a question grants nothing, and a condition needs no comma (Vera, 08.12.2026)', () => {
  is(false, [
    'Has he given the OK?',
    'Gibt es schon ein OK?',
    'Kann raus?',
    'Can I post it?',
    'Kann raus sobald er OK gibt.',
    'Post it once Konrad approves.',
    'Schick es raus falls sie zustimmt.',
    'Release it as soon as the lead approves.',
  ]);
  is(true, ['Can I post it? Yes, post it.', 'Kann raus? Ja, kann raus.']);
  assert.equal(grounded('Stanislaus gave the OK for the post.', 'Has he given the OK?'), false);
  assert.equal(grounded('Stanislaus gave the OK for the post.', 'Gibt es schon ein OK?'), false);
});

test('grounded: a text without a go-ahead always stands; one with a go-ahead only on a ground that states one', () => {
  assert.equal(grounded('The post goes to the owner first.', ''), true);
  assert.equal(grounded("The lead passed on the owner's OK.", "The post waits for the owner's OK."), false);
  assert.equal(grounded("The lead passed on the owner's OK.", ''), false);
  assert.equal(grounded('The owner approved the post.', 'Post it.'), true);
  assert.equal(grounded('The owner approved the post.', 'Ja passt, kann raus.'), true);
});
