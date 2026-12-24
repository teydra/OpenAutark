// 2.1.107, 6.1.18: a job is handed over to its cloud machine: its files, then its script, in as few messages as they fit in; each is
// answered before the next goes.
//   unsent     until its script goes out the job's row says so: nothing of it can run there, so it needs no look and no cancel, and
//              after a restart its files go out once more (the runner writes each piece in its place). From the first send on that may
//              have arrived nobody here knows it, until the machine is looked at
//   plan off   nothing more goes out. A script that may be there could run and fall asleep unseen, so it is looked for till the job's
//              time would be over. Switched on again, nothing goes out a second time before an answer to the first would have come
//   stopped    `may` throws, before every call and right after a failed one: the loop (jobs.ts) calls off what may be there
// Owns: this order, and what the row says of it. Never: how a call is repeated (calls.ts), or what a failure means for the job (jobs.ts).

import { againIn } from '../../shared/flow/again.ts';
import { hasSession, overAt, type CloudJob, type CloudMachine } from '../../shared/model/cloud-machine.ts';
import { whyText } from '../../shared/text/cloud-text.ts';
import { about, answerFor } from './answers.ts';
import { ANSWER_MS, ANSWER_PACE, type Calls, noWay } from './calls.ts';
import { CloudError } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import type { JobFiles } from './files.ts';
import { JobOver, SwitchedOff } from './job-faults.ts';
import type { CloudClock } from './machines.ts';
import type { Marker } from './marker.ts';
import { inMessages, putMessages, runMessage, sha256 } from './messages.ts';

export interface Way {
  calls: Calls;
  files: Pick<JobFiles, 'kept'>;
  clock: CloudClock;
  /** The job as it stands now. */
  job(): CloudJob;
  save(more: Partial<CloudJob>): void;
  /** Its machine as it stands now; throws when that one knows nothing of the job. */
  machine(): CloudMachine;
  /** Throws once the job is to stop, or is another machine's. */
  may(): void;
  /** The pause before the next look at a machine at work. */
  lookIn(looks: number): number;
}

type Answer<T> = (transcript: Transcript) => T | undefined;

export async function handOver(way: Way): Promise<Marker> {
  const { calls } = way; const job = way.job(); const own: Answer<Marker> = (transcript) => answerFor(job.id, transcript);
  const again = job.state === 'sent' && !job.unsent; // taken up after a restart: the script may be there
  if (again) { const found = await whileOff(way, own, job.sentAt ?? 0); if (found) return found; }
  const files = await Promise.all(job.files.map(async ({ name }) => ({ name, bytes: await way.files.kept(job.id, name) })));
  // Until its machine is usable nothing is handed over, so that another one can still take it.
  let machine: CloudMachine; let ms: number | undefined;
  do {
    way.may(); // first: a machine that was removed meanwhile leaves the job to another one
    machine = way.machine();
    if (machine.state === 'failed' && !hasSession(machine)) throw new JobOver('not_sent', whyText(machine)); // no session to hand it to, and no other machine is left: whoever gave the job can act
    ms = calls.waits(machine, true); if (ms !== undefined) await calls.nap(machine.id, ms);
  } while (ms !== undefined);
  const run = runMessage(job.id, job.script ?? '', { minutes: job.minutes, files: files.map(({ name, bytes }) => ({ name, sha256: sha256(bytes) })), results: job.results.map(({ name }) => name) });
  const messages = inMessages([...putMessages(job.id, files), run]);
  way.save({ state: 'sent', session: machine.session, ...(again ? {} : { unsent: true, sentAt: way.clock.now() }) }); // before the send: a crash in between looks first, and only in that session
  let want = 0;
  for (const message of messages.slice(0, -1)) {
    want += message.split('<autark-job ').length - 1;
    const over = await hand<Marker | null>(way, message, (transcript) => {
      const stored = new Set(about(job.id, transcript).filter((m) => m.kind === 'stored').map((m) => `${m.fields.file} ${m.fields.from}`));
      return own(transcript) ?? (stored.size >= want ? null : undefined);
    });
    if (over) return over;
  }
  // Written before the script goes: Autark may end at any moment, and its time counts from the last send that may have arrived.
  return hand(way, messages[messages.length - 1], own, async (send) => {
    const { sentAt, unsent } = way.job();
    way.save({ sentAt: way.clock.now(), unsent: undefined });
    try { await send(); } catch (error) { if (error instanceof CloudError && error.unsent) way.save({ sentAt, unsent }); throw error; }
  });
}

/** One message until it is answered, over every time the plan is switched off meanwhile. */
async function hand<T>(way: Way, text: string, answer: Answer<T>, around?: (send: () => Promise<void>) => Promise<void>): Promise<T> {
  const guard = () => { way.may(); if (way.machine().off !== undefined) throw new SwitchedOff(); };
  let sent = 0;
  const send = (out: () => Promise<void>) => { sent = way.clock.now(); return around ? around(out) : out(); };
  for (;;) {
    try { return await way.calls.ask(way.machine(), () => [text], answer, { guard, till: 0, around: send }); } catch (error) { if (!(error instanceof SwitchedOff)) throw error; }
    const found = await whileOff(way, answer, sent); if (found !== undefined) return found;
  }
}

/** Waits while the plan is switched off. Undefined: it is on, and a look begun after that, late enough for an answer to what went out
 *  at `sent`, found nothing. */
async function whileOff<T>(way: Way, answer: Answer<T>, sent: number): Promise<T | undefined> {
  const { calls } = way; const off = () => way.machine().off !== undefined;
  const guard = () => { way.may(); if (way.job().unsent && off()) throw new SwitchedOff(); };
  for (let looks = 1, looked = 0; ; looks += 1) {
    way.may();
    const wait = calls.waits(way.machine(), true); // read anew after every look: a stop or a switch-on during it found no pause to cut
    const { unsent } = way.job(); const idle = unsent === true || looked > overAt(way.job()); // by the last look: a PC that slept meanwhile looks once more
    if (wait !== undefined) await calls.nap(way.machine().id, idle ? wait : Math.min(wait, way.lookIn(looks)));
    else if (looked) await calls.nap(way.machine().id, againIn(looks, ANSWER_PACE));
    way.may();
    const machine = way.machine(); const on = calls.waits(machine, true) === undefined;
    if (calls.waits(machine) !== undefined || (idle && !on)) continue;
    try {
      const found = answer(await calls.look(machine, guard)); if (found !== undefined) return found;
      if (on && way.clock.now() - sent > ANSWER_MS) return undefined;
    } catch (error) { if (!(error instanceof SwitchedOff) && !(noWay(error) && off())) throw error; } // off by now, a PC without internet ends no job
    looked = way.clock.now();
  }
}
