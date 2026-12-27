package com.teydralab.autark.android.shell;

/** The page "Full access" says only what is true at that moment, and what to do next (3.1.62). */
public final class ShellWordsTest {
    private static int checks;

    public static void main(String[] args) {
        // Switched off, and the app still owes its right to settings: days later wireless debugging went on for seconds without a word
        String owed = ShellWords.off(null, null, ShellGiveBack.WAIT);
        has(owed, "gives it back by itself", "owed, away from a known Wi-Fi");
        has(owed, "Wireless debugging may go on", "the person hears beforehand what they will see");
        equal(owed, ShellWords.off(null, null, ShellGiveBack.TRY), "on that Wi-Fi it is the same sentence until it is done");
        has(ShellWords.off(null, null, ShellGiveBack.LATE), "few minutes", "a helper may still come");
        hasNot(ShellWords.off(null, null, ShellGiveBack.LATE), "Wireless debugging", "nothing is switched on while it is waited for");
        has(ShellWords.off(null, null, ShellGiveBack.DONE), "cannot give it back by itself", "no way is left without the person");
        equal("", ShellWords.off(null, null, null), "nothing held, nothing said");
        // Off and no link: the page closed without a word
        equal(ShellWords.AWAY, ShellWords.off(null, ShellWords.AWAY, null), "no link: what to do stands there from the first second");
        equal(ShellWords.AWAY, ShellWords.off("Too many attempts.", ShellWords.AWAY, null), "no link comes before what a finger ended with");
        equal(ShellWords.AWAY + "\n\n" + owed, ShellWords.off(null, ShellWords.AWAY, ShellGiveBack.WAIT), "both are true");
        equal("Too many attempts.\n\n" + owed, ShellWords.off("Too many attempts.", null, ShellGiveBack.WAIT), "why the tap did not go through comes first");

        // Linked with another company, waiting for the link does not help: the person opens this company
        equal(ShellWords.OTHER, ShellWords.off("Too many attempts.", ShellWords.OTHER, null), "another company is open");
        hasNot(ShellWords.OTHER, "wait", "nothing to wait for");
        has(ShellWords.OTHER, "Open this one there", "and what to do instead");

        // Without a fingerprint: what to do, how long, and the way that works with a screen reader
        has(ShellWords.SECOND, "three seconds, or hold down a volume key", "both ways are named from the start");
        has(ShellWords.NO_HAND, "volume keys for three seconds", "a touch that does not count gets the way that does");
        has(ShellWords.READER, "Turn it off for a moment, hold down one volume key for three seconds", "a screen reader keeps finger and keys from the page");
        has(ShellWords.AGENT, "nothing was turned on", "an agent on the phone ends it, and the person knows how it stands");
        equal("Keep holding… 2", ShellWords.holding(2), "the button counts");
        equal(ShellWords.EARLY + "\n\n" + owed, ShellWords.off(ShellWords.EARLY, null, ShellGiveBack.WAIT), "why a hold ended stands under the button like every other line");

        // "Android lets only you" is a sentence about the version, not about a phone that has no right yet
        has(ShellWords.hand(true), "Android lets only you", "this version refuses every app");
        hasNot(ShellWords.hand(false), "Android lets only you", "a phone whose app just holds no right");
        for (boolean by : new boolean[] { true, false }) {
            has(ShellWords.hand(by), "open it and switch it on. Autark connects", "the switch is all the person does (14.1.6)");
            has(ShellWords.hand(by), "switches it off again", "and wireless debugging does not stay on");
            has(ShellWords.hand(by), "come back here and tap Connect", "and there is a way on when Autark missed it");
        }
        String refused = ShellWords.failed(new AdbFailure(AdbFailure.Kind.NOT_THERE, "refused", new SecurityException()));
        hasNot(refused, "still off", "the search may only have missed it");
        has(refused, "switched on", "and it names what to look at");

        // No sentence knows why the helper ended
        for (int sdk : new int[] { 31, 32, 33, 34, 36, 37, 38 }) for (ShellWhy why : ShellWhy.values()) hasNot(ShellWords.idle(sdk, why), "ended with the restart", sdk + " " + why);
        for (ShellWhy why : ShellWhy.values()) {
            has(ShellWords.idle(32, why), "If Android asks, tap Allow", "Android 12 " + why);
            hasNot(ShellWords.idle(32, why), "by itself", "Android 12 never comes back alone " + why);
        }
        has(ShellWords.idle(33, ShellWhy.WIFI), "comes back by itself", "Android 13 does");
        has(ShellWords.idle(33, ShellWhy.ELSEWHERE), "not allowed on this Wi-Fi yet. Tap Connect", "on a new Wi-Fi it is one tap");
        has(ShellWords.idle(37, ShellWhy.ELSEWHERE), "From then on it comes back by itself here too", "and only once");
        // While it runs, the page says what a restart will ask of the person, and that wireless debugging goes on for seconds only
        for (int sdk : new int[] { 33, 36, 37 }) {
            has(ShellWords.on(sdk, false), "comes back by itself", "after a restart, Android " + sdk);
            has(ShellWords.on(sdk, false), "for a few seconds then, and off again", "what they may see then");
        }
        for (int sdk : new int[] { 31, 32 }) hasNot(ShellWords.on(sdk, false), "by itself", "Android 12 asks after each restart");
        has(ShellWords.on(37, true), "this version of Android needs you once", "nothing promises a return by itself there");
        hasNot(ShellWords.on(37, true), "comes back by itself", "only the person can switch it on there");
        has(ShellWords.idle(37, ShellWhy.SETUP), "Debugging is off", "known to be off");
        hasNot(ShellWords.idle(37, ShellWhy.SILENT), "is off", "Android 17: no answer is not \"off\"");
        has(ShellWords.idle(37, ShellWhy.SILENT), "tap Connect", "and the way on is named");
        hasNot(ShellWords.failed(new AdbFailure(AdbFailure.Kind.SILENT, "test")), "did not come on", "the person's own Connect on Android 17");
        // On Android 17 the switch may just as well be off: the app cannot read it, so the person looks
        has(ShellWords.failed(new AdbFailure(AdbFailure.Kind.SILENT, "test")), "Check that Wireless debugging is switched on", "after their own Connect");
        has(ShellWords.idle(37, ShellWhy.SILENT), "check that Wireless debugging is switched on", "and before it");
        for (AdbFailure.Kind kind : AdbFailure.Kind.values()) has(ShellWords.failed(new AdbFailure(kind, "test")), ".", kind + " has a sentence");
        // The review of 24.12.2026: a helper that Android starts and that never comes was told as debugging that does not answer
        has(ShellWords.idle(34, ShellWhy.LOST), "Android starts it", "debugging did answer there");
        has(ShellWords.idle(34, ShellWhy.LOST), "tap Connect", "and what to do");
        hasNot(ShellWords.idle(31, ShellWhy.LOST), "does not come up", "Android 12 keeps its own way");
        // Where only the person can switch wireless debugging, they switched it on for this: after a failure it is still on
        for (AdbFailure.Kind kind : AdbFailure.Kind.values()) {
            AdbFailure broken = new AdbFailure(kind, "test");
            equal(ShellWords.failed(broken), ShellWords.failed(broken, false), kind + ": off again, nothing more to say");
            has(ShellWords.failed(broken, true), "Wireless debugging is still on", kind + ": the person hears it");
            has(ShellWords.failed(broken, true), "switch it off in Android's settings", kind + ": and how it goes off");
        }
        has(ShellWords.failed(new AdbFailure(AdbFailure.Kind.NOT_PAIRED, "test"), true), ShellWords.failed(new AdbFailure(AdbFailure.Kind.NOT_PAIRED, "test")), "a forgotten key is still named");
        System.out.println("ShellWordsTest: " + checks + " checks passed");
    }

    private static void has(String all, String part, String what) {
        if (!all.contains(part)) throw new AssertionError(what + ": \"" + part + "\" is missing in: " + all);
        checks += 1;
    }

    private static void hasNot(String all, String part, String what) {
        if (all.contains(part)) throw new AssertionError(what + ": \"" + part + "\" stands in: " + all);
        checks += 1;
    }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
