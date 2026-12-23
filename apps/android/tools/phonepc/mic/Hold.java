package com.autark.probe.mic;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioRecordingConfiguration;
import android.media.MediaRecorder;
import android.os.IBinder;
import android.util.Log;

/**
 * Keeps the emulator's sound card in a state in which it hears. Opened anew, the card gives nothing but exact zeros most of the time (Android's
 * driver then says "pcm_readi was late delivering frames"), and it stays so until it is closed. This opens it until it lives, and holds it:
 * whoever records after that joins the same open card. It keeps nothing of what it hears.
 */
public final class Hold extends Service implements Runnable {
    private static final int RATE = 48000;
    private boolean runs;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("hold", "Hold", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, "hold").setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentTitle("Holds the microphone").build(),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        if (!runs) { runs = true; new Thread(this).start(); }
        return START_NOT_STICKY;
    }

    @Override public void run() {
        for (int tries = 1; ; tries++) {
            AudioRecord record = null;
            try {
                record = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, RATE);
                record.startRecording();
                zeros(record, 3); // its first moments say nothing
                double first = zeros(record, 15);
                Log.i("MICPROBE", String.format("opening %d: %.0f%% zeros", tries, 100 * first));
                if (first < 0.5) {
                    Log.i("MICPROBE", "HOLDS after " + tries + " openings");
                    tries = 0;
                    for (int dead = 0; dead < 3; ) { // silenced for another app it reads zeros too: that is no fault
                        double now = zeros(record, 20);
                        AudioRecordingConfiguration mine = record.getActiveRecordingConfiguration();
                        dead = now > 0.9 && (mine == null || !mine.isClientSilenced()) ? dead + 1 : 0;
                    }
                    Log.i("MICPROBE", "LOST the card, opens it anew");
                }
            } catch (RuntimeException error) { Log.i("MICPROBE", "hold: " + error); }
            if (record != null) record.release();
            try { Thread.sleep(400); } catch (InterruptedException stop) { return; }
        }
    }

    /** The share of exact zeros in the next tenths of a second. */
    private static double zeros(AudioRecord record, int tenths) {
        short[] block = new short[RATE / 10];
        long zero = 0, all = 0;
        for (int i = 0; i < tenths; i++) {
            int got = record.read(block, 0, block.length);
            if (got <= 0) throw new IllegalStateException("read gave " + got);
            for (int k = 0; k < got; k++) if (block[k] == 0) zero++;
            all += got;
        }
        return (double) zero / all;
    }
}
