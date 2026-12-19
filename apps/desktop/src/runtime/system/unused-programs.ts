// Which other programs on this PC may be closed to free memory (19.12.2026, Stanislaus: "Here and often things like Chrome or
// other things are on, but nobody use them, and they are too heavy for the PC"). The one rule behind the regular cleaning
// (pc-cleanup.ts) and the agents' computer.memory (computer/memory-tool.ts).
// - A program is everything below its topmost process that is neither Windows' nor Autark's own: a sound its helper process
//   plays, or the work a command in it does, counts for it. What runs below Autark is Autark's, also a browser an agent opened.
// - It stays open when it is in use or that cannot be told: somebody used this PC in the last IDLE_MS (Windows keeps no time per
//   program, so only an unused PC proves an unused window), it is in front, plays or records sound, works, shows a dialog, has no
//   window, has a title that says unsaved, or is of a kind whose open work Windows does not show (KEPT: terminals, code
//   editors, editors of documents, mail and chat programs, downloads, virtual machines, remote screens). A private window
//   stays too: it does not come back.
// Owns: that rule and its sums. Never: reads the PC (computer/programs.ts does) or closes anything.

import { OWN_OR_SYSTEM } from './memory-reading.ts';
import type { UsageRow } from './pc-usage.ts';

const MIB = 1024 ** 2;
/** Nobody touched mouse or keyboard for this long: what stands open then is unused. */
export const IDLE_MS = 30 * 60_000;
/** A smaller program is not worth closing. */
export const HEAVY_BYTES = 300 * MIB;
/** More processor time than this share of one core: the program works on something. */
const BUSY_SHARE = 0.15;

export interface ProgramWindow { hwnd: number; pid: number; title: string; /** false: a dialog of its own holds it. */ enabled: boolean }

/** This PC at one moment (resources/computer/windows-programs.ps1). */
export interface PcScene {
  idleMs: number;
  /** The process of the window in front. */
  front?: number;
  windows: ProgramWindow[];
  /** Processes that play or record sound; undefined: Windows did not say. */
  sound?: number[];
  /** Processor time per process in the last `sampleMs`; one that may not be read is missing. */
  cpu: ReadonlyMap<number, number>;
  sampleMs: number;
}

export interface Program {
  /** As the process list names it, without .exe. */
  name: string;
  bytes: number;
  pids: number[];
  windows: ProgramWindow[];
  /** Why it stays open; absent: it stands unused. */
  keep?: string;
}

