// Owns: what a company's connection (PhoneConnection) has from the public relays (29.12.2026): its PCs are followed there under this
// phone's device key, a removal or a leave that a PC says there is checked and handed on, and a closed PC's helper is woken there too.
// A connection that borrows the link of the one on screen (lender) has the same device key and so shares that one's Found.
// Never: opens a channel (PhoneConnection.openFound), or takes a device in: a new PC comes with the list of a linked one, as before.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.person.Keys;
import com.teydralab.autark.android.person.Signatures;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Function;

final class FoundPcs implements Found.Side {
    /** The finder asks a helper for 30 s and waits 10 s more. */
    private static final long WAKE_MS = 60_000;

    private final PhoneConnection phone;
    private final byte[] seed;
    private final Runnable nudge;
    /** Connections that share this one's Found: they hear of a pipe to one of their PCs too. */
    private final Set<Runnable> sharing = new CopyOnWriteArraySet<>();
    private Found own;
    private FoundPcs shared;
    private boolean front = true, closed;
    private Object followed, guests;

    FoundPcs(PhoneConnection phone, byte[] seed) {
        this.phone = phone;
        this.seed = seed;
        nudge = phone::nudge;
    }

    /** What this connection uses now; null: this phone has no relays. Its PCs are followed from here on. `lender`: whose link it borrows, or null. */
    Found now(PhoneConnection lender) {
        FoundPcs theirs = lender == null || lender == phone ? null : lender.relays;
        Found old = null, way;
        boolean begins;
        synchronized (this) {
            if (closed) return null;
            if (shared != null && shared != theirs) shared.sharing.remove(nudge);
            begins = shared != theirs;
            shared = theirs;
            if (theirs != null) { old = own; own = null; followed = null; }
        }
        if (theirs == null) return mine();
        if (old != null) old.close();
        theirs.sharing.add(nudge);
        way = theirs.mine();
        if (way != null && begins) for (PhoneConnection.Pc pc : phone.pcs()) way.need(pc.fingerprint);
        return way;
    }

    private synchronized Found mine() {
        if (closed) return null;
        if (own == null) {
            own = Found.of(DeviceKey.of(seed), false, this);
            if (own == null) return null;
            PageTexts texts = phone.texts();
            if (texts != null) own.carries(texts.box());
            own.looking(front);
        }
        PhoneConnection.Paired paired = phone.paired();
        List<PhoneConnection.Pc> beside = phone.guests();
        if (paired == followed && beside == guests) return own;
        followed = paired;
        guests = beside;
        Map<String, Object> row = paired.company == null ? null : paired.company.row;
        List<Map<String, Object>> rows = row == null ? null : Collections.singletonList(row);
        List<Found.Peer> peers = new ArrayList<>();
        for (PhoneConnection.Pc pc : beside) if (paired.pcs.stream().noneMatch(one -> one.publicKey.equals(pc.publicKey))) peers.add(new Found.Peer(pc.publicKey, false, null, null));
        for (PhoneConnection.Pc pc : paired.pcs) peers.add(new Found.Peer(pc.publicKey, false, rows, null));
        own.follow(peers);
        return own;
    }

    synchronized boolean hears(String key) { return own != null && own.hears(key); }

    synchronized void front(boolean inFront) {
        front = inFront;
        if (own != null) own.looking(inFront);
    }

    void close() {
        Found old;
        synchronized (this) {
            closed = true;
            old = own;
            own = null;
            if (shared != null) shared.sharing.remove(nudge);
            shared = null;
        }
        if (old != null) old.close();
    }

    // ------------------------------------------------------------------ what the relays bring

    @Override public void ready(String fp) {
        nudge.run();
        for (Runnable each : sharing) each.run();
    }

    /** Between a phone and a PC the phone always makes the connection. */
    @Override public void came(String fp, Pipe pipe) { pipe.close(); }

    @Override public void word(String fp, Map<String, Object> word, Runnable stored) {
        Object entry = word.get("entry");
        if (!"gone".equals(word.get("w")) || !(entry instanceof Map)) { stored.run(); return; } // the company's list comes over the link itself
        @SuppressWarnings("unchecked") Map<String, Object> said = (Map<String, Object>) entry;
        Thread hearing = new Thread(() -> phone.heardGone(fp, said, stored), "autark-found-gone"); // it checks signatures and stores
        hearing.setDaemon(true);
        hearing.start();
    }

    /** A signed removal that names the device `own` (desktop runtime/company/removed.ts). Its signer may be a device this phone does not know. */
    static boolean removes(Map<String, Object> entry, String own) {
        Object key = entry.get("key"), by = entry.get("by"), at = entry.get("at"), sig = entry.get("sig");
        if (!own.equals(key) || !(by instanceof String) || own.equals(by) || !(sig instanceof String) || !(at instanceof Number)) return false;
        return Keys.signedBy(Signatures::fits, (String) by, "wf-removed-v1|" + key + "|" + ((Number) at).longValue() + "|" + by, (String) sig);
    }

    // ------------------------------------------------------------------ waking a closed PC

    /** Asks the helper over the relays; an error in the person's words when none of them answered. Waits: any thread but the main one. */
    void wake(PhoneConnection lender, String wakePub, String name, IOException before) throws IOException {
        Found way = now(lender);
        byte[] key;
        try { key = wakePub == null ? new byte[0] : Crypto.fromB64url(wakePub); } catch (IllegalArgumentException error) { key = new byte[0]; }
        if (way == null || key.length != 32) throw before;
        String helper = Crypto.fingerprint(key), nonce = Crypto.b64url(Crypto.random(18));
        Function<String, Map<String, Object>> body = topic -> Wake.body(seed, helper, topic, way.wall(), nonce);
        CompletableFuture<String> answer = new CompletableFuture<>();
        way.wake(key, body, answer::complete);
        String said;
        try { said = answer.get(WAKE_MS, TimeUnit.MILLISECONDS); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); throw before; }
        catch (ExecutionException | TimeoutException none) { throw before; }
        if ("closed".equals(said)) throw Wake.refused(name);
        if (!"got".equals(said)) throw before;
    }
}
