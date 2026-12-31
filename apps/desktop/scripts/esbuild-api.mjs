// The esbuild API for scripts/build.mjs and every test that bundles: the native esbuild where its esbuild.exe may start, else
// the same version as esbuild-wasm (R21, 20.12.2026: Windows Smart App Control refuses the unsigned esbuild.exe with
// `spawn UNKNOWN`, which stopped every build and window test on such a PC). Same options, same output, only slower. The unit
// tests skipped themselves there until 31.12.2026: a green run on such a PC hid what then turned red on GitHub, twice.
import { createRequire } from 'node:module';
import * as native from 'esbuild';

let chosen;
/** True when the error says the native binary could not be started at all (not a build error in the code). */
export function cannotStart(error) {
  return ['UNKNOWN', 'EACCES', 'EPERM', 'ENOENT'].includes(error?.code) && error?.syscall?.startsWith('spawn');
}

function api() {
  if (chosen) return chosen;
  try {
    native.transformSync('', {});
    chosen = native;
  } catch (error) {
    if (!cannotStart(error)) throw error;
    chosen = createRequire(import.meta.url)('esbuild-wasm');
    console.warn('esbuild: the native binary cannot start here (Smart App Control?), using esbuild-wasm');
  }
  return chosen;
}

export const build = async (options) => api().build(options);
export const transform = async (input, options) => api().transform(input, options);
export const context = async (options) => api().context(options);
export const formatMessages = async (messages, options) => api().formatMessages(messages, options);
export const buildSync = (options) => api().buildSync(options);
export const transformSync = (input, options) => api().transformSync(input, options);
export default { build, transform, context, formatMessages, buildSync, transformSync };
