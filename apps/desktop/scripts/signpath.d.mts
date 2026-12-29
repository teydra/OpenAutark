// Types of scripts/signpath.mjs (the Windows files SignPath signs, and the signed ones put back into the build).

export const OWN_FILES: Record<string, string | null>;
export function sameProgram(submitted: Buffer, returned: Buffer): boolean;
export function requireSigned(name: string, submitted: Buffer, returned: Buffer): void;
export function requireIdentity(name: string, file: Buffer, version: string): void;
export function requireExactly(dir: string, names: readonly string[]): Promise<void>;
export function sign(configuration: { path: string; hash: string }): Promise<void>;
export function applyOwn(request: string, signed: string, app: string, projectDir: string): Promise<void>;
export function updateMetadata(yml: string, before: Buffer, after: Buffer): string;
