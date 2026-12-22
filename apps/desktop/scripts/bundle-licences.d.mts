// Types of scripts/bundle-licences.mjs (the licences of the npm packages inside a bundle).

export interface LicenceMetafile { outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }> }

export function packagesIn(metafile: LicenceMetafile, outfile: string, root: string): string[];
export function licenceText(folder: string): Promise<{ name: string; text: string }>;
export function addLicences(metafile: LicenceMetafile, outfile: string, root: string): Promise<string[]>;
