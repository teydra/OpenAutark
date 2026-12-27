// Owns: the four digits a person types from the other device after they typed a company's nine digits: nine digits name no
// company for certain, so nothing of that pairing counts on this phone, and that device hears nothing more about it, before
// the four are the ones this request made. Three tries; the last wrong one ends the request (PhonePairing tells the other
// device). The pairing's thread waits in passed(), the screen calls type() from its own.
// Never: gives out the digits it waits for – not to a screen, a log or a message – or keeps anything after the end.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

public final class CodeCheck {
    public enum Answer { SAME, AGAIN, ENDED }

    /** The words both kinds of device use here (apps/desktop, apps/ios). */
    public static final String AGAIN = "That is not the code of this request. Look again.";
    public static final String ENDED = "Not the same code. The device that answered is not yours. Try the QR code.";
    static final int TRIES = 3;

    private final String expected;
    private final CompletableFuture<Boolean> done = new CompletableFuture<>();
    private int left = TRIES;

    CodeCheck(String expected) { this.expected = expected; }

    /** What the person typed; anything but four digits is no try. */
    public synchronized Answer type(String digits) {
        String typed = digits == null ? "" : digits.replaceAll("[\\s-]", "");
        if (done.isDone()) return done.join() ? Answer.SAME : Answer.ENDED;
        if (!typed.matches("[0-9]{4}")) return Answer.AGAIN;
        boolean right = MessageDigest.isEqual(typed.getBytes(StandardCharsets.US_ASCII), expected.getBytes(StandardCharsets.US_ASCII));
        if (!right && --left > 0) return Answer.AGAIN;
        done.complete(right);
        return right ? Answer.SAME : Answer.ENDED;
    }

    /** The third try was wrong. */
    public synchronized boolean failed() { return left <= 0; }

    /** The request is over (cancelled, declined, too late): whoever waits in passed() goes on. */
    void end() { done.complete(false); }

    /** Waits at most `ms` until the person typed the right digits; anything else ends in a message. */
    void passed(long ms) throws IOException {
        boolean same;
        try { same = done.get(Math.max(1, ms), TimeUnit.MILLISECONDS); }
        catch (TimeoutException late) { end(); throw new IOException("The four digits were not entered in time. Try again."); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new IOException("Interrupted"); }
        catch (ExecutionException error) { throw new IOException("Cancelled.", error); }
        if (!same) throw new IOException(failed() ? ENDED : "Cancelled.");
    }
}
