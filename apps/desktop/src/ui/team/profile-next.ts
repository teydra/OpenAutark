// Only C's watcher will know the next wake across tasks and schedules. Don't recreate that join here.
// Owns: the one adapter to nextWake(agent). Never: reads schedules or tasks itself.
export function nextProfileWake(_agentId: string): number | undefined {
  return undefined;
}
