// Owns: why a new device's request ended without joining (My ID, joining), in the words the page knows (the desktop's
// shared/model/my-id.ts JoinStop). Never: a sentence for the person; the page has those.
package com.teydralab.autark.android.person;

final class JoinStop {
    enum Why {
        FULL("full"), BUSY("busy"), SCAN("scan"), TWO_IDS("two-ids"), OFFLINE("offline"), NOBODY("nobody"), NO_MATCH("no-match"),
        DECLINED("declined"), REMOVED("removed"), LATE("late"), FINISHED("finished"), REST("rest"), OLD_APP("old-app");

        final String word;
        Why(String word) { this.word = word; }

        /** Null: a word this app does not know. */
        static Why of(Object word) {
            for (Why one : values()) if (one.word.equals(word)) return one;
            return null;
        }
    }

    final Why why;
    /** The digits were wrong sooner than anybody types two of them. */
    final boolean soon;
    /** From when on it can be tried again; 0: nobody said. */
    final long again;

    private JoinStop(Why why, boolean soon, long again) { this.why = why; this.soon = soon; this.again = again; }

    static JoinStop of(Why why) { return new JoinStop(why, false, 0); }
    static JoinStop noMatch(boolean soon) { return new JoinStop(Why.NO_MATCH, soon, 0); }
    static JoinStop until(Why why, long again) { return new JoinStop(why, false, again); }
}
