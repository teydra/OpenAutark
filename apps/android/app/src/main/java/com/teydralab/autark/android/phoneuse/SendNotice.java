// Owns: which outbox entry may replace the bubble's status line. Two sends can say exactly the same thing.
// Main thread only, like TodoButton.say. Never: decides what goes out or when.
package com.teydralab.autark.android.phoneuse;

final class SendNotice {
    private long turn;
    private String owner;

    void changed(String id) { turn++; owner = id; }
    long turn() { return turn; }
    boolean current(long shown) { return turn == shown; }

    /** The worker has stored the Send. Its id belongs to the progress line only if that line is still there. */
    void stored(long shown, String id) { if (current(shown)) owner = id; }
    boolean owns(String id) { return id != null && id.equals(owner); }
}
