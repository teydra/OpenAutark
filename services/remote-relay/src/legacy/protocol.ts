// The frames of apps before 0.3.77-beta.6: everything of ../protocol.ts and the binary tunnel frames.
export * from '../protocol.ts';

/** Binary (tunnel) frames: 4-byte tunnel id, 1 flag byte, at most 64 KiB payload. */
export const DATA_HEADER = 5;
export const MAX_DATA_PAYLOAD = 64 * 1024;

/** Binary tunnel frame header → tunnel id, or undefined when malformed. */
export function tunnelOf(frame: Buffer): number | undefined {
  if (frame.length < DATA_HEADER || frame.length > DATA_HEADER + MAX_DATA_PAYLOAD) return undefined;
  return frame.readUInt32BE(0);
}
