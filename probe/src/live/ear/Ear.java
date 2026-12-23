// Owns: the throwaway probe of Android's on-device recognizer: what it can (support), fetching a language (download), and a sound file
// fed through a pipe at the pace of a microphone, with every answer written down with its time (run). Orders come by broadcast from adb.
package live.ear;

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
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.media.AudioRecordingConfiguration;
import android.os.Bundle;
import android.os.IBinder;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.SystemClock;
import android.speech.ModelDownloadListener;
import android.speech.RecognitionListener;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileWriter;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class Ear extends Service {
    private final Map<String, SpeechRecognizer> ears = new HashMap<>();
    private volatile String now = "-";

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onCreate() {
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("ear", "ear", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, "ear").setSmallIcon(android.R.drawable.ic_btn_speak_now).build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ear:probe").acquire();
        AudioManager audio = getSystemService(AudioManager.class);
        audio.registerAudioPlaybackCallback(new AudioManager.AudioPlaybackCallback() {
            @Override public void onPlaybackConfigChanged(List<AudioPlaybackConfiguration> all) { say("PLAYING " + now + " " + all.size()); }
        }, null);
        audio.registerAudioRecordingCallback(new AudioManager.AudioRecordingCallback() {
            @Override public void onRecordingConfigChanged(List<AudioRecordingConfiguration> all) { say("MIC " + now + " " + all.size()); }
        }, null);
        registerReceiver(new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent order) {
                try { obey(order); } catch (Throwable wrong) { say("FAILED " + order.getStringExtra("op") + " " + wrong); done(order.getStringExtra("id")); }
            }
        }, new IntentFilter("liveear.DO"), Context.RECEIVER_EXPORTED);
        say("UP available=" + SpeechRecognizer.isRecognitionAvailable(this) + " onDevice=" + SpeechRecognizer.isOnDeviceRecognitionAvailable(this));
    }

    private static void say(String line) { Log.i("liveear", line); }
    private static void done(String id) { say("DONE " + id); }

    private SpeechRecognizer ear(String name) {
        return ears.computeIfAbsent(name == null ? "one" : name, key -> SpeechRecognizer.createOnDeviceSpeechRecognizer(this));
    }

    private static Intent ask(String lang) {
        return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
    }

    private void obey(Intent order) throws Exception {
        String op = order.getStringExtra("op"), id = order.getStringExtra("id"), lang = order.getStringExtra("lang");
        SpeechRecognizer ear = ear(order.getStringExtra("ear"));
        if ("support".equals(op)) {
            ear.checkRecognitionSupport(ask(lang), getMainExecutor(), new RecognitionSupportCallback() {
                @Override public void onSupportResult(RecognitionSupport can) {
                    say("SUPPORT installed=" + can.getInstalledOnDeviceLanguages() + " pending=" + can.getPendingOnDeviceLanguages());
                    say("SUPPORT supported=" + can.getSupportedOnDeviceLanguages());
                    say("SUPPORT online=" + can.getOnlineLanguages());
                    done(id);
                }
                @Override public void onError(int error) { say("SUPPORT error " + error); done(id); }
            });
        } else if ("download".equals(op)) {
            long from = SystemClock.elapsedRealtime();
            ear.triggerModelDownload(ask(lang), getMainExecutor(), new ModelDownloadListener() {
                @Override public void onProgress(int percent) { say("LOAD " + lang + " " + percent); }
                @Override public void onSuccess() { say("LOAD " + lang + " ok after " + (SystemClock.elapsedRealtime() - from)); done(id); }
                @Override public void onScheduled() { say("LOAD " + lang + " scheduled"); }
                @Override public void onError(int error) { say("LOAD " + lang + " error " + error); done(id); }
            });
        } else if ("run".equals(op)) run(ear, order, id, lang);
    }

    private void run(SpeechRecognizer ear, Intent order, String id, String lang) throws Exception {
        now = id;
        ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
        Intent ask = ask(lang).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16_000)
                .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE);
        String bias = order.getStringExtra("bias");
        if (bias != null) ask.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, new ArrayList<>(Arrays.asList(bias.split(";"))));
        String others = order.getStringExtra("switch");
        if (others != null) ask.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true)
                .putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED)
                .putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES, new ArrayList<>(Arrays.asList(others.split(";"))))
                .putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, new ArrayList<>(Arrays.asList(others.split(";"))));
        FileWriter out = new FileWriter(new File(getExternalFilesDir(null), id + ".tsv"));
        long from = SystemClock.elapsedRealtime();
        ear.setRecognitionListener(new Written(out, from, id));
        ear.startListening(ask);
        String file = order.getStringExtra("file");
        new Thread(() -> {
            byte[] block = new byte[3_200]; // 100 ms
            long written = 0, stuck = 0;
            try (InputStream in = new FileInputStream(file); OutputStream to = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                for (int n; (n = in.read(block)) > 0; written += n) {
                    long wait = from + (written + n) / 32 - SystemClock.elapsedRealtime();
                    if (wait > 0) Thread.sleep(wait);
                    long before = SystemClock.elapsedRealtime();
                    to.write(block, 0, n);
                    stuck = Math.max(stuck, SystemClock.elapsedRealtime() - before);
                }
            } catch (Exception wrong) { say("PIPE " + id + " " + wrong + " after " + written / 32 + " ms"); }
            say("FED " + id + " " + written / 32 + " ms of sound in " + (SystemClock.elapsedRealtime() - from) + ", longest write " + stuck);
        }).start();
    }

    /** One line per answer: milliseconds since the first sound, what kind, the text. */
    private static final class Written implements RecognitionListener {
        private final FileWriter out;
        private final long from;
        private final String id;
        private boolean over;

        Written(FileWriter out, long from, String id) { this.out = out; this.from = from; this.id = id; }

        private void line(String kind, String text) {
            if (over) return;
            try { out.write((SystemClock.elapsedRealtime() - from) + "\t" + kind + "\t" + text.replace('\n', ' ') + "\n"); out.flush(); }
            catch (Exception wrong) { say("WRITE " + wrong); }
        }
        private void end() { if (over) return; over = true; try { out.close(); } catch (Exception wrong) { say("WRITE " + wrong); } done(id); }
        private static String text(Bundle heard) {
            ArrayList<String> all = heard.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            return all == null || all.isEmpty() ? "" : all.get(0);
        }

        @Override public void onReadyForSpeech(Bundle params) { line("ready", ""); }
        @Override public void onBeginningOfSpeech() { line("begin", ""); }
        @Override public void onRmsChanged(float db) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() { line("endspeech", ""); }
        @Override public void onError(int error) { line("error", "" + error); say("ERROR " + id + " " + error); end(); }
        @Override public void onResults(Bundle heard) { line("final", text(heard)); end(); }
        @Override public void onPartialResults(Bundle heard) { line("part", text(heard)); }
        @Override public void onSegmentResults(Bundle heard) { line("segment", text(heard)); }
        @Override public void onEndOfSegmentedSession() { line("end", ""); end(); }
        @Override public void onLanguageDetection(Bundle heard) { line("lang", heard.getString(SpeechRecognizer.DETECTED_LANGUAGE) + " " + heard.getInt(SpeechRecognizer.LANGUAGE_DETECTION_CONFIDENCE_LEVEL)); }
        @Override public void onEvent(int type, Bundle params) {}
    }
}
