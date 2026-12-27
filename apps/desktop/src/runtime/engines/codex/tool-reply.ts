// Return a dynamic tool's text and media to Codex. A call inside code mode needs a steer for its media;
// a direct answer carries them itself. A recording only goes to a model that can hear it.
// Owns: the tool result and its short summary. Never: invokes a tool or changes the active model.

import type { ToolOutput } from '../../tools/types.ts';
import { isNestedCall, nestedImageSteer } from '../code-mode.ts';
import { outputImages, outputSounds, outputText } from '../shared.ts';
import { codexHearsAudioNow } from './reads.ts';
import type { RpcClient } from './rpc.ts';

export async function toolReply(
  rpc: RpcClient, threadId: string, turnId: string | undefined, model: string,
  name: string, callId: string, output: ToolOutput,
) {
  const sounds = outputSounds(output);
  const hears = sounds.length > 0 && await codexHearsAudioNow(rpc, model);
  const nested = isNestedCall(callId);
  const shown = nestedImageSteer(name, callId, output, hears);
  const steered = shown && turnId
    ? await rpc.request('turn/steer', { threadId, expectedTurnId: turnId, input: shown }, 10_000).then(() => true, () => false)
    : false;
  const heard = hears && (!nested || steered);
  return {
    summary: outputText(output, 120, heard),
    contentItems: [
      { type: 'inputText', text: outputText(output, undefined, heard) || (output.isError ? 'failed' : 'ok') },
      ...outputImages(output).map((img) => ({ type: 'inputImage', imageUrl: `data:${img.mime};base64,${img.dataBase64}` })),
      ...(heard && !nested ? sounds.map((sound) => ({ type: 'inputAudio', audioUrl: `data:${sound.mime};base64,${sound.dataBase64}` })) : []),
    ],
  };
}
