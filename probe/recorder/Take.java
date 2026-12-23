// THROWAWAY: records from the broadcast rig.recorder.ON until rig.recorder.OFF, and throws the sound away.
package rig.recorder;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.IBinder;
import android.util.Log;

public final class Take extends Service {
    private volatile boolean on;
    private Thread taking;

    private final BroadcastReceiver told = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if ("rig.recorder.ON".equals(intent.getAction())) begin(); else on = false;
        }
    };

    @Override public void onCreate() {
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("rig", "Rig", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, "rig").setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentTitle("Rig recorder").build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        IntentFilter words = new IntentFilter("rig.recorder.ON");
        words.addAction("rig.recorder.OFF");
        registerReceiver(told, words, Context.RECEIVER_EXPORTED);
    }

    private synchronized void begin() {
        if (on) return;
        on = true;
        taking = new Thread(() -> {
            AudioRecord mic = new AudioRecord(MediaRecorder.AudioSource.MIC, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 32000);
            try {
                mic.startRecording();
                Log.i("rig.recorder", "records: " + (mic.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING));
                short[] some = new short[1600];
                while (on && mic.read(some, 0, some.length) >= 0) { /* thrown away */ }
            } catch (RuntimeException wrong) {
                Log.w("rig.recorder", "does not record", wrong);
            } finally {
                on = false;
                mic.release();
                Log.i("rig.recorder", "over");
            }
        }, "rig-take");
        taking.start();
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) { return START_NOT_STICKY; }
    @Override public void onDestroy() { on = false; unregisterReceiver(told); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
