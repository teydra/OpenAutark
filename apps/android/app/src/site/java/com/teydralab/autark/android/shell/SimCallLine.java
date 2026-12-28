package com.teydralab.autark.android.shell;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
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
import android.telecom.TelecomManager;
import android.telephony.TelephonyManager;
import java.io.BufferedReader;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;

// Owns: one ordinary (SIM) phone call for a computer connected over adb, from its ringing to its end. Started while a call
// rings, it checks what can be checked without touching the call and says "ready" on stderr. The word "go" on stdin answers
// that call, mutes the phone's microphone and puts stdin on the line; then it says "on". From there stdin is what the caller
// hears and stdout what the caller says (PCM16 LE mono 24000 Hz; stdout runs from "ready" on, silence until "on"). Before
// "go" stdin holds zeros only. "error: <reason>" ends it, "error: no sound: <reason>" where this phone cannot do it at all.
// After "go" its last act on the phone is said too, "hung up" or "left" (the call is over, or the person's); a killed one says none.
// How stdin ends says who has the call: a single byte left over, half a sample, gives it to the person, microphone as before.
// Any other end (a dead link, 5 s without a byte, a failure) hangs up, so no caller stays with an open microphone or silence.
// A call it did not answer, an emergency call and a second call the person takes meanwhile it neither mutes nor ends.
// A killed process cleans up nothing, so whoever starts it runs "end" after a kill. Android 13+, as the shell user:
//   CLASSPATH=<apk> app_process / com.teydralab.autark.android.shell.SimCallLine [end]
// Never: runs inside the app, dials, stores or logs sound, a number or a name.
// It runs as the shell user, who holds these permissions; the app itself never asks for them. NewApi: main stops below Android 13.
@SuppressLint({"MissingPermission", "NewApi"})
public final class SimCallLine {
    private static final int RATE = 24000, LINE = RATE * 2, CHUNK = RATE / 50 * 2; // 20 ms in bytes at RATE
    private static final int QUIET_MS = 5_000, ANSWER_MS = 8_000, ROUTE_MS = 2_000, SETTLE_MS = 2_000, LEAVE_MS = 10_000;
    private static final String NO_SOUND = "no sound: ", HELD = "mBackgroundCallState=";

    private static AudioManager audio;
    private static TelecomManager telecom;
    private static TelephonyManager phone;
    private static AudioTrack voice;
    private static volatile AudioRecord ear;
    private static volatile boolean done, aside; // aside: whose call this is, is not sure right now
    private static volatile Throwable broken; // the call sound could not be passed on
    private static boolean ours, muted, wasMuted, second;
    private static long looked, settles;
    private static short last; // the sample before, to double the rate

