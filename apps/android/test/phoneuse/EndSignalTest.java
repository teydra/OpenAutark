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
        check(EndSignal.on("j1", "j1", false, true, false, true) == EndSignal.Outcome.DONE, "its own job's end says done");
        check(EndSignal.on(null, "j1", false, true, false, false) == EndSignal.Outcome.GONE, "idle expiry cannot say done even when a silent partition is not detected yet");
        check(EndSignal.on("j1", null, false, true, false, true) == EndSignal.Outcome.DONE, "a bubble without a job says done");
        check(EndSignal.on("j2", "j1", false, true, false, true) == EndSignal.Outcome.IGNORE, "another job's end changes nothing");
        check(EndSignal.on("j1", "j1", true, true, false, true) == EndSignal.Outcome.IGNORE, "a waiting question stays");
        check(EndSignal.on(null, "j1", true, true, false, false) == EndSignal.Outcome.IGNORE, "a waiting question stays on the 2-minute end");
        check(EndSignal.on("j1", "j1", false, false, false, true) == EndSignal.Outcome.GONE, "closed by ✕ (not shown): no done");
        check(EndSignal.SHOW_MS >= 1_500 && EndSignal.SHOW_MS <= 3_000, "about 2 s");

        check("✓ Mika ist fertig mit dem Handy".equals(EndSignal.line(true, "Mika")), "German with the name");
        check("✓ Mika is done with your phone".equals(EndSignal.line(false, "Mika")), "English with the name");
        check("✓ Die KI ist fertig mit dem Handy".equals(EndSignal.line(true, null)), "German without a name");
        check("✓ Die KI ist fertig mit dem Handy".equals(EndSignal.line(true, "  ")), "a blank name is no name");
        check("✓ The AI is done with your phone".equals(EndSignal.line(false, null)), "English without a name");

        String bubble = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java");
        check(bubble.contains("void finished(String forJob) { main.post(() -> end(forJob, true)); }"), "the PC's end goes the done way");
        check(bubble.contains("private final Runnable hide = () -> end(null, false);"), "the 2-minute end has no PC confirmation");
        check(bubble.contains("void close() { main.post(() -> { main.removeCallbacks(hide); remove(); }); }"), "✕ closes at once, silently");
        check(bubble.contains("EndSignal.on(forJob, job, question != null, view != null, lost, confirmed)"), "UseBubble asks EndSignal");

        check(EndSignal.on(null, "j1", false, true, true, false) == EndSignal.Outcome.GONE, "detected loss: expiry hides the bar silently");
        check(EndSignal.on("j1", "j1", false, true, true, true) == EndSignal.Outcome.GONE, "a queued end after detected loss says no done");
        check(EndSignal.on("j1", "j1", false, true, false, true) == EndSignal.Outcome.DONE, "a confirmed end after reconnect works as before");
        check("Keine Verbindung zum PC – Mika kann gerade nichts tun".equals(EndSignal.lost(true, "Mika")), "German lost line");
        check("No connection to your PC – the AI can't do anything right now".equals(EndSignal.lost(false, " ")), "English lost line without a name");
        check(!bubble.contains("setAlpha(0.85f)") && bubble.contains("background.setColor(Color.rgb(32, 36, 34));") && !bubble.contains("Color.argb(235"), "opaque bubble");
        check(bubble.contains("if (lost) set(EndSignal.lost(german, by), \"Pause\");"), "the active line says the link is gone");
        check(!bubble.substring(bubble.indexOf("void active()"), bubble.indexOf("void held()")).contains("lost = false"), "a redraw (including the end of an old step) must not clear the socket loss");
        String link = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java");
        String closed = link.substring(link.indexOf("private void channelClosed("));
        check(closed.indexOf("source != channel") < closed.indexOf("socket = null") && closed.contains("service.link(this, false)"), "only the current channel's close tells the bar even between steps");
        check(link.contains("void text(String text) { frame(this, text); }") && link.contains("!current(source) || source.attachId < 0 ||"), "old frames and attach responses cannot recover the bar");
        int step = link.indexOf("private void handle(Channel source");
        check(step > 0 && link.indexOf("if (!current(source)) return;", step) < link.indexOf("service.stepFrom(this)", step)
                && link.indexOf("service.stepFrom(this)", step) < link.indexOf("deadline.run(", step), "only a current step can establish the owner");
        check(link.contains("service.link(this, true);") && bubble.contains("if (stepLink == link) setLinkLost(gone)"), "only the owning link can recover a lost bar on attach");
        check(bubble.contains("if (gone && look == Look.DONE) remove();"), "loss clears a done label that was already visible");
        check(link.contains("now - last >= SILENT_MS") && link.contains("try { channelClosed(source); } finally { ws.kill(); }"), "a silent partition gets a bounded close");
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
}
