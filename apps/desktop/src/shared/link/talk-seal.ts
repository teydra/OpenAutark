// The first keys of one talk between a new device and one that is in (My ID, joining), until the digits are proved.
// Both begin with the two keys that the new one's `e` and the old one's box give (seal.ts). The new one makes an `e` for every
// talk. The old one draws 32 bytes for every talk and says everything under a key made from them; they stand in front of its
// first sealed word. So every talk has keys of its own.
// Android and iOS port the same bytes: test/link-vectors/person-join-v1.json.
// Owns: these keys and the form of the old one's first word. Never: what a word says, its parts, the keys of the proof (digit-proof.ts).

import { concat, type Bytes } from '../bytes.ts';
import { FRESH, hkdf, type Fresh } from './crypto.ts';
import { CounterCipher, keysFromSender, keysToBox, type Box, type Cipher } from './seal.ts';

const ASK_INFO = 'wf-my-id-ask-v1';
const TALK_INFO = 'wf-my-id-talk-v1';
/** How many bytes the old one draws. */
const DRAWN = 32;

const keyOfTalk = (toOpener: Bytes, drawn: Uint8Array): Promise<Bytes> => hkdf(toOpener, drawn, TALK_INFO, 32);

/** The new device's end: `e` goes along with its first word. What the old one drew comes in front of the first word it says. */
export async function openTalk(box: string, fresh: Fresh = FRESH): Promise<{ e: string; cipher: Cipher }> {
  const { e, toOwner, toOpener } = await keysToBox(box, ASK_INFO, fresh);
  let came: (drawn: Uint8Array) => void = () => {};
  const drawn = new Promise<Uint8Array>((resolve) => { came = resolve; });
  const cipher = new CounterCipher(toOwner, drawn.then((bytes) => keyOfTalk(toOpener, bytes)));
  let first = true;
  return {
    e,
    cipher: {
      seal: (plain) => cipher.seal(plain),
      open: (frame) => {
        if (!first) return cipher.open(frame);
        first = false;
        came(frame.slice(0, DRAWN));
        return cipher.open(frame.slice(DRAWN));
      },
    },
  };
}

/** The end of the device that is in, one for every talk; undefined when `e` is malformed. */
export async function answerTalk(mine: Box, e: unknown, fresh: Fresh = FRESH): Promise<Cipher | undefined> {
  const keys = await keysFromSender(mine, e, ASK_INFO);
  if (!keys) return undefined;
  const drawn = fresh.bytes(DRAWN);
  const cipher = new CounterCipher(await keyOfTalk(keys.toOpener, drawn), keys.toOwner);
  let first = true;
  return {
    open: (frame) => cipher.open(frame),
    seal: async (plain) => {
      if (!first) return cipher.seal(plain);
      first = false;
      return concat(drawn, await cipher.seal(plain));
    },
  };
}
