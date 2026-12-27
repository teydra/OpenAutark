// What a turn runs on: its temperature and the route its activity row reports (model, effort, engine, account).
// Used by the attempt itself (turn-attempt.ts), before it (turn.ts) and for the finished turn's record (turn-finish.ts).
// Owns: that reading of a routed turn. Never: picks the route (turn-prepare.ts).

import { takesTemperature } from '../engines/http/temperature.ts';
import { localRuntime } from '../engines/provider-outage.ts';
import type { RoutedTurn, TurnPlan, TurnRoute } from './turn-types.ts';

/** B-083: the temperature a turn runs with – the agent's own request (model.set), else the person's suggestion. */
export function turnTemperature(plan: Pick<TurnPlan, 'temperature'>, turn: Pick<RoutedTurn, 'route'>): number | undefined {
  return plan.temperature ?? turn.route.temperature;
}

/** B-083: the turn's engine puts a temperature on the wire for its model at its effort (else the model samples at its own setting). */
export function sendsTemperature(turn: Pick<RoutedTurn, 'engine' | 'model' | 'route'>): boolean {
  return takesTemperature(turn.engine.id, turn.model, turn.route.effort);
}

/** B-048 E4.5: what the turn runs on, as its activity row reports it (B-080: with its account; B-083: with its temperature). */
export function liveRoute(turn: RoutedTurn, temperature: number | undefined): TurnRoute {
  return {
    model: turn.route.modelId, modelName: turn.modelName, effort: turn.route.effort, engine: turn.engine.id, accountId: turn.account.id, ...(localRuntime(turn.account) ? { local: true as const } : {}), // 3.4.77a: lean (context/prompt-stable.ts)
    ...(temperature !== undefined ? { temperature, temperatureSent: sendsTemperature(turn) } : {}),
  };
}
