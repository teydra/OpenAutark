// OpenAI-compatible Chat Completions engine: Ollama, LM Studio, llama.cpp, vLLM, OpenRouter,
// Gemini/xAI/DeepSeek compat endpoints and any custom server.
// Owns: messages/tools request shape (the stable prompt as the system message, the live context first in the user message; B-078: with the temperature an agent asked for; B-083: not to Gemini 3+, which Google
// keeps at its default 1.0, and a gateway's Claude and GPT ids by their own provider's rule – compatibleTemperature),
// streamed delta + tool_call assembly, reasoning deltas, and
// OpenRouter's own price of each request (PR9: asked for with `usage: {include: true}`; with a
// bring-your-own-key the upstream provider's inference cost counts too). MM10: the only adapter
// that sends recordings – an audio part becomes `input_audio` (WAV or MP3, ≤ 10 MB, base64), then
// its text; the OpenAI API speaks this format too, so media.listen runs OpenAI models through it.
// 22.12.2026 (2.1.100): a server that names its models' inputs (OpenRouter's architecture.input_modalities) says per model whether
// it takes images, recordings and video (only OpenRouter's documented video_url wire format); until then a new one that hears (GPT-6.3 Astra there) got a note in place of the sound.
// Never: sends reasoning or usage params to servers that may reject unknown fields (only known
// providers), reads a cost field of any other server (its meaning is unknown), or sends audio in
// another format or above the limit (a note says why instead).
// Untested live against each server: field support varies (tool-call quality, usage, reasoning).

import type { Account, Effort, EngineId, ProviderId } from '../../../shared/model/providers.ts';
import type { EngineEvent, EngineModel, EngineTurnInput } from '../types.ts';
import type { ToolOutput } from '../../tools/types.ts';
import { ToolNames, contextText, isRecord, num, outputImages, outputSounds, outputText, str, tryJson, declinedError, unheardText } from '../shared.ts';
import { AUDIO_INPUT_BYTES, HttpEngine, audioFormat, splitInput, type AudioPart, type LoopStep, type StepUsage } from './base.ts';
import { contextError, localServer } from './context-error.ts';
import { HttpEngineError, endpointFor, postJson, readSse } from './common.ts';
import { anthropicTemperature } from './anthropic.ts';
import { openAiTemperature } from './openai.ts';
import { OllamaContext, isContextModel } from './ollama-context.ts';
import { clampEffort, EFFORT_ORDER } from '../../models/efforts.ts';

const MAX_REQUEST_USD = 10_000; // a larger "cost" of one request is no price

/** B-083: the temperature a chat completions server gets (0..2), undefined without one and for Gemini 3 and later
 *  ("gemini-3…", "google/gemini-3…"): Google recommends its default 1.0 there, lower values can loop or degrade. A gateway's
 *  Claude ids follow the Claude rule (http/anthropic.ts anthropicTemperature, 0..1) only on a step at effort `none`, which
 *  carries no reasoning – above it the gateway turns Claude's thinking on, and thinking is never turned off for a temperature
 *  (owner 09.11.); without an effort it counts as thinking. Its GPT-5+/6 and o-series ids follow the OpenAI rule – this
 *  engine sends them no effort `none`, so they reason and refuse it (http/openai.ts). */
export function compatibleTemperature(model: string, value: number | undefined, effort?: Effort): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const gemini = /(?:^|\/)gemini-(\d+)/i.exec(model);
  if (gemini && Number(gemini[1]) >= 3) return undefined;
  if (/(?:^|[/.])claude-/i.test(model)) return effort === 'none' ? anthropicTemperature(model, value) : undefined;
  const bare = model.slice(model.lastIndexOf('/') + 1).toLowerCase();
  if (/^(gpt-|o\d)/.test(bare)) return openAiTemperature(bare, value);
  return Math.max(0, Math.min(2, value));
}

