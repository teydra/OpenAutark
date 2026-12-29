// Owns: whether My ID exists on this phone at all (24.12.2026), and what everything of it reads: the record with its key, the notes, and
// how often digits were wrong. ON is the desktop's MY_ID_ON (shared/model/my-id.ts), turned with it in the same release. Where it is
// false neither the folder nor the key store is asked for, so there is no key, no file and nothing to say about one.
// One of these for the process: two would be two that speak for one key.
// Never: a connection, who may press.
package com.teydralab.autark.android.person;

import java.util.function.LongSupplier;
import java.util.function.Supplier;

public final class Parts {
    public static final boolean ON = true;

    public final PersonStore store;
    public final Notes notes;
    final Tries tries;
    final LoadBook companies;
    /** The folder of the friends (FriendBook). */
    final Disk friends;

    private Parts(PersonStore store, Notes notes, Tries tries, LoadBook companies, Disk friends) { this.store = store; this.notes = notes; this.tries = tries; this.companies = companies; this.friends = friends; }

    /** Null while My ID is off. `on` is Parts.ON in the app; a test switches it on here. */
    public static Parts open(boolean on, Supplier<Disk> disk, Supplier<Seal> seal, LongSupplier clock, Chance chance) {
        if (!on) return null;
        Disk folder = disk.get();
        Seal key = seal.get();
        return new Parts(new PersonStore(folder, key, clock, chance), new Notes(folder), new Tries(folder, clock), new LoadBook(folder, key), folder.within("friends"));
    }
}
