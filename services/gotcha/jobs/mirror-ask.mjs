// Asks several AI models the same small tasks, several times each, and keeps the raw answers.
// The prompt goes out exactly as it stands in mirror-tasks.json: no hint, no system prompt.
// This job holds the keys and runs nothing of what comes back; mirror-run.mjs does that, without keys.
//
//   node mirror-ask.mjs --models models.json --out answers.json [--tries 5] [--only id,id]
//
// models.json: [{ "id": "…", "name": "…", "maker": "…", "api": "anthropic|gemini|cloudflare|openai",
//   "url": "…only for openai-style services", "key": "NAME_OF_THE_ENVIRONMENT_VARIABLE",
//   "in": 0.1, "out": 0.5 (dollars per million tokens), "pause": 0 (milliseconds between two calls), "lanes": 1 (calls side by side), "max": 6000 (tokens for one answer, thinking included), "extra": {} }]
// It goes on where it stopped: an answer that is already in the file is not asked again.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APIS = {
  anthropic: {
    request: (m, prompt, max, key) => ['https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, { model: m.id, max_tokens: max, messages: [{ role: 'user', content: prompt }], ...m.extra }],
    read: (j) => ({ text: j.content?.filter((c) => c.type === 'text').map((c) => c.text).join('') , tokens: [j.usage?.input_tokens, j.usage?.output_tokens], stop: j.stop_reason }),
  },
  gemini: {
    request: (m, prompt, max, key) => [`https://generativelanguage.googleapis.com/v1beta/models/${m.id}:generateContent`, { 'x-goog-api-key': key }, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: max }, ...m.extra }],
    read: (j) => ({ text: j.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join(''), tokens: [j.usageMetadata?.promptTokenCount, (j.usageMetadata?.candidatesTokenCount ?? 0) + (j.usageMetadata?.thoughtsTokenCount ?? 0)], stop: j.candidates?.[0]?.finishReason }),
  },
  cloudflare: {
    request: (m, prompt, max, key) => [`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${m.id}`, { authorization: `Bearer ${key}` }, { messages: [{ role: 'user', content: prompt }], max_tokens: max, ...m.extra }],
    read: (j) => { const r = j.result ?? {}, u = r.usage ?? {}; return { text: r.response ?? r.choices?.[0]?.message?.content ?? r.output?.flatMap((o) => o.content ?? []).map((c) => c.text ?? '').join(''), tokens: [u.prompt_tokens ?? u.input_tokens, u.completion_tokens ?? u.output_tokens], stop: r.choices?.[0]?.finish_reason }; },
  },
  openai: {
    request: (m, prompt, max, key) => [m.url, { authorization: `Bearer ${key}` }, { model: m.id, messages: [{ role: 'user', content: prompt }], max_tokens: max, ...m.extra }],
    read: (j) => ({ text: j.choices?.[0]?.message?.content, tokens: [j.usage?.prompt_tokens, j.usage?.completion_tokens], stop: j.choices?.[0]?.finish_reason }),
  },
};

export async function ask(model, prompt, max = 6000, fetcher = fetch) {
  const api = APIS[model.api], [url, headers, body] = api.request(model, prompt, max, process.env[model.key]);
  const res = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) });
  const raw = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${raw.slice(0, 300)}`), { status: res.status });
  const out = api.read(JSON.parse(raw));
  if (!out.text) throw Object.assign(new Error('empty answer, stopped by ' + out.stop), { status: 0 });
  return out;
}

export const dollars = (model, tokens) => ((tokens[0] ?? 0) * (model.in ?? 0) + (tokens[1] ?? 0) * (model.out ?? 0)) / 1e6;

async function main() {
  const arg = (name, other) => { const i = process.argv.indexOf('--' + name); return i < 0 ? other : process.argv[i + 1]; };
  const only = arg('only')?.split(','), tries = Number(arg('tries', 5)), limit = Number(arg('limit', 1));
  const tasks = JSON.parse(readFileSync(arg('tasks', join(dirname(fileURLToPath(import.meta.url)), 'mirror-tasks.json')), 'utf8')).filter((t) => !only || only.includes(t.id));
  const models = JSON.parse(readFileSync(arg('models'), 'utf8')), file = arg('out', 'answers.json');
  const answers = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const has = new Set(answers.map((a) => `${a.task}|${a.model}|${a.attempt}`));
  const spent = () => answers.reduce((s, a) => s + a.dollars, 0);

  await Promise.all(models.map(async (m) => {
    let failures = 0;
    // One attempt of every task before the next attempt: if a limit ends the run, all tasks have about equally many tries.
    const open = Array.from({ length: tries }, (_, i) => tasks.map((t) => ({ t, attempt: i + 1 }))).flat().filter(({ t, attempt }) => !has.has(`${t.id}|${m.id}|${attempt}`));
    await Promise.all(Array.from({ length: m.lanes ?? 1 }, async () => { while (open.length) {
      if (failures >= 10) return;
      if (spent() >= limit) return void (open.length = 0, console.log(`${m.name}: stopped, ${limit} dollars are reached`));
      const { t, attempt } = open.shift();
      try {
        const a = await ask(m, t.prompt, m.max);
        answers.push({ task: t.id, model: m.id, attempt, asked: new Date().toISOString(), answer: a.text, tokens: a.tokens, stop: a.stop, dollars: dollars(m, a.tokens) });
        failures = 0;
        writeFileSync(file, JSON.stringify(answers, null, 1));
      } catch (e) {
        failures++;
        console.log(`${m.name} ${t.id} #${attempt}: ${e.message.slice(0, 220)}`);
        await new Promise((r) => setTimeout(r, e.status === 429 ? 20_000 : 3_000));
      }
      if (m.pause) await new Promise((r) => setTimeout(r, m.pause));
    } }));
  }));
  for (const m of models) {
    const mine = answers.filter((a) => a.model === m.id);
    console.log(`${m.name}: ${mine.length}/${tasks.length * tries} answers, ${mine.reduce((s, a) => s + (a.tokens[1] ?? 0), 0)} tokens out, $${mine.reduce((s, a) => s + a.dollars, 0).toFixed(4)}`);
  }
  console.log(`together $${spent().toFixed(4)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
