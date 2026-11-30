// Migration 122 (identity-sync P6a, 30.11.2026): the version-vector sync's two tables (runtime/devices/sync).
// sync_units – one row per synced unit (kind, key): the stamp `u.d.c` of its newest change (`v`, with its source `u.d` in
// `src` and counter in `c` for the vector queries), its time (`at`), whether it is a removal (`gone`, a tombstone) and the
// hash of its state as last stamped here (`h`: an event that changes nothing that travels stamps nothing). The state
// itself stays in its own table (one source); this is only the index of the newest change per unit.
// sync_seen – the version vectors this device knows: per device number (this one's own too) and source `u.d` the highest
// counter that device holds ("from user u on device d I have everything up to c"). Merged by max, never stamped.
// Owns: the two tables. Never: data conversions (the first stamping of existing rows happens at the sync's start).
export const sql = `
CREATE TABLE sync_units (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  v TEXT NOT NULL,
  src TEXT NOT NULL,
  c INTEGER NOT NULL,
  at INTEGER NOT NULL,
  gone INTEGER NOT NULL DEFAULT 0,
  h TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (kind, key)
);
CREATE INDEX sync_units_src ON sync_units(src, c);
CREATE INDEX sync_units_gone ON sync_units(gone) WHERE gone = 1;
CREATE TABLE sync_seen (
  device INTEGER NOT NULL,
  src TEXT NOT NULL,
  c INTEGER NOT NULL,
  PRIMARY KEY (device, src)
);
`;