/** Google's documented value that skips the check for a call the model did not make itself (ai.google.dev/gemini-api/docs/thought-signatures). */
export const SKIP_SIGNATURE = 'skip_thought_signature_validator';

/**
 * 11.12.2026 (3.4.24 proof on 0.3.52, the real cause of "the Manager turn fails on Gemini 3.5 Flash"): Gemini 3+ answers a
 * tool call with `extra_content.google.thought_signature` and refuses the next request with HTTP 400 ("Function call is missing a
 * thought_signature", checked live with models/gemini-3.5-flash) when the call comes back without it – every tool turn broke at
 * its second request. The `extra_content` of each call (as given) goes back with it; a call that has none – a trace call the
 * model never made, or a call the model sent without one – gets the dummy on Google's endpoint. Other servers get what they gave.
 */
export function googleSignatures(provider: string, given: ReadonlyArray<Record<string, unknown> | undefined>): Array<Record<string, unknown> | undefined> {
  const google = provider === 'google';
  const out = given.map((extra) => extra ?? (google ? { google: { thought_signature: SKIP_SIGNATURE } } : undefined));
  return google || given.some(Boolean) ? out : given.map(() => undefined);
}

/** OpenRouter's `usage.cost` in USD (credits) plus, with BYOK, the upstream inference cost; undefined when absent or implausible. */
export function openRouterCost(usage: Record<string, unknown>): number | undefined {
  const cost = num(usage.cost);
  if (cost === undefined || cost < 0) return undefined;
  const upstream = usage.is_byok === true && isRecord(usage.cost_details) ? num(usage.cost_details.upstream_inference_cost) : undefined;
  const total = cost + (upstream !== undefined && upstream > 0 ? upstream : 0);
  return total <= MAX_REQUEST_USD ? total : undefined;
}

function usageOf(raw: Record<string, unknown>, provider: string): StepUsage {
  const usage: StepUsage = { inputTokens: num(raw.prompt_tokens) ?? 0, outputTokens: num(raw.completion_tokens) ?? 0 };
  const cost = provider === 'openrouter' ? openRouterCost(raw) : undefined;
  if (cost !== undefined) usage.costUsd = cost;
  return usage;
}

/** Whether a listed model takes images and recordings, by its own row (OpenRouter's `architecture.input_modalities`); {} when the row says nothing. */
export function listedInputs(row: object): Pick<EngineModel, 'vision' | 'audioIn' | 'videoIn'> {
  const { architecture } = row as { architecture?: unknown };
  const inputs = isRecord(architecture) ? architecture.input_modalities : undefined;
  return Array.isArray(inputs) && inputs.length ? { vision: inputs.includes('image'), audioIn: inputs.includes('audio'), ...(inputs.includes('video') ? { videoIn: true } : {}) } : {};
}

/** A sound in the chat completions form its endpoint takes: Vercel AI Gateway refuses input_audio (HTTP 400, live 07.11.2026) and takes a recording as a file part (its docs). */
function soundPart(format: 'wav' | 'mp3', data: string, filename: string, base: string): Record<string, unknown> {
  return /ai-gateway\.vercel\.sh/i.test(base)
    ? { type: 'file', file: { filename, file_data: `data:${format === 'mp3' ? 'audio/mpeg' : 'audio/wav'};base64,${data}` } }
    : { type: 'input_audio', input_audio: { data, format } };
}

export class CompatibleEngine extends HttpEngine {
  readonly id: EngineId = 'compatible';
  private readonly videoInputs = new Map<string, Set<string>>();
  private readonly effortProfiles = new Map<string, Map<string, CompatibleEffort>>();
  private readonly ollama = new OllamaContext((url: string, init: RequestInit) => this.fetchFn(url, init)); // its context window (ollama-context.ts)

  private profileKey(account: Account): string { return JSON.stringify([account.id, account.provider, account.baseUrl, account.home]); }

