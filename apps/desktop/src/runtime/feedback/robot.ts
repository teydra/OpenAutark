// Reports that most likely come from a test robot. From 20 to 25.12.2026 ten came from a phone that calls itself a OnePlus 8
// Pro with Android 11, though its screenshot has another shape than that phone's screen: the whole text is six random letters,
// and each became a task somebody had to close.
// Owns: telling such a report from a person's, and the list it goes into in place of a task – a line, so a person's single
// word that looks the same is still there to read. Never: tasks, Firebase.

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** All three together: the phone, its Android, and six small letters as the whole text. */
export const fromTestRobot = (text: string, device: string): boolean => /^[a-z]{6}$/.test(text) && /Android 11; OnePlus OnePlus8Pro$/.test(device);

export const robotFile = (data: string): string => path.join(data, 'feedback', 'robot-reports.tsv');

/** One line a report: time, text, device, the report's id (which keeps a second fetch from writing it twice). */
export function keepRobotReport(data: string, report: { id: string; at: number; text: string; device: string }): void {
  const file = robotFile(data);
  let held = '';
  try { held = readFileSync(file, 'utf8'); } catch { /* the first one */ }
  if (held.includes(`\t${report.id}\n`)) return;
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${[new Date(report.at).toISOString(), report.text, report.device, report.id].map((cell) => cell.replace(/\s+/g, ' ')).join('\t')}\n`);
}
