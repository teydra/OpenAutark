import { build, transform, context, formatMessages, buildSync, transformSync } from 'esbuild';

// The script uses the same API with either native esbuild or esbuild-wasm.
export { build, transform, context, formatMessages, buildSync, transformSync };
export function cannotStart(error: unknown): boolean | undefined;
declare const api: {
  build: typeof build; transform: typeof transform; context: typeof context; formatMessages: typeof formatMessages;
  buildSync: typeof buildSync; transformSync: typeof transformSync;
};
export default api;