    public static void main(String[] args) {
        try {
            OutputStream sound = new FileOutputStream(Os.dup(FileDescriptor.out)); // stdout is for the sound alone
            Os.dup2(FileDescriptor.err, 1);
            if (android.os.Process.myUid() != 2000) throw new IllegalStateException("not the shell user");
            if (Build.VERSION.SDK_INT < 33) throw new IllegalStateException("needs Android 13");
            Looper.prepareMainLooper();
            Context shell = AppCallLine.shellContext();
            audio = shell.getSystemService(AudioManager.class);
            telecom = shell.getSystemService(TelecomManager.class);
            phone = shell.getSystemService(TelephonyManager.class);
            boolean end = args.length == 1 && "end".equals(args[0]);
            new Thread(() -> {
                try {
                    if (end) afterKill();
                    else run(shell, sound);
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
        say("error: " + String.valueOf(reason).replace('\n', ' '));
        System.exit(1);
    }

    private static void say(String line) {
        System.err.println(line);
        System.err.flush();
    }

    // The muted microphone is the mark of a call this helper had answered.
    private static void afterKill() {
        if (!audio.isMicrophoneMute()) return;
        if (audio.getMode() == AudioManager.MODE_IN_CALL && phone.getCallState() == TelephonyManager.CALL_STATE_OFFHOOK)
            telecom.endCall();
        audio.setMicrophoneMute(false);
    }

    private static void run(Context shell, OutputStream sound) throws Exception {
        if (!Boolean.TRUE.equals(ask(audio, "isPstnCallAudioInterceptable")))
            throw new IllegalStateException(NO_SOUND + "this phone does not let the sound of a phone call through");
        mayAnswer();
        say("ready");
        Thread hear = new Thread(() -> pass(sound));
        hear.start();
        boolean keep = false;
        try {
            if (!awaitGo()) return;
            mayAnswer(); // the person may have been faster
            telecom.acceptRingingCall();
            awaitAnswered();
            open(shell);
            say("on");
            keep = talk();
        } finally {
            leave(keep);
            done = true;
            hear.join(500);
        }
        if (broken != null) throw new Exception(broken);
    }

    // Only a call that rings while nobody is on any other, and never one with the emergency services.
    private static void mayAnswer() {
        int mode = audio.getMode();
        if (phone.getCallState() != TelephonyManager.CALL_STATE_RINGING
                || mode != AudioManager.MODE_RINGTONE && mode != AudioManager.MODE_NORMAL)
            throw new IllegalStateException("it no longer rings, or you are on another call");
        if (Boolean.TRUE.equals(ask(telecom, "isInEmergencyCall"))
                || Boolean.TRUE.equals(ask(phone, "getEmergencyCallbackMode")))
            throw new IllegalStateException("it may be the emergency services");
    }

    // A question of Android's that is not in the public SDK; null where this phone does not know it.
    private static Object ask(Object whom, String question) {
        try {
            return whom.getClass().getMethod(question).invoke(whom);
        } catch (ReflectiveOperationException | RuntimeException unknown) {
            return null;
        }
    }

    // True at the word "go", false when the computer lets it ring.
    private static boolean awaitGo() throws Exception {
        InputStream in = new FileInputStream(FileDescriptor.in);
        long heard = SystemClock.uptimeMillis();
        for (int before = 0; broken == null; ) {
            if (!waiting(100)) {
                if (SystemClock.uptimeMillis() - heard > QUIET_MS) return false;
                continue;
            }
            int next = in.read(); // byte by byte: what follows the word is sound
            if (next < 0) return false;
            heard = SystemClock.uptimeMillis();
            if (before == 'g' && next == 'o') return true;
            before = next;
        }
        return false;
    }

    private static boolean waiting(int ms) throws Exception {
        StructPollfd input = new StructPollfd();
        input.fd = FileDescriptor.in;
        input.events = (short) OsConstants.POLLIN;
        return Os.poll(new StructPollfd[] {input}, ms) > 0;
    }

    private static void awaitAnswered() throws Exception {
        for (long end = SystemClock.uptimeMillis() + ANSWER_MS; SystemClock.uptimeMillis() < end; Thread.sleep(50)) {
            int state = phone.getCallState();
            if (state == TelephonyManager.CALL_STATE_IDLE) throw new IllegalStateException("the call is over");
            if (state != TelephonyManager.CALL_STATE_OFFHOOK) continue;
            ours = true;
            if (audio.getMode() == AudioManager.MODE_IN_CALL) return;
        }
        throw new IllegalStateException("the phone did not answer it");
    }

    // Microphone off, then both directions; the second way is the one Android's own call assistants take.
    private static void open(Context shell) {
        wasMuted = audio.isMicrophoneMute();
        muted = true;
        audio.setMicrophoneMute(true);
        if (!audio.isMicrophoneMute()) throw new IllegalStateException(NO_SOUND + "its microphone stays on");
        String first;
        try {
            lines(track(), record(shell));
            return;
        } catch (Exception e) {
            first = e.getMessage();
            shut();
        }
        try {
            Class<?> manager = AudioManager.class;
            lines((AudioTrack) manager.getMethod("getCallUplinkInjectionAudioTrack", AudioFormat.class)
                            .invoke(audio, format(AudioFormat.CHANNEL_OUT_MONO)),
                    (AudioRecord) manager.getMethod("getCallDownlinkExtractionAudioRecord", AudioFormat.class)
                            .invoke(audio, format(AudioFormat.CHANNEL_IN_MONO)));
        } catch (Exception e) {
            shut();
            throw new IllegalStateException(NO_SOUND + "this phone keeps the sound of its calls to itself (" + first + ")");
        }
    }

    private static AudioFormat format(int channel) {
        return new AudioFormat.Builder().setSampleRate(LINE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(channel).build();
    }

    private static AudioTrack track() {
        AudioDeviceInfo line = null;
        for (AudioDeviceInfo one : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS))
            if (one.getType() == AudioDeviceInfo.TYPE_TELEPHONY) line = one;
        if (line == null) throw new IllegalStateException("no way into the call");
        AudioTrack made = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(format(AudioFormat.CHANNEL_OUT_MONO)).setBufferSizeInBytes(LINE / 5 * 2).build();
        if (made.setPreferredDevice(line)) return made; // named outright: Android puts only such a track on the line
        made.release();
        throw new IllegalStateException("the way into the call was refused");
    }

    @android.annotation.SuppressLint("MissingPermission") // the shell holds it
    private static AudioRecord record(Context shell) {
        return new AudioRecord.Builder().setContext(shell).setAudioSource(MediaRecorder.AudioSource.VOICE_DOWNLINK)
                .setAudioFormat(format(AudioFormat.CHANNEL_IN_MONO)).setBufferSizeInBytes(LINE / 5 * 2).build();
    }

    // Both run, and the voice goes to the phone line, not to a speaker beside the person.
    private static void lines(AudioTrack up, AudioRecord down) {
        voice = up;
        try {
            down.startRecording();
            if (down.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING)
                throw new IllegalStateException("the caller's sound did not start");
            up.play();
            byte[] silence = new byte[CHUNK];
            for (long end = SystemClock.uptimeMillis() + ROUTE_MS; ; ) {
                feed(silence, CHUNK);
                AudioDeviceInfo to = up.getRoutedDevice();
                if (to != null && to.getType() == AudioDeviceInfo.TYPE_TELEPHONY) break;
                if (SystemClock.uptimeMillis() > end) throw new IllegalStateException("the voice does not reach the call");
            }
        } catch (RuntimeException e) {
            down.release();
            throw e;
        }
        ear = down;
    }

    // Until stdin ends or the call does. True: the person has the call now.
    private static boolean talk() throws Exception {
        InputStream in = new FileInputStream(FileDescriptor.in);
        byte[] chunk = new byte[CHUNK], silence = new byte[CHUNK];
        long heard = SystemClock.uptimeMillis();
        for (int have = 0; broken == null; ) {
            if (!stillOurs()) {
                leave(true); // over, or the person took another call: nothing of theirs is muted or ended
                awaitEnd(in);
                return true;
            }
            if (!waiting(0)) {
                if (SystemClock.uptimeMillis() - heard > QUIET_MS)
                    broken = new IllegalStateException("nothing from the computer");
                feed(silence, CHUNK); // blocks while the buffer is full: this sets the pace
                continue;
            }
            int count = in.read(chunk, have, CHUNK - have);
            if (count < 0) return have == 1;
            heard = SystemClock.uptimeMillis();
            have += count;
            int whole = have & ~1; // whole samples only
            feed(aside ? silence : chunk, whole);
            if (have > whole) chunk[0] = chunk[whole];
            have -= whole;
        }
        return false;
    }

    // A second call can ring meanwhile. Once it stops ringing, both sides are silent until it is clear whether the person
    // took it.
    private static boolean stillOurs() {
        long now = SystemClock.uptimeMillis();
        if (now - looked < 200) return true;
        looked = now;
        int state = phone.getCallState();
        if (state == TelephonyManager.CALL_STATE_IDLE) return false;
        if (state == TelephonyManager.CALL_STATE_RINGING) {
            second = true;
            settles = 0;
            aside = false;
        } else if (second && settles == 0) {
            settles = now + SETTLE_MS; // time for the computer to hear that the first call ended
            aside = true;
        } else if (second && now > settles) {
            if (onHold()) return false;
            second = false;
            aside = false;
        }
        return true;
    }

    // Whether a call waits on hold, as Android's phone service lists it; also true where it does not say.
    private static boolean onHold() {
        boolean told = false;
        try {
            Process list = new ProcessBuilder("dumpsys", "-t", "2", "telephony.registry").redirectErrorStream(true).start();
            try (BufferedReader from = new BufferedReader(new InputStreamReader(list.getInputStream()))) {
                for (String line; (line = from.readLine()) != null; ) {
                    int at = line.indexOf(HELD);
                    if (at < 0) continue;
                    told = true;
                    if (line.startsWith("2", at + HELD.length())) return true;
                }
            } finally {
                list.destroy();
            }
        } catch (IOException unknown) {
            return true;
        }
        return !told;
    }

    private static void awaitEnd(InputStream in) throws Exception {
        byte[] rest = new byte[CHUNK];
        for (long end = SystemClock.uptimeMillis() + LEAVE_MS; SystemClock.uptimeMillis() < end && broken == null; )
            if (waiting(100) && in.read(rest) < 0) return;
    }

    // The phone as it was. Without `keep` the call it answered ends first, so nobody hears the microphone open.
    private static void leave(boolean keep) {
        boolean ends = false;
        try {
            shut();
        } finally {
            try {
                ends = !keep && ours && !second && phone.getCallState() == TelephonyManager.CALL_STATE_OFFHOOK;
                if (ends) telecom.endCall();
                for (int i = 0; ends && i < 40 && phone.getCallState() == TelephonyManager.CALL_STATE_OFFHOOK; i++)
                    SystemClock.sleep(50);
            } finally {
                ours = false;
                if (muted) audio.setMicrophoneMute(wasMuted);
                muted = false;
            }
        }
        say(ends ? "hung up" : "left");
    }

    private static void shut() {
        AudioTrack up = voice;
        AudioRecord down = ear;
        voice = null;
        ear = null;
        if (up != null) up.release();
        if (down == null) return;
        down.stop();
        SystemClock.sleep(50); // the reading thread lets go
        down.release();
    }

    // The caller's sound to stdout without a break: silence before the call is on, and while it is not sure whose call it is.
    private static void pass(OutputStream sound) {
        byte[] line = new byte[CHUNK * 2], out = new byte[CHUNK], silence = new byte[CHUNK];
        try {
            for (int have = 0; !done; ) {
                AudioRecord from = ear;
                if (from == null) {
                    have = 0;
                    sound.write(silence);
                    Thread.sleep(20);
                    continue;
                }
                int count = from.read(line, have, line.length - have);
                if (from != ear) continue;
                if (count <= 0) throw new IllegalStateException("call sound stopped (" + count + ")");
                have += count;
                if (have < line.length) continue;
                have = 0;
                for (int i = 0; i < CHUNK; i += 2) put(out, i, (get(line, i * 2) + get(line, i * 2 + 2)) / 2);
                sound.write(aside ? silence : out);
            }
        } catch (Throwable e) {
            if (!done) broken = e;
        }
    }

    // Onto the line, at twice the rate.
    private static void feed(byte[] sound, int length) {
        byte[] line = new byte[length * 2];
        for (int i = 0; i < length; i += 2) {
            short now = get(sound, i);
            put(line, i * 2, (last + now) / 2);
            put(line, i * 2 + 2, now);
            last = now;
        }
        for (int at = 0, written; at < line.length; at += written) {
            written = voice.write(line, at, line.length - at);
            if (written <= 0) throw new IllegalStateException("the way into the call stopped (" + written + ")");
        }
    }

    private static short get(byte[] from, int at) {
        return (short) (from[at] & 0xff | from[at + 1] << 8);
    }

    private static void put(byte[] to, int at, int sample) {
        to[at] = (byte) sample;
        to[at + 1] = (byte) (sample >> 8);
    }
}
