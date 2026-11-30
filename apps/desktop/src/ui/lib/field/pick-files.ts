// The text field island (lib/field/, Einfach-Runde 2 point 29): the system's file picker as one call. Before, nine views
// kept a hidden <input type="file"> of their own (each resetting its value, reading its list) and three built one with
// createElement. The input lives only while the picker is open and is never part of the page, so a modal dialog around
// the caller (inert outside it) does not matter and no view carries markup for it; a reference is kept until it answers.
// A desktop window's composer and the Tasks page's line still take the native dialog first (bridge.files.pick – main
// uploads by path); this is the page's own way.
// Owns: opening the picker and handing back what was chosen. Never: reads, uploads or checks the files.

export interface PickOptions {
  /** The input's accept list ('image/*', 'audio/*', '.env,text/plain' …). */
  accept?: string;
  multiple?: boolean;
  /** A phone's camera app instead of the picker (the input's capture attribute). */
  capture?: 'user' | 'environment';
}

/** The picker that is open (kept so the input is not collected before it answers; a new pick replaces it). */
let open: HTMLInputElement | null = null;

/** Opens the system's file picker; resolves with the chosen files – [] when it was cancelled (where the browser says so). */
export function pickFiles(options: PickOptions = {}): Promise<File[]> {
  const input = document.createElement('input');
  input.type = 'file';
  if (options.accept) input.accept = options.accept;
  input.multiple = options.multiple === true;
  if (options.capture) input.setAttribute('capture', options.capture);
  open = input;
  return new Promise((resolve) => {
    const done = (files: File[]) => {
      if (open === input) open = null;
      resolve(files);
    };
    input.addEventListener('change', () => done([...(input.files ?? [])]), { once: true });
    input.addEventListener('cancel', () => done([]), { once: true });
    input.click();
  });
}
