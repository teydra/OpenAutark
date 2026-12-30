// The start of a person's Moonwalk job whose first words do not say yet where it belongs: spoken words come in parts, and
// "Can you please" fits the browser as well as a program of this PC.
// Owns: the short wait for the words that settle it, and handing the job with all its words to the browser or the PC.
// Never: works a page or a window (browser/moon-person.ts, moon-person.ts), or tells browser and PC apart (moon-place.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { orderOf } from '../../shared/model/moonwalk.ts';
import { moonLiveOf, type MoonHandle } from '../browser/moon-live.ts';
import type { RuntimeServices } from '../contracts.ts';
import { failedEnd, MOON_BUSY, personSeats } from '../moonwalk/person-end.ts';
import { moonWords } from '../moonwalk/work.ts';
import { placeNow, type MoonPlace } from './moon-place.ts';

/** So long it waits for the next words. A short typed job that names no place waits this long once. */
export const PART_MS = 2500;
const PART_WORDS = 6;
export const LISTENING = 'listening';

const newest = (job: string): string => orderOf({ job } as Parameters<typeof orderOf>[0]);

/** Few words and no closing ? or !: more may follow. A full stop says nothing, speech recognition puts one after every part. */
export function maybePart(job: string): boolean {
  const said = newest(job).trim();
  return !/[?!]$/.test(said) && said.split(/\s+/).length <= PART_WORDS;
}

/** The words go behind the newest order, before what the session holds of earlier ones. */
export function joinPart(job: string, words: string): string {
  const said = newest(job);
  return `${said.trimEnd()} ${words.trim()}${job.slice(said.length)}`;
}

export interface PartStarts {
  pc: (job: string, live: MoonHandle) => Promise<void>;
  tab: (job: string, live: MoonHandle) => Promise<void>;
  ms?: number;
}

/** Stands in the list at once, so that the next words have a job to go to; begins when they settle the place or none come. */
export function startInParts(services: RuntimeServices, first: string, { pc, tab, ms = PART_MS }: PartStarts): Promise<void> {
  const list = moonLiveOf(services);
  if (list.mine()) throw new WorkforceError('conflict', MOON_BUSY);
  moonWords(services, first);
  personSeats(services);
  const live = list.begin({ job: first.trim(), step: LISTENING });
  const { signal } = live;
  const heard: string[] = [];
  let wake = (): void => {};
  live.listen((text) => { heard.push(text); wake(); });

  const next = async (): Promise<string> => {
    if (!heard.length && !signal.aborted) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, ms);
        wake = () => { clearTimeout(timer); done(); };
        signal.addEventListener('abort', wake, { once: true });
      });
      signal.removeEventListener('abort', wake);
    }
    signal.throwIfAborted();
    return heard.splice(0).join(' ').trim();
  };

  const begin = async (): Promise<void> => {
    let job = first.trim();
    let place: MoonPlace | undefined;
    while (!place && maybePart(job)) {
      const words = await next();
      if (!words) break;
      job = joinPart(job, words);
      live.order(job);
      place = await placeNow(services, { job });
      signal.throwIfAborted();
    }
    live.listen(); // from here the list keeps new words until the job itself takes them
    if (heard.length) job = joinPart(job, heard.splice(0).join(' '));
    live.order(job);
    await (place === 'pc' ? pc : tab)(job, live);
  };
  return begin().catch((error: unknown) => { live.story.broke(error); live.end(failedEnd(services, error, { stopped: signal.aborted })); });
}
