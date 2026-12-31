// Owns: host checks of RecordSession – what an input recording keeps (09.12.2026, Stanislaus: "man klickt selbstständig auf
// Start und dann auf Stopp, weil sonst nimmt es alles auf"; 21.12.2026, task 2.1.74: Pause/Resume records nothing in between,
// the end button is Save): nothing before Start, nothing in a pause, nothing after Save, nothing after ✕; a stroke made across
// a pause and anything that spoiled the take keep nothing; "Try again" clears the take and goes back to Start; on the lock
// screen only the last try (a drawing, or taps up to the confirm key) is kept; a screen that turns off or locks is not a way to
// end it; one recording per phone. Plus, read from the sources (the windows need Android): no window takes a touch meant for
// the phone – the bar is its own small window, the frame cannot be touched, no trail –, the windows keep the screen on, show
// over the lock screen and allow screenshots, the recorder passes no stroke on and never asks whether the screen is on,
// and the event reader never logs a dot or a label.
// Never: a device test (a finger on a phone checks the feel).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Collections;
import java.util.Map;

public final class RecordSessionTest {
    private static int assertions;
    private static final long SEC = 1_000_000_000L;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Map<String, Object> stroke(int n) { return Collections.<String, Object>singletonMap("t", n); }

    /** The strokes (numbered from 0) kept between Start and Save: d a drawing or swipe, t a tap, k a tap on the confirm key. */
    private static String unlock(boolean locked, String strokes) {
        RecordSession session = new RecordSession();
        session.start(0);
        for (int i = 0; i < strokes.length(); i++) {
            session.startsOver(locked, strokes.charAt(i) == 'd', strokes.charAt(i) == 'k');
            session.add(stroke(i));
        }
        session.stop(SEC);
        StringBuilder kept = new StringBuilder();
        for (Map<String, Object> s : session.kept()) kept.append(s.get("t"));
        return kept.toString();
    }

