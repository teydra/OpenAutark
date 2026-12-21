// Migration 151 (21.12.2026, 2.1.83): a PC's security on its row of the company's devices list (`devices.security`, JSON
// shared/model/security-settings.ts PcSecurity) – a member's PC follows what a CEO set there, and every device shows each
// PC's mode (runtime/security/pc-security.ts). Absent: not said yet (a PC before this version, a phone, a browser).
export const sql = /* sql */ `
ALTER TABLE devices ADD COLUMN security TEXT;
`;
