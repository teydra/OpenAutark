// 09.12.2026 (task 3.4.24, faces & voices): agents.look – the agent's own one-line description of how it looks (its portrait's
// look line). The team's look lines are what the next agent's mix-up check reads. NULL for every agent that exists.
export const sql = `
ALTER TABLE agents ADD COLUMN look TEXT;
`;
