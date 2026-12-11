// Which Claude thinking block is no reasoning but words the model wrote before a tool call ("progress update", "narration"):
// the API returns only its summary, in a block of type 'thinking' – no 'text' event carries it. Both Claude paths say so
// with the same 'narration' engine event: Claude Code's CLI lists those blocks itself (claude/stream.ts,
// `narration_block_indexes`); on the Messages API the engine reads it from the block's signature, as the CLI does.
// 10.12.2026: no response field marks such a block, and under thinking display 'summarized' its text looks like reasoning.
// The one documented signal, display 'updates' (beta), empties every reasoning summary. The signature layout is NOT
// documented: base64 protobuf, the block's kind as a string at field 2 → 1 → 8 (read from claude 2.1.332; the test pins a
// real block of each kind). Anything unreadable counts as reasoning.
// Owns: that one reading. Never: reads or changes anything else of a signature – it goes back to the API unchanged.

/** The first length-delimited field `wanted` of a protobuf message, else undefined (also for a message it cannot read). */
function field(message: Uint8Array, wanted: number): Uint8Array | undefined {
  let at = 0;
  const varint = (): number => {
    let value = 0;
    for (let scale = 1; at < message.length; scale *= 128) {
      const byte = message[at++];
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
    }
    return NaN; // cut off
  };
  while (at < message.length) {
    const tag = varint();
    const wire = tag % 8;
    if (wire === 0) varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const length = varint();
      if (!(at + length <= message.length)) return undefined;
      if (Math.floor(tag / 8) === wanted) return message.subarray(at, at + length);
      at += length;
    } else return undefined;
  }
  return undefined;
}

/** Whether a thinking block's `signature` marks it as narration. */
export function isNarration(signature: unknown): boolean {
  if (typeof signature !== 'string') return false;
  let part: Uint8Array | undefined = Buffer.from(signature, 'base64');
  for (const number of [2, 1, 8]) part = part && field(part, number);
  return part !== undefined && Buffer.from(part).toString('utf8') === 'narration';
}
