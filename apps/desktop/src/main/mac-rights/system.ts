// The Mac's side of the three rights (22.12.2026, task 2.1.125): what macOS says about each, System Settings at the right list
// and the clean-up of older Autarks.
// "On, but not trusted", measured on macOS 26.7.3 and 15.8.3: TCC, macOS's privacy guard, stores a right with the signature
// the app had when it was switched on. Until 0.3.27 Autark was signed for one build only (ad hoc), so the entry of such a build
// shows a switch that is on, matches no later Autark, and turning it off and on keeps the old signature. Only removing the entry
// (`tccutil reset`, allowed to the app for its own entries) and switching the new one on helps. The entries of Developer ID
// builds (0.3.28 on) match every later one, also after an update. A silent check already puts Autark in the Accessibility list.
// Owns: reading, removing and opening these three, the lists' names in the Mac's language, and other Autark copies on this Mac.
// Never: imports electron (wiring.ts passes it in), raises a question of macOS except Screen Recording's own on the person's
// click (only that puts Autark in its list), or looks into Desktop, Documents or Downloads (that would ask).

import path from 'node:path';
import type { DiskAccess } from '../../host/mac-disk-access.ts';
import { probeFiles } from '../../host/mac-disk-access.ts';
import { MAC_RIGHTS, type MacRight } from '../../shared/model/mac-rights.ts';

export const MAC_BUNDLE_ID = 'com.teydralab.workforce';

const PANE = 'x-apple.systempreferences:com.apple.preference.security';
/** Each right's list in System Settings (`anchor`), its name for tccutil (`service`) and its name's key in macOS's own texts. */
const LISTS: Record<MacRight, { anchor: string; service: string; key: string; name: string }> = {
  control: { anchor: 'Privacy_Accessibility', service: 'Accessibility', key: 'ACCESSIBILITY', name: 'Accessibility' },
  screen: { anchor: 'Privacy_ScreenCapture', service: 'ScreenCapture', key: 'SCREEN_CAPTURE_HEADER', name: 'Screen & System Audio Recording' },
  files: { anchor: 'Privacy_AllFiles', service: 'SystemPolicyAllFiles', key: 'ALL_FILES', name: 'Full Disk Access' },
};
/** macOS's texts for those lists: the names change with the version (27: "Device Control and Data Access") and the language. */
const TEXTS = '/System/Library/ExtensionKit/Extensions/SecurityPrivacyExtension.appex/Contents/Resources';
/** Where they are in System Settings: that extension's own name. */
const PLACE = 'Privacy & Security';

export interface MacSystemDeps {
  /** Runs a command; never rejects (launcher-tasks.ts runCommand). */
  run(command: string, args: string[], timeoutMs?: number): Promise<{ code: number; stdout: string }>;
  /** systemPreferences.isTrustedAccessibilityClient(false): silent. */
  trusted(): boolean;
  /** systemPreferences.getMediaAccessStatus('screen') is 'granted': silent. */
  seesScreen(): boolean;
  /** One look at the screen's sources: macOS lists the app and, without the right, asks. */
  askScreen(): Promise<unknown>;
  /** host/mac-disk-access.ts: silent. */
  disk(): DiskAccess | undefined;
  openUrl(url: string): Promise<void>;
  trash(file: string): Promise<void>;
  /** The names in a folder; throws when it is not there. */
  names(folder: string): string[];
  home: string;
  /** This app's own bundle, null when it does not run from one. */
  bundle: string | null;
  /** app.getPreferredSystemLanguages(). */
  languages(): string[];
}

/** What stands above each list on this Mac, and where the lists are. */
export type MacListNames = Record<MacRight | 'place', string>;

/** A language tag as macOS's text files name it, best first: 'de-AT' → de_AT, de; 'zh-Hans-CN' → zh_CN. */
export function textLanguages(tag: string | undefined): string[] {
  const [language, ...rest] = (tag ?? 'en').split('-');
  if (language === 'zh') return [rest.includes('HK') ? 'zh_HK' : rest.includes('Hant') || rest.includes('TW') ? 'zh_TW' : 'zh_CN'];
  const region = rest.find(part => /^([A-Z]{2}|\d{3})$/.test(part));
  return [...(region ? [`${language}_${region}`] : []), language!];
}

