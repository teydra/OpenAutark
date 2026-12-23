// Owns: host checks of when Autark's page has the microphone (MicWatch), so "Hey Autark" gives way in time and comes back.
// Never: Android's list itself.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public final class MicWatchTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Set<Integer> of(Integer... sessions) { return new HashSet<>(Arrays.asList(sessions)); }

    public static void main(String[] args) {
        MicWatch page = new MicWatch();
        check(!page.page(0), "nobody was given it");
        page.given(1_000);
        check(page.page(1_000) && page.page(1_000 + MicWatch.GIVEN_MS - 1), "given: the listener is out of the way before the page records");
        check(!page.records(1_400, of(7)), "nothing ended");
        check(page.page(900_000), "as long as the page records, though it never said that its voice is live");
        check(!page.records(900_000, of(7, 9)) && page.records(900_500, of(9)), "its end is told");
        check(!page.page(900_500), "and the microphone is free, whatever another app records");

        MicWatch refused = new MicWatch();
        refused.given(0);
        check(!refused.page(MicWatch.GIVEN_MS), "given but never used: free after a moment");

        MicWatch other = new MicWatch();
        check(!other.others(), "nobody else records");
        check(!other.records(0, of(3)) && !other.page(0), "another app's recording is not the page's");
        check(other.others(), "but Android gives it the sound meanwhile");
        other.given(10);
        other.records(20, of(3, 4));
        other.records(30, of(3));
        check(!other.page(10 + MicWatch.GIVEN_MS), "nor is one that ran before");
        check(other.records(40, of()), "its end is told too: a microphone lost to it is tried at once");
        check(!other.others(), "and nobody has the sound any more");

        check(!other.call(false) && !other.call(true) && !other.call(true) && other.call(false) && !other.call(false), "the end of a phone call, once");
        System.out.println("MicWatchTest: " + assertions + " assertions passed");
    }
}
