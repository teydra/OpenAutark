// Owns: how often somebody may knock here before a word is read (24.12.2026): each address of the own network has its own account, all of
// them together have one more, and the meeting server has one for itself. An address that knocks without end takes nothing from the
// device beside it, and many addresses together never keep the phone busy.
// Never: who is let in (Links, the handshake), how many lines may stand open (LanNet).
package com.teydralab.autark.android.person;

import java.util.HashMap;
import java.util.Map;
import java.util.function.LongSupplier;

final class Knocks {
    /** What stands in place of an address for a line that came through the meeting server. */
    static final String MEETING = "";
    /** One address, and the meeting server: so often at once, and once more every EACH_MS. */
    static final int EACH = 20;
    static final int EACH_MS = 50;
    /** The whole own network. */
    static final int ALL = 100;
    static final int ALL_MS = 10;
    /** So many addresses are kept in mind. Usually far fewer are in use; the clock can move back. */
    static final int ADDRESSES = 256;

    private final LongSupplier clock;
    private final Patience.Account meeting;
    private final Patience.Account all;
    private final Map<String, Patience.Account> each = new HashMap<>();

    Knocks(LongSupplier clock) {
        this.clock = clock;
        meeting = new Patience.Account(clock, EACH, EACH_MS);
        all = new Patience.Account(clock, ALL, ALL_MS);
    }

    /** False: too often. Such a knock costs nothing, least of all the others. */
    boolean take(String from) {
        if (from.equals(MEETING)) return spends(meeting);
        if (all.isEmpty() || !spends(own(from))) return false;
        all.spend(1);
        return true;
    }

    private static boolean spends(Patience.Account account) {
        if (account == null) return true; // no room for a new address: only the account for all counts
        if (account.isEmpty()) return false;
        account.spend(1);
        return true;
    }

    /** An address whose account is whole again is forgotten when the place is needed. */
    private Patience.Account own(String address) {
        if (each.size() >= ADDRESSES && !each.containsKey(address)) each.values().removeIf(account -> account.left(EACH) == 0);
        if (each.size() >= ADDRESSES && !each.containsKey(address)) return null;
        return each.computeIfAbsent(address, first -> new Patience.Account(clock, EACH, EACH_MS));
    }

    int kept() { return each.size(); }
}
