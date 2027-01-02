// Owns: the cheap sign that somebody in a room may be asking for a colleague. Never: a model; whether anybody was asked for, it says.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayAsk, named } from '../../../src/runtime/calls/topics/asked.ts';

const outside = [{ name: 'Jonas Weber' }, { name: 'Zoë' }, { name: 'Al' }];

test('a name that is not in the room or words people ask with are a sign, in English and German', () => {
  for (const text of [
    'Jonas, are you there?', 'What would zoë say to that?', 'Can somebody from design join us?', 'Let us get someone from sales in here.',
    'Who knows how the tax works?', 'Could you bring the lawyer in?', 'Invite the designer, please.', 'Autark, we need help.',
    'Hol mal den Steuerberater dazu.', 'Kann jemand aus dem Design kommen?', 'Wir sollten wen aus dem Vertrieb dazuholen.',
    'Lade bitte die Buchhaltung ein.', 'Wer kann uns das erklären?', 'Kannst du den Anwalt reinholen?',
  ]) assert.equal(mayAsk(text, outside), true, text);
});

test('ordinary talk, and somebody who is in the room already, are none', () => {
  for (const text of [
    'The bridge needs a new sensor.', 'I will send you the invoice tomorrow.', 'Das Wetter ist heute wirklich schön.',
    'Die Rechnung ist falsch, da fehlt die Mehrwertsteuer.', 'Kim, can you show the drawing?', 'We also finished the alarm.',
  ]) assert.equal(mayAsk(text, outside), false, text);
});

test('a part of a name is enough; one of two letters is not, and no name inside another word', () => {
  const who = (text: string) => named(text, outside).map(({ name }) => name);
  assert.deepEqual(who('weber should see this'), ['Jonas Weber']);
  assert.deepEqual(who('Al and the Webers went home'), []);
  assert.deepEqual(who('Jonas and Zoë'), ['Jonas Weber', 'Zoë']);
});
