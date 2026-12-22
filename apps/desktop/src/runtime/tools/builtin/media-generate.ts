// Media generation tools (MM3, split out of media.ts; B-058 G11/G12): media.image and media.speak on the one
// generation flow (media-generate-flow.ts). media.image runs on the image model in Settings, else on the
// person's ChatGPT plan (one Codex image, no key needed); media.speak on the speech model in Settings. generationTools also carries media.music,
// media.sound and media.video (media-generate-av.ts) into media.ts's list.
// Owns: these two tools' arguments, descriptions and stored descriptions. Never: the flow's rules (booking,
// storage – media-generate-flow.ts).

import { GENERATE_LIMITS, IMAGE_QUALITIES, IMAGE_SIZES, SPEECH_FORMATS, type ImageQuality, type ImageSize, type SpeechFormat } from '../../media/generate.ts';
import type { ToolDef } from '../types.ts';
import { avGenerationTools } from './media-generate-av.ts';
import { NAME, STORED } from './media-common.ts';
import { describedAs, generationTool } from './media-generate-flow.ts';
import { clip } from './util.ts';
import { isVoiceMessage, spokenText, voiceMessage, VOICE_MESSAGE_CHARS, type VoiceMessageArgs } from './voice-message.ts';

type ImageArgs = { prompt: string; size?: ImageSize; quality?: ImageQuality; name?: string };

const image = generationTool<ImageArgs>({
  name: 'media.image',
  kind: 'image',
  description: `Makes a real picture with an image model and stores it. What I draw in code (SVG, HTML, canvas) is a layout, not a picture. It runs on the image model in Settings, else on the person's ChatGPT plan through Codex. ${STORED} shows it.`,
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', minLength: 1, maxLength: GENERATE_LIMITS.promptChars, description: 'Subject, style, composition, the text in it.' },
      size: { type: 'string', enum: [...IMAGE_SIZES] }, quality: { type: 'string', enum: [...IMAGE_QUALITIES] },
      name: NAME,
    },
    required: ['prompt'], additionalProperties: false,
  },
  summary: (args) => `Create image "${clip(args.prompt, 60)}"`,
  request: (args) => ({ prompt: args.prompt, size: args.size, quality: args.quality }),
  status: 'creating an image',
  stored: (args, made) => ({ name: args.name ?? args.prompt, description: describedAs('image', made, args.prompt), tags: ['generated', 'image'] }),
  extra: (_args, made) => (typeof made.meta?.revisedPrompt === 'string' ? { revisedPrompt: made.meta.revisedPrompt } : {}),
});

type SpeakArgs = VoiceMessageArgs & { voice?: string; format?: SpeechFormat; language?: string; name?: string };

const speak = generationTool<SpeakArgs>({
  name: 'media.speak',
  kind: 'speech',
  description: `Turns up to ${GENERATE_LIMITS.speechChars} characters of text into speech and stores it. ${STORED} plays it. With send it goes out as my voice message, its words below it – for someone who asked to hear me or cannot look at a screen now, e.g. driving.`,
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', minLength: 1, maxLength: GENERATE_LIMITS.speechChars },
      voice: { type: 'string', maxLength: 40, description: 'Default my voice; agents.voices lists them.' },
      format: { type: 'string', enum: [...SPEECH_FORMATS] },
      language: { type: 'string', maxLength: 8, description: "ISO code; default the text's." },
      name: NAME,
      send: { type: 'boolean', description: `true: posts it into the chat as my voice message, said as I would say it to them; at most ${VOICE_MESSAGE_CHARS} characters, about two minutes.` },
      to: { type: 'string', minLength: 1, maxLength: 200, description: 'The chat or task id it goes to, which sends it as well; default this chat.' },
      force: { type: 'boolean', description: 'After held: true, once I have read the new lines and mine still adds something.' },
    },
    required: ['text'], additionalProperties: false,
  },
  summary: (args) => `${isVoiceMessage(args) ? 'Send a voice message' : 'Speak'} "${clip(args.text, 60)}"`,
  request: (args, ctx) => ({
    prompt: '', text: spokenText(args), format: args.format, language: args.language,
    voice: args.voice?.trim() || ctx.services.org.get(ctx.agent.id)?.voice?.name || ctx.agent.voice?.name,
  }),
  status: 'recording speech',
  stored: (args, made) => ({
    name: args.name ?? args.text, tags: ['generated', 'speech'],
    description: describedAs('speech', made, args.text, made.voice ? `, voice ${made.voice}` : ''),
  }),
  extra: (_args, made) => ({ voice: made.voice, ...(made.language ? { language: made.language } : {}) }),
  message: voiceMessage,
});

export const generationTools: ToolDef[] = [image, speak, ...avGenerationTools];
