// The file names of recordings: a dictation take (lib/dictation.ts), the composer's recordings (chat/composer/record-take.ts)
// and the record widget's (blocks/ui/Record.tsx).
// Owns: their extension, time and the dictation name. Never: records, uploads or reads the clock itself.

/** The extension for a recorder's or a camera app's type; a browser's own recorder writes WebM unless it says otherwise. */
export function takeExtension(mime: string): string {
  if (mime.includes('mp4')) return mime.startsWith('audio') ? 'm4a' : 'mp4';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('quicktime')) return 'mov';
  return 'webm';
}

const pad = (value: number) => String(value).padStart(2, '0');
/** "2026-10-20 09-30" in the device's own time (no ':' – the store would turn it into '_'). */
export const takeTime = (at: Date): string => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}-${pad(at.getMinutes())}`;

/** "Dictation 2026-10-20 09-30.webm": an attached take shows this name. */
export function takeName(mime: string, at: Date): string {
  return `Dictation ${takeTime(at)}.${takeExtension(mime)}`;
}