    private static String read(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    public static void main(String[] args) throws Exception {
        // before Start: the person wakes the phone and swipes up – none of it is recorded
        RecordSession session = new RecordSession();
        check(session.phase() == RecordSession.Phase.WAITING && !session.live(), "a recording begins waiting for Start");
        check(!session.recordedAt(5 * SEC) && session.covered(0, 9 * SEC) == RecordSession.Cover.NONE, "nothing before Start is recorded");
        check(!session.add(stroke(0)) && session.size() == 0, "a stroke before Start is not kept");
        check(!session.stop(SEC), "Save before Start records nothing");
        check(!session.pause(SEC) && !session.resume(SEC), "no pause before Start");
        check(!session.redo(), "Try again before Start has nothing to clear");
        session.spoil(RecordRule.SCROLLED);
        check(session.spoiled() == null, "a scroll before Start spoils nothing");
        check(session.start(10 * SEC) && !session.start(11 * SEC) && session.live(), "Start works once");
        check(!session.recordedAt(9 * SEC) && session.recordedAt(10 * SEC) && session.recordedAt(12 * SEC), "from Start on a touch is recorded");
        check(session.add(stroke(1)) && session.kept().isEmpty(), "nothing is kept before the person's Save");

        // Pause: nothing done meanwhile is recorded, Resume goes on with the same take
        check(session.pause(20 * SEC) && !session.pause(21 * SEC) && session.phase() == RecordSession.Phase.PAUSED && session.live(), "Pause works while recording");
        check(!session.recordedAt(25 * SEC), "a touch in a pause is not recorded");
        check(session.covered(12 * SEC, 18 * SEC) == RecordSession.Cover.ALL, "a stroke before the pause is recorded whole");
        check(session.covered(21 * SEC, 24 * SEC) == RecordSession.Cover.NONE, "a stroke inside the pause is dropped");
        check(session.covered(18 * SEC, 22 * SEC) == RecordSession.Cover.PART, "a stroke into the pause is neither kept nor dropped quietly");
        check(session.resume(30 * SEC) && !session.resume(31 * SEC) && session.phase() == RecordSession.Phase.RECORDING, "Resume works once per pause");
        check(session.recordedAt(31 * SEC) && !session.recordedAt(25 * SEC), "after Resume a touch is recorded again, the pause stays out");
        check(session.covered(28 * SEC, 32 * SEC) == RecordSession.Cover.PART, "a stroke begun in the pause and ended after Resume is a part");
        check(session.size() == 1, "a pause keeps the take");
        check(session.stop(40 * SEC) && session.phase() == RecordSession.Phase.DONE && !session.live(), "Save ends the recording");
        check(!session.recordedAt(41 * SEC) && session.recordedAt(39 * SEC), "after Save nothing more is recorded; what came before still is");
        check(session.add(stroke(2)), "a stroke the person finished before Save is still read after it");
        check(session.kept().size() == 2 && session.kept().get(0).get("t").equals(1), "Save keeps exactly the strokes between Start and Save");
        check(!session.cancel() && !session.timeout() && !session.pause(41 * SEC) && !session.redo(), "an ended recording cannot end another way");
        session.spoil(RecordRule.SCROLLED);
        check(session.spoiled() == null && session.kept().size() == 2, "after Save nothing spoils the saved take here (the watch judges what came late)");

        // Save while paused
        RecordSession paused = new RecordSession();
        paused.start(0);
        paused.add(stroke(1));
        paused.pause(SEC);
        check(paused.stop(2 * SEC) && paused.kept().size() == 1, "Save while paused keeps the take");

        // a spoiled take: the recording stays open and says why, Save keeps nothing
        RecordSession spoiled = new RecordSession();
        spoiled.start(0);
        spoiled.add(stroke(1));
        spoiled.spoil(RecordRule.SCROLLED);
        spoiled.spoil(RecordRule.LONG_PRESS);
        check(RecordRule.SCROLLED.equals(spoiled.spoiled()) && spoiled.live(), "the first reason stays, and the recording stays open");
        spoiled.stop(SEC);
        check(spoiled.kept().isEmpty(), "Save keeps nothing of a spoiled take");
        RecordSession lockedOver = new RecordSession();
        lockedOver.start(0);
        lockedOver.startsOver(true, true, false); lockedOver.add(stroke(1));
        lockedOver.spoil(RecordRule.NO_DOTS);
        check(lockedOver.startsOver(true, true, false) && lockedOver.spoiled() == null, "a new try on the lock screen clears what spoiled the last one");
        lockedOver.add(stroke(2));
        lockedOver.stop(SEC);
        check(lockedOver.kept().size() == 1 && lockedOver.kept().get(0).get("t").equals(2), "the try that unlocked is kept");

        // ✕ at any time: nothing saved
        RecordSession before = new RecordSession();
        check(before.cancel() && before.kept().isEmpty() && before.phase() == RecordSession.Phase.CANCELLED, "✕ before Start saves nothing");
        RecordSession during = new RecordSession();
        during.start(0);
        during.add(stroke(1));
        check(during.cancel() && during.kept().isEmpty() && !during.add(stroke(2)), "✕ while recording saves nothing");
        check(during.covered(0, SEC) == RecordSession.Cover.NONE, "after ✕ nothing is recorded");
        RecordSession pausedOut = new RecordSession();
        pausedOut.start(0);
        pausedOut.pause(SEC);
        check(pausedOut.cancel() && pausedOut.kept().isEmpty(), "✕ while paused saves nothing");

        // Try again: the take goes and the recording is back at Start, so the next Start reads the screen anew
        RecordSession redo = new RecordSession();
        redo.start(0);
        redo.add(stroke(1));
        redo.spoil(RecordRule.TYPED);
        redo.pause(SEC);
        check(redo.redo() && redo.size() == 0 && redo.phase() == RecordSession.Phase.WAITING && redo.spoiled() == null, "Try again, paused too, clears the take and what spoiled it");
        check(!redo.recordedAt(2 * SEC) && !redo.stop(2 * SEC), "back at Start nothing is recorded and there is nothing to save");
        check(redo.start(3 * SEC) && redo.recordedAt(4 * SEC) && !redo.recordedAt(2 * SEC), "Start works again after Try again, without the old pause");
        redo.add(stroke(2));
        redo.stop(5 * SEC);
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
        after.start(0);
        after.startsOver(true, true, false); after.add(stroke(1));
        after.startsOver(false, true, false); after.add(stroke(2));
        after.stop(SEC);
        check(after.kept().size() == 2, "a swipe made after the unlock does not drop the pattern that unlocked");

        // Review of PR 894, S6: a try on the lock screen in a pause – the take no longer holds the last try, so it holds nothing
        RecordSession inPause = new RecordSession();
        check(!inPause.between(SEC), "before Start nothing lies between Start and Save");
        inPause.start(10 * SEC);
        inPause.startsOver(true, true, false); inPause.add(stroke(1)); // a wrong pattern, recorded
        inPause.pause(20 * SEC);
        check(inPause.between(25 * SEC) && !inPause.recordedAt(25 * SEC) && !inPause.between(5 * SEC), "a try in the pause lies between Start and Save, unrecorded");
        inPause.lost(RecordRule.IN_PAUSE, true); // the right pattern, drawn in the pause
        check(inPause.size() == 0 && RecordRule.IN_PAUSE.equals(inPause.spoiled()) && inPause.live(), "the earlier wrong try goes, and the take says why");
        inPause.stop(40 * SEC);
        check(inPause.kept().isEmpty(), "Save after a try in the pause keeps nothing");
        check(inPause.between(39 * SEC) && !inPause.between(41 * SEC), "after Save only what came before it lies between");
        RecordSession saved = new RecordSession();
        saved.start(0);
        saved.startsOver(true, true, false); saved.add(stroke(1));
        saved.stop(SEC);
        saved.lost(RecordRule.IN_PAUSE, true);
        check(saved.kept().size() == 1 && saved.spoiled() == null, "after Save the session changes no more (the watch judges what came late)");
        RecordSession again = new RecordSession();
        again.start(0);
        again.startsOver(true, true, false); again.add(stroke(1));
        again.lost(RecordRule.IN_PAUSE, true);
        check(again.startsOver(true, true, false) && again.spoiled() == null, "a whole try after Resume starts the take anew");
        again.add(stroke(2));
        again.stop(SEC);
        check(again.kept().size() == 1 && again.kept().get(0).get("t").equals(2), "the try after Resume is kept");
        RecordSession pin = new RecordSession();
        pin.start(0);
        pin.startsOver(true, false, false); pin.add(stroke(1)); // digits before the pause
        pin.lost(RecordRule.IN_PAUSE, false); // digits in the pause, no OK yet
        check(!pin.startsOver(true, false, false) && RecordRule.IN_PAUSE.equals(pin.spoiled()), "digits after Resume finish the spoiled PIN, they do not start a new one");
        pin.add(stroke(2));
        pin.startsOver(true, false, true); pin.add(stroke(3)); // OK
        pin.stop(SEC);
        check(pin.kept().isEmpty(), "a PIN typed partly in a pause is not kept");
        RecordSession pinAgain = new RecordSession();
        pinAgain.start(0);
        pinAgain.lost(RecordRule.IN_PAUSE, false);
        pinAgain.startsOver(true, false, true); pinAgain.add(stroke(1)); // OK of the spoiled PIN
        check(pinAgain.startsOver(true, false, false) && pinAgain.spoiled() == null, "after that PIN's OK the next digit starts a new try");
        pinAgain.add(stroke(2));
        pinAgain.startsOver(true, false, true); pinAgain.add(stroke(3));
        pinAgain.stop(SEC);
        check(pinAgain.kept().size() == 2, "the whole PIN after it is kept");

        // the clock ends it with its own reason
        RecordSession late = new RecordSession();
        check(late.timeout() && late.phase() == RecordSession.Phase.TIMEOUT && late.kept().isEmpty(), "the clock ends a recording that never started");
        RecordSession lateAfter = new RecordSession();
        lateAfter.start(0);
        lateAfter.add(stroke(1));
        lateAfter.pause(SEC);
        check(lateAfter.timeout() && lateAfter.kept().isEmpty(), "the clock ends a paused recording too, and keeps nothing");

        // the clock: 90 s to tap Start, then a fresh 90 s from Start for Save (review 09.12.2026) – not one 90 s for both
        RecordSession clock = new RecordSession();
        clock.arm(0, 90);
        check(clock.leftNanos(89 * SEC) > 0 && clock.leftNanos(91 * SEC) < 0, "Start has its 90 s from the bar's showing");
        clock.arm(80 * SEC, 90); // Start at 80 s
        check(clock.leftNanos(169 * SEC) > 0 && clock.leftNanos(171 * SEC) < 0, "Save has a fresh 90 s from Start, not what was left of the first");
        check(!clock.capped(), "a step with its full 90 s is not cut short");
        clock.start(80 * SEC);
        clock.pause(100 * SEC);
        check(clock.leftNanos(169 * SEC) > 0 && clock.leftNanos(171 * SEC) < 0, "a pause does not stop the clock: the PC waits no longer");
        clock.arm(150 * SEC, 90); // Try again, late
        check(clock.leftNanos(179 * SEC) > 0 && clock.leftNanos(181 * SEC) < 0, "all steps end within two step times");
        check(clock.capped() && clock.secondsLeftInAll(150 * SEC) == 30 && clock.secondsLeftInAll(200 * SEC) == 0, "a late Try again is cut short, and the time left is known");

        // a screen that turns off, or a keyguard that comes, does not end a recording: the session has no such input at all
        RecordSession locked = new RecordSession();
        locked.start(0);
        locked.add(stroke(1));
        check(locked.phase() == RecordSession.Phase.RECORDING && !locked.ended() && locked.size() == 1, "nothing but Save, ✕ and the clock ends it");

        String root = System.getProperty("autark.android");
        String base = root + "/app/src/main/java/com/teydralab/autark/android/phoneuse/";
        String overlay = read(base + "RecordOverlay.java");
        String service = read(base + "UseService.java");
        String watch = read(base + "RecordWatch.java");
        String pad = read(base + "PatternPad.java");
        int recordAt = service.indexOf("private Map<String, Object> record(long askedSeconds)");
        int recordEnd = service.indexOf("private void replay(Map<String, Object> args)");
        check(recordAt > 0 && recordEnd > recordAt, "the record section is found");
        String record = service.substring(recordAt, recordEnd);

        // no window takes a touch meant for the phone (task 2.1.74: after Start nothing on the screen reacted)
        check(overlay.contains("static final int BAR_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;"), "touches beside the bar go to the phone");
        check(overlay.contains("static final int FRAME_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;")
                && overlay.contains("TYPE_APPLICATION_OVERLAY, FRAME_FLAGS"), "no touch lands on the frame");
        check(overlay.contains("new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,\n                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, BAR_FLAGS"), "the controls are a window as big as the pill, in every state");
        check(overlay.contains("static final int TEXT_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;") && overlay.contains("TYPE_APPLICATION_OVERLAY, TEXT_FLAGS"), "no touch lands on the text");
        check(!overlay.contains("onInterceptTouchEvent") && !overlay.contains("moveBar"), "nothing is dragged");
        check(!overlay.contains("class Trail") && !overlay.contains("void stroke(") && !overlay.contains("passThrough") && !overlay.contains("getHistorical"), "the bar has no trail and reads no finger");
        check(overlay.split("updateViewLayout\\(", -1).length - 1 == 1 && overlay.contains("windows.updateViewLayout(bar, barParams)"), "only placement changes the pill's window (never to the whole screen)");
        check(!record.contains("dispatchGesture") && !record.contains("passStroke") && !service.contains("private boolean passStroke("), "the recorder passes no stroke on: the phone got it already");
        check(!(service + watch + overlay + pad).contains("setObservedMotionEventSources"), "no touch sampling (API above compileSdk, and a trail of points)");
        // task 2.1.74: the one window that reads a finger is the pad over the lock screen's pattern view, and it replays the try
        check(!(service + watch + overlay).contains("getHistorical") && pad.contains("getHistoricalX(0, i)"), "only the pattern pad reads a finger");
        check(pad.contains("TYPE_APPLICATION_OVERLAY") && pad.contains("params.width = box[2] - box[0];") && pad.contains("params.height = box[3] - box[1];")
                && pad.contains("FLAG_NOT_TOUCH_MODAL"), "the pad is a window exactly over the pattern view's bounds; a touch beside it goes to the phone");
        check(watch.contains("if (start.locked) padLook(padRound);") && watch.contains("session.phase() == RecordSession.Phase.RECORDING && !dots.drawing() && locked.getAsBoolean() ? padView() : null")
                && watch.contains("unlockedAt >= 0) { padDown(); return; }"), "the pad is up only on the lock screen while the take records, and down after the unlock");
        check(pad.contains("PatternGrid.replay(got, grid, box)") && pad.contains("service.dispatchGesture(") && pad.contains("remove();\n        listener.lifted();"),
                "the pad leaves at finger up and its try is replayed through the dots' centres");
        check(pad.contains("if (closed || round != shotRound) return;") && pad.contains("picturesDone = true;\n        shotRound++;") && pad.contains("private void down(MotionEvent event) {\n        state = State.DRAWING;\n        stopPictures();"),
                "the pad takes no pictures from the first touch on, and a picture after it is ignored");
        check(pad.contains("ShotFail.LOCKED stays for every other caller") && service.contains("if (locked() || !interactive()) throw ShotFail.of(ShotFail.Why.LOCKED);"),
                "only the pad's own picture is taken while locked");
        check(watch.contains("if (padHeard(time)) return;") && watch.contains("&& !padHeard(time)) {")
                && watch.contains("RecordRule.PadTry kept = RecordRule.padTry(whole, drawn.size(), screen.locked);\n        if (kept == RecordRule.PadTry.NOTHING) return;")
                && watch.contains("dotsFrom = \"touch\";") && watch.contains("if (screen.locked) triedEnd = end;"),
                "the view's echo of the replay is no second try; a short try keeps nothing (RecordRule.padTry); a kept one is timed by the replay's end");
        // review of PR 910: only a replay that ended whole is kept (F1); a failed look never leaves the pad up (F2); a window
        // that could not be moved is removed (F3); the pad goes off after two tries that left the phone locked (F4)
        check(pad.contains("onCompleted(GestureDescription done) { replayed(got, grid, from, firstNs, endNs, true); }")
                && pad.contains("onCancelled(GestureDescription done) { replayed(got, grid, from, firstNs, endNs, false); }")
                && pad.contains("if (!sent) replayed(got, grid, from, firstNs, endNs, false);")
                && watch.contains("if (kept == RecordRule.PadTry.DROP) {") && watch.contains("lose(true, RecordRule.REPLAY_CUT);"),
                "a cancelled or unsent replay is never the try that unlocked: the take loses what it held");
        check(watch.contains("} catch (RuntimeException failed) { // review of PR 910, F2") && watch.contains("padDown();\n        }\n        later(next, () -> padLook(round));"),
                "a look for the pad that throws takes the pad down, and the looks go on");
        check(pad.contains("catch (RuntimeException gone) { remove(); state = State.HIDDEN; return; }"), "a pad window that could not be moved is removed");
        check(watch.contains("RecordRule.padSpent(padTries, padLast, System.nanoTime())") && watch.contains("tell.accept(RecordRule.PAD_OFF);"),
                "after two pad tries that left the phone locked the pad stays off, and the text window says so");
        check(pad.contains("if (closed) { state = State.HIDDEN; return; }") && pad.contains("if (locked.getAsBoolean()) {"), "no replay after the end or after another unlock");
        check(service.contains("RecordSession.busy() && RecordRule.TOUCHING.contains(op)"), "no touch of the AI mixes into the person's recording");

        // the windows show over the lock screen, keep it on, allow screenshots
        check(overlay.contains("TYPE_APPLICATION_OVERLAY, BAR_FLAGS"), "the bar is the app's window; over the lock screen Overlay puts it into the add-on's frame");
        check(overlay.contains("FLAG_KEEP_SCREEN_ON") && !(overlay + pad).contains("FLAG_SECURE") && overlay.contains("int SHARED ="), "every recording window keeps the screen on and allows screenshots");
        check(!pad.contains("onDraw(") && !pad.contains("drawPath(") && !pad.contains("drawCircle("), "no unlock pattern drawn into screenshots or screen recordings");
        check(service.contains("RecordRule.whileRecording(RecordSession.busy(),\"screenshots\")"), "agent screenshots stay blocked during recording");

        // the bar and the flow
        check(overlay.contains("button(\"Save\", \"Save\", true, listener::stop)") && !overlay.contains("\"Stop\""), "the end button is Save");
        check(overlay.contains("button(\"Resume\", \"Resume\", false, this::resume)") && overlay.contains("button(\"Pause\", \"Pause\", false, this::pause)"), "Pause and Resume on the bar");
        check(overlay.contains("session.pause(System.nanoTime())") && overlay.contains("session.resume(System.nanoTime())") && overlay.contains("tint(GREY)"), "Pause stops the recording at once and shows it");
        check(record.split("session\\.arm\\(", -1).length - 1 == 3, "the clock is armed when the bar shows, at Start and at Try again");
        check(!record.contains("finish.await(seconds"), "no single wait of `seconds` for both steps");
        check(overlay.contains("boolean redo = live && listener.redoAllowed();") && record.contains("return screen != null && !screen.locked;"), "no Try again on the lock screen: a second try there counts against the lock");
        check(overlay.contains("Time is up. Nothing was saved.") && overlay.contains("\"Nothing was saved.\"") && record.contains("overlay.say(true)") && record.contains("overlay.say(false)"), "a timeout or a refusal says so on the phone before the bar goes");
        check(overlay.contains("(redo ? \"\" : \" Typed a wrong number? Tap ✕ and start again.\")"), "on the lock screen the bar says what to do after a wrong number on a keypad without OK");
        check(overlay.contains("session.secondsLeftInAll(System.nanoTime())") && record.contains("session.capped()"), "after Try again the bar shows the time left, and a cut-short timeout names the time in all");
        check(record.contains("overlay.saved();") && overlay.contains("\"Saved.\""), "Save says that it kept the recording");
        check(overlay.contains("This screen gave no readable dots.") || RecordRule.NO_DOTS.equals("This screen gave no readable dots."), "a pattern without dots says so");
        check(record.contains("spoiled = watch.drain();") && record.indexOf("spoiled = watch.drain();") < record.indexOf("strokes = session.kept();"), "the take is sealed before it is read");
        check(record.contains("if (pattern && dotsFrom != null) out.put(\"dotsFrom\", dotsFrom);"), "the answer says where a pattern's dots came from, nothing more");
        check(!record.contains("interactive()") && !record.contains("ACTION_SCREEN_OFF"), "the recorder does not end or refuse for a dark screen");

        // the event reader: never a dot or a label in the log, events only from Start to the end
        for (String line : watch.split("\n")) {
            if (!line.contains("Log.")) continue;
            check(!line.contains("result.dots") && !line.contains("getText") && !line.contains("label") && !line.contains("digit"), "no dot or label in a log line: " + line.trim());
            // Review of PR 894, S4: nor a count that gives the dots' number away
            check(!line.contains("result.events") && !line.contains("result.reads") && !line.contains("result.clean")
                    && (!line.contains("result.why") || line.contains("PatternDots.logged(result.why)")), "no count of dots in a log line: " + line.trim());
        }
        // Review of PR 894: what is saved from the lock screen is the last try, or nothing
        check(watch.contains("if (!source.equals(host) && !follow(source, name, time)) return;"), "S3: a pattern view the keyguard made anew is followed");
        check(watch.contains("if (screen.locked && session.between(result.first)) lose(true);"), "S6: a pattern drawn on the lock screen in a pause loses the take");
        check(watch.contains("if (screen.locked && locked.getAsBoolean() && session.between(time)) {"), "S6: keys of the lock screen typed in a pause lose the take");
        check(watch.contains("if (screen.locked) triedEnd = result.last;"), "S6: a kept pattern try of the lock screen is timed against the unlock");
        // Review 2 of PR 894, F2: the unlock is timed by when the keyguard went, read on a thread that makes no accessibility call.
        int look = watch.indexOf("private void look(");
        String poll = look < 0 ? "" : watch.substring(look, watch.indexOf("\n    }\n", look));
        check(poll.contains("locked.getAsBoolean()") && poll.contains("unlockedAt = now;") && poll.contains("POLL_MS") && poll.contains("if (left <= 1) return;")
                && !poll.contains("rows") && !poll.contains("Node") && !poll.contains("service.") && !poll.contains("refresh()"), "F2: the keyguard poll is light, stops when seen open and is bounded");
        check(watch.contains("RecordRule.unlockRefusal(true, true, RecordRule.unlockedBy(end, at), locked.getAsBoolean())")
                && watch.contains("if (start.locked) startPoll();") && watch.contains("unlockThread.shutdownNow();"), "F2: Save judges when the lock screen went; the poll starts on the lock screen and ends with the watch");
        check(watch.contains("if (screen.locked && RecordRule.afterUnlock(result.first, unlockedAt))"), "F4: a try begun after the unlock is no part of it");
        check(watch.contains("if (at.locked && RecordRule.afterUnlock(time, unlockedAt)"), "F4: a tap after the unlock is the app's, not the lock screen's");
        // F7: a pattern view made anew as another class is followed too.
        check(watch.contains("if (!name.equals(hostClass) && !\"android.view.View\".equals(name) && !name.contains(\"Pattern\")) return;")
                && watch.split("hostClass = name;", -1).length - 1 == 2, "F7: a pattern view of another class is followed, and its class read from then on");
        String body = record.substring(record.indexOf("record(RecordSession session, long seconds)"));
        int guarded = body.indexOf("try {");
        check(guarded > 0 && guarded < body.indexOf("recordWatch = watch;") && guarded < body.indexOf("passThrough(true)") && guarded < body.indexOf("layer.set(overlay);"), "M3: everything the finally undoes is set inside its try");
        String undo = body.substring(body.indexOf("} finally {"));
        check(undo.contains("endRecording = null;") && undo.contains("recordWatch = null;") && undo.contains("watch.close();") && undo.contains("shownBar.close();")
                && undo.contains("shown.passThrough(false)") && undo.contains("button.passThrough(false)"), "M3: the finally ends the watch, the bar and the pass-through");
        check(body.indexOf("watch.unlockRefusal(pattern)") > 0 && body.indexOf("watch.unlockRefusal(pattern)") < body.indexOf("overlay.saved();"), "S1, S6: a lock-screen pattern that did not unlock is refused before Saved shows");
        check(body.indexOf("RecordRule.unlockRefusal(start.locked, pattern, true, lockedAfter)") > body.indexOf("lockedAfter = locked();")
                && body.indexOf("lockedAfter = locked();") > body.indexOf("SystemClock.sleep(700);")
                && body.indexOf("RecordRule.unlockRefusal(start.locked, pattern, true, lockedAfter)") < body.indexOf("out.put(\"dotsFrom\""), "S1: still locked after the pattern – refused, nothing answered");
        // Review 2 of PR 894, F6: the second lock check runs while the bar shows, so a refused take never shows Saved.
        check(body.indexOf("if (stillLocked != null) { overlay.say(false); throw") > 0 && body.indexOf("if (stillLocked != null) { overlay.say(false); throw") < body.indexOf("overlay.saved();")
                && body.indexOf("overlay.saved();") < body.indexOf("} finally {"), "F6: Saved shows only after the phone was seen unlocked");
        int unbind = service.indexOf("public boolean onUnbind(");
        check(unbind > 0 && service.indexOf("if (recording != null) recording.run();", unbind) > unbind && service.indexOf("if (recording != null) recording.run();", unbind) < service.indexOf("return ", unbind)
                && body.contains("endRecording = () -> { unbound.set(true); if (session.cancel()) finish.countDown(); };")
                && body.split("if \\(unbound\\.get\\(\\)\\) throw new UseError\\(\"cancelled\"", -1).length - 1 == 2, "M2: phone use going off ends an open recording, keeping nothing");
        check(watch.contains("if (at == null || sealed) return;"), "no event before Start or after the take was sealed");
        check(watch.contains("info.eventTypes = typesBefore;"), "the recording's events go off again at its end");

        // one recording per phone: the second is refused and the first is left alone
        RecordSession first = new RecordSession(), second = new RecordSession();
        check(RecordSession.open(first) && RecordSession.busy(), "the first recording takes the phone's slot");
        first.start(0);
        check(!RecordSession.open(second), "a second recording while one is open is refused");
        RecordSession.release(second);
        check(RecordSession.busy() && first.phase() == RecordSession.Phase.RECORDING, "the refused call leaves the first recording alone");
        RecordSession.release(first);
        check(!RecordSession.busy() && RecordSession.open(second), "the slot is free again after the first ends");
        RecordSession.release(second);
        System.out.println("RecordSessionTest: " + assertions + " assertions passed");
    }
}
