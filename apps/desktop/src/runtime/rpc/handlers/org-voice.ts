// RPC handlers for an agent's own voice (3.4.24 faces & voices, PR B): agents.voices – the voices this company's calls can speak,
// each with who has it now (the agent's own pick reads it: skill agent-portrait, `wf call agents.voices`) – and agents.voiceSample, the
// play button of Settings › agent › Voice: one short English line in the voice, made by the company's speech model and kept in memory
// per voice, so a second play costs nothing.
// Owns: these two methods. Never: sets a voice (agents.update does) or stores a sound file.

import { WorkforceError } from '../../../shared/errors.ts';
import { catalogVoice, offeredVoices, voiceOn } from '../../../shared/model/voice-catalog.ts';
import { generateRouted, routesFor, type RouteServices } from '../../media/generate-route.ts';
import { input, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';

const SAMPLE = "Hi, this is my voice. I'm glad to work with you.";
const heard = new Map<string, { audio: string; mime: string }>();

export function register(table: HandlerTable): void {
  table.add('agents.voices', { agent: 'open', person: 'ceo', params: { type: 'object', properties: {} } }, (_params, ctx) => {
    const agents = ctx.services.org.list();
    return offeredVoices(ctx.services.accounts.list()).map((entry) => ({
      id: entry.id, label: entry.label, tone: entry.tone, provider: entry.provider,
      takenBy: agents.filter((agent) => voiceOn(entry.provider, agent.voice?.name) === entry.id).map((agent) => agent.name),
    }));
  });

  table.add('agents.voiceSample', { agent: 'setup', person: 'ceo', params: { type: 'object', properties: { voice: { type: 'string', maxLength: 40 } }, required: ['voice'], additionalProperties: false } }, async (params, ctx) => {
    const entry = catalogVoice(text(input(params), 'voice', { max: 40 }));
    if (!entry) throw new WorkforceError('bad_request', 'This voice is not on the list.');
    const known = heard.get(entry.id);
    if (known) return known;
    const services = ctx.services as RouteServices;
    const routes = routesFor(services, 'speech');
    if (routes.first?.via !== 'model') throw new WorkforceError('unavailable', 'Add an OpenAI or Gemini key to play a sample (Settings › Models). A ChatGPT plan alone has no speech model.');
    const made = await generateRouted(services, { first: routes.first }, { prompt: '', text: SAMPLE, voice: entry.id, language: 'en', format: 'mp3' }, { signal: ctx.signal });
    const sample = { audio: Buffer.from(made.bytes).toString('base64'), mime: made.mime };
    heard.set(entry.id, sample);
    return sample;
  });
}
