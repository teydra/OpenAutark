// What a copied transcript of a Claude Code cloud session proves. The model in that session and the scripts it runs can
// write anything; a line counts only with the right signature (cloud/marker.ts) and only where the machine itself writes:
// a tool's result, a hook's attachment, a system record. The model's prose and the messages we sent never count, nor does
// Claude Code's stand-in for a result that is not in the copy yet ("[Tool call result not in this copy: …").
// A transcript grows to many megabytes, so only lines that can matter are parsed.
// Owns: which records count, whether the session's turn is over and when it last did something. Never: I/O, decides about a job.

import { markersIn, type Marker } from '../marker.ts';

export interface Transcript {
  markers: Marker[];
  /** No turn runs now: a running job that nobody waits for dies when the machine sleeps. */
  turnOver: boolean;
  /** The last thing that kept the machine awake. */
  activeAt?: number;
}

interface CloudRecord {
  type?: string; subtype?: string; timestamp?: string; remoteSourced?: boolean;
  promptSubmitEnding?: unknown; attachment?: { type?: string; hookEvent?: string };
  message?: { content?: unknown; model?: string };
}

const parse = (line: string): CloudRecord | undefined => { try { const value: unknown = JSON.parse(line); return value && typeof value === 'object' ? value as CloudRecord : undefined; } catch { return undefined; } };

function strings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (value && typeof value === 'object') for (const inner of Object.values(value)) strings(inner, into);
  return into;
}

/** The texts of a record that the machine wrote itself. */
function machineTexts(record: CloudRecord): string[] {
  if (record.type === 'system') return strings(record);
  if (record.type === 'attachment') return /^(async_)?hook_/.test(record.attachment?.type ?? '') ? strings(record.attachment) : [];
  if (record.type !== 'user' || !Array.isArray(record.message?.content)) return [];
  return record.message.content.filter((block: { type?: string }) => block?.type === 'tool_result').flatMap((block: { content?: unknown }) => strings(block.content));
}

const turnEnd = (record: CloudRecord) => (record.type === 'system' && record.subtype === 'stop_hook_summary') || record.promptSubmitEnding !== undefined;

export function readTranscript(text: string, key: string): Transcript {
  const lines = text.split('\n');
  const markers: Marker[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (!line.includes('AUTARK1 ')) continue;
    const record = parse(line);
    if (!record) continue;
    for (const part of machineTexts(record)) {
      for (const marker of markersIn(part, key)) {
        const id = `${marker.kind} ${marker.at} ${marker.fields.job ?? ''} ${marker.fields.file ?? ''} ${marker.fields.from ?? ''}`;
        if (!seen.has(id)) { seen.add(id); markers.push(marker); }
      }
    }
  }
  let activeAt: number | undefined;
  for (let i = lines.length - 1; i >= 0; i -= 1) { // blocked messages carry no remoteSourced, yet they keep the machine awake
    const record = lines[i] ? parse(lines[i]) : undefined;
    if (!record || !(record.remoteSourced || turnEnd(record))) continue;
    const at = Date.parse(record.timestamp ?? '');
    if (activeAt === undefined && Number.isFinite(at)) activeAt = at;
    if (record.attachment?.hookEvent === 'SessionStart') continue; // a wake: it says nothing about a turn
    return { markers, turnOver: turnEnd(record), activeAt };
  }
  return { markers, turnOver: true, activeAt };
}
