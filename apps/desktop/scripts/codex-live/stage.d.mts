// Types of scripts/codex-live/stage.mjs (stages one official Windows Codex package for the live check).

export function publishedArchive(entry: unknown, version: string): { tarball: string; integrity: string };
export function checkListing(names: readonly string[], verbose: readonly string[]): void;
export function sha256(file: string): Promise<string>;
export function stage(version: string, directory: string, log?: (line: string) => void): Promise<{
  engine: string;
  receipt: { version: string; package: string; tarball: string; integrity: string; exeSha256: string };
}>;
