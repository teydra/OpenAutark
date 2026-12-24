// Types of scripts/pdf-files.mjs (what the PDF view reads beside the interface).

/** One pack: the list's length, the list as JSON [[name, length], ...], the files. */
export function packed(files: ReadonlyArray<{ name: string; bytes: Uint8Array }>): Buffer;

/** Writes the PDF view's files into `target`; `modules` is node_modules. */
export function pdfFiles(modules: string, target: string): Promise<void>;
