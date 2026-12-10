// Owns: host checks of RecordSession – what an input recording keeps (09.12.2026, Stanislaus: "man klickt selbstständig auf
// Start und dann auf Stopp, weil sonst nimmt es alles auf"): nothing before Start, nothing after Stop, nothing after ✕, never a
// touch on the bar; "Try again" clears the take and goes back to Start; on the
// lock screen only the last try (a drawing, or taps up to the confirm key) is kept; a screen that turns off or locks is not a way to end it; one
// recording per phone. Plus, read from the sources (the layer needs Android): the bar window keeps the screen on and sits in
// the accessibility layer that shows over the lock screen, and the recorder never asks whether the screen is on.
// Never: a device test (a finger on a phone checks the feel).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Collections;
import java.util.Map;

public final class RecordSessionTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Map<String, Object> stroke(int n) { return Collections.<String, Object>singletonMap("t", n); }

    /** The strokes (numbered from 0) kept between Start and Stop: d a drawing or swipe, t a tap, k a tap on the confirm key. */
    private static String unlock(boolean locked, String strokes) {
        RecordSession session = new RecordSession();
        session.start();
        for (int i = 0; i < strokes.length(); i++) {
            session.accept();
            session.startsOver(locked, strokes.charAt(i) == 'd', strokes.charAt(i) == 'k');
            session.add(stroke(i));
        }
        session.stop();
        StringBuilder kept = new StringBuilder();
        for (Map<String, Object> s : session.kept()) kept.append(s.get("t"));
        return kept.toString();
    }

    public static void main(String[] args) throws Exception {
        // before Start: the person wakes the phone and swipes up – none of it is a stroke
        RecordSession session = new RecordSession();
        check(session.phase() == RecordSession.Phase.WAITING, "a recording begins waiting for Start");
        check(!session.takes(false), "a touch before Start is not recorded");
        check(!session.accept() && !session.add(stroke(0)) && session.size() == 0, "a stroke before Start is not kept");
        check(!session.stop(), "Stop before Start records nothing");
        check(!session.redo(), "Nochmal before Start has nothing to clear");
        check(session.start() && !session.start(), "Start works once");
        check(session.takes(false), "after Start a touch is a stroke");
        check(!session.takes(true), "a touch on the bar (drag, buttons) is never a stroke");
        check(session.accept() && session.add(stroke(1)) && session.accept(), "strokes between Start and Stop are kept");
        check(session.kept().isEmpty(), "nothing is kept before the person's Stop");
        check(session.stop() && session.phase() == RecordSession.Phase.DONE, "Stop ends the recording");
        check(session.add(stroke(2)), "a stroke the finger finished before Stop is still read after it");
        check(!session.accept() && !session.add(stroke(3)) && !session.takes(false), "a stroke after Stop is not kept");
        check(session.kept().size() == 2 && session.kept().get(0).get("t").equals(1), "Stop keeps exactly the strokes between Start and Stop");
        check(!session.cancel() && !session.timeout() && !session.lost(), "an ended recording cannot end another way");

        // ✕ at any time: nothing saved
        RecordSession before = new RecordSession();
        check(before.cancel() && before.kept().isEmpty() && before.phase() == RecordSession.Phase.CANCELLED, "✕ before Start saves nothing");
        RecordSession during = new RecordSession();
        during.start();
        during.accept(); during.add(stroke(1));
        check(during.cancel() && during.kept().isEmpty() && !during.accept() && !during.add(stroke(2)), "✕ while recording saves nothing");

        // Try again: the take goes and the recording is back at Start, so the next Start reads the screen anew
        RecordSession redo = new RecordSession();
        redo.start();
        redo.accept(); redo.add(stroke(1));
        check(redo.redo() && redo.size() == 0 && redo.phase() == RecordSession.Phase.WAITING, "Try again clears the take and goes back to Start");
        check(!redo.takes(false) && !redo.accept() && !redo.stop(), "back at Start nothing is recorded and there is nothing to stop");
        check(redo.start(), "Start works again after Try again");
        redo.accept(); redo.add(stroke(2));
        redo.stop();
        check(redo.kept().size() == 1 && redo.kept().get(0).get("t").equals(2), "after Try again only the new take is kept");

        // the lock screen: an unlock is one try – a drawing, or a run of taps up to the confirm key
        check(unlock(true, "dd").equals("1"), "a wrong pattern, then the right one: only the right one is kept");
        check(unlock(true, "tttt").equals("0123"), "the taps of a PIN are all kept");
        check(unlock(true, "ttttkttttk").equals("56789"), "a wrong PIN and OK, then the right PIN and OK: only the second run is kept");
        check(unlock(true, "ttk").equals("012"), "the OK that sends the PIN stays in its run");
        check(unlock(true, "dtt").equals("12"), "the swipe up to the keypad is not part of the PIN");
        check(unlock(true, "ddd").equals("2"), "swipe up, wrong pattern, right pattern: the right one");
        check(unlock(false, "ddt").equals("012"), "in an app every stroke is kept (a drawing has several)");
        check(unlock(false, "tktk").equals("0123"), "in an app an OK ends nothing");
        RecordSession after = new RecordSession();
        after.start();
        after.accept(); after.startsOver(true, true, false); after.add(stroke(1));
        after.accept(); after.startsOver(false, true, false); after.add(stroke(2));
        after.stop();
        check(after.kept().size() == 2, "a swipe made after the unlock does not drop the pattern that unlocked");

        // the clock and a lost touch end it with their own reason
        RecordSession late = new RecordSession();
        check(late.timeout() && late.phase() == RecordSession.Phase.TIMEOUT && late.kept().isEmpty(), "the clock ends a recording that never started");
        RecordSession missed = new RecordSession();
        check(!missed.lost(), "a lost touch means something only while recording");
        missed.start();
        check(missed.lost() && missed.phase() == RecordSession.Phase.LOST && missed.kept().isEmpty(), "a lost touch ends it and keeps nothing");

        // the clock: 90 s to tap Start, then a fresh 90 s from Start for Stop (review 09.12.2026) – not one 90 s for both
        RecordSession clock = new RecordSession();
        long sec = 1_000_000_000L;
        clock.arm(0, 90);
        check(clock.leftNanos(89 * sec) > 0 && clock.leftNanos(91 * sec) < 0, "Start has its 90 s from the bar's showing");
        clock.arm(80 * sec, 90); // Start at 80 s
        check(clock.leftNanos(169 * sec) > 0 && clock.leftNanos(171 * sec) < 0, "Stop has a fresh 90 s from Start, not what was left of the first");

        check(!clock.capped(), "a step with its full 90 s is not cut short");
        clock.arm(150 * sec, 90); // Try again, late
        check(clock.leftNanos(179 * sec) > 0 && clock.leftNanos(181 * sec) < 0, "all steps end within two step times: the PC waits no longer");
        check(clock.capped() && clock.secondsLeftInAll(150 * sec) == 30 && clock.secondsLeftInAll(200 * sec) == 0, "a late Try again is cut short, and the time left is known");

        // a screen that turns off, or a keyguard that comes, does not end a recording: the session has no such input at all
        RecordSession locked = new RecordSession();
        locked.start();
        locked.accept(); locked.add(stroke(1));
        check(locked.phase() == RecordSession.Phase.RECORDING && !locked.ended() && locked.size() == 1, "nothing but Stop, ✕, a lost touch and the clock ends it");
        String root = System.getProperty("autark.android");
        String base = root + "/app/src/main/java/com/teydralab/autark/android/phoneuse/";
        String overlay = new String(Files.readAllBytes(Paths.get(base + "RecordOverlay.java")), StandardCharsets.UTF_8);
        String service = new String(Files.readAllBytes(Paths.get(base + "UseService.java")), StandardCharsets.UTF_8);
        int recordAt = service.indexOf("private Map<String, Object> record(long askedSeconds)");
        int recordEnd = service.indexOf("private int watchClicks(boolean on)");
        String record = service.substring(recordAt, recordEnd);
        check(overlay.contains("TYPE_ACCESSIBILITY_OVERLAY"), "the bar sits in the accessibility layer, which shows over the lock screen");
        check(overlay.contains("FLAG_KEEP_SCREEN_ON"), "the bar keeps the screen on while it is up");
        check(overlay.contains("FLAG_SECURE"), "the recording layer stays out of every screenshot");
        check(record.split("session\\.arm\\(", -1).length - 1 == 3, "the clock is armed when the bar shows, at Start and at Try again");
        check(record.contains("session.startsOver(screen.locked && locked(), drawn, tapped >= 0 && RecordRule.confirmKey(rows, tapped))"), "the lock screen rule is applied to each recorded stroke");
        check(record.indexOf("take.set(new RecordTake());") > record.indexOf("public boolean starting()") && record.indexOf("take.set(new RecordTake());") < record.indexOf("public void stroke("), "each Start begins a new take with a fresh screen");
        check(!record.contains("finish.await(seconds"), "no single wait of `seconds` for both steps");
        check(overlay.contains("if (listener.redoAllowed())") && service.contains("return screen != null && !screen.locked;"), "no Try again on the lock screen: a second try there counts against the lock");
        check(overlay.contains("Time is up. Nothing was saved.") && overlay.contains("\"Nothing was saved.\"") && record.contains("overlay.say(true)") && record.contains("overlay.say(false)"), "a timeout or a refusal says so on the phone before the bar goes");
        check(overlay.contains("(listener.redoAllowed() ? \"\" : \" Typed a wrong number? Tap ✕ and start again.\")"), "on the lock screen the bar says what to do after a wrong number on a keypad without OK");
        check(overlay.contains("session.secondsLeftInAll(System.nanoTime())") && record.contains("session.capped()"), "after Try again the bar shows the time left, and a cut-short timeout names the time in all");
        check(record.contains("overlay.saved();") && overlay.contains("\"Saved.\""), "Stop says that it kept the recording");
        check(!record.contains("interactive()") && !record.contains("ACTION_SCREEN_OFF"), "the recorder does not end or refuse for a dark screen");

        // one recording per phone: the second is refused and the first is left alone
        RecordSession first = new RecordSession(), second = new RecordSession();
        check(RecordSession.open(first) && RecordSession.busy(), "the first recording takes the phone's slot");
        first.start();
        check(!RecordSession.open(second), "a second recording while one is open is refused");
        RecordSession.release(second);
        check(RecordSession.busy() && first.phase() == RecordSession.Phase.RECORDING, "the refused call leaves the first recording alone");
        RecordSession.release(first);
        check(!RecordSession.busy() && RecordSession.open(second), "the slot is free again after the first ends");
        RecordSession.release(second);
        System.out.println("RecordSessionTest: " + assertions + " assertions passed");
    }
}
