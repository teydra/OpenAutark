// A device that was let in already asks another one of its person for the list (My ID, joining). Two of them do: one that never got
// it, because the connection broke right after the digits (run.ts), and one that the other may never have heard of, because
// that one was off when it came in and the device that let it in is gone (introduce.ts). The second shows its way.
// It proves its key by signing for this one request; the other one's word is sealed to the box that one signed, so the server can
// neither read nor write it, and a bare end says nothing about the list.
// Owns: this exchange as the asking side has it. Never: what is made of the list, when it is asked.

import { utf8 } from '../../../shared/bytes.ts';
import { ASK_INFO, sealJson, toBox } from '../../../shared/link/index.ts';
import type { MyDeviceKind } from '../../../shared/model/my-id.ts';
import type { Entries } from '../../../shared/person/index.ts';
import type { Timers } from '../../flow/timers.ts';
import { cardOf, type Card } from '../notes.ts';
import type { Found } from './request.ts';
import { LONG, SealedTalk } from './sealed.ts';
import { againText, CODES, JOIN_MS, VERSION } from './words.ts';

export interface ListAsk {
  found: Found;
  /** The device that is asked, one of `found`. */
  pub: string;
  kind: MyDeviceKind;
  key: string;
  /** With the private half of `key`; base64url. */
  sign(data: Uint8Array): string;
  timers: Timers;
  /** The steps down to `key`. Without: a device that does not know it says so. */
  way?: Entries;
}
/** `unknown`: it says itself that `key` stands nowhere in its list. `silent`: nothing that could be believed. */
export type ListAnswer = { is: 'list'; list: unknown; card?: Card } | { is: 'notice'; notice: unknown } | { is: 'unknown' | 'silent' };

export async function askList({ found, pub, kind, key, sign, timers, way }: ListAsk): Promise<ListAnswer> {
  const device = found.person.devices.find((one) => one.pub === pub);
  if (!device) return { is: 'silent' };
  try {
    const { e, cipher } = await toBox(device.box, ASK_INFO);
    const c = await sealJson(cipher, { v: VERSION, kind, again: { key, sig: sign(utf8(againText(found.person.root, pub, key, e))) } });
    const talk = new SealedTalk(await found.ask(device.fp, { e, c }), cipher);
    talk.expect(LONG);
    return await new Promise((resolve) => {
      let shown = false;
      const done = (answer: ListAnswer, code: string) => { timers.clear(timer); talk.end(code); resolve(answer); };
      const timer = timers.set(() => done({ is: 'silent' }, CODES.timeout), JOIN_MS);
      talk.hear({
        word: (word) => {
          if (word.t === 'list') { const card = cardOf(word.card); done({ is: 'list', list: word.list, ...(card ? { card } : {}) }, CODES.done); }
          else if (word.t === 'notice') done({ is: 'notice', notice: word.notice }, CODES.done);
          else if (word.t !== 'unknown') done({ is: 'silent' }, CODES.unavailable);
          else if (!way || shown) done({ is: 'unknown' }, CODES.done);
          else { shown = true; talk.say({ t: 'way', way }); }
        },
        end: () => done({ is: 'silent' }, CODES.done),
      });
    });
  } catch { return { is: 'silent' }; } // it went, or the server would not
}