const OWN = /^(autark|electron|claude|codex)/i;
const KEPT = new RegExp(`^(${[
  'windowsterminal', 'wt', 'cmd', 'powershell', 'pwsh', 'conhost', 'openconsole', 'mintty', 'alacritty', 'wezterm.*', 'putty', 'kitty', // a command may run in it
  'code( - insiders)?', 'vscodium', 'codium', 'cursor', 'windsurf', 'zed', 'devenv', 'sublime_text', 'notepad\\+\\+', 'eclipse', // a job in its terminal, an unsaved file
  '(idea|pycharm|webstorm|phpstorm|rider|clion|goland|rubymine|rustrover|datagrip|studio|netbeans)(64)?',
  'thunderbird', 'betterbird', 'mailspring', 'slack', '(ms-)?teams', 'discord.*', 'whatsapp.*', 'telegram', 'signal', 'zoom', 'webex.*', 'skype', 'element', 'threema.*', // a draft, or the next call
  'qbittorrent', 'utorrent', 'transmission-qt', 'deluge', 'steam', 'epicgameslauncher', 'battle\\.net', 'jdownloader.*', 'idman', 'fdm', // a download
  'mstsc', 'teamviewer.*', 'anydesk', 'rustdesk', 'parsec.*', '.*vnc.*', // somebody else's screen
  'vmware.*', 'virtualbox.*', 'vmconnect', 'vmmem.*', 'qemu.*', 'docker.*', // a whole machine
  'winword', 'excel', 'powerpnt', 'onenote', 'msaccess', 'mspub', 'visio', 'outlook', 'olk', 'soffice.*', // a document or draft
  'photoshop', 'illustrator', 'indesign', 'afterfx', 'adobe premiere.*', 'resolve', 'blender', 'gimp.*', 'audacity', 'obs(64|32)?',
  'msiexec', 'setup.*', '.*install(er)?.*', '.*update(r)?', // an installation
].join('|')})$`, 'i');
const UNSAVED = /^\s*[*●]|[*●]\s*($|[-–—|(\[])|\b(unsaved|modified|not saved)\b|nicht gespeichert|ungespeichert|geändert/i;
const PRIVATE = /\b(incognito|inprivate|inkognito|private browsing|privater modus|privates fenster)\b/i;

const bare = (name: string): string => name.replace(/\.exe$/i, '');

/** Why nothing on this PC may be closed now, whatever the program: somebody uses it. */
export function inUse(scene: Pick<PcScene, 'idleMs'>): string | undefined {
  return scene.idleMs < IDLE_MS ? `somebody used this PC ${Math.round(scene.idleMs / 60_000)} min ago, and Windows does not say which windows` : undefined;
}

function keepOf(program: Program, names: ReadonlyMap<number, string>, scene: PcScene | undefined, own: boolean): string | undefined {
  if (own) return 'Autark started it';
  if (!scene) return 'whether it is in use can be told on Windows only';
  const mine = new Set(program.pids);
  if (!program.windows.length) return 'it has no window, so its state cannot be judged';
  if (KEPT.test(program.name)) return 'it may hold work that Windows does not show';
  if (scene.front !== undefined && mine.has(scene.front)) return 'it is in front';
  if (!scene.sound) return 'whether it plays sound could not be read';
  if (scene.sound.some((pid) => mine.has(pid))) return 'it plays or records sound';
  if (program.windows.some((window) => bare(names.get(window.pid) ?? '').toLowerCase() !== program.name.toLowerCase())) return 'another program it started is open';
  if (program.windows.some((window) => !window.enabled)) return 'it shows a dialog';
  if (program.windows.some((window) => UNSAVED.test(window.title))) return 'a title says unsaved work';
  if (program.windows.some((window) => PRIVATE.test(window.title))) return 'a private window does not come back';
  if (program.pids.some((pid) => !scene.cpu.has(pid))) return 'its state cannot be read';
  if (program.pids.reduce((sum, pid) => sum + (scene.cpu.get(pid) ?? 0), 0) > scene.sampleMs * BUSY_SHARE) return 'it is working on something';
  return inUse(scene);
}

/** The heavy other programs of this PC, biggest first, each with why it stays open. `scene` undefined: not Windows. */
export function programsOf(list: readonly UsageRow[], scene: PcScene | undefined): Program[] {
  const rows = new Map(list.map((row) => [row.pid, row]));
  const names = new Map(list.map((row) => [row.pid, row.name]));
  const found = new Map<string, Program & { own: boolean }>();
  for (const row of list) {
    if (row.pid <= 4) continue;
    // Upwards to the topmost process that is a program of its own; a parent younger than its child is a reused pid.
    let top: UsageRow | undefined;
    let own = false;
    const seen = new Set<number>();
    for (let at: UsageRow | undefined = row; at && !seen.has(at.pid);) {
      seen.add(at.pid);
      const name = bare(at.name).toLowerCase();
      if (OWN.test(name)) { own = true; break; }
      if (!OWN_OR_SYSTEM.has(name)) top = at;
      const parent: UsageRow | undefined = rows.get(at.parent);
      at = parent && (parent.created ?? 0) <= (at.created ?? 0) ? parent : undefined;
    }
    if (!top) continue;
    const name = bare(top.name);
    const key = `${own ? 'own' : 'other'}:${name.toLowerCase()}`;
    const program = found.get(key) ?? { name, bytes: 0, pids: [], windows: [], own };
    program.bytes += row.bytes;
    program.pids.push(row.pid);
    found.set(key, program);
  }
  for (const program of found.values()) {
    const mine = new Set(program.pids);
    program.windows = (scene?.windows ?? []).filter((window) => mine.has(window.pid));
  }
  return [...found.values()]
    // Autark's own engines and tools are its memory budget's matter; only one with a window is a program somebody sees.
    .filter((program) => program.bytes >= HEAVY_BYTES && (!program.own || program.windows.length > 0))
    .sort((a, b) => b.bytes - a.bytes)
    .map(({ own, ...program }) => { const keep = keepOf(program, names, scene, own); return keep ? { ...program, keep } : program; });
}
