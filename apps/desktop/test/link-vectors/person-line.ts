// The test cases of how a person's own devices talk with each other (My ID, 24.12.2026): what one device hears goes in, what it
// answers, believes and does comes out, as the PC's code does it today. The apps for Android and iPhone run the same cases in
// their own language. `node test/link-vectors/person-line.ts` writes person-line-v1.json, read by test/unit/person/line-vectors.test.ts.
//
// In every group: `name` says what the case is about. `guards` marks a case that keeps a stranger out ("stranger"), a device of the
// person in ("locked-out") or a line alive ("cut"). A letter or a word like A or link32 in a field of a case stands for a key of
// `keys`. A number in `list`, `holds` or `learns` stands for an entry of `entries` (in `whom`: of `sketches`). Texts in `gets`, `says`
// and `reply` are messages as they go over the line; the order of the fields in a JSON text means nothing, all else is exact. In
// `messages`, "#12" in a text is entry 12: put its JSON there instead, quotation marks and all. Times are ms.
// - begin     the moment the cases begin, in ms since 1970. `at` in messages, patience and whom is such a moment; in dial, near and
//             meeting it counts from the beginning of the case
// - keys      seed (hex) and public key of each test key, and its fingerprint
// - entries   each entry once, with its id
// - sketches  the entries of `whom` in short. Who came, went and when is all that counts there, no signature is looked at: "R:A" the
//             first device, "A+B" A lets B in, "A-B,C/D" A removes B and C while D stays, "A!" A leaves
// - digests   the digest of a list
// - messages  the device `me` holds the entries `holds`, says `card` of itself, and has a line with `peer`. `beside`: what it has noted:
//             `cards` and `agents` (who signed, by entry id), `heard` (a removed device that knows it, since when), `told` (when a
//             device last got the list), `knows` (removals of mine, by entry id, and who has them). It has been in for a day.
//             A step is one event at `at`: `tell` (the line opened or the list changed), `gets` (a message) or `line: "new"` (the
//             line before is over, this is the next one). A message gets its turn at once, but with `waits` it only lies there until
//             the step `turn`, where all that lie there get theirs, one after the other. Out come `says` (its answers, in order), `open` (the line stays) and
//             `changed` (what the screen shows is another one now); `then`: what it holds and has noted after the last step
// - patience  what one device may cost another. `of` is only a word for a device here, no key of `keys`; `out`: it is out by the own
//             list. `spend`: a message came. `messages` (1 when it is not there) and `useless` (signatures looked at for nothing,
//             0 when not there) are its price; `how`: "fine" (a list without fault), "failed" (this device could not write it down)
//             or "stopped" (too many wrong signatures in one). `times`: so many of them at the same moment. `may`: whether signatures
//             of that device are looked at now. Out come `open` (the line stays) and `wait`: how long there is no new line with
//             it, in whole ms, rounded
// - draws     the value by which two devices are drawn for a turn of ten minutes: SHA-256, in hex
// - whom      whom the device `me` keeps in touch with at `at`. `list`: numbers of `sketches`; `seen`: when it first saw each of them, in
//             the same order; `told`: removed devices that have not heard it yet and are told; `knows`: when `me` left the list
//             itself: who has that already. Out come `pins`, in their order, and `next`: in how many ms it is asked again, when
//             there is a turn
// - dial      `me` holds `list` and wants a line with `other`; `smaller` is the one whose fingerprint comes first. Events: `start`;
//             `way`: from now on a dial of mine "works", "fails" (no connection) or there is "none" (no address); `theirs`: a line
//             comes in that ends with a proof for this key; `knocks`: so many sockets come in and say nothing, before `theirs` of
//             the same event; `over`: the way these come, "near" (the own network, also when it is not there) or "meeting" (the
//             meeting server); `breaks`: every line that stands breaks; `wake`: the device woke or has another network;
//             `found`: this device is at a new place in the own network, and only it is woken, at most so often; `learns`: its list
//             grew. `also`: further devices `me` wants a line with; then each dial says `to` whom. Out comes what `happens` until
//             `until`: "dials", "opens" (line number, by whom), "ends", "refuses" (a socket is closed: `code`, or
//             none). The other side answers a dial at once
// - near      the device A listens on the own network, with `long` as the long form of the My ID and `port` for its own web socket
//             server, and keeps in touch with the devices `knows`. `draws`: the 16 bytes of each of its questions, in order.
//             Events: `start`, `refresh` (it woke, or the network is another one), `gets` or `base64`: a message `from` an address,
//             `times` times. A line without any of them is its own second question a moment later. `then`: what it does:
//             `says` from "the port of all" (47814) or "a port of its own", `to` an address; `place`: it dials this place, for the
//             device `of`; nothing: silence
// - meeting   the device `me` holds `list`, wants to meet `peers`, and speaks with the meeting server. `box`: the seed (hex) of its
//             X25519 key for this session. `number`: it has had its yes to `have` before. `taken`: so many times no to `take`, the last
//             one at that time. Events: `gets`, `peers` (whom it wants to meet from now on), `learns` (entries that came another
//             way), `breaks` (the connection ends with this code). The server pings every 20 seconds, so the connection lives. Out
//             comes what `happens` until `until`: "connects", what it `says`, "closes", `waits` (why there is no number yet:
//             "offline", "soon", or "nothing" any more; at first it is "offline"), "a new My ID" (it throws its root away and begins
//             with a new one; the case ends there). `ref` counts from 1 here; a phone may count as it likes, the answer has the same.
//             "connects" has no time: the wait before the next connection is spread by chance
// - find      the answer of the server to `find` for the nine `digits`: the devices believed (`links`: how many lead to it), or null
// - further   what goes over a line beside the list. `me` has a line with `peer` and somebody for the kinds in `handles`: one who
//             "gives" the body back, "throws", or "waits" until a step `ends` it. "$1" is the first word `me` drew itself (the `n` of
//             a ping or the `id` of an ask), "$2" the second: a phone draws its own, in `says` and `gets` it stands for that one. A step
//             is at `at`: `line` (it is "gone", or a "new" one stands), `learns` (its list grew), `sends` (a message of its own, `went`:
//             it went out), `asks` (with `ms` to answer), `refresh` (it asks for news and waits so many ms at most), `gets`. Out come
//             `says`, `open`, `handled` (what somebody here was given, `ask`: an answer is waited for), `answers` (to its own asks, by their
//             number: `body`, or `no` and why) and `news` (who was heard and who was not). At most 3 asks of one device are at work.
//             A body has at most 524288 - 512 bytes as JSON, and a message costs one more for each whole 524288 bytes
// Not in here: the new root after a no to `take` (it is drawn), joining (person-join-v1.json).
// Owns: the order of the file and the meaning of its fields; the inputs stand in person-line-*.ts. Never: changes the code it runs.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { BEGIN, entriesOfFile, keysOfFile, lines, sketchesOfFile } from './person-line-base.ts';
import { dial, draws, whom } from './person-line-links.ts';
import { find, meeting } from './person-line-meeting.ts';
import { further } from './person-line-further.ts';
import { near } from './person-line-near.ts';
import { digests, messages, patience } from './person-line-talk.ts';

export const LINE_VECTORS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'person-line-v1.json');

/** The whole file as text, a case in each line. */
export async function lineVectors(): Promise<string> {
  const groups = {
    digests: digests(), messages: await messages(), patience: patience(), draws: draws(), whom: whom(), dial: await dial(), near: await near(),
    meeting: await meeting(), find: await find(), further: await further(),
  };
  return lines({ v: 1, begin: BEGIN, keys: keysOfFile(), entries: entriesOfFile(), sketches: sketchesOfFile(), ...groups }); // the keys and entries that the groups used
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeFileSync(LINE_VECTORS_FILE, await lineVectors());
