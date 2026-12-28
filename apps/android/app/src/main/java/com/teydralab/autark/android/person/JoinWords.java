// The words between a new device and one that is already in (My ID, joining, 25.12.2026), as the desktop's runtime/person/join/words.ts,
// where each of them is described. All are JSON inside a sealed talk (SealedTalk).
//   new -> old  first    { v: 1, kind, ask }  or  { v: 1, kind, again: { key, sig } }
//   old -> new  here     { t: "here" }                     after a scan alone: this device holds the request
//   old -> new  answer   { t: "answer", answer }           two digits were typed there
//   old -> new  declined { t: "declined" }
//   new -> old  end      { t: "end", end }                 they were right; from here on both use the keys of the proof
//   new -> old  gone     { t: "gone", key }                to every other device that answered: was this one removed?
//   old -> new  gone     { t: "gone", list }
//   new -> old  join     { t: "join", sig, card }
//   old -> new  list     { t: "list", list, card }         it is in; after `again` also { t: "notice", notice } or { t: "unknown" }
//   new -> old  way      { t: "way", way }                 after `unknown`: the steps down to its own key
// Owns: the names, times and end codes both sides share, and how long a word may be. Never: a decision.
package com.teydralab.autark.android.person;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

final class JoinWords {
    static final int VERSION = 1;
    /** What this app says it is. */
    static final String KIND = "phone";

    /** How long a request stands, on both sides. */
    static final long OPEN_MS = 5 * 60_000;
    /** How long a scanned device has to say that it holds the request. Until then no digits show. */
    static final long HERE_MS = 30_000;
    /** How long either side waits for all the others it asked, before it goes on without them. */
    static final long OTHERS_MS = 5_000;
    /** How old the last whole search of a new device may be while its digits stand, and how long an older device waits with digits after it
     *  came to the server. One number for both: whoever may enter digits was there for a whole search. */
    static final long FRESH_MS = 15_000;
    /** From a right proof to the new key's word, and from there to the list. */
    static final long JOIN_MS = 30_000;

    /** What fits one frame of the server once it is sealed; a word that nobody waits for specially has to be no longer. In characters. */
    static final int PART = 7_000;
    /** The longest list there can be. */
    static final int LIST = 420_000;
    /** The longest answer about a removal. */
    static final int TOLD = 60_000;
    /** The longest way there can be: 32 steps. */
    static final int WAY = 20_000;

    // why one side ended it; what they mean for the person says JoinRequest. A code is a hint and never a proof
    /** This device has the same request by the other way. */
    static final String TAKEN = "taken";
    /** No place is free. */
    static final String FULL = "full";
    /** The server's three: the asked device hears nothing of such a request. */
    static final String SAME_ADDRESS = "same_address";
    static final String BLOCKED = "blocked";
    static final String RATE_LIMITED = "rate_limited";
    /** Only the sealed word `declined` says that the person said no; this code by itself counts like `unavailable`. */
    static final String DECLINED = "declined";
    /** Wrong digits, or too late with an answer. */
    static final String NO_MATCH = "no_match";
    /** It is over because it worked. */
    static final String DONE = "done";
    /** The new device ended it. */
    static final String CANCELLED = "cancelled";
    /** The first word says a version this app does not know. */
    static final String UPDATE_REQUIRED = "update_required";
    static final String OLD_APP = "old_app";
    /** The My ID takes no more devices. */
    static final String FINISHED = "finished";
    static final String TIMEOUT = "timeout";
    static final String UNAVAILABLE = "unavailable";
    /** What came did not open, or was too long. */
    static final String UNREADABLE = "unreadable";
    /** More words than anybody waits for. */
    static final String LIMIT = "limit";

    /** The server refused the request while the device it was for goes on taking digits for others. */
    static final Set<String> UNHEARD = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(SAME_ADDRESS, BLOCKED, RATE_LIMITED, UPDATE_REQUIRED)));

    private JoinWords() {}

    /** What the new key signs to get the list once more: `e` is new for every talk, so the text counts for one of them. */
    static String againText(String root, String to, String key, String e) { return "wf-my-id-list-v1|" + root + "|" + to + "|" + key + "|" + e; }
}
