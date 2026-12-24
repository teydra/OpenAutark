// Types of scripts/e2e-night.mjs (the nightly run of the end-to-end tests).

export function share(files: string[]): { headless: string[]; browser: string[]; left: { file: string; why: string }[] };
export function verdict(run: { code: number | null; late: boolean; text: string }): { ok: boolean; note: string };