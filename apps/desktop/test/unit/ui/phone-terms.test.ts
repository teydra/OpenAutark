// When a phone asks for the terms (ui/pwa/phone-terms.ts): only after a PC said that its person accepted nowhere, never
// without a PC or with one that cannot tell; the answer stays on the phone and goes to a PC that has not heard it.
// Owns: these assertions only. Never: a DOM, the card, or whose phone it is (test/unit/security/terms.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { termsAsked } from '../../../src/ui/onboarding/terms-asked.ts';
import { phoneTerms, TERMS_KEY } from '../../../src/ui/pwa/phone-terms.ts';
import { TERMS_VERSION, type TermsState } from '../../../src/shared/model/terms.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A phone whose storage outlives its page; `pc` answers terms.state (an Error: the call fails), `said`: what it was told. */
function phone() {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } };
  let page: ReturnType<typeof phoneTerms> | undefined;
  let open: () => void = () => {};
  let front: () => void = () => {};
  const rig = {
    kept, reads: 0, said: [] as number[], pc: new Error('offline') as TermsState | Error, away: false, here: 0,
    /** The page starts anew, as after closing the app or its update. */
    start() {
      page?.stop();
      termsAsked.value = false;
      page = phoneTerms({
        state: async () => { rig.reads += 1; if (rig.pc instanceof Error) throw rig.pc; return rig.pc; },
        accept: async (version) => {
          if (rig.away) throw new Error('offline');
          rig.said.push(version);
          if (!(rig.pc instanceof Error)) rig.pc = { accepted: true, version, person: rig.pc.person };
        },
        onOpen: (fn) => { open = fn; return () => { open = () => {}; }; },
        front: { on: (fn) => { front = fn; return () => { front = () => {}; }; } },
        storage, here: () => rig.here,
      });
    },
    async connect() { open(); await settle(); },
    async toFront() { front(); await settle(); },
    async accept() { page!.accept(); await settle(); },
  };
  return rig;
}

test('accepted on the PC: the person\'s phone never asks, not after an app update either', async () => {
  const one = phone();
  one.pc = { accepted: true, at: 4, version: TERMS_VERSION, person: 'human' };
  one.start();
  await one.connect();
  assert.equal(termsAsked.value, false);
  one.start();
  assert.equal(termsAsked.value, false, 'nor before the PC answers');
  await one.connect();
  assert.equal(termsAsked.value, false);
  assert.deepEqual(one.said, []);
});

test('nobody accepted: asked until the person accepts here; the PC hears it once and the next start does not ask', async () => {
  const one = phone();
  one.pc = { accepted: false, person: 'per_lena' };
  one.start();
  assert.equal(termsAsked.value, false, 'not before a PC said so');
  await one.connect();
  assert.equal(termsAsked.value, true);
  one.start();
  assert.equal(termsAsked.value, true, 'closed at the card: the next start covers at once');
  await one.connect();
  await one.accept();
  assert.equal(termsAsked.value, false);
  one.start();
  await one.connect();
  assert.equal(termsAsked.value, false);
  assert.deepEqual(one.said, [TERMS_VERSION]);
});

test('accepted on another device meanwhile: the phone stops asking when it comes to the front', async () => {
  const one = phone();
  one.pc = { accepted: false, person: 'per_lena' };
  one.start();
  await one.connect();
  one.pc = { accepted: true, version: TERMS_VERSION, person: 'per_lena' };
  await one.toFront();
  assert.equal(termsAsked.value, false);
  const { reads } = one;
  await one.toFront();
  assert.equal(one.reads, reads, 'no read at the front once it no longer asks');
});

test('no PC, an older PC or one that cannot tell: no question, no block', async () => {
  const one = phone();
  one.start();
  for (const pc of [new Error('offline'), new Error('Unknown method terms.state'), { accepted: false }, { accepted: true }]) {
    one.pc = pc;
    await one.connect();
    assert.equal(termsAsked.value, false);
  }
  assert.equal(one.kept.size, 0, 'nothing noted');
});

test('an Accept while the PC is away holds, and the next connection carries it there', async () => {
  const one = phone();
  one.pc = { accepted: false, person: 'per_lena' };
  one.start();
  await one.connect();
  one.away = true;
  await one.accept();
  assert.equal(termsAsked.value, false, 'the person goes on at once');
  one.start();
  assert.equal(termsAsked.value, false);
  one.away = false;
  await one.connect();
  assert.deepEqual(one.said, [TERMS_VERSION]);
  assert.equal(termsAsked.value, false);
});

test('raised terms ask again; the phone\'s answer never counts for another person', async () => {
  const one = phone();
  one.kept.set(TERMS_KEY, JSON.stringify({ person: 'per_lena', version: TERMS_VERSION - 1 }));
  one.pc = { accepted: true, version: TERMS_VERSION - 1, person: 'per_lena' }; // a PC that holds the older terms counts them as accepted
  one.start();
  await one.connect();
  assert.equal(termsAsked.value, true);
  await one.accept();
  one.pc = { accepted: false, person: 'per_nico' }; // the phone is Nico's now
  await one.connect();
  assert.equal(termsAsked.value, true, 'Lena\'s Accept is not his');
  assert.deepEqual(one.said, [TERMS_VERSION], 'and is not told as his');
});

test('a broken note is none; with blocked storage the phone still asks and accepts', async () => {
  const one = phone();
  one.kept.set(TERMS_KEY, '{');
  one.start();
  assert.equal(termsAsked.value, false);
  const blocked = () => { throw new Error('blocked'); };
  const page = phoneTerms({
    state: async () => ({ accepted: false, person: 'per_lena' }), accept: async () => undefined,
    onOpen: (fn) => { fn(); return () => {}; }, front: { on: () => () => {} },
    storage: { getItem: blocked, setItem: blocked, removeItem: blocked },
  });
  await settle();
  assert.equal(termsAsked.value, true);
  page.accept();
  assert.equal(termsAsked.value, false);
  page.stop();
});

test('accepted on the phone before it had a company: its first company never asks and hears it once', async () => {
  const one = phone();
  one.here = TERMS_VERSION;
  one.pc = { accepted: false, person: 'per_lena' };
  one.start();
  await one.connect();
  assert.equal(termsAsked.value, false);
  assert.deepEqual(one.said, [TERMS_VERSION]);
  await one.connect();
  one.start();
  await one.connect();
  assert.deepEqual(one.said, [TERMS_VERSION], 'not at every connection');
});

test('accepted on the phone without a company, and the PC then names another person: they are asked, and nothing is told as theirs', async () => {
  const one = phone();
  one.kept.set(TERMS_KEY, JSON.stringify({ person: 'per_lena', version: TERMS_VERSION }));
  one.here = TERMS_VERSION;
  one.pc = { accepted: false, person: 'per_nico' };
  one.start();
  await one.connect();
  assert.equal(termsAsked.value, true);
  assert.deepEqual(one.said, []);
});

test('accepted there, and the PC goes before it heard so: the next connection tells it', async () => {
  const one = phone();
  one.here = TERMS_VERSION;
  one.pc = { accepted: false, person: 'per_lena' };
  one.away = true;
  one.start();
  await one.connect();
  assert.equal(termsAsked.value, false);
  assert.deepEqual(one.said, []);
  one.away = false;
  await one.connect();
  assert.deepEqual(one.said, [TERMS_VERSION]);
});
