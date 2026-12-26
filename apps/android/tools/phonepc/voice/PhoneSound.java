// The phone's microphone and loudspeaker as one line, for voice.mjs: what comes in over the line is what every app on the phone records,
// and what every app plays goes out over it. The emulator's own sound card is left out: while the screen is lit, its recordings and
// playbacks end in I/O errors (runs 51755834431 and 51758408143). Android itself has this door: an audio policy that leads recorders and
// players to a program of adb's shell. The app under test is unchanged, and records and plays as always.
// The line: 16 bit, two channels, 48 kHz in both directions, without a pause; with nothing to say the microphone gives a quiet room.
// Owns: that line. Never: what is said or whether it was heard. Runs as shell, on Android 14 and newer, until the line is closed:
//   CLASSPATH=/data/local/tmp/sound.jar app_process /data/local/tmp PhoneSound
import android.app.Application;
import android.app.Instrumentation;
import android.content.AttributionSource;
import android.content.Context;
import android.content.ContextWrapper;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder.AudioSource;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Looper;
import android.os.Process;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.OutputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Random;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;

public class PhoneSound {
    static final int RATE = 48000, STEP = RATE / 100 * 4; // 10 ms
    static final int PLAYERS = 0, RECORDERS = 1, BY_USAGE = 1, BY_SOURCE = 2, LOOP_BACK = 2; // AudioMixingRule and AudioMix have them, hidden
    static final int[] SOURCES = { AudioSource.DEFAULT, AudioSource.MIC, AudioSource.CAMCORDER, AudioSource.VOICE_RECOGNITION, AudioSource.VOICE_COMMUNICATION, AudioSource.UNPROCESSED, AudioSource.VOICE_PERFORMANCE };
    static final int[] USAGES = { 0, 1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 16 }; // AudioAttributes.USAGE_*, without the virtual source: that is this program's own microphone

    public static void main(String[] args) {
        Looper.prepareMainLooper();
        try {
            Context shell = shell(); // on this thread: Android's own objects want the main one
            new Thread(() -> { try { run(shell); System.exit(0); } catch (Throwable error) { ended(error); } }).start();
        } catch (Throwable error) { ended(error); }
        Looper.loop();
    }
    static void ended(Throwable error) {
        (error instanceof InvocationTargetException && error.getCause() != null ? error.getCause() : error).printStackTrace(); System.exit(1);
    }

