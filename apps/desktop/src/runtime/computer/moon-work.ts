// Starts one Moonwalk job in the programs of this PC: for the agents' tool (moon-tool.ts) and for a person's own start
// (moon-person.ts), in the same words.
// Owns: how the job's steps reach the windows, opening the program it begins in, which program the job's card names, the mark
// around what it is about to press, and the screen it leaves behind.
// Never: asks a person's yes, decides between browser and program (moon-place.ts), or works on a linked PC.

import type { MotionStyle } from '../../shared/model/pointer-motion.ts';
import { MoonTabPage } from '../browser/moon-page.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { moonMarksOf } from '../moonwalk/marks.ts';
import { savedLogins } from '../moonwalk/saved-logins.ts';
import { moonActive, moonSeats, moonWords, workJob, type MoonWork, type MoonWorked } from '../moonwalk/work.ts';
import { MoonPhone } from '../phone/moon-run.ts';
import type { MoonScreen } from '../phone/moon-touch.ts';
import { DUMP_FORMAT, renderDump } from '../phone/uiautomator.ts';
import { modeOf } from '../security/policy.ts';
import type { ComputerCaller } from './lease.ts';
import { PC_RULES } from './moon-rules.ts';
import { MoonPcSide, type PcHands, type PcSideDeps } from './moon-side.ts';
import type { ComputerService } from './service.ts';

export type PcMoonComputer = PcHands & Pick<ComputerService, 'launch'>;

export interface PcMoonWork extends Omit<MoonWork, 'page' | 'rules' | 'cut' | 'url' | 'startApp'> {
  computer: PcMoonComputer;
  caller: ComputerCaller;
  /** The program to begin in, by its name or words of an open window's title. Without it: the window in front. */
  app?: string;
  /** The window to begin in when no program is named. */
  window?: number;
  motion?: MotionStyle;
  /** The person gave this job themselves (moon-side.ts). */
  asked?: boolean;
  /** The window in front, read before the job began (moon-early.ts). */
  early?: PcSideDeps['early'];
  /** The program opened before the job began (moon-ahead.ts): the job begins there. */
  ahead?: PcSideDeps['ahead'];
  /** The job's place in the live list: its marks belong to it. Without it nothing is drawn. */
  live?: { id: string; program: (name: string) => void };
}

export interface PcMoonWorked extends MoonWorked {
  /** What stands in the window after the job. Null when nobody may read it or it was stopped. */
  screen: string | null;
  /** The window it ended in. */
  window?: number;
}

const CUT = { answer: 'An interrupted step may have taken effect. Look at the program before trying again.', plain: 'The last step may still have reached the program.' };
const PROGRAM_MAX = 40;

/** The program as people call it: the last part of its title ("Note 1 - Notepad"), else a short title, else its process. */
export function programName({ title, process }: { title: string; process: string }): string {
  const last = title.split(/ [-–—] /).at(-1)!.trim();
  return last && last.length <= PROGRAM_MAX ? last : process.replace(/\.exe$/i, '');
}

function written({ nodes, title, width, height }: MoonScreen & { title?: string }): string {
  const { text, count, truncated } = renderDump(nodes.map((node) => ({ ...node, desc: node.desc ?? node.hint })));
  return `${title ? `"${title}" · ` : ''}${width}×${height} · ${count} elements${truncated ? ' (truncated)' : ''}. ${DUMP_FORMAT}\n${text}`;
}

/** Resolves when the job ended; rejects when it could not begin or the signal stopped it before its first look. */
export async function workPcMoon(services: RuntimeServices, work: PcMoonWork, options: MoonLineOptions = {}): Promise<PcMoonWorked> {
  const { computer, caller, ahead, app = ahead?.name, window, motion, asked, early, live, onStep, ...rest } = work;
  const { signal } = work;
  moonActive(signal);
  moonWords(services, work.job, app ?? '');
  moonSeats(services);
  const marks = live && moonMarksOf(services);
  const { host } = services;
  const side = new MoonPcSide({
    computer, caller, signal, window, launch: (name, stop) => computer.launch(name, stop), motion, asked, early, ahead, trust: modeOf(services.security) === 'trust',
    // One mark at a time, around what the next step touches. A mark that can't be drawn never holds the step.
    ...(marks ? { mark: (box) => { try { marks.clear({ job: live.id }); marks.draw({ job: live.id, kind: 'circle', box }); } catch { /* only a mark */ } } } : {}),
    ...(services.settings.get().moonwalk?.showInRecordings && host.moonAside ? { aside: (on) => host.moonAside!(on) } : {}),
  });
  const hand = new MoonPhone(side);
  const named = (): void => { const { place } = side; if (place) live?.program(programName(place)); };
  try {
    const page = new MoonTabPage(hand.run, { apps: true, pc: true, signal });
    const worked = await workJob(services, {
      logins: savedLogins(services, work.payer), ...rest, url: undefined, page, rules: PC_RULES, cut: CUT,
      ...(app ? { startApp: async () => {
        // An agent hears that its program is missing. A person's job goes on from what is in front, like one that names none.
        await hand.start(app).catch((error: unknown) => { if (!asked || signal.aborted) throw error; });
        named();
      } } : {}),
      onStep: (said) => { named(); onStep?.(said); },
    }, options);
    // After a stop the person has the PC in hand: what stood there before says nothing any more.
    const left = signal.aborted ? null : hand.left;
    return { ...worked, screen: left && written(left), window: side.place?.hwnd };
  } catch (error) {
    moonActive(signal);
    throw error;
  } finally {
    try { marks?.clear({ job: live!.id }); } catch { /* only a mark */ }
  }
}
