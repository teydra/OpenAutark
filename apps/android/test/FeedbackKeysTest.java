// Owns: where volume up + down together lead on each screen (FeedbackKeys). Never: the keys' timing (VolumePairTest).
package com.teydralab.autark.android;

public final class FeedbackKeysTest {
    public static void main(String[] args) {
        is(FeedbackKeys.to(false, false, true, true), FeedbackKeys.To.PAGE, "the loaded page hears the press");
        is(FeedbackKeys.to(false, false, false, true), FeedbackKeys.To.WHEN_LOADED, "a loading page opens feedback once it is up");
        is(FeedbackKeys.to(true, true, false, true), FeedbackKeys.To.BEHIND_PAIRING, "adding a company: the current one takes it");
        is(FeedbackKeys.to(true, true, false, false), FeedbackKeys.To.NO_COMPANY, "the first pairing: said, not silent");
        is(FeedbackKeys.to(true, false, false, true), FeedbackKeys.To.ANDROID, "other native screens leave the keys to Android");
        System.out.println("5 feedback keys assertions passed.");
    }

    private static void is(FeedbackKeys.To got, FeedbackKeys.To want, String what) {
        if (got != want) throw new AssertionError(what + ": " + got);
    }
}
