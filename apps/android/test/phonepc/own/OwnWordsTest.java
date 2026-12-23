// Owns: what a person reads about a company on this phone: the size before the download, a line for every state of the run and a
// sentence for every reason it stops, and that Delete names the company and says there is no other copy.
// Never: the screens that show it (they need Android).
package com.teydralab.autark.android.phonepc;

public final class OwnWordsTest {
    private static int checks;

    public static void main(String[] args) {
        String question = OwnWords.question(45, 125);
        check(question.contains("45 MB") && question.contains("125 MB") && question.contains("only here"), "the question names both sizes: " + question);

        for (PcRun.State state : PcRun.State.values()) plain(OwnWords.progress(PcRun.Status.of(state)));
        for (LinuxHome.Step step : LinuxHome.Step.values()) {
            String line = OwnWords.progress(new PcRun.Status(PcRun.State.SETUP, PcRun.Why.NONE, step, 42, 100, 0, 0, 0, null));
            plain(line);
            check(line.startsWith("Step " + (step.ordinal() + 1) + " of " + LinuxHome.Step.values().length) && line.endsWith("42 %"), "where it is: " + line);
        }
        String unknown = OwnWords.progress(new PcRun.Status(PcRun.State.SETUP, PcRun.Why.NONE, LinuxHome.Step.PACKAGES, 0, 0, 0, 0, 0, null));
        check(!unknown.contains("%"), "no percent of an unknown size: " + unknown);

        for (PcRun.Why why : PcRun.Why.values()) plain(OwnWords.failure(failed(why, 0, 0)));
        String space = OwnWords.failure(failed(PcRun.Why.SPACE, 300_000_000L, 120_400_000L));
        check(space.contains("300 MB are needed") && space.contains("121 MB are free"), "space in MB: " + space);
        check(OwnWords.failure(failed(PcRun.Why.KEY, 0, 0)).contains("Nothing was deleted"), "an unreadable key frightens nobody");

        check(OwnWords.failure(failed(PcRun.Why.KILLED, 0, 0)).contains("Developer options"), "what helps against Android's limit is named");

        String only = OwnWords.delete("Hees Bau", 1), more = OwnWords.delete("Hees Bau", 2);
        check(only.contains("Hees Bau") && only.contains("no other copy"), "the only copy is named as that: " + only);
        check(more.contains("Hees Bau") && !more.contains("no other copy"), "with another PC it is not the only copy: " + more);
        System.out.println("OwnWordsTest: " + checks + " checks passed.");
    }

    private static PcRun.Status failed(PcRun.Why why, long needed, long free) {
        return new PcRun.Status(PcRun.State.FAILED, why, null, 0, 0, needed, free, 0, "a detail for the log");
    }

    /** One short line in plain words: no name of the code's, no detail meant for a log. */
    private static void plain(String line) {
        check(line != null && line.length() > 8 && line.length() < 170 && !line.contains("null") && !line.contains("a detail") && !line.contains("_"), "plain: " + line);
    }

    private static void check(boolean condition, String what) {
        checks++;
        if (!condition) throw new AssertionError(what);
    }
}
