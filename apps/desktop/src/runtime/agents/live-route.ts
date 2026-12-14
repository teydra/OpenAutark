// Owns: the temperature and route fields reported by a running turn.

import type { RoutedTurn, TurnPlan, TurnRoute } from './turn-types.ts';
import { localRuntime } from '../engines/provider-outage.ts';
import { takesTemperature } from '../engines/http/temperature.ts'; // B-083

/** B-083: the route fields a turn reports (TurnRoute), with its temperature and whether its engine sends it. */
export type LiveRoute = TurnRoute;

/** B-083: the temperature a turn runs with – the agent's own request (model.set, its subconscious), else the person's suggestion. */
export function turnTemperature(plan: Pick<TurnPlan, 'temperature'>, turn: Pick<RoutedTurn, 'route'>): number | undefined {
  return plan.temperature ?? turn.route.temperature;
}

/** B-083: the turn's engine puts a temperature on the wire for its model at its effort (else the model samples at its own setting). */
export function sendsTemperature(turn: Pick<RoutedTurn, 'engine' | 'model' | 'route'>): boolean {
  return takesTemperature(turn.engine.id, turn.model, turn.route.effort);
}

/** B-048 E4.5: what the turn runs on, as its activity row reports it (B-080: with its account; B-083: with its temperature). */
export function liveRoute(turn: RoutedTurn, temperature: number | undefined): LiveRoute {
  return {
    model: turn.route.modelId, modelName: turn.modelName, effort: turn.route.effort, engine: turn.engine.id, accountId: turn.account.id, ...(localRuntime(turn.account) ? { local: true as const } : {}), // 3.4.77a: lean (context/lean.ts)
    ...(temperature !== undefined ? { temperature, temperatureSent: sendsTemperature(turn) } : {}),
  };
}
