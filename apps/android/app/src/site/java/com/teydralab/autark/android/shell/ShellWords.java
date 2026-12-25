package com.teydralab.autark.android.shell;

/**
 * The sentences of the page "Full access" (ShellSetup) that depend on how things stand.
 * Owns: which one is true when, and what the person does next. Never: a cause the app only guesses, or Android (the host test reads it).
 */
final class ShellWords {
    static final String AWAY = "Autark is not connected with this company right now. Open Autark, wait until it is, then come back and tap Turn on.";
    static final String OTHER = "Another company is open in Autark right now. Open this one there, then come back and tap Turn on.";

    /** The way without a fingerprint (ShellTwoSteps). */
    static final String WITHOUT = "Turn on without a fingerprint", HOLD = "Hold to turn on";
    static final String FIRST = "This phone has no screen lock, so Android cannot ask you for it. Should this company's agents get the rights named above?";
    static final String SECOND = "Keep a finger on the button for three seconds, or hold down a volume key. Only a hand on this phone can do that, no agent.";
    static final String EARLY = "Keep holding for three seconds.";
    static final String NO_HAND = "That was not a touch on the phone itself. Hold down one of its volume keys for three seconds instead.";
    /** From late Android 16 on a finger reaches apps like an agent's while one is on, and TalkBack keeps the volume keys to itself. */
    static final String READER = "A screen reader is on, so Android does not show Autark that it is you. Turn it off for a moment, hold down one volume key for three seconds, then turn it on again.";
    static final String LATE = "That took more than two minutes. Please start again.";
    static final String AGENT = "An agent is using this phone, so nothing was turned on. Please start again when it is done.";

    private ShellWords() { }

    static String holding(int left) { return "Keep holding… " + left; }

    /** What went wrong with the person's own tap. */
    static String failed(Throwable broken) {
        if (broken instanceof AdbFailure) switch (((AdbFailure) broken).kind) {
            case TOO_OLD: return "This needs Android 12 or newer.";
            case NOT_THERE: return broken.getCause() instanceof SecurityException ? "Autark did not find Wireless debugging. Check that it is switched on and that the phone is on Wi-Fi."
                : "Wireless debugging did not come on. Connect the phone to Wi-Fi and try again.";
            case SILENT: return "The phone's debugging did not answer. Check that Wireless debugging is switched on and that the phone is on Wi-Fi, then try again.";
            case NOT_PAIRED: return "Android does not know Autark any more. Please pair it again.";
            case KEY: return "The phone's key store did not answer. Restart the phone and try again.";
            default: break;
        }
        return "The phone's debugging did not answer. Please try again.";
    }

    /** `leftOn`: the person switched wireless debugging on for this, and no helper is there to switch it off: only they can. */
    static String failed(Throwable broken, boolean leftOn) {
        if (!leftOn) return failed(broken);
        AdbFailure.Kind kind = broken instanceof AdbFailure ? ((AdbFailure) broken).kind : null;
        if (kind == AdbFailure.Kind.NOT_PAIRED || kind == AdbFailure.Kind.KEY) return failed(broken) + " Wireless debugging is still on. If you stop here, switch it off in Android's settings.";
        return "It did not work. Wireless debugging is still on: tap Connect to try again, or switch it off in Android's settings.";
    }

    /** Set up, and not running: Connect stands below. A restart is the usual end of it, not the only one. */
    static String idle(int sdk, ShellWhy why) {
        if (sdk < 33) return "A restart ends it. On Wi-Fi, tap Connect. If Android asks, tap Allow.";
        if (why == ShellWhy.SETUP) return "Debugging is off on this phone. On Wi-Fi, tap Connect to switch it on again.";
        if (why == ShellWhy.SILENT) return "The phone's debugging does not answer. On Wi-Fi, check that Wireless debugging is switched on, then tap Connect.";
        if (why == ShellWhy.LOST) return "Android starts it, but it does not come up. On Wi-Fi, tap Connect. If that does not help, restart the phone.";
        if (why == ShellWhy.ELSEWHERE) return "It is not allowed on this Wi-Fi yet. Tap Connect. If Android asks, tap Allow. From then on it comes back by itself here too.";
        return "A restart ends it. It comes back by itself on a Wi-Fi where you used it before. On another one, tap Connect.";
    }

    /** While it runs: what the next restart will ask of the person, and what they will see. */
    static String on(int sdk, boolean byHand) {
        if (sdk < 33) return "After a restart Android asks you once: come back here on Wi-Fi and tap Connect.";
        if (byHand) return "After a restart this version of Android needs you once: come back here on Wi-Fi, tap Open Wireless debugging and switch it on. Autark connects by itself and switches it off again.";
        return "After a restart it comes back by itself, as soon as the phone is on this Wi-Fi. Wireless debugging goes on for a few seconds then, and off again.";
    }

    /** `byHand`: this Android refuses every app the switch; otherwise it is only that the app does not hold the right to it now. */
    static String hand(boolean byHand) {
        return (byHand ? "Android lets only you switch on Wireless debugging." : "Autark needs you to switch on Wireless debugging once more.")
            + " On Wi-Fi: open it and switch it on. Autark connects, brings you back here and switches it off again. If nothing happens, come back here and tap Connect.";
    }

    /** Under "Turn on": why it did not go through or cannot now, and what Autark still holds. `away`: AWAY, OTHER or null; `owed`: ShellReturn.owed. Empty when there is nothing to say. */
    static String off(String refusal, String away, ShellGiveBack owed) {
        String first = away == null ? refusal : away, then = owed == null ? null : owed(owed);
        return first == null ? then == null ? "" : then : then == null ? first : first + "\n\n" + then;
    }

    private static String owed(ShellGiveBack owed) {
        switch (owed) {
            case LATE: return "Autark is still giving back what it was allowed on this phone. That can take a few minutes.";
            case DONE: return "Autark still holds one Android permission from before, to change settings, and cannot give it back by itself. It goes when you set up full access and turn it off again, or when you remove Autark.";
            default: return "Autark still holds one Android permission from before, to change settings. It gives it back by itself on a Wi-Fi where you used full access; Wireless debugging may go on there for a few seconds. You do not need to do anything.";
        }
    }
}
