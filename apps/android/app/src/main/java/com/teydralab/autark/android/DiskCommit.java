// Owns: that a Forget's commit puts the whole state its prefs hold in memory on the disk – also when an earlier commit of the
// same removal failed (N5, 4.12.2026). SharedPreferences.commit() changes the in-memory map first and writes it after; a write
// that fails (false) leaves the removal in memory only. A retry in the same process then finds nothing left to change, and a
// commit without a change is not promised to write anything – so the removal would count as done while the disk still has the
// old state, and a process end brings it back with the Forget's journal already closed. Each Forget commit therefore carries
// one real change of its own: the key KEY toggles (absent → "1" → absent …), which makes the platform write the full map.
// Never: depends on Android, holds a value anyone reads, or is used for anything but forcing that write.
package com.teydralab.autark.android;

final class DiskCommit {
    private DiskCommit() {}

    /** The toggled key, in each prefs file a Forget commits ("companies", "todo_button"); matches no other key there. */
    static final String KEY = "commit.sync";

    /** KEY's next value for its `current` one: "1" when absent, null (remove) when present – always a change. */
    static String next(String current) {
        return current == null ? "1" : null;
    }
}
