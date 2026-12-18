// Tests that bundle real UI code with esbuild need esbuild's native binary to start. On a Windows PC with Smart App Control
// (or another application-control policy) that unsigned binary is refused at spawn time ("An application control policy has
// blocked this file"): nothing is wrong with the code under test, the bundler just cannot run there. This file finds that
// one condition by actually starting esbuild once, and then:
//   - `esbuildBlocked` holds the reason (or false when esbuild runs - always the case on CI and on Linux/macOS),
//   - `test` is node:test's `test` that skips with that reason while blocked, otherwise it is the plain `test`,
//   - `build`, `buildSync`, `transformSync` are esbuild's own; while blocked they return an empty result instead of throwing
//     at import time, so a file's module-level bundling cannot kill the file before its tests report "skipped".
// Any other esbuild failure (a bad import, a syntax error, a spawn error on another OS) is not swallowed: it still fails.
// Owns: the probe and the skip wording. Never: loosens or replaces what a test asserts.

import { test as nodeTest } from 'node:test';
import * as esbuild from 'esbuild';

function probe(): string | false {
  if (process.platform !== 'win32') return false;
  try {
    esbuild.transformSync('', {});
    return false;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const text = String((err as Error)?.message ?? error);
    const refused = (/spawn/i.test(String(err?.syscall ?? '')) && ['UNKNOWN', 'EPERM', 'EACCES'].includes(String(err?.code ?? '')))
      || /application control|blocked this file|Anwendungssteuerung/i.test(text);
    if (!refused) throw error;
    return 'esbuild.exe cannot start on this PC (blocked by Windows application control, e.g. Smart App Control); the test runs wherever esbuild runs';
  }
}

export const esbuildBlocked: string | false = probe();

const inert = { outputFiles: [{ text: '', contents: new Uint8Array(), path: '' }], errors: [], warnings: [], metafile: { inputs: {}, outputs: {} }, code: '', map: '' };

export const build = ((...args: Parameters<typeof esbuild.build>) => esbuildBlocked ? Promise.resolve(inert) : esbuild.build(...args)) as typeof esbuild.build;
export const buildSync = ((...args: Parameters<typeof esbuild.buildSync>) => esbuildBlocked ? inert : esbuild.buildSync(...args)) as typeof esbuild.buildSync;
export const transformSync = ((...args: Parameters<typeof esbuild.transformSync>) => esbuildBlocked ? inert : esbuild.transformSync(...args)) as typeof esbuild.transformSync;

type Test = typeof nodeTest;
/** node:test's `test`, skipped with the reason while esbuild cannot start; an explicit `skip` of the test stays in force. */
export const test = ((...args: unknown[]) => {
  const run = nodeTest as (...a: unknown[]) => unknown;
  if (!esbuildBlocked) return run(...args);
  const name = typeof args[0] === 'string' ? args[0] : undefined;
  const options = args.find((arg) => arg && typeof arg === 'object') as Record<string, unknown> | undefined;
  const fn = args.find((arg) => typeof arg === 'function');
  return run(...[name, { ...options, skip: options?.skip || esbuildBlocked }, fn].filter((arg) => arg !== undefined));
}) as Test;
