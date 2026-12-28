package com.teydralab.autark.android.shell;

import android.app.Application;
import android.content.AttributionSource;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Looper;
import android.os.SystemClock;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructPollfd;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

// Owns: the sound of one app's call, for a computer connected over adb. stdin plays into that app's call microphone, stdout
// is the app's call sound (both PCM16 LE mono 24000 Hz, nothing else on stdout), stderr says "ready" or "error: <reason>".
// While attached the app hears stdin, and silence whenever stdin has nothing, never the phone's microphone; its call sound
// leaves no speaker. stdout runs without a break, silence included. End of stdin detaches and exits 0. A computer that hangs
// or a link that dies closes nothing, so stdin must never stay empty for 5 s (the computer sends at least a sample a second):
// else it detaches and exits non-zero. A killed process is detached by Android itself. Known limit: a microphone the app
// opened while this was attached stays deaf after the detach, until the app opens it again. Android 13+ (12 refuses the
// policy to the shell). Started as the shell user (adb shell -T):
//   CLASSPATH=<apk> app_process / com.teydralab.autark.android.shell.AppCallLine <package>
// Never: runs inside the app, stores or logs sound, or attaches to a system, shell or Autark package.
// The shell context follows the idea of scrcpy's Workarounds (Genymobile/scrcpy, Apache-2.0); independent code.
public final class AppCallLine {
    private static final int RATE = 24000, CHUNK = RATE / 50 * 2; // 20 ms in bytes
    private static final int QUIET_MS = 5_000; // nothing on stdin for this long: the computer or the link is gone
    private static final String POLICY = "android.media.audiopolicy.";
    private static volatile boolean done;
    private static volatile Throwable broken; // the call sound could not be passed on

    public static void main(String[] args) {
        try {
            // stdout is for the sound alone: keep it aside and send whatever else prints to stderr.
            OutputStream sound = new FileOutputStream(Os.dup(FileDescriptor.out));
            Os.dup2(FileDescriptor.err, 1);
            if (android.os.Process.myUid() != 2000) throw new IllegalStateException("not the shell user");
            if (Build.VERSION.SDK_INT < 33) throw new IllegalStateException("needs Android 13");
            if (args.length != 1) throw new IllegalStateException("one package name expected");
            String target = args[0];
            if (target.startsWith("com.teydralab.autark") || target.startsWith("com.teydra."))
                throw new IllegalStateException("not for Autark itself");
            Looper.prepareMainLooper();
            Context shell = shellContext();
            int uid;
            try {
                uid = shell.getPackageManager().getPackageUid(target, 0);
            } catch (android.content.pm.PackageManager.NameNotFoundException e) {
                throw new IllegalStateException("not installed");
            }
            if (uid % 100000 < android.os.Process.FIRST_APPLICATION_UID)
                throw new IllegalStateException("not for a system package");
            new Thread(() -> {
                try {
                    attach(shell, uid, sound);
                    System.exit(0);
                } catch (Throwable e) {
                    fail(e);
                }
            }).start();
            Looper.loop();
        } catch (Throwable e) {
            fail(e);
        }
    }

    private static void fail(Throwable e) {
        while (e.getCause() != null) e = e.getCause();
        String reason = e instanceof IllegalStateException ? e.getMessage() : e.toString();
        System.err.println("error: " + String.valueOf(reason).replace('\n', ' '));
        System.err.flush();
        System.exit(1); // Android drops the policies with the process
    }

    private static void attach(Context shell, int uid, OutputStream sound) throws Exception {
        AudioManager audio = shell.getSystemService(AudioManager.class);
        List<Object> policies = new ArrayList<>();
        AudioTrack voice = (AudioTrack) open(shell, audio, uid, true, policies);
        AudioRecord ear = (AudioRecord) open(shell, audio, uid, false, policies);
        voice.play();
        ear.startRecording();
        if (voice.getPlayState() != AudioTrack.PLAYSTATE_PLAYING
                || ear.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING)
            throw new IllegalStateException("sound did not start");
        Thread hear = new Thread(() -> {
            byte[] chunk = new byte[CHUNK];
            try {
                while (!done) {
                    int count = ear.read(chunk, 0, CHUNK);
                    if (done) return;
                    if (count <= 0) throw new IllegalStateException("call sound stopped (" + count + ")");
                    sound.write(chunk, 0, count);
                }
            } catch (Throwable e) {
                if (!done) broken = e;
            }
        });
        // Android gives the app its real microphone back whenever this track runs dry, so it never may: write without a break,
        // silence where stdin has nothing. A full buffer first, so the line is running before "ready".
        byte[] chunk = new byte[CHUNK], silence = new byte[CHUNK];
        int buffered = voice.getBufferSizeInFrames() * 2;
        feed(voice, new byte[buffered], buffered);
        System.err.println("ready");
        System.err.flush();
        hear.start();

        InputStream in = new FileInputStream(FileDescriptor.in);
        StructPollfd input = new StructPollfd();
        input.fd = FileDescriptor.in;
        input.events = (short) OsConstants.POLLIN;
        long heard = SystemClock.uptimeMillis();
        for (int have = 0; broken == null; ) {
            if (Os.poll(new StructPollfd[] {input}, 0) <= 0) {
                if (SystemClock.uptimeMillis() - heard > QUIET_MS)
                    broken = new IllegalStateException("nothing from the computer");
                feed(voice, silence, CHUNK); // blocks while the buffer is full: this sets the pace
                continue;
            }
            int count = in.read(chunk, have, CHUNK - have);
            if (count < 0) break;
            heard = SystemClock.uptimeMillis();
            have += count;
            int whole = have & ~1; // whole samples only
            feed(voice, chunk, whole);
            if (have > whole) chunk[0] = chunk[whole];
            have -= whole;
        }

        voice.pause();
        voice.flush();
        voice.release();
        done = true;
        ear.stop();
        hear.join(500);
        ear.release();
        for (Object policy : policies)
            AudioManager.class.getMethod("unregisterAudioPolicy", policy.getClass()).invoke(audio, policy);
        if (broken != null) throw new Exception(broken);
    }

