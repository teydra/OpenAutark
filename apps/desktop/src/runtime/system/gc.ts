// V8's collector on demand: a native model's memory returns only when its handles are collected.
// Owns: reaching the collector. Never: throws – without one the memory returns at the next natural collection.

import v8 from 'node:v8';
import vm from 'node:vm';

let gc: (() => void) | undefined;
export function collectGarbage(): void {
  try {
    gc ??= (globalThis as { gc?: () => void }).gc ?? (v8.setFlagsFromString('--expose-gc'), vm.runInNewContext('gc') as () => void);
    gc();
  } catch { /* the next natural collection */ }
}
