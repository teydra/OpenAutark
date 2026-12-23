package com.teydralab.autark.android.phonepc;

/**
 * May the phone's PC start without anybody opening the app: after a restart of the phone, an update of the app, or when Android ended
 * the app's process (PhonePc.back, PhonePcService). Opening the app is the person's own word and asks none of this (PhonePc.opened).
 * Owns: that decision, and the end of a loop: a start that takes the app down each time is tried a few times, then only by the person.
 * Never: turns on what the person turned off, or knows Android; the host tests run it.
 */
final class BackRule {
    /** So many starts by itself within this time, then it stays off until the person opens the app or an hour has passed at a later restart. */
    static final int MOST = 4;
    static final long WITHIN = 60 * 60_000L;

    private BackRule() {}

    /**
     * `on`: its switch, which the Stop in the notice turns off too. `removing`: it is on its way off this phone.
     * An own company (`own`): `entered`, somebody was in it once – else its set-up was cut off and the start screen offers it –, and `listed`,
     * the app shows it. A PC of another company: `joined`, else its one-time code went with the app, and `allowed`, "Agents may work on this phone".
     */
    static boolean may(boolean on, boolean removing, boolean own, boolean entered, boolean listed, boolean joined, boolean allowed) {
        return on && !removing && listed && (own ? entered : joined && allowed);
    }

    /** The starts by itself so far (`before`, null: none) with this one at `now`, to be kept before it begins; null: too many, it stays off. */
    static String counted(String before, long now) {
        StringBuilder kept = new StringBuilder();
        int count = 0;
        for (String one : before == null || before.isEmpty() ? new String[0] : before.split(",")) {
            long at;
            try { at = Long.parseLong(one); } catch (NumberFormatException broken) { continue; }
            if (at > now || now - at >= WITHIN) continue; // ahead: the phone's clock was set back since
            kept.append(at).append(',');
            count++;
        }
        return count >= MOST ? null : kept.append(now).toString();
    }
}