    private static void feed(AudioTrack voice, byte[] sound, int length) {
        for (int at = 0, written; at < length; at += written) {
            written = voice.write(sound, at, length - at);
            if (written <= 0) throw new IllegalStateException("microphone stopped (" + written + ")");
        }
    }

    // One loopback mix for one app: up is what its call microphone records, down is what its call plays.
    private static Object open(Context shell, AudioManager audio, int uid, boolean up, List<Object> policies)
            throws Exception {
        Class<?> rule = Class.forName(POLICY + "AudioMixingRule");
        Class<?> mix = Class.forName(POLICY + "AudioMix");
        Class<?> policy = Class.forName(POLICY + "AudioPolicy");
        Class<?> rulesBuilder = Class.forName(rule.getName() + "$Builder");
        Object rules = rulesBuilder.getConstructor().newInstance();
        AudioAttributes.Builder attributes = new AudioAttributes.Builder();
        if (up) AudioAttributes.Builder.class.getMethod("setCapturePreset", int.class)
                .invoke(attributes, MediaRecorder.AudioSource.VOICE_COMMUNICATION);
        else attributes.setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION);
        java.lang.reflect.Method add = rulesBuilder.getMethod("addMixRule", int.class, Object.class);
        add.invoke(rules, rule.getField(up ? "RULE_MATCH_ATTRIBUTE_CAPTURE_PRESET" : "RULE_MATCH_ATTRIBUTE_USAGE")
                .getInt(null), attributes.build());
        add.invoke(rules, rule.getField("RULE_MATCH_UID").getInt(null), uid);
        if (!up) rulesBuilder.getMethod("voiceCommunicationCaptureAllowed", boolean.class).invoke(rules, true);
        Class<?> mixBuilder = Class.forName(mix.getName() + "$Builder");
        Object mixing = mixBuilder.getConstructor(rule).newInstance(rulesBuilder.getMethod("build").invoke(rules));
        mixBuilder.getMethod("setFormat", AudioFormat.class).invoke(mixing, new AudioFormat.Builder()
                .setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(up ? AudioFormat.CHANNEL_OUT_MONO : AudioFormat.CHANNEL_IN_MONO).build());
        mixBuilder.getMethod("setRouteFlags", int.class).invoke(mixing, 2); // loop back only: not to the speaker
        Object built = mixBuilder.getMethod("build").invoke(mixing);
        Class<?> policyBuilder = Class.forName(policy.getName() + "$Builder");
        Object making = policyBuilder.getConstructor(Context.class).newInstance(shell);
        policyBuilder.getMethod("addMix", mix).invoke(making, built);
        Object made = policyBuilder.getMethod("build").invoke(making);
        int result = (Integer) AudioManager.class.getMethod("registerAudioPolicy", policy).invoke(audio, made);
        if (result != 0) throw new IllegalStateException("Android refused the audio policy (" + result + ")");
        policies.add(made);
        return policy.getMethod(up ? "createAudioTrackSource" : "createAudioRecordSink", mix).invoke(made, built);
    }

    // app_process starts with no Application: stand in as the shell package, under the shell's own user id.
    private static Context shellContext() throws Exception {
        Class<?> threads = Class.forName("android.app.ActivityThread");
        Object thread;
        try {
            thread = threads.getMethod("systemMain").invoke(null);
        } catch (Exception e) {
            java.lang.reflect.Constructor<?> make = threads.getDeclaredConstructor();
            make.setAccessible(true);
            thread = make.newInstance();
            java.lang.reflect.Field current = threads.getDeclaredField("sCurrentActivityThread");
            current.setAccessible(true);
            current.set(null, thread);
        }
        Context shell = ((Context) threads.getMethod("getSystemContext").invoke(thread))
                .createPackageContext("com.android.shell", 0);
        if (shell.getApplicationInfo().uid != android.os.Process.myUid()) throw new IllegalStateException("not shell");
        java.lang.reflect.Field application = threads.getDeclaredField("mInitialApplication");
        application.setAccessible(true);
        application.set(thread, new ShellApplication(shell));
        return shell;
    }

    // A package context made from the system one still names the system package as the caller: name the shell.
    private static final class ShellApplication extends Application {
        ShellApplication(Context shell) {
            attachBaseContext(shell);
        }

        @Override public AttributionSource getAttributionSource() {
            return new AttributionSource.Builder(android.os.Process.myUid()).setPackageName(getPackageName()).build();
        }

        @Override public String getOpPackageName() {
            return getPackageName();
        }
    }
}