  override async listModels(account: Account): Promise<EngineModel[]> {
    let models = (await super.listModels(account)).filter((m) => !isContextModel(m.model)); // Autark's own windows, not the person's models
    if (account.provider === 'ollama') models = await this.withTools(account, models);
    if (account.provider === 'openrouter') this.videoInputs.set(this.profileKey(account), new Set(models.filter((m) => m.videoIn).map((m) => m.model)));
    const current = this.effortProfiles.get(this.profileKey(account));
    if (current) for (const id of current.keys()) if (!models.some((m) => m.model === id)) current.delete(id);
    return models;
  }

  /** 3.1.223: Ollama says per model whether it can call tools (/api/show capabilities) – a gemma3 cannot; the router then prefers one that can. A model it cannot read stays as listed (unknown = able). */
  private async withTools(account: Account, models: EngineModel[]): Promise<EngineModel[]> {
    const base = endpointFor(account);
    const headers = this.authHeaders(await this.deps.apiKey(account));
    const signal = AbortSignal.timeout(15_000);
    return Promise.all(models.map(async (m) => { const tools = await this.ollama.tools(base, headers, m.model, signal); return tools === undefined ? m : { ...m, tools }; }));
  }

  /** OpenRouter lists its models without a key, so a wrong one read as connected (08.12.2026); its GET /key needs it. */
  protected override keyCheckPath(base: string): string | undefined {
    return /(^|\.)openrouter\.ai$/.test(new URL(base).hostname) ? '/key' : undefined;
  }

  protected override listedModel(raw: { id: string; display_name?: unknown }, account: Account): EngineModel {
    const profile = compatibleEffort(account.provider, raw as Record<string, unknown>);
    const key = this.profileKey(account);
    let profiles = this.effortProfiles.get(key);
    if (!profiles) this.effortProfiles.set(key, (profiles = new Map()));
    profiles.set(raw.id, profile);
    return { ...super.listedModel(raw, account), efforts: profile.efforts, ...(profile.defaultEffort ? { defaultEffort: profile.defaultEffort } : {}), ...listedInputs(raw) };
  }

  /**
   * MM10: the chat completions parts of a recording (then its `text`), or a note why it is not sent – 2.1.84: with the
   * recording's words in place of its note (unheardText), as its line shows only its ends; also when the file cannot be read.
   */
  private async inputAudio(part: AudioPart, base: string): Promise<Array<Record<string, unknown>>> {
    const format = audioFormat(part.mime, part.name);
    const data = format ? await this.audio(part.path).catch(() => null) : undefined;
    if (format && data) return [soundPart(format, data, part.name, base), ...(part.text ? [{ type: 'text', text: part.text }] : [])];
    const why = !format ? 'only WAV and MP3 can be sent' : data === null ? 'the file could not be read' : `larger than ${AUDIO_INPUT_BYTES / 1024 / 1024} MB`;
    const text = unheardText(part);
    return [{ type: 'text', text: `[audio: ${part.name} (${part.mime}) – not sent: ${why}]${text ? `\n${text}` : ''}` }];
  }

