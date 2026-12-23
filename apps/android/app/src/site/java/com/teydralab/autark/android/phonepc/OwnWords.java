package com.teydralab.autark.android.phonepc;

/**
 * What the person reads about a company that lives on this phone: the question before it, the one line while it is set up, and why it
 * stopped. Its page comes from the runtime on this phone, so while that does not run no Settings row can say it – the start screen,
 * the connection line and the notice do, with these words.
 * Owns: the words. Never: decides anything.
 */
final class OwnWords {
    static final String START = "Start without a PC", OPEN = "Open your company on this phone";
    static final String FIRST = "Getting this phone ready…", OPENING = "Opening your company…";
    static final String OFF = "Autark is switched off on this phone. Leave the app and open it again to start it.";
    static final String STOPPED = "Stopped. Start again and it goes on where it was.";
    static final String REFUSED = "Android did not let it start. Try again.";
    static final String SILENT = "Autark on this phone did not answer. Try again.";
    static final String REMOVING = "What was on this phone before is not removed yet. Close Autark, open it again, then try again.";

    private OwnWords() {}

    static String question(int fetchMb, int keepMb) {
        return "Your company then lives on this phone, and only here. Autark sets up a small Linux for it: " + fetchMb + " MB to download now, "
            + keepMb + " MB kept on this phone.";
    }

    /** Before it is deleted. `pcs`: this phone and every other PC in it. */
    static String delete(String name, int pcs) {
        return pcs > 1 ? "Delete “" + name + "” from this phone? Its agents, chats and files here are deleted. What its other PCs do not have yet is gone for good."
            : "Delete “" + name + "”? It exists only on this phone, there is no other copy. Its agents, chats and files are gone for good.";
    }

    /** The one line while it is set up. */
    static String progress(PcRun.Status now) {
        switch (now.state) {
            case SETUP: return now.step == null ? FIRST : "Step " + (now.step.ordinal() + 1) + " of " + LinuxHome.Step.values().length + ": " + step(now.step)
                + (now.total > 0 ? " – " + 100 * now.done / now.total + " %" : "…");
            case ON: return OPENING;
            case AGAIN: return now.why == PcRun.Why.OFFLINE ? "Waiting for a connection…" : now.why == PcRun.Why.HANGS ? "It does not answer – trying once more…" : "That did not work yet – trying again…";
            default: return "Starting Autark on this phone…";
        }
    }

    private static String step(LinuxHome.Step step) {
        switch (step) {
            case DOWNLOAD: return "downloading Linux";
            case UNPACK: return "unpacking it";
            case PACKAGES: return "adding the programs it needs";
            default: return "adding Autark";
        }
    }

    /** Why it stopped for good, and what helps. */
    static String failure(PcRun.Status now) {
        switch (now.why) {
            case SPACE: return "Not enough space on this phone" + (now.needed > 0 ? ": " + mb(now.needed) + " MB are needed, " + mb(now.free) + " MB are free." : ".") + " Make room, then try again.";
            case PROCESSOR: return "This phone's processor cannot run it.";
            case OFFLINE: return "No connection. Try again when there is one.";
            case DOWNLOAD: return "The download did not work: something on this network changes or blocks it. Try another network.";
            case PACKAGES: return "The programs it needs could not be added. Try again later.";
            case KEY: return "This phone cannot open the key to your company's data. Nothing was deleted. Restart the phone, then open Autark again.";
            case HANGS: return "It started and then did nothing more. Restart the phone and try again. A phone with a changed Android may not be able to run it.";
            case KILLED: return "Android keeps ending it. Close other apps, and on Android 14 or newer also turn on “Disable child process restrictions” in Developer options. Then open Autark again.";
            default: return "Autark stopped on this phone. Open the app again to try once more.";
        }
    }

    private static long mb(long bytes) { return (bytes + 999_999) / 1_000_000; }
}
