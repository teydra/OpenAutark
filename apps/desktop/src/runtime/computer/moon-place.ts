// Where the person's Moonwalk job belongs: in the browser beside Autark, or in the programs of this PC. They say one sentence
// and pick nothing.
// Owns: that decision from the job's words and the open windows, and the way to this runtime's ComputerService.
// Never: starts a job (moon-person.ts, browser/moon-person.ts), or looks into a window.

import type { RuntimeServices } from '../contracts.ts';
import { sitesIn } from '../moonwalk/job-text.ts';
import { worked } from './moon-side.ts';
import type { ComputerService, WindowInfo } from './service.ts';

const computers = new WeakMap<object, ComputerService>();
/** This runtime's own (compose/network.ts binds it once). */
export function bindComputer(services: object, computer: ComputerService): void { computers.set(services, computer); }
export const computerFor = (services: object): ComputerService | undefined => computers.get(services);

/** `after`: where the job before this one ended, for "now click Save" said right behind it. */
export interface PlaceAsk { job: string; url?: string; tab?: string; pc?: boolean; after?: 'pc' | 'tab' }

const WEB = /(?<![\p{L}\p{N}])(?:web\s?(?:site|page|seite)s?|webseiten?|homepage|browser|tabs?|google[nt]?|googeln?|online|internet|im netz|on the web)(?![\p{L}\p{N}])/iu;
const PC = /(?<![\p{L}\p{N}])(?:(?:on|auf)\s+(?:my|this|the|dem|meinem|diesem)\s+(?:pc|computer|laptop|desktop|rechner)|desktop|(?:the|this|a|das|dem|diesem|im)\s+program(?:m)?|(?:the|this|das|dem|dieses|diesem|im)\s+(?:window|fenster)|folders?|ordnern?|(?:the|this|my|a|die|der|diese|meine|eine)\s+(?:file|datei)|start\s?men(?:u|ü))(?![\p{L}\p{N}])/iu;
/** Programs of Windows and the best-known others. Everyday words ("word", "teams") count only as a name is written. */
const NAMES = /(?<![\p{L}\p{N}])(?:notepad|excel|powerpoint|outlook|onenote|(?:file |windows[- ]?)?explorer|taschenrechner|calculator|vlc|spotify|discord|photoshop|lightroom|blender|figma|obs|vs ?code|visual studio|power ?shell|task-?manager|libre ?office|thunderbird|acrobat|whatsapp|telegram|signal desktop|capcut|davinci resolve|snipping tool)(?![\p{L}\p{N}])/iu;
const WRITTEN = /(?<![\p{L}\p{N}])(?:Word|Teams|Paint|Editor|Rechner|Einstellungen|Settings|Terminal|Fotos|Photos|Steam|Zoom|Slack)(?![\p{L}\p{N}])/u;
/** One step on what is in front of them: they look at a window, not at a web page they would have to name. */
const HANDS = /^(?:please\s+|bitte\s+)?(?:click|press|tap|type|select|fill|scroll|klicke?|drücke?|tippe?|wähle?|fülle?|scrolle?|markiere?)(?![\p{L}])/iu;
const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc', 'iexplore']);

const plain = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\.exe$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Names an open window's program ("DaVinci Resolve", "autocad"). Short or everyday-looking names are left to the lists above. */
function namesOpen(job: string, windows: readonly WindowInfo[]): boolean {
  const said = ` ${plain(job)} `;
  return windows.some((w) => {
    if (!worked(w) || BROWSERS.has(plain(w.process))) return false;
    const title = plain(w.title.split(/ [-–—] /).at(-1)!);
    return [plain(w.process), title].some((name) => name.length >= 5 && said.includes(` ${name} `));
  });
}

/** The program a job says to begin with ("Open Notepad and …"), as they wrote it. */
export function beginsIn(job: string): string | undefined {
  const words = job.trim();
  const first = /^(?:please\s+|bitte\s+)?(?:open|start|launch|öffne|starte?|in|im)\s+(?:(?:the|den|die|das|dem)\s+)?/iu.exec(words);
  const rest = first ? words.slice(first[0].length) : '';
  return [NAMES, WRITTEN].map((names) => names.exec(rest)).find((found) => found?.index === 0)?.[0];
}

export type MoonPlace = 'pc' | 'tab';

/** Where the words put the job. Undefined: they name neither. */
function placeOf({ job, url, tab, pc, after }: PlaceAsk, windows: readonly WindowInfo[] = []): MoonPlace | undefined {
  if (pc !== undefined) return pc ? 'pc' : 'tab';
  if (url || tab !== undefined || sitesIn(job).length || WEB.test(job)) return 'tab';
  return after === 'pc' || PC.test(job) || NAMES.test(job) || WRITTEN.test(job) || (after !== 'tab' && HANDS.test(job.trim())) || namesOpen(job, windows) ? 'pc' : undefined;
}

/** True: in the programs of this PC. What names a tab, an address or the web stays in the browser, and so does what names neither. */
export const belongsOnPc = (ask: PlaceAsk, windows: readonly WindowInfo[] = []): boolean => placeOf(ask, windows) === 'pc';

const LIST_MS = 1500;

/** With the windows as they stand now, for a job that may still be missing words. A PC that can't be worked leaves only the browser. */
export async function placeNow(services: RuntimeServices, ask: PlaceAsk): Promise<MoonPlace | undefined> {
  const said = placeOf(ask);
  if (said === 'tab' || ask.pc !== undefined) return said;
  const computer = computerFor(services);
  if (!computer?.canControl()) return 'tab';
  return said ?? computer.windows(AbortSignal.timeout(LIST_MS)).then((windows) => placeOf(ask, windows), () => undefined);
}

/** The same with the windows as they stand now. A PC that can't be worked here keeps the browser, unless the person asked for the PC.
 *  Only a job whose words leave it open waits for the list of windows: the rest is answered at once. */
export function choosePc(services: RuntimeServices, ask: PlaceAsk): boolean | Promise<boolean> {
  if (ask.pc !== undefined) return ask.pc;
  const computer = computerFor(services);
  if (!computer?.canControl()) return false;
  if (belongsOnPc(ask)) return true;
  if (ask.url || ask.tab !== undefined || sitesIn(ask.job).length || WEB.test(ask.job)) return false;
  return computer.windows(AbortSignal.timeout(LIST_MS)).then((windows) => belongsOnPc(ask, windows), () => false);
}
