import type { shell } from 'electron';

/** UI tests: opening a file, a folder or a link stays in the log instead of a window on the PC's real desktop (Lea 08.12). */
export function quietShell(real: typeof shell, log: { line(message: string): void }): typeof shell {
  return Object.assign(Object.create(real) as typeof shell, {
    openPath: async (target: string) => { log.line(`test: openPath not shown: ${target}`); return ''; },
    showItemInFolder: (target: string) => { log.line(`test: showItemInFolder not shown: ${target}`); },
    openExternal: async (url: string) => { log.line(`test: openExternal not shown: ${url}`); },
  });
}
