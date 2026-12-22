// Throwaway: another app that uses the phone's sound the way a messenger does. Extras: act (note | ear | record | call |
// keep | let | normal | none), sec. Its own tone is 1500 Hz.
package rig.rival;

import android.app.Activity;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.util.Log;

public class Rival extends Activity {
    private AudioFocusRequest focus;
    private AudioTrack track;
    private AudioRecord record;
    private volatile boolean on;

    @Override protected void onCreate(Bundle state) { super.onCreate(state); setContentView(new android.widget.TextView(this)); go(getIntent()); }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); go(intent); }

    private void go(Intent intent) {
        String act = intent.getStringExtra("act");
        int sec = intent.getIntExtra("sec", 6);
        if (act != null) new Thread(() -> { try { run(act, sec); } catch (Exception error) { Log.w("rival", act + " failed", error); } }).start();
    }

    private void run(String act, int sec) throws Exception {
        AudioManager audio = getSystemService(AudioManager.class);
        Log.i("rival", act + " begins, mode " + audio.getMode());
        switch (act) {
            case "note":
                hold(audio, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT, AudioAttributes.USAGE_MEDIA);
                play(AudioAttributes.USAGE_MEDIA);
                Thread.sleep(sec * 1000L);
                let(audio, false);
                break;
            case "ear": call(audio, false); Thread.sleep(sec * 1000L); let(audio, true); break;
            case "record":
                hold(audio, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE, AudioAttributes.USAGE_MEDIA);
                listen(MediaRecorder.AudioSource.MIC);
                Thread.sleep(sec * 1000L);
                let(audio, false);
                break;
            case "call": call(audio, true); Thread.sleep(sec * 1000L); let(audio, true); break;
            case "keep": call(audio, true); break;
            case "let": let(audio, true); break;
            case "normal": audio.setMode(AudioManager.MODE_NORMAL); audio.setSpeakerphoneOn(false); break;
            default: break;
        }
        Log.i("rival", act + " over, mode " + audio.getMode());
    }

    private void call(AudioManager audio, boolean ears) {
        hold(audio, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT, AudioAttributes.USAGE_VOICE_COMMUNICATION);
        audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
        for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices())
            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) Log.i("rival", "earpiece " + audio.setCommunicationDevice(device));
        if (ears) listen(MediaRecorder.AudioSource.VOICE_COMMUNICATION);
        play(AudioAttributes.USAGE_VOICE_COMMUNICATION);
    }

    private void hold(AudioManager audio, int gain, int usage) {
        focus = new AudioFocusRequest.Builder(gain)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setOnAudioFocusChangeListener(change -> Log.i("rival", "focus " + change)).build();
        Log.i("rival", "focus asked " + audio.requestAudioFocus(focus));
    }

    private void play(int usage) {
        int rate = 48000;
        on = true;
        track = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(rate / 2).build();
        track.play();
        AudioTrack mine = track;
        new Thread(() -> {
            short[] some = new short[960];
            long at = 0;
            while (on) {
                for (int i = 0; i < some.length; i++, at++) some[i] = (short) (8000 * Math.sin(2 * Math.PI * 1500 * at / rate));
                if (mine.write(some, 0, some.length) < 0) break;
            }
        }).start();
    }

    @SuppressWarnings("MissingPermission")
    private void listen(int source) {
        record = new AudioRecord(source, 48000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 48000);
        record.startRecording();
        Log.i("rival", "records " + record.getRecordingState());
    }

    private void let(AudioManager audio, boolean mode) throws Exception {
        on = false;
        Thread.sleep(60);
        if (track != null) { track.release(); track = null; }
        if (record != null) { record.release(); record = null; }
        if (mode) { audio.clearCommunicationDevice(); audio.setMode(AudioManager.MODE_NORMAL); }
        if (focus != null) { audio.abandonAudioFocusRequest(focus); focus = null; }
    }
}
