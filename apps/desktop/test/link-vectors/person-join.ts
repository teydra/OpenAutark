// The test cases of joining a My ID with two digits (24.12.2026): the words as they are sealed, the code to scan, the search on the
// own network, and whole talks, once as the new device and once as the one that is in, as the PC's code goes through them today. The
// apps for Android and iPhone run the same cases in their own language. `node test/link-vectors/person-join.ts` writes
// person-join-v1.json, read by test/unit/person/join-vectors.test.ts.
//
// In every group: `name` says what the case is about. `guards` marks a case that keeps a stranger out ("stranger"), a device of the
// person in ("locked-out") or a line alive ("cut"). A letter like A or K stands for a key of `keys`, a number in `inside`, `list`,
// `learns` or `way` for an entry of `entries`. Times are ms. The order of the fields in a JSON text means nothing, all else is exact.
// - begin     the moment every case begins, in ms since 1970; `at`, `until` and `again` count from there
// - keys      seed (hex) and public key of each test key, and its fingerprint
// - boxes     the X25519 key of each device that is in: its 32 bytes (hex) and its public key
// - roots     the two My IDs of the file. R2 is another one; where a case says so, it stands behind the same nine digits
// - entries   each entry once, with its id
// - sealing   what `sealed` works with: the new device's 32 bytes for X25519 (hex) and its `e`, the `box` it asks, the 32 bytes `r` which
//             that one draws for the talk (hex), and the two keys that the proof gives later, `toOld` and `toNew` (hex)
// - sealed    one side of a talk. `says`: it says this word; `gets`: this word comes, sealed as `c` (`how`: what happened to it on
//             the way: a changed byte, it got lost, its `r` is a byte short, or `r` stands in front of a later word; "without r": the
//             older device knows of no `r`, puts nothing in front and seals with the 32 bytes that its key is made from);
//             `repeats`: the text before comes again; `comes`: a text that is no sealed word; `changes`: both use the keys of the
//             proof from now on (`only`: this side alone); `most`: how many letters a word in parts may have from now on. Out come
//             the sealed texts `c` it sends, the words it `hears`, and `ends` with its code. {times, of} is a letter so many
//             times; a long text stands there as its length and the SHA-256 of it (hex)
// - code      `makes`: the text of the code to these values. `text`: what it `reads` out of it, or null. `value` in hex
// - near      the new device looks for `number` on the own network; `places` stood in the code. `says`: goes out by UDP, `hears`: comes in,
//             `calls`: it opens this web socket. The 16 bytes it draws for a question are its `n`
// - answers   a device with this `number` (null: none yet) and this `port` hears a question: what it answers, or null
// - calls     whether a device with this `number` opens to a web socket that calls this path
// - talks     whole talks to the letter. `draws`: what is drawn for whom. "A" on both sides: the `request` (hex) and the X25519 scalars
//             the new device draws towards A, in their order: the one of the proof, then one for each `e`. "A old": the scalar A draws
//             for its answer, and the `r` (hex) it draws for each talk with a good `e`, in the order they begin, also when it says
//             nothing in one. The first word it says in a talk has these 32 bytes in front, inside `c`. A word stands there as
//             `text` and as `c`, its sealed form. A phone that writes the fields in another order opens `c` and compares what is in
//             it. Cases with one name on both sides are the same talk
// - here      the same without the letters: the word `here`, the mark of a scan, and what digits count for while a scan is there
// - asking    every other way it goes for the new device
// - rounds    what is counted from one request to the next, also over a restart
// - desk      what the device that is in holds, refuses and rings for, and what digits are tried against
// - later     devices that come to the server while the digits stand, and digits typed on a device that came there a moment ago. Here the
//             new device searches at the server itself: an answer comes at once, and nobody is on the own network
//
// A case of the last six has a `side`, what the devices hold when it begins (`inside`), and `steps`. A step is what happens `at` a time,
// and `out`: what comes of it. A step without anything that happens is what the time brought. In `out`, `to` lists for each other
// device what goes to it, in order: a word (`says`) or the end (`ends`: the code, null without one); the order between two devices
// means nothing. A `from` is what comes from one, written the same way. Outside `talks` a phone makes the words itself, with its own
// chance; `whole` is a word to say as it stands there, `broken`: a byte of its sealed form is changed.
// - side "new"  it draws the `digits` for every request and the `keys` one after the other. Its card: a phone, "New phone"
//     start     the person asks, with the `number` typed or the text of a `scan`. `server`: it "waits" with its answer, is "offline", or
//               says no with a `code` (`wait`: seconds). Without it: it answered at once
//     server    the server answers now
//     finds     a device of that number was found, by the server or on the own network, with its key signed by the My ID R (`root`: by
//               another one). `refuses`: the request does not get to it, and why. `later`: it is on its way until `stands`.
//               `near`: on the own network; without: by the server
//     clock     the clock of the device is set by so many ms. `at` counts on as before; `until` and `again` are what the clock shows
//     all       the own network was listened to for its time; nobody more is expected from there
//     there     from now on these are found when it asks for the list; in `later` also by its search. `refuses`: the question, or the request,
//               does not get to them
//     lets      that device has let the new one in, and the new one did not hear of it. `removes`, `by`: the new one was removed again
//     cancel, again   the person stops it, or wants new numbers
//     restart   the app was closed and is open again; it has what it wrote down. `resume`: it goes on after word 5 with this key
//     from      an older device says: `answer` (to the `digits` typed there), `list` (without numbers: the one of `inside` with the new
//               key, let in by that device; with numbers: exactly those entries), `gone` (with the entries that prove it), `declined` (the
//               person said no there)
//     out       `scanned` at an ask: the server is told that it comes from a scan. `mark`: the ask has one. `leaves`: it writes down whom it
//               asked and leaves its own My ID, before word 5 goes out. `in`: it is in, `by` whom. `screen`: what the person may see, when
//               it changed: null nothing any more, {} it is asking, `digits` and until when, `proved` the digits were right, `stop` why
//               it ended (`again`: when it goes on). `searches`: it asks the server who has the number (told in `later` alone)
// - side "old"  the device `me`. Its card: a PC, "Laptop A"
//     asks      a new device begins an exchange, which has this name from then on, with this `key`, these `digits` on its screen and its
//               `kind`. `address`: it comes over the own network from there; without: by the server. `scan`: it has the mark of the
//               code that is or was "open", of an "old" one before it, or a "wrong" one. `same`: the request of that exchange once more.
//               `v`: the version of the first word. `bare`: no request in it
//               With `again` instead: a device with this key wants the list. `wrong`: it signed that for another `e`. `twice`: with
//               the first word of that exchange, letter by letter
//     enters    the person types two digits. declines: says no. opens, closes: the code goes onto the screen, or off it
//     full      the server says that it had no place for one more
//     reached   the server took this device for its number (true), or the connection to it is gone (false). It is told in `later` alone, where
//               the device begins without one; in every other group it has been there for long
//     learns    another device of the person brought these entries. restart: the app was closed and is open again
//     from      the new device says `end`, `join`, `gone` (was this `key` removed?) or `way`. `wrong`: the proof or the signature is none
//     out       `rings`: a notification, and the kind of device it names. `desk`: what the person may see, when it changed: null nobody
//               asks, else how many ask, what `kind`, until when, whether the server had no place for one in the last 5 minutes
//               (`full`), one was `scanned`, or it rings no more (`quiet`). `entered`: what the digits came to, or null so far;
//               two in one step stand there as a list. `came`: who is in. `met`: a device that showed its way in. `code`: the
//               code on the screen (outside `talks`: the how many-th). `entries`: how many there are in the answer
// - side "in"   the device `me` is in, let in while the device it `asks` was off. `is`: what it was told
// Not in here: the proof of the digits itself (vectors.ts beside it), a list with as many devices as it can hold, 32 first words at
// once, more than ten ways or 600 questions for the list in a minute, a request to more than 16 devices.
// Owns: the order of the file and the meaning of its fields; the inputs stand in person-join-*.ts. Never: changes the code it runs.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { longOf, personNumberOf } from '../../src/shared/person/index.ts';
import { boxesOfFile } from './person-join-base.ts';
import { desk } from './person-join-desk.ts';
import { later } from './person-join-later.ts';
import { code, near, sealed } from './person-join-sealed.ts';
import { asking, here, rounds, talks } from './person-join-talks.ts';
import { BEGIN, entriesOfFile, keysOfFile, known, lines } from './person-line-base.ts';

export const JOIN_VECTORS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'person-join-v1.json');

const rootOf = async (name: string): Promise<object> => { const long = await longOf(known(name).pub); return { long, number: await personNumberOf(long) }; };

/** The whole file as text, a case in each line. */
export async function joinVectors(): Promise<string> {
  const roots = { R: await rootOf('R'), R2: await rootOf('R2') };
  const words = await sealed();
  const codes = await code();
  const lan = await near();
  const groups = { talks: await talks(), here: await here(), asking: await asking(), rounds: await rounds(), desk: await desk(), later: await later() };
  return lines({
    v: 1, begin: BEGIN, keys: keysOfFile(), boxes: boxesOfFile(), roots, entries: entriesOfFile(), // those that the groups used
    sealing: words.keys, sealed: words.cases, code: codes, near: [lan.asks], answers: lan.answers, calls: lan.calls, ...groups,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeFileSync(JOIN_VECTORS_FILE, await joinVectors());
