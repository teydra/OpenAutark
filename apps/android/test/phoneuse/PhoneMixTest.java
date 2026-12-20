// Owns: host checks of "Include phone audio" (task_ce8270pp, 28.11.2026): PhoneMix – the microphone passes unchanged while
// no phone sound is taken, the phone's sound comes in after PRIME_MS in order and without gaps at PHONE_GAIN, waits at most
// BACKLOG_MS (the oldest go), starts over after running dry, and the limiter never lets a sample past LIMIT and lets go
// within RELEASE_MS; PhoneAudioText – the switch's words with the calls' speaker and consent half-sentence, the reasons'
// lines in both languages; and the wiring read from the sources (the manifest's mediaProjection type and permission, the
// question asked at a take's start and never at the switch, the whole screen on Android 14+, no audio focus for a dictation,
// the fallback to the microphone alone). Never: a device test (the capture, the question and KeepAlive run on a phone).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class PhoneMixTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        micAlone();
        phoneJoins();
        backlog();
        dry();
        limiter();
        words();
        wiring();
        System.out.println("PhoneMixTest: " + assertions + " assertions passed");
    }

    private static short[] ramp(int from, int count) {
        short[] out = new short[count];
        for (int i = 0; i < count; i++) out[i] = (short) ((from + i) % 20_000);
        return out;
    }

    private static short[] filled(int value, int count) {
        short[] out = new short[count];
        java.util.Arrays.fill(out, (short) value);
        return out;
    }

    /** Without phone sound the microphone's samples come out exactly, block for block. */
    private static void micAlone() {
        PhoneMix mix = new PhoneMix();
        short[] out = new short[1024];
        for (int block = 0; block < 20; block++) {
            short[] mic = ramp(block * 1024 - 10_000, 1024);
            mix.mix(mic, 1024, out);
            for (int i = 0; i < 1024; i++) if (out[i] != mic[i]) { check(false, "the microphone alone is unchanged (block " + block + ", sample " + i + ")"); return; }
        }
        check(true, "the microphone alone is unchanged");
        PhoneMix few = new PhoneMix();
        few.phone(filled(1000, PhoneMix.PRIME - 1), PhoneMix.PRIME - 1);
        short[] mic = ramp(0, 512);
        few.mix(mic, 512, out);
        boolean same = true;
        for (int i = 0; i < 512; i++) same &= out[i] == mic[i];
        check(same && few.waiting() == PhoneMix.PRIME - 1, "less than PRIME_MS of phone sound waits: not taken yet");
    }

    /** After PRIME_MS the phone's sound joins at PHONE_GAIN, in order and without gaps over block borders. */
    private static void phoneJoins() {
        PhoneMix mix = new PhoneMix();
        short[] silent = new short[1024];
        short[] out = new short[1024];
        int sent = 0, taken = 0;
        boolean ordered = true;
        for (int block = 0; block < 40; block++) {
            mix.phone(ramp(sent + 1, 1024), 1024); // the phone's blocks keep pace with the microphone's (no 0 among them)
            sent += 1024;
            mix.mix(silent, 1024, out);
            for (int i = 0; i < 1024; i++) {
                if (out[i] == 0 && taken == 0) continue; // before PRIME_MS: nothing taken
                int want = Math.round(PhoneMix.PHONE_GAIN * (short) ((taken + 1) % 20_000));
                if (out[i] != want) ordered = false;
                taken++;
            }
        }
        check(ordered, "the phone's samples come in order, at PHONE_GAIN, none twice or skipped");
        check(taken >= 40 * 1024 - PhoneMix.PRIME - 1024 && mix.waiting() <= PhoneMix.PRIME + 1024, "after priming the phone's sound keeps pace (waiting " + mix.waiting() + ")");
        PhoneMix both = new PhoneMix();
        both.phone(filled(1000, 4096), 4096);
        short[] voice = filled(-2000, 256);
        both.mix(voice, 256, out);
        check(out[0] == -2000 + 800 && out[255] == -1200, "voice and phone add up");
    }

    /** At most BACKLOG_MS waits; the oldest samples go. */
    private static void backlog() {
        PhoneMix mix = new PhoneMix();
        int max = PhoneMix.RATE * PhoneMix.BACKLOG_MS / 1000;
        mix.phone(ramp(0, max + 2000), max + 2000);
        check(mix.waiting() == max, "the backlog is capped at BACKLOG_MS");
        short[] out = new short[4];
        mix.mix(new short[4], 4, out);
        check(out[0] == Math.round(PhoneMix.PHONE_GAIN * 2000) && out[3] == Math.round(PhoneMix.PHONE_GAIN * 2003), "the oldest went, the newest stay in order");
    }

    /** A phone sound that runs dry is taken again only after PRIME_MS waited – nothing in between is skipped. */
    private static void dry() {
        PhoneMix mix = new PhoneMix();
        mix.phone(filled(1000, PhoneMix.PRIME), PhoneMix.PRIME);
        short[] out = new short[PhoneMix.PRIME + 100];
        mix.mix(new short[out.length], out.length, out);
        check(out[0] == 800 && out[PhoneMix.PRIME - 1] == 800 && out[PhoneMix.PRIME] == 0 && out[out.length - 1] == 0, "ran dry: silence instead of guesses");
        mix.phone(filled(500, 100), 100);
        short[] next = new short[50];
        mix.mix(new short[50], 50, next);
        check(next[0] == 0 && mix.waiting() == 100, "after running dry it waits for PRIME_MS again");
        mix.phone(filled(500, PhoneMix.PRIME), PhoneMix.PRIME);
        mix.mix(new short[50], 50, next);
        check(next[0] == 400 && next[49] == 400, "then it goes on with what waited");
    }

    /** Loud voice and loud phone never pass LIMIT; the gain comes back within RELEASE_MS. */
    private static void limiter() {
        PhoneMix mix = new PhoneMix();
        int count = 4096;
        mix.phone(filled(32_767, count), count);
        mix.phone(filled(-32_768, count), count);
        short[] out = new short[count];
        boolean inside = true;
        mix.mix(filled(32_767, count), count, out);
        for (short value : out) inside &= Math.abs(value) <= PhoneMix.LIMIT;
        mix.mix(filled(-32_768, count), count, out);
        for (short value : out) inside &= Math.abs(value) <= PhoneMix.LIMIT;
        check(inside, "no sample past LIMIT, either sign");
        PhoneMix loud = new PhoneMix();
        loud.mix(filled(-32_768, 1), 1, out);
        check(out[0] == -PhoneMix.LIMIT, "a full-scale sample is held at LIMIT");
        int from = PhoneMix.RATE * PhoneMix.RELEASE_MS / 1000;
        short[] voice = filled(20_000, from + 1000);
        short[] after = new short[voice.length];
        loud.mix(voice, voice.length, after);
        check(after[0] < 20_000, "right after the loud sample the gain is still coming back (" + after[0] + ")");
        boolean back = true;
        for (int i = from; i < voice.length; i++) back &= after[i] == voice[i];
        check(back, "RELEASE_MS after the loud sample the microphone passes unchanged again");
    }

    private static void words() {
        String sentence = PhoneAudioText.sentence();
        check(sentence.contains("speaker on"), "the calls' hint names the speaker");
        check(sentence.contains("only with their consent"), "and the other side's consent");
        check(sentence.contains("at the start of every take"), "Android asks at each take, not at the switch");
        for (String why : new String[] { PhoneAudioText.REFUSED, PhoneAudioText.FAILED, PhoneAudioText.STOPPED }) {
            String line = PhoneAudioText.line(why);
            check(line != null && !line.isEmpty(), "a line for " + why);
            check(line.contains("microphone"), "the take goes on with the microphone: " + why);
        }
        check(PhoneAudioText.line(null) == null && PhoneAudioText.line("other") == null, "no line without a reason");
        check(PhoneAudioText.unavailable().contains("Android " + PhoneAudioText.MIN_ANDROID), "where it is unavailable it names the Android version");
        check("Include phone audio".equals(PhoneAudioText.title()), "the switch's name as agreed");
        check(PhoneAudioText.MIN_SDK == 29 && "10".equals(PhoneAudioText.MIN_ANDROID), "Android 10 (API 29) until the S9 spike says otherwise");
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8);
    }

    private static void wiring() throws Exception {
        String java = "app/src/main/java/com/teydralab/autark/android/";
        String manifest = source("app/src/main/AndroidManifest.xml");
        check(manifest.contains("android:foregroundServiceType=\"remoteMessaging|microphone|mediaProjection|phoneCall\""), "KeepAlive may hold the mediaProjection type");
        check(manifest.contains("android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION"), "with its permission (Android 14+)");
        check(manifest.contains("android:name=\".phoneuse.PhoneAudioAsk\" android:exported=\"false\""), "the question's activity is private");
        String keep = source(java + "KeepAlive.java");
        check(keep.contains("FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION") && keep.contains("public static boolean phoneAudio(Context context, Runnable end)"), "KeepAlive takes the type for a take");
        check(keep.contains("if (\"call\".equals(kind) && audio != null)") && keep.contains("pageVoice ? pageKind : nativeCall || share ? \"call\" : on ? \"dictation\""), "a take with phone sound is a dictation: no audio focus, other apps play on");
        String ask = source(java + "phoneuse/PhoneAudioAsk.java");
        check(ask.contains("MediaProjectionConfig.createConfigForDefaultDisplay()"), "Android 14+ asks for the whole screen (a single app has no other apps' sound)");
        check(ask.indexOf("KeepAlive.phoneAudio(this, stop)") > 0 && ask.indexOf("KeepAlive.phoneAudio(this, stop)") < ask.indexOf("getMediaProjection(result, data)"), "the service's type comes before the projection");
        String button = source(java + "phoneuse/TodoButton.java");
        String toggle = button.substring(button.indexOf("private void togglePhoneAudio()"));
        toggle = toggle.substring(0, toggle.indexOf("\n    }\n"));
        check(!toggle.contains("PhoneAudioAsk"), "switching it on asks nothing (Konrad 26.11.: the question comes at the take's start)");
        check(button.contains("if (said != null || !PhoneAudio.on(service)) { startDictation(link, null, null, said); return; }") && button.contains("PhoneAudioAsk.ask(service, this::finishDictation,"), "the bubble's mic asks at the take's start only with the switch on");
        String port = source(java + "NativePort.java");
        check(port.contains("case \"mix.start\": mixStart(text(in, \"id\")); break;") && port.contains("if (PhoneAudio.on(activity)) PhoneAudioAsk.ask("), "the app's page asks at the take's start too");
        check(port.contains("if (id != null && !id.equals(mixId)) return;") && port.contains("mixStop(null);\n        if (port != null)"), "an older take's stop leaves the newer one; a page that goes ends it");
        String audio = source(java + "phoneuse/PhoneAudio.java");
        check(audio.contains("getBoolean(KEY, false)") && !audio.contains("requestAudioFocus") && !audio.contains("MODE_IN_COMMUNICATION"), "off by default; no focus, no call mode");
        check(audio.contains("if (PhoneAudioAsk.newest(projection)) KeepAlive.phoneAudio(context, null);") && ask.contains("newest = projection;"), "a take that a newer take or shared screen ended leaves the type to that one");
        // R26 (owner, request #83: no screen-share question every time): a take that recorded parks its yes for the next take.
        check(ProjectionHold.mayPark(true, true, false, true), "a recorded take with the switch on keeps its yes");
        check(!ProjectionHold.mayPark(false, true, false, true) && !ProjectionHold.mayPark(true, false, false, true)
                && !ProjectionHold.mayPark(true, true, true, true) && !ProjectionHold.mayPark(true, true, false, false),
                "switch off, nothing recorded, Stop sharing or a newer projection: nothing is kept");
        check(ProjectionHold.HOLD_MS == 15 * 60_000L, "a kept yes ends 15 minutes after the last take");
        check(audio.contains("if (!ProjectionKeep.park(context, projection, recorded, gone)) release(context, projection);")
                && audio.contains("projectionGone = true;") && audio.contains("ProjectionKeep.drop(context)"), "stop() parks or ends; a lost one is never parked; the switch off drops it");
        check(ask.indexOf("ProjectionKeep.take()") > 0 && ask.indexOf("ProjectionKeep.take()") < ask.indexOf("question(context, end, to);"), "a sound take reuses the kept yes before Android asks");
        String askFresh = ask.substring(ask.indexOf("public static void askFresh("));
        check(askFresh.substring(0, askFresh.indexOf("\n    }\n")).contains("ProjectionKeep.drop(context);"), "a fresh question ends any kept yes first");
        check(source(java + "phoneuse/ScreenShare.java").contains("PhoneAudioAsk.askFresh(activity, end,"), "a shared screen always asks fresh (one virtual display per projection)");
        String kept = source(java + "phoneuse/ProjectionKeep.java");
        check(kept.contains("KeepAlive.phoneAudio(app, () -> drop(app));") && kept.contains("main.postDelayed(expiry, HOLD_MS);"), "the notice's End and the hold drop a kept yes");
        String mixed = source(java + "phoneuse/MixedMic.java");
        check(mixed.contains("note.alone(PhoneAudioText.FAILED)") && mixed.contains("note.alone(PhoneAudioText.STOPPED)"), "without the phone's sound the microphone goes on, with one line why");
    }
}
