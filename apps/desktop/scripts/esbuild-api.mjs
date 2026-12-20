// The esbuild API for scripts/build.mjs and the window tests: the native esbuild where its esbuild.exe may start, else the
// same version as esbuild-wasm (R21, 20.12.2026: Windows Smart App Control refuses the unsigned esbuild.exe with
// `spawn UNKNOWN`, which stopped every build and window test on such a PC). Same options, same output, only slower.
import * as native from 'esbuild';

let chosen;
/** True when the error says the native binary could not be started at all (not a build error in the code). */
export function cannotStart(error) {
  return ['UNKNOWN', 'EACCES', 'EPERM', 'ENOENT'].includes(error?.code) && error?.syscall?.startsWith('spawn');
}

async function api() {
  if (chosen) return chosen;
  try {
    await native.transform('', {});
    chosen = native;
  } catch (error) {
    if (!cannotStart(error)) throw error;
    const wasm = await import('esbuild-wasm');
    chosen = wasm.default ?? wasm;
    console.warn('esbuild: the native binary cannot start here (Smart App Control?), using esbuild-wasm');
  }
  return chosen;
}

export const build = async (options) => (await api()).build(options);
export const transform = async (input, options) => (await api()).transform(input, options);
export const context = async (options) => (await api()).context(options);
export const formatMessages = async (messages, options) => (await api()).formatMessages(messages, options);
export default { build, transform, context, formatMessages };
