// Owns: telling a PC of a company that already left this phone the kept wish: one quiet PhoneConnection from the kept
// pairing – no local entrance, no phone use, no question for more companies –, on the first PC that carries it phone.leave
// {at: the time of the wish} for all devices (2.1.118), or phone.forget {gone: the signed goodbye} for this phone alone
// (23.12.2026; a PC from before knows no `gone` and is asked once more without), and how that ended. A PC that says no (one
// from before `at` takes no such parameter) goes to the end of the row, so another PC of the person is asked next.
// While the connection on screen has the same device key, it goes through that one's meeting-server link (`lender`).
// The same quiet connection, asking nothing, looks whether a PC says a company behind the one on screen was left (LeaveLook).
// Never: keeps or wipes the wish (LeaveWishes does), asks two PCs at once, or runs on once `goOn` says no.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

public final class LeaveTeller {
    /** TOLD: a PC took it, or said the person has left; TURNED_AWAY: a PC that was online ended the handshake, as one does
     *  that removed this phone (one that just quits looks the same); LATER: nobody took it. */
    public enum End { TOLD, TURNED_AWAY, LATER }

    /** The answer to a {t:'left'} gets this long to go out before the link ends. */
    public static final long ANSWER_MS = 500;
    private static final long LOOK_MS = 250;

    private final String method;
    private final Map<String, Object> wish;
    private final BooleanSupplier goOn;
    private final Set<String> refused, away;
    private final Object lock = new Object();
    private PhoneConnection link;
    private boolean asking, told, heard, met, over;

    private LeaveTeller(String method, Map<String, Object> wish, BooleanSupplier goOn, Set<String> refused, Set<String> away) {
        this.method = method; this.wish = wish; this.goOn = goOn; this.refused = refused; this.away = away;
    }

    /** Tries until a PC took the wish, every PC said no, or `goOn` ends it; blocks (network: never on Android's main thread).
     *  `alone`: for this phone only; `away` collects the PCs (fingerprints) that turned this phone away;
     *  `lender`: the connection on screen while it has this device key, else null. */
    public static End tell(PhoneConnection.Paired paired, long at, boolean alone, Set<String> away, Supplier<PhoneConnection> lender, BooleanSupplier goOn, Consumer<String> log) {
        Map<String, Object> wish = alone ? Json.map("gone", Proofs.gone(paired, at)) : Json.map("at", at);
        Set<String> refused = new HashSet<>();
        PhoneConnection.Paired next = paired;
        boolean met = false;
        while (goOn.getAsBoolean()) {
            int before = refused.size();
            LeaveTeller one = new LeaveTeller(alone ? "phone.forget" : "phone.leave", wish, goOn, refused, away);
            one.run(next, lender, log);
            if (one.told) return End.TOLD;
            met |= one.met;
            if (refused.size() == before) break;
            next = lastly(paired, refused);
            if (next == null) break;
        }
        return !away.isEmpty() && !met ? End.TURNED_AWAY : End.LATER; // a PC that let this phone in: the company still knows it
    }

    /** One look: `left` hears a {t:'left'} with what answers it (PhoneConnection.onLeft). Ends `linkedMs` after a PC was reached,
     *  after `ms` without one, or once `goOn` says no; blocks as tell does. */
    public static void look(PhoneConnection.Paired paired, long ms, long linkedMs, BooleanSupplier goOn, Consumer<Runnable> left, Consumer<String> log) {
        long[] end = { System.currentTimeMillis() + ms };
        PhoneConnection link = quiet(paired, "look: ", log);
        link.onLinked(() -> end[0] = Math.min(end[0], System.currentTimeMillis() + linkedMs));
        link.onLeft(answer -> { end[0] = System.currentTimeMillis() + linkedMs; left.accept(answer); });
        link.start();
        try { while (System.currentTimeMillis() < end[0] && goOn.getAsBoolean()) Thread.sleep(LOOK_MS); }
        catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        finally { link.stop(); }
    }

    private static PhoneConnection quiet(PhoneConnection.Paired paired, String what, Consumer<String> log) {
        PhoneConnection link = new PhoneConnection(paired, new PhoneConnection.Status() {
            @Override public void changed(String text, boolean connected) {}
            @Override public void log(String line) { log.accept(what + line); }
        });
        link.front(false);
        link.errand();
        return link;
    }

    /** `paired` with the PCs that said no behind the others; null: every one did. */
    private static PhoneConnection.Paired lastly(PhoneConnection.Paired paired, Set<String> refused) {
        List<PhoneConnection.Pc> order = new ArrayList<>(), behind = new ArrayList<>();
        for (PhoneConnection.Pc pc : paired.pcs) (refused.contains(pc.fingerprint) ? behind : order).add(pc);
        if (order.isEmpty()) return null;
        order.addAll(behind);
        return paired.withPcs(order);
    }

    private void run(PhoneConnection.Paired paired, Supplier<PhoneConnection> lender, Consumer<String> log) {
        link = quiet(paired, "leaving: ", log);
        link.through(lender);
        link.onLinked(this::ask);
        link.onLeft(answer -> { answer.run(); synchronized (lock) { told = heard = true; } end(); });
        link.onTurnedAway(pc -> { synchronized (lock) { away.add(pc); } });
        link.start();
        try {
            synchronized (lock) { while (!over && goOn.getAsBoolean()) lock.wait(LOOK_MS); }
            if (heard) Thread.sleep(ANSWER_MS);
        } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        finally { link.stop(); }
    }

    /** The link reached a PC (its loop's thread). */
    private void ask() {
        String pc = link.usedPc();
        if (pc == null || !goOn.getAsBoolean()) return;
        synchronized (lock) {
            met = true;
            if (asking) return;
            asking = !refused.contains(pc);
            if (!asking) { over = true; lock.notifyAll(); return; } // only one that said no is there
        }
        ask(pc, wish);
    }

    private void ask(String pc, Map<String, Object> params) {
        link.pageLink().appCall(method, params, new PageLink.Answer() {
            @Override public void result(Object value) {
                if (!(value instanceof Map) || !Boolean.TRUE.equals(((Map<?, ?>) value).get("ok"))) { no(pc); return; }
                synchronized (lock) { told = true; }
                end();
            }
            @Override public void error(String message, String code) {
                if ("unavailable".equals(code)) synchronized (lock) { asking = false; } // the link went: the next one asks again
                else if (params.containsKey("gone")) ask(pc, Json.map()); // a PC from before takes this phone out without the record
                else no(pc);
            }
        });
    }

    private void no(String pc) {
        synchronized (lock) { if (over) return; refused.add(pc); }
        end();
    }

    private void end() { synchronized (lock) { over = true; lock.notifyAll(); } }
}
