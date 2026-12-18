// Where the bubble's place is kept (18.12.2026): there is one bubble per person, so its place and whether it is hidden lie in
// the person's app data beside the companies' folders, where bubble-owner.ts has its lock on macOS. In the first company's
// folder, where they were before, a removed or restored company took them along; that file is read once, as long as there is
// no new one, and stays as it is.
// Owns: the place file, its address and the takeover. Never: what a place means (float-bar.ts).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FloatDeps, FloatPlace } from './float-bar-types.ts';

/** The place file; a development run has its own, as it has its own bubble. `appData`: Electron's. */
export function bubblePlaceFile(appData: string, product: string, packaged: boolean): string {
  return path.join(appData, `${product} Bubble`, packaged ? 'float-bar.json' : 'float-bar-dev.json');
}

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as FloatPlace;

/** Reads and writes the place. Nothing there, or nothing readable: null, and the bubble takes its first place. */
export function keptPlace(file: string, oldFile: string): Pick<FloatDeps, 'load' | 'save'> {
  return {
    load: () => {
      try {
        return read(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
        try { return read(oldFile); } catch { return null; }
      }
    },
    save: (place) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(place));
    },
  };
}
