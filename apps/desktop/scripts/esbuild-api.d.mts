import { build, transform, context, formatMessages } from 'esbuild';

// The script uses the same API with either native esbuild or esbuild-wasm.
export { build, transform, context, formatMessages };
export function cannotStart(error: unknown): boolean | undefined;
declare const api: { build: typeof build; transform: typeof transform; context: typeof context; formatMessages: typeof formatMessages };
export default api;
