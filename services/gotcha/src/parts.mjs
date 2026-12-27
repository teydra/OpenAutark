// The parts beside the core, one import line each (see SEAMS.md). Private letters are not here: worker.mjs and api.mjs name them.
// acts.mjs reads this file and the parts read acts.mjs, so only functions stand here, never a value of a part. adverts.mjs may give one: it does not read acts.
import { kinds as adverts } from './adverts.mjs';
import { openCq } from './cq.mjs';
import { openMarket } from './market.mjs';
import { openMcp } from './mcp.mjs';
import { relayLines } from './steps.mjs';

/** Fields of the kinds "offer", "job" and "person": { offer: { check, lines, saved }, ... } */
export const kinds = { ...adverts };
/** Addresses of a part: { path: /^\/market(\/.*)?$/, open: async ({ request, env, ctx, url, who }) => Response } */
export const routes = [
  { path: /^\/market(\/.*)?$/, open: (x) => openMarket(x) },
  { path: /^\/mcp\/?$/, open: (x) => openMcp(x) },
  { path: /^\/cq\/v1(\/.*)?$/, open: (x) => openCq(x) },
];
/** More lines on the page of a text: async (env, text) => [lines] */
export const moreLines = async (env, t) => relayLines(t);
/** All of it. Whoever draws pages calls addLines(partLines) once: the worker and the jobs. */
export const partLines = async (env, t) => [...(kinds[t.kind]?.lines?.(t) ?? []), ...await moreLines(env, t)];
