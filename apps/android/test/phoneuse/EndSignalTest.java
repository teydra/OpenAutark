// Owns: host checks of EndSignal – the PC's end of a run shows the short "done" line in the bubble (task_wz8y4krs; S9
// check 27.11.2026: the bubble went, no "done" came), not for another job, not while a question waits, nothing when the
// bubble is already gone (✕); its German and English line with and without a name; and UseBubble's wiring to it (the
// done and the 2-minute end take the same way, ✕ stays silent, the done line has no buttons). Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class EndSignalTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        check(EndSignal.on(false, true, true) == EndSignal.Outcome.DONE, "the validated owner's end says done");
        check(EndSignal.on(false, true, false) == EndSignal.Outcome.GONE, "idle expiry cannot say done even when a silent partition is not detected yet");
        check(EndSignal.on(true, true, true) == EndSignal.Outcome.IGNORE, "a waiting question stays");
        check(EndSignal.on(true, true, false) == EndSignal.Outcome.IGNORE, "a waiting question stays on the 2-minute end");
        check(EndSignal.on(false, false, true) == EndSignal.Outcome.GONE, "closed by ✕ (not shown): no done");
        duringQuestion();
        check(EndSignal.SHOW_MS >= 1_500 && EndSignal.SHOW_MS <= 3_000, "about 2 s");

        check("✓ Mika is done with your phone".equals(EndSignal.line("Mika")), "English with the name");
        check("✓ The AI is done with your phone".equals(EndSignal.line(null)), "English without a name");

        String bubble = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java");
        check(bubble.contains("void finished() { main.post(() -> end(true)); }"), "the PC's end goes the done way");
        check(bubble.contains("private final Runnable hide = () -> end(false);"), "the 2-minute end has no PC confirmation");
        check(bubble.contains("void close() { main.post(() -> { main.removeCallbacks(hide); if (session != null) rest(); else remove(); }); }"), "✕ closes at once, silently; only the person's own open Moonwalk session keeps the bubble");
        check(bubble.contains("endSignal.ending(question != null, view != null, confirmed)"), "UseBubble asks EndSignal");

        check("No connection to Autark – the AI can't do anything right now".equals(EndSignal.lost(" ")), "English lost line without a name");
        check(!bubble.contains("setAlpha(0.85f)") && bubble.contains("background.setColor(Color.rgb(32, 36, 34));") && !bubble.contains("Color.argb(235"), "opaque bubble");
        check(bubble.contains("if (lost) set(EndSignal.lost(by), \"Pause\");"), "the active line says the link is gone");
        check(!bubble.substring(bubble.indexOf("void active()"), bubble.indexOf("void held()")).contains("lost = false"), "a redraw (including the end of an old step) must not clear the socket loss");
        String link = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java");
        // identity-sync P8: UseLink rides the page's link (PageLink) – its end and its attach answers are the link's own
        String closed = link.substring(link.indexOf("private void down(Side side)"));
        check(link.contains("synchronized (lock) { down(pc); }") && link.contains("down(here);")
                && closed.indexOf("order.clear();") > 0 && closed.indexOf("order.clear();") < closed.indexOf("service.link(side.owner, false)"), "the link's end tells the bar even between steps, and no waiting step survives it");
        check(link.contains("if (!stopped && service != null) service.link(pc.owner, true)")
                && link.indexOf("if (stopped || channel != link.herePeer()) return;") > 0
                && link.indexOf("if (stopped || channel != link.herePeer()) return;") < link.indexOf("service.link(here.owner, true)"), "only this link's attach answer recovers the bar");
        int finish = link.indexOf("private void finish(Side side, String job");
        int worker = link.indexOf("private Object runStep(Side side, UseService service");
        check(finish > 0 && link.indexOf("order.finished(job);", finish) < link.indexOf("service.finished(side.owner", finish)
                && link.indexOf("service.finished(side.owner", finish) < link.indexOf("reply.result(", finish), "validate completion before the reply");
        int received = link.indexOf("private void received(");
        int atOnce = link.indexOf("finish(side, job, over(request), reply); return;", received);
        check(received > 0 && atOnce > received && atOnce < link.indexOf("order.received(job);", received), "done is taken at once, never queued behind its run's steps");
        check(worker > 0 && link.indexOf("if (stopped || service != UseService.current())", worker) < link.indexOf("service.beginStep(side.owner", worker), "only a current step can establish the owner");
        int askDone = bubble.indexOf("void askDone(boolean keep)");
        int flush = bubble.indexOf("if (endSignal.questionClosed()) { end(true); return; }", askDone);
        check(flush > askDone && bubble.indexOf("question = null;", askDone) < flush
                && flush < bubble.indexOf("if (!keep && !shownBeforeQuestion", askDone), "closing the question consumes done before restoring or hiding the old active bar");
        check(bubble.contains("endSignal.stepStarted();\n            by ="), "a stale deferred completion cannot be used with a newer owner's name");
        check(bubble.contains("if (look != Look.DONE) render();"), "link loss does not retract a visible done label");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        check(service.contains("state.link(owner, () ->") && service.contains("shown.linkLost(!up)"), "only the owning link can recover a lost bar on attach");
        check(service.contains("state.finished(new UseState.Run(owner, job), () ->") && service.contains("try { hold.done(); }"), "the wake lock release is guarded by the same owner check as the bubble");
        check(service.contains("if (state.presenting(step)) show();"), "a superseded worker's finally cannot revive the bar");
        // the tab: an opaque strip with a light rim in a 24 × 56 dp touch area
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String tab = button.substring(button.indexOf("private View makeTab()"), button.indexOf("private void toTab("));
        check(button.contains("TAB_W_DP = 24;") && button.contains("TAB_H_DP = 56;") && tab.contains("shape.setStroke(") && tab.contains("shape.setColor(PANEL_BG);") && !tab.contains("setAlpha("), "visible tab");
        check(bubble.contains("main.postDelayed(gone, EndSignal.SHOW_MS)"), "the done line goes after SHOW_MS");
        int done = bubble.indexOf("if (look == Look.DONE) { // only the line");
        check(done > 0 && bubble.indexOf("close.setVisibility(View.GONE)", done) > done
                && bubble.indexOf("primary.setVisibility(View.GONE)", done) > done, "the done line has no Pause and no ✕");
        check(bubble.contains("if (look == Look.DONE) leaveDone(next);"), "a new step in the 2 s brings the active look back");
        System.out.println("EndSignalTest: " + assertions + " assertions passed");
    }

    private static void duringQuestion() {
        Object pc = new Object();
        Object other = new Object();
        UseState state = new UseState();
        UseState.Run ask = new UseState.Run(pc, "ask");
        EndSignal signal = new EndSignal();
        state.step(ask);
        state.present(ask, same -> {});
        state.finished(new UseState.Run(other, "ask"), () -> signal.ending(true, true, true));
        state.finished(new UseState.Run(pc, "other-job"), () -> signal.ending(true, true, true));
        check(state.presenting(ask) && !signal.questionClosed(), "neither a foreign PC nor a different job can latch done");
        check(signal.ending(true, true, false) == EndSignal.Outcome.IGNORE && !signal.questionClosed(), "idle expiry cannot latch done behind a question");
        state.finished(new UseState.Run(pc, "ask"), () ->
                check(signal.ending(true, true, true) == EndSignal.Outcome.IGNORE, "own done leaves the question visible"));
        state.link(pc, () -> { throw new AssertionError("disconnect cannot retract confirmed done"); });
        check(!state.presenting(ask) && !state.inSession(), "closing with yes must not revive the finished job");
        check(signal.questionClosed() && signal.ending(false, true, true) == EndSignal.Outcome.DONE,
                "after done then disconnect, closing the question shows confirmed done rather than the old active bar");
        check(!signal.questionClosed(), "a second close cannot repeat done");
        signal.ending(true, true, true);
        signal.stepStarted();
        check(!signal.questionClosed(), "a new job can supersede the completion still sitting behind a question");
    }

}