export class MacRightsSystem {
  private readonly deps: MacSystemDeps;
  private listNames: Promise<MacListNames> | undefined;

  constructor(deps: MacSystemDeps) {
    this.deps = deps;
  }

  /** Whether this process has the right now. Asks nobody. Where macOS cannot tell about the files, nothing is claimed to be off. */
  has(right: MacRight): boolean {
    if (right === 'control') return this.deps.trusted();
    if (right === 'screen') return this.deps.seesScreen();
    return this.deps.disk() !== 'missing';
  }

  /** Whether macOS gives the files to a new process of Autark: then the switch is on, and this one only has to start again. */
  async waitsForRestart(right: MacRight): Promise<boolean> {
    if (right !== 'files') return false; // the other two count at once (measured on 15.8.3)
    return (await this.deps.run('/usr/bin/head', ['-c', '1', probeFiles(this.deps.home)[0]!], 5000)).code === 0;
  }

  /** Removes Autark's entry for the right, which may be an older Autark's, and has macOS list this one, switched off. */
  async renew(right: MacRight): Promise<void> {
    await this.deps.run('/usr/bin/tccutil', ['reset', LISTS[right].service, MAC_BUNDLE_ID], 10_000);
    if (right === 'screen') void this.deps.askScreen().catch(() => undefined); // answers only after the person did
    else this.has(right);
  }

  async open(right: MacRight): Promise<void> {
    await this.deps.openUrl(`${PANE}?${LISTS[right].anchor}`);
  }

  /** The lists' names as System Settings shows them here; English where macOS's texts cannot be read. */
  names(): Promise<MacListNames> {
    return this.listNames ??= this.readNames();
  }

  private async readNames(): Promise<MacListNames> {
    const [lists, own] = await Promise.all([this.texts('Localizable'), this.texts('InfoPlist')]);
    const word = (texts: Record<string, unknown>, key: string, english: string) => { const text = texts[key]; return typeof text === 'string' && text ? text : english; };
    const names = Object.fromEntries(MAC_RIGHTS.map(right => [right, word(lists, LISTS[right].key, LISTS[right].name)])) as Record<MacRight, string>;
    return { ...names, place: word(own, 'CFBundleDisplayName', PLACE) };
  }

  /** One of macOS's text files in the Mac's language, else in English, else nothing. */
  private async texts(file: string): Promise<Record<string, unknown>> {
    for (const language of [...textLanguages(this.deps.languages()[0]), 'en']) {
      const read = await this.deps.run('/usr/bin/plutil', ['-extract', language, 'json', '-o', '-', `${TEXTS}/${file}.loctable`], 10_000);
      if (read.code !== 0) continue;
      try { return JSON.parse(read.stdout) as Record<string, unknown>; } catch { /* the next language */ }
    }
    return {};
  }

  /** Other Autark apps on this Mac: each can hold the same line in macOS's lists. From macOS's own search and the two app
   *  folders; never this app, another disk's, the Trash's or one inside a hidden folder (an update's leftovers). */
  async copies(): Promise<string[]> {
    const { home, bundle } = this.deps;
    if (!bundle) return [];
    const search = await this.deps.run('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == '${MAC_BUNDLE_ID}'`], 10_000);
    const found = new Set(search.code === 0 ? search.stdout.split('\n').map(line => line.trim()).filter(Boolean) : []);
    for (const folder of ['/Applications', path.posix.join(home, 'Applications')]) {
      let names: string[] = [];
      try { names = this.deps.names(folder); } catch { /* no such folder */ }
      for (const name of names.filter(one => /^Autark.*\.app$/i.test(one))) {
        const app = path.posix.join(folder, name);
        if (found.has(app) || app === bundle) continue;
        const id = await this.deps.run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', `${app}/Contents/Info.plist`], 5000);
        if (id.code === 0 && id.stdout.trim() === MAC_BUNDLE_ID) found.add(app);
      }
    }
    return [...found].filter(app => app.endsWith('.app') && app !== bundle && !app.startsWith('/Volumes/') && !app.includes('/.')
      && !app.startsWith(`${bundle}/`)).sort();
  }

  /** To the Trash, where the person finds it again. */
  async remove(copy: string): Promise<void> {
    await this.deps.trash(copy);
  }
}