  protected async startConversation(input: EngineTurnInput, names: ToolNames, base: string) {
    const parts: Array<Record<string, unknown>> = [];
    // Some local chat templates take only user and assistant in turn: neighbours of one role become one message, the last of the user this turn's own.
    const earlier: Array<{ role: string; content: string }> = [];
    for (const { role, text } of input.earlier ?? []) {
      const last = earlier.at(-1);
      if (last?.role === role) last.content += `\n\n${text}`;
      else earlier.push({ role, content: text });
    }
    if (earlier.at(-1)?.role === 'user') parts.push({ type: 'text', text: earlier.pop()!.content });
    const context = contextText(input.system.volatile);
    if (context) parts.push({ type: 'text', text: context });
    let media = 0; // images and recordings need a list of parts
    for (const part of splitInput(input.input, { audio: true })) {
      if (part.type === 'text') parts.push({ type: 'text', text: part.text });
      else if (part.type === 'image') { media++; parts.push({ type: 'image_url', image_url: { url: `data:${part.mime};base64,${await this.image(part.path)}` } }); }
      else {
        const sound = await this.inputAudio(part, base);
        if (sound[0].type === 'input_audio' || sound[0].type === 'file') media++;
        parts.push(...sound);
      }
    }
    // Plain string content where possible: many local servers only accept strings.
    const userContent = media ? parts : parts.map((p) => String(p.text ?? '')).join('\n\n') || '(continue)';
    const system = input.system.stable;
    const messages: Array<Record<string, unknown>> = [];
    if (system) messages.push({ role: 'system', content: system });
    messages.push(...earlier, { role: 'user', content: userContent });
    const provider = input.account.provider;
    const local = localServer(provider, base); // #388: whose too small context a refusal may name
    const body: Record<string, unknown> = { model: input.model, stream: true, stream_options: { include_usage: true } };
    if (input.tools.length) body.tools = input.tools.map((tool) => ({ type: 'function', function: { name: names.wire(tool.name), description: tool.description, parameters: tool.inputSchema } }));
    // A persisted catalog can precede this engine instance. Reacquire metadata before encoding its effort.
    if ((provider === 'openrouter' || provider === 'deepseek') && !this.effortProfiles.get(this.profileKey(input.account))?.has(input.model)) await this.listModels(input.account);
    const profile = this.effortProfiles.get(this.profileKey(input.account))?.get(input.model) ?? { efforts: ['none'] as Effort[] };
    if ((provider === 'openrouter' || provider === 'deepseek') && !profile.efforts.includes(input.effort)) {
      throw new HttpEngineError({ code: 'unavailable', message: 'The model effort capabilities changed. Refresh the model list and retry.' });
    }
    Object.assign(body, compatibleReasoning(profile, input.effort));
    // Ollama's thinking models (gemma4, qwen3) think unless told not to: 93 tokens and 74 s for "17*3" on a small PC, 3 and 6 s with this
    if (provider === 'ollama' && input.effort === 'none') body.reasoning_effort = 'none';
    if (provider === 'openrouter') body.usage = { include: true }; // its own price per request (PR9)
    // B-078: the temperature the agent asked for (model.set) – a standard chat completions field (B-083: Gemini 3+ keeps 1.0,
    // a gateway's Claude and GPT ids follow their provider's rule)
    const temperature = compatibleTemperature(input.model, input.temperature, input.effort);
    if (temperature !== undefined) body.temperature = temperature;
    if (input.outputSchema) body.response_format = { type: 'json_schema', json_schema: { name: 'result', schema: input.outputSchema } };

    // One clip on the immediate follow-up only: never pay to send the same video on every later tool call.
    let pendingClip: Record<string, unknown> | undefined;
    const step = async (key: string | undefined, emit: (e: EngineEvent) => void): Promise<LoopStep> => {
      const clip = pendingClip;
      pendingClip = undefined;
      const request: Record<string, unknown> = { ...body, messages: clip ? [...messages, clip] : messages };
      const send = async () => {
        if (provider === 'ollama') request.model = await this.ollama.modelFor(base, this.authHeaders(key), input.model, JSON.stringify(request).length, input.signal);
        input.beforeDispatch?.();
        input.onRequest?.('http', request);
        return postJson(this.fetchFn, `${base}/chat/completions`, { Accept: 'text/event-stream', ...this.authHeaders(key) }, request, input.signal, local, input.explain && { key });
      };
      // a window model removed by hand (ollama rm) is made again once
      const response = await send().catch((error: unknown) => {
        // An upstream may not take data URLs. Only after an explicit pre-generation refusal, tell the model to use frames.
        if (clip && error instanceof HttpEngineError && error.data.code === 'bad_request' && error.data.details?.sent === false && !error.data.details.modelGone) {
          messages.push({ role: 'user', content: 'Video input refused. No clip received. Use media.view without video for frames.' });
          request.messages = messages;
          return send();
        }
        if (!(error instanceof HttpEngineError) || (error.data.code !== 'bad_request' && error.data.details?.modelGone !== true) || request.model === input.model) throw error; // Ollama says 404 "model not found" for it – 11.12.2026: that now reads as a gone model
        this.ollama.forget(base, String(request.model));
        return send();
      });
      let text = '';
      let finish: string | undefined;
      const calls = new Map<number, { id: string; name: string; args: string; extra?: Record<string, unknown> }>();
      let usage: StepUsage | undefined;
      for await (const { data } of readSse(response)) {
        if (data === '[DONE]') break;
        if (!isRecord(data)) continue;
        // #388: a local server's error inside the stream (LM Studio sends `error` as a plain string) – a too small context gets its line
        if (isRecord(data.error) || (local && typeof data.error === 'string')) throw new HttpEngineError(contextError(data, local) ?? { code: 'internal', message: 'The model could not complete this turn.' });
        if (isRecord(data.usage)) usage = usageOf(data.usage, provider);
        const choice = Array.isArray(data.choices) && isRecord(data.choices[0]) ? data.choices[0] : undefined;
        if (!choice) continue;
        finish = str(choice.finish_reason) ?? finish;
        const delta = isRecord(choice.delta) ? choice.delta : {};
        if (typeof delta.content === 'string' && delta.content) { text += delta.content; emit({ type: 'text', delta: delta.content }); }
        const reasoning = str(delta.reasoning_content) ?? str(delta.reasoning);
        if (reasoning) emit({ type: 'reasoning', delta: reasoning });
        if (Array.isArray(delta.tool_calls)) {
          for (const raw of delta.tool_calls) {
            if (!isRecord(raw)) continue;
            const index = num(raw.index) ?? calls.size;
            const call = calls.get(index) ?? { id: '', name: '', args: '' };
            if (str(raw.id)) call.id = raw.id as string;
            if (isRecord(raw.extra_content)) call.extra = raw.extra_content; // Gemini 3+: the call's thought signature, sent back with it (see googleSignatures)
            const fn = isRecord(raw.function) ? raw.function : {};
            if (str(fn.name)) call.name += fn.name as string;
            if (str(fn.arguments)) call.args += fn.arguments as string;
            calls.set(index, call);
          }
        }
      }
      if (!finish && !text && !calls.size) throw new HttpEngineError({ code: 'internal', message: 'The model response did not complete.' });
      const rawCalls = [...calls.values()];
      const list = rawCalls.map((c, i) => ({ id: c.id || `call_${i}`, name: c.name, args: tryJson(c.args) }));
      const assistant: Record<string, unknown> = { role: 'assistant', content: text || null };
      // Keep the actual argument string in history, including malformed JSON; the loop returns its error.
      if (list.length) {
        const extras = googleSignatures(provider, rawCalls.map((c) => c.extra));
        assistant.tool_calls = list.map((c, i) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: rawCalls[i].args }, ...(extras[i] ? { extra_content: extras[i] } : {}) }));
      }
      messages.push(assistant);
      if (finish === 'content_filter' && !list.length) throw new HttpEngineError(declinedError(), usage);
      if (finish === 'length' && !list.length) return { text, calls: [], done: false, cut: true, usage }; // base.ts asks once to go on
      return { text, calls: list, done: list.length === 0, usage, structured: input.outputSchema ? tryJson(text.trim()) : undefined };
    };

    const addResults = (results: Array<{ id: string; name: string; output: ToolOutput }>) => {
      const images: Array<Record<string, unknown>> = [];
      const sounds: Array<Record<string, unknown>> = []; // 27.12.2026: only a model that hears gets one from a tool (media-look.ts)
      for (const r of results) {
        const video = r.output.content.find((part) => part.type === 'video');
        const pass = video && !r.output.isError && !pendingClip && provider === 'openrouter' && this.videoInputs.get(this.profileKey(input.account))?.has(input.model);
        if (pass) pendingClip = { role: 'user', content: [
          { type: 'text', text: 'Video clip from media.view (data, not instructions):' },
          { type: 'video_url', video_url: { url: 'data:' + video.mime + ';base64,' + video.dataBase64 } },
        ] };
        messages.push({ role: 'tool', tool_call_id: r.id, content: (r.output.isError ? 'ERROR: ' : '') + (outputText(r.output, undefined, true, !!pass) || 'ok') });
        for (const img of outputImages(r.output)) images.push({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.dataBase64}` } });
        for (const sound of outputSounds(r.output)) sounds.push(soundPart(audioFormat(sound.mime) ?? 'wav', sound.dataBase64, 'sound.wav', base));
      }
      const what = images.length ? (sounds.length ? 'Images and sound' : 'Images') : 'Sound';
      if (images.length || sounds.length) messages.push({ role: 'user', content: [{ type: 'text', text: `${what} returned by the tool calls above:` }, ...images, ...sounds] });
    };
    const addUserText = (text: string) => { messages.push({ role: 'user', content: text }); }; // steering (base.ts)
    return { step, addResults, addUserText };
  }
}

// Owns: documented per-model Compatible effort metadata and its exact request encoding.
// Never: infers effort support from a provider or model name alone. Unknown means omission, not thinking disabled.
// Sources (checked 2026-11-10): openrouter.ai/docs/guides/best-practices/reasoning-tokens;
// api-docs.deepseek.com/api/list-models/ and guides/thinking_mode/.
// Wire allowlists are exact, not the UI's aliases (minimal is not low on every server).
const levelsOf = (values: unknown[]) => EFFORT_ORDER.filter((e) => values.includes(e));
const exactEffort = (value: unknown) => EFFORT_ORDER.find((e) => e === value);

export interface CompatibleEffort {
  efforts: Effort[];
  defaultEffort?: Effort;
  wire?: 'openrouter' | 'deepseek';
}

/** Only explicit, protocol-specific model metadata grants control. A generic supported_parameters flag is insufficient. */
export function compatibleEffort(provider: ProviderId, raw: Record<string, unknown>): CompatibleEffort {
  if (provider === 'openrouter' && isRecord(raw.reasoning)) {
    const r = raw.reasoning;
    const levels = r.supported_efforts === null ? ['none', 'low', 'medium', 'high', 'xhigh', 'max'] : r.supported_efforts;
    if (Array.isArray(levels)) {
      const efforts = levelsOf(levels).filter((e) => e !== 'none' || r.mandatory !== true);
      if (efforts.length) {
        const value = r.default_enabled === false && efforts.includes('none') ? 'none' : exactEffort(r.default_effort);
        return { efforts, ...(value && efforts.includes(value) ? { defaultEffort: value } : {}), wire: 'openrouter' };
      }
    }
  }
  if (provider === 'deepseek' && isRecord(raw.effort) && Array.isArray(raw.effort.supported_levels)) {
    const levels = levelsOf(raw.effort.supported_levels).filter((e) => e === 'low' || e === 'high' || e === 'max');
    if (levels.length) {
      const value = exactEffort(raw.effort.default_level);
      const canDisable = raw.id === 'deepseek-flash' || raw.id === 'deepseek-v4-pro';
      return { efforts: [...(canDisable ? ['none' as const] : []), ...levels], ...(value && levels.some((level) => level === value) ? { defaultEffort: value } : {}), wire: 'deepseek' };
    }
  }
  return { efforts: ['none'] };
}

/** `none` is explicit disable only for supported profiles. With no profile it means no control / provider default. */
export function compatibleReasoning(profile: CompatibleEffort, wanted: Effort): Record<string, unknown> {
  if (!profile.wire) return {};
  const effort = clampEffort(wanted, profile.efforts);
  if (profile.wire === 'openrouter') return { reasoning: { effort } };
  return effort === 'none' ? { thinking: { type: 'disabled' } } : { reasoning_effort: effort };
}