    static void run(Context shell) throws Exception {
        Object recorders = mix(RECORDERS, BY_SOURCE, SOURCES), players = mix(PLAYERS, BY_USAGE, USAGES);
        Object builder = made("android.media.audiopolicy.AudioPolicy$Builder", new Class<?>[] { Context.class }, shell);
        call(builder, "addMix", recorders); call(builder, "addMix", players);
        Object policy = call(builder, "build");
        Method register = AudioManager.class.getDeclaredMethod("registerAudioPolicyStatic", policy.getClass()); register.setAccessible(true);
        int refused = (int) register.invoke(null, policy);
        if (refused != 0) throw new IllegalStateException("Android refused the audio policy: " + refused);
        AudioTrack microphone = (AudioTrack) call(policy, "createAudioTrackSource", recorders);
        AudioRecord loudspeaker = (AudioRecord) call(policy, "createAudioRecordSink", players);
        if (microphone == null || loudspeaker == null || microphone.getState() != AudioTrack.STATE_INITIALIZED || loudspeaker.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("no microphone or no loudspeaker: Android's log says why");
        microphone.play(); loudspeaker.startRecording();
        BlockingQueue<byte[]> toSay = new LinkedBlockingQueue<>();
        LocalServerSocket door = new LocalServerSocket("phone-sound");
        System.out.println("ready"); System.out.flush();
        LocalSocket line = door.accept();
        forever("microphone", () -> { byte[] room = room(); for (;;) { byte[] next = toSay.poll(); whole(microphone.write(next != null ? next : room, 0, STEP)); } });
        forever("loudspeaker", () -> { byte[] heard = new byte[STEP]; OutputStream out = line.getOutputStream(); for (;;) { whole(loudspeaker.read(heard, 0, STEP)); out.write(heard); } });
        DataInputStream in = new DataInputStream(line.getInputStream());
        for (;;) { byte[] step = new byte[STEP]; try { in.readFully(step); } catch (EOFException closed) { return; } toSay.add(step); }
    }

    interface Work { void run() throws Exception; }
    static void forever(String name, Work work) {
        new Thread(() -> { try { work.run(); } catch (Exception error) { System.err.println("the " + name + " ended: " + error); System.exit(1); } }, name).start();
    }
    static void whole(int bytes) { if (bytes != STEP) throw new IllegalStateException(bytes + " of " + STEP + " bytes"); }

    /** Never digital silence, which the app rightly takes for a dead microphone. */
    static byte[] room() {
        byte[] step = new byte[STEP]; Random random = new Random(1);
        for (int at = 0; at < STEP; at += 4) { int sample = random.nextInt(41) - 20; step[at] = step[at + 2] = (byte) sample; step[at + 1] = step[at + 3] = (byte) (sample >> 8); }
        return step;
    }

    static Object mix(int role, int by, int[] values) throws Exception {
        Object rule = made("android.media.audiopolicy.AudioMixingRule$Builder", new Class<?>[0]);
        call(rule, "setTargetMixRole", role);
        for (int value : values) {
            AudioAttributes.Builder one = new AudioAttributes.Builder();
            if (by == BY_USAGE) one.setUsage(value); else call(one, "setInternalCapturePreset", value);
            call(rule, "addRule", one.build(), by);
        }
        if (role == PLAYERS) call(rule, "voiceCommunicationCaptureAllowed", true); // a call's voice is among them
        Object built = call(rule, "build"), mix = made("android.media.audiopolicy.AudioMix$Builder", new Class<?>[] { built.getClass() }, built);
        call(mix, "setFormat", new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build());
        call(mix, "setRouteFlags", LOOP_BACK);
        return call(mix, "build");
    }

    /** A program of the shell is no app, but Android asks each recording for its app: here it is the shell's own package. */
    static Context shell() throws Exception {
        Class<?> threads = Class.forName("android.app.ActivityThread");
        Object thread = made(threads.getName(), new Class<?>[0]);
        set(threads, thread, "sCurrentActivityThread", thread); set(threads, thread, "mSystemThread", true);
        set(threads, thread, "mConfigurationController", made("android.app.ConfigurationController", new Class<?>[] { Class.forName("android.app.ActivityThreadInternal") }, thread));
        Context shell = new ContextWrapper((Context) call(thread, "getSystemContext")) {
            @Override public String getPackageName() { return "com.android.shell"; }
            @Override public String getOpPackageName() { return "com.android.shell"; }
            @Override public AttributionSource getAttributionSource() { return new AttributionSource.Builder(Process.myUid()).setPackageName("com.android.shell").build(); }
            @Override public Context getApplicationContext() { return this; }
        };
        set(threads, thread, "mInitialApplication", Instrumentation.newApplication(Application.class, shell));
        return shell;
    }

    static Object made(String name, Class<?>[] takes, Object... values) throws Exception { Constructor<?> one = Class.forName(name).getDeclaredConstructor(takes); one.setAccessible(true); return one.newInstance(values); }
    static void set(Class<?> type, Object of, String name, Object value) throws Exception { Field field = type.getDeclaredField(name); field.setAccessible(true); field.set(of, value); }
    /** The method of that name and that many values which takes these. */
    static Object call(Object of, String name, Object... values) throws Exception {
        for (Class<?> type = of.getClass(); type != null; type = type.getSuperclass()) for (Method method : type.getDeclaredMethods()) {
            if (!method.getName().equals(name) || method.getParameterCount() != values.length) continue;
            boolean fits = true;
            for (int i = 0; i < values.length; i++) {
                Class<?> takes = method.getParameterTypes()[i];
                fits &= takes == int.class ? values[i] instanceof Integer : takes == boolean.class ? values[i] instanceof Boolean : takes.isInstance(values[i]);
            }
            if (fits) { method.setAccessible(true); return method.invoke(of, values); }
        }
        throw new NoSuchMethodException(of.getClass().getName() + "." + name);
    }
}
