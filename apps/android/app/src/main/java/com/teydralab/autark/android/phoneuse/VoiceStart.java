// Owns: the start of a take without "Hey Autark" (gap b1 G2, Hotword's "Without the words"): WakeEar's Spotter that says
// "now" once a voice begins on the open microphone – SpokenAudio.Turns, the level rule the bubble's takes already end by, on
// the phone itself. WakeEar keeps the moment before (Hotword.BACK_MS), so the take holds the line from its first word; whether
// it was meant for me the take's first seconds decide (WakeCheck with Addressed). After a START the next one waits for the
// END of that line: one voice opens one take.
// Never: keeps sound, touches Android, or is used by two threads at once.
package com.teydralab.autark.android.phoneuse;

final class VoiceStart implements WakeEar.Spotter {
    private final SpokenAudio.Turns turns = new SpokenAudio.Turns();

    @Override public boolean heard(short[] block, int count) {
        return turns.feed(block, count) == SpokenAudio.Turns.Edge.START;
    }
}
