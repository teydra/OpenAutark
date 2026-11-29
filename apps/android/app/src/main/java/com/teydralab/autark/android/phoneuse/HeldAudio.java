// Owns: dictated audio nobody could hear yet (Einfach-Runde 29.11.2026, owner: the bubble said "PC not connected" and the
// recording was gone – "zur Not die Tonspur direkt zum PC senden"): the voiced WAV pieces of the bubble's takes, oldest
// first. A piece goes to a hearer only when no piece before it waits, so the words always join in the order they were
// spoken; one that could not be heard stays, with every later one behind it, for the next try – the bubble tries again by
// itself, and a send carries what still waits as audio files the PC hears. Pure Java and thread-safe (a take's worker
// fills it, the bubble's worker hears it again); pinned by test/phoneuse/HeldAudioTest.java.
// Never: drops a piece that was not heard (only one that was heard, or that went out as audio), or hears two at once.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

final class HeldAudio {
    /** One piece's words ("" when it held none), or Unheard when nobody could hear it now. `before`: the words before it. */
    interface Hearer { String hear(byte[] wav, String before) throws Unheard, InterruptedException; }

    /** Nobody heard the piece now (no plan login, no PC): it waits. The message is a short reason for the log, never a value. */
    static final class Unheard extends Exception {
        private static final long serialVersionUID = 1L;
        Unheard(String why) { super(why); }
    }

    private final List<byte[]> pieces = new ArrayList<>();
    /** One hearing at a time (a retry and a take's worker never hear the same piece twice). */
    private final Object hearing = new Object();

    synchronized void add(byte[] wav) { if (wav != null && wav.length > 0) pieces.add(wav); }

    /** Another take's waiting pieces, after this one's (`other` keeps them too; the caller drops it). */
    void addAll(HeldAudio other) {
        if (other == null || other == this) return;
        for (byte[] wav : other.wavs()) add(wav);
    }

    synchronized boolean isEmpty() { return pieces.isEmpty(); }

    synchronized int size() { return pieces.size(); }

    /** The waiting pieces, oldest first (a copy of the list; the pieces themselves are the same objects). */
    synchronized List<byte[]> wavs() { return new ArrayList<>(pieces); }

    /** The pieces that went out as audio (by identity): they wait no more. */
    synchronized void drop(List<byte[]> sent) {
        for (byte[] wav : sent) {
            for (int i = 0; i < pieces.size(); i++) if (pieces.get(i) == wav) { pieces.remove(i); break; }
        }
    }

    /** Hears the waiting pieces in order until one is not heard; returns their words, joined after nothing ("" when none). */
    String hear(Hearer hearer, String before) throws InterruptedException {
        synchronized (hearing) {
            String heard = "";
            while (true) {
                byte[] next;
                synchronized (this) {
                    if (pieces.isEmpty()) return heard;
                    next = pieces.get(0);
                }
                String words;
                try { words = hearer.hear(next, SpokenAudio.join(before, heard)); }
                catch (Unheard unheard) { return heard; }
                synchronized (this) { if (!pieces.isEmpty() && pieces.get(0) == next) pieces.remove(0); }
                heard = SpokenAudio.join(heard, words);
            }
        }
    }
}
