// Migration 152 (22.12.2026, 3.1.25 follow-up): when a CEO set the security on a member's PC's row of the devices list
// (`devices.security_at`, ms) – between two CEO's PCs the one set last stays (devices/sync/kinds/numbers.ts). Kept on a
// CEO's PCs only. Absent: that PC's own first word, or set before this version.
export const sql = /* sql */ `
ALTER TABLE devices ADD COLUMN security_at INTEGER;
`;
