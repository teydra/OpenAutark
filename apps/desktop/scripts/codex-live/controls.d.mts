// Types of scripts/codex-live/controls.mjs (the live check's counter-proofs).

export interface Control {
  name: string;
  file: string;
  find: string;
  put: string;
  reason: string;
  envelope?: 'code mode' | 'direct';
  seen?: (failed: any) => boolean;
}
export const CONTROLS: readonly Control[];
export function breakSource(source: string, control: Control): string;
export function caught(control: Control, code: number | null, failed: unknown): boolean;
export function provenModels(code: number | null, result: unknown): Record<'code mode' | 'direct', string>;
