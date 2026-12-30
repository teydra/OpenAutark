package com.autark.trial;

import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioRecordingConfiguration;
import android.media.MediaRecorder;

/** One recording that says whether Android hands it silence because another app has the microphone. */
final class Mike {
    private AudioRecord record;

    String start(int source) {
        stop();
        try {
            AudioRecord mine = new AudioRecord(source, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 32000);
            record = mine;
            mine.startRecording();
            new Thread(() -> { byte[] sound = new byte[3200]; while (mine.read(sound, 0, sound.length) > 0) { } }).start();
            return "started " + (source == MediaRecorder.AudioSource.VOICE_RECOGNITION ? "VOICE_RECOGNITION" : "MIC") + " state=" + mine.getRecordingState();
        } catch (RuntimeException error) { return "failed " + error; }
    }

    String silenced() {
        if (record == null) return "not recording";
        AudioRecordingConfiguration now = record.getActiveRecordingConfiguration();
        return now == null ? "no configuration" : "silenced=" + now.isClientSilenced();
    }

    void stop() { if (record != null) { record.stop(); record = null; } }
}
