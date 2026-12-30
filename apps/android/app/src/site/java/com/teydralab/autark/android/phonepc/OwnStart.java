package com.teydralab.autark.android.phonepc;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import com.teydralab.autark.android.pair.DeviceMark;
import com.teydralab.autark.android.pair.PairScreens;
import com.teydralab.autark.android.relay.OnThisPhone;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.IOException;
import java.util.function.Consumer;

/**
 * "Start without a PC": the phone's PC with a company of its own, from the tap on the start screen to the finished pairing. That one
 * goes to the app as a typed Company ID's does (pair/PairRun), and from then on it is a company like any other whose PC is this phone.
 * Set up once it stays: an app that ended in the middle goes on at the next tap, as the same phone (the kept seed); only Cancel before
 * anybody was in there takes it away again. Its data is the only copy, so nothing but the person's yes to Delete removes it later
 * (host.remove); a company that left the app in any other way can be opened again from the start screen.
 * Owns: that way in, the kept marks of an own company (PhonePc's prefs), and telling relay/OnThisPhone where its PC is.
 * Never: keeps or logs the runtime's answer (OwnCompany), or pairs a second way.
 */
final class OwnStart {
    /** An own company; its PC's fingerprint; what the phone asks for its place with, until the app has the pairing; the person has been in there; and wants it deleted. */
    static final String OWN = "own", PC = "pc", SEED = "seed", KEPT = "kept", AGREED = "agreed";
    /** The runtime answers from what it has at hand; this is for one that hangs. */
    private static final long ANSWER_MS = 60_000;

    /** One start screen that waits. All of it on the main thread; the run's threads only read `started` and `asked`. */
    private static final class Opening {
        final Context app;
        final Consumer<PhoneConnection.Paired> done;
        final PhoneConnection.Pairing screen = new PhoneConnection.Pairing(); // cancelled: that screen is gone, another may be there
        volatile OwnCompany asked;
        volatile boolean started;
        boolean waited, sent;
        int asks;
        Opening(Context app, Consumer<PhoneConnection.Paired> done) { this.app = app; this.done = done; }
    }

    private volatile Opening opening;
    /** The PC that runs now, once it is known, and its port on 127.0.0.1 (0: none yet). */
    private String pc;
    private int port;

    private final HostedPc host;
    OwnStart(HostedPc host) { this.host = host; }

    static boolean own(SharedPreferences kept) { return kept.getBoolean(OWN, false); }
    /** Begun, and nobody was ever in it. */
    static boolean unfinished(SharedPreferences kept) { return own(kept) && !kept.getBoolean(KEPT, false); }
    /** One to open again: somebody was in it, and no Delete is still clearing it. */
    static boolean here(SharedPreferences kept) { return own(kept) && !unfinished(kept) && !kept.getBoolean(HostedPc.REMOVING, false); }
    boolean opening() { return opening != null; }

    /** The question before the first download; a company that is here already opens without one. */
    static void ask(Activity activity, int fetchMb, int keepMb, Runnable yes) {
        new AlertDialog.Builder(activity).setTitle(OwnWords.START).setMessage(OwnWords.question(fetchMb, keepMb))
            .setNegativeButton("Cancel", null).setPositiveButton("Start", (dialog, which) -> yes.run()).show();
    }

    /** Main thread, with the waiting screen up. `done` gets the pairing, or null after PairScreens.failed said why – never before this returned. */
    PhoneConnection.Pairing start(Context context, Consumer<PhoneConnection.Paired> done) {
        Opening next = new Opening(context.getApplicationContext(), done);
        opening = next;
        PairScreens.status(OwnWords.FIRST);
        HostedPc.MAIN.post(() -> open(next));
        return next.screen;
    }

    private void open(Opening mine) {
        if (opening != mine) return;
        if (mine.screen.cancelled()) { opening = null; return; }
        if (!host.running() && !mine.waited) { // a removal, or a run on its way out, ends first: its last word is not this one's
            mine.waited = true;
            host.WORK.execute(() -> HostedPc.MAIN.post(() -> open(mine)));
            return;
        }
        SharedPreferences kept = host.prefs(mine.app);
        if (kept.getBoolean(HostedPc.REMOVING, false) || (kept.contains(HostedPc.COMPANY) && !own(kept))) { fail(mine, OwnWords.REMOVING); return; }
        String seed = kept.getString(SEED, null);
        OwnCompany asked = new OwnCompany(seed, seed == null ? null : kept.getString(HostedPc.PHONE, null), (Build.MANUFACTURER + " " + Build.MODEL).trim(), DeviceMark.of(mine.app));
        kept.edit().putBoolean(OWN, true).putBoolean(HostedPc.ON, true).putString(SEED, asked.seed).putString(HostedPc.PHONE, asked.device).commit();
        mine.asked = asked;
        mine.started = true;
        if (host.running()) heard(mine, host.last()); // an earlier screen's, still at it
        else if (!host.start(mine.app)) fail(mine, OwnWords.REFUSED);
    }

    /** A run begins: what it is a PC of, and that it cannot be dialed yet. (These hold the class: the port and the PC come on two threads.) */
    synchronized void began(Context app) {
        SharedPreferences kept = host.prefs(app);
        port = 0;
        pc = own(kept) ? kept.getString(PC, null) : null;
        if (pc != null) OnThisPhone.at(pc, 0);
    }

    synchronized void peer(int now) {
        port = now;
        if (pc != null) OnThisPhone.at(pc, now);
    }

    private synchronized void known(String its) {
        pc = its;
        OnThisPhone.at(its, port);
    }

    private synchronized void place(PcRun.Status status) {
        if (pc == null) return;
        if (status.state == PcRun.State.OFF) OnThisPhone.stopped(pc, OwnWords.OFF);
        else if (status.state == PcRun.State.FAILED) OnThisPhone.stopped(pc, OwnWords.failure(status));
        else OnThisPhone.at(pc, port);
    }

    /** Each word of the run, on its thread. `news`: worth a new line. */
    void said(PcRun.Status status, boolean news) {
        place(status);
        Opening mine = opening;
        if (mine != null && mine.started && news) HostedPc.MAIN.post(() -> heard(mine, status));
    }

    private void heard(Opening mine, PcRun.Status status) {
        if (opening != mine) return;
        if (status.state == PcRun.State.FAILED) { fail(mine, OwnWords.failure(status)); return; }
        if (status.state == PcRun.State.OFF) { fail(mine, OwnWords.STOPPED); return; } // Stop in the notice, or Android ended the service
        if (status.state != PcRun.State.ON) mine.sent = false; // a runtime that starts again is asked again
        else if (!mine.sent) {
            if (mine.screen.cancelled()) { fail(mine, null); return; } // its screen went without a Cancel: ready for the next tap
            mine.sent = true;
            int ask = ++mine.asks; // a runtime that started again has its own time to answer
            host.tell((run) -> run.phone(mine.asked.asks()));
            HostedPc.MAIN.postDelayed(() -> { if (opening == mine && mine.sent && mine.asks == ask) fail(mine, OwnWords.SILENT); }, ANSWER_MS);
        }
        if (!mine.screen.cancelled()) PairScreens.status(OwnWords.progress(status));
    }

    /** The runtime's answer, on the run's thread. */
    void grant(Context context, String line) {
        Opening mine = opening;
        if (mine == null || mine.asked == null) return;
        try {
            OwnCompany.Seat seat = mine.asked.answer(line, host.prefs(context).getString(PC, null));
            HostedPc.MAIN.post(() -> seated(mine, seat));
        } catch (IOException why) { HostedPc.MAIN.post(() -> { if (opening == mine) fail(mine, why.getMessage()); }); }
    }

    private void seated(Opening mine, OwnCompany.Seat seat) {
        if (opening != mine) return;
        if (mine.screen.cancelled()) { fail(mine, null); return; }
        opening = null;
        // Before the app takes the pairing: from here on it is somebody's company, and only their yes deletes it.
        host.prefs(mine.app).edit().putBoolean(KEPT, true).putString(PC, seat.pc).putString(HostedPc.PHONE, seat.paired.deviceId).commit();
        known(seat.pc);
        mine.done.accept(seat.paired);
    }

    /** It stops, and what is there stays for the next try. `why` null: nobody is looking. */
    private void fail(Opening mine, String why) {
        opening = null;
        host.off(mine.app);
        if (mine.screen.cancelled()) return;
        PairScreens.failed(why);
        mine.done.accept(null);
    }

    /** Android refused the service (PhonePcService): no run will say anything. */
    void refused() {
        Opening mine = opening;
        if (mine != null && mine.started) fail(mine, OwnWords.REFUSED);
    }

    /** The person's Cancel on the waiting screen. */
    void dropped(Context context) {
        Opening mine = opening;
        if (mine == null || mine.screen.cancelled()) return; // that wait was another one's
        opening = null;
        if (unfinished(host.prefs(context))) host.remove(context); else host.off(context);
    }

    /** The app keeps `paired` as its company `id`; it is this phone's own when this phone's PC is in it. */
    void added(Context context, String id, PhoneConnection.Paired paired) {
        SharedPreferences kept = host.prefs(context);
        String its = own(kept) ? kept.getString(PC, null) : null;
        if (its == null || id == null) return;
        for (PhoneConnection.Pc one : paired.pcs) if (one.fingerprint.equals(its)) {
            kept.edit().putString(HostedPc.COMPANY, id).putBoolean(HostedPc.ON, true).putBoolean(KEPT, true).remove(SEED).remove("founder").remove(AGREED).commit();
            WorkFiles.changed(context);
            return;
        }
    }

    /** The company left the app without the person's yes to delete it (another device removed this phone): it stops, and stays here. */
    void leftBehind(Context context) {
        host.prefs(context).edit().remove(HostedPc.COMPANY).commit();
        WorkFiles.changed(context);
        host.off(context);
    }

    /** It is removed. */
    synchronized void gone() { if (pc != null) OnThisPhone.gone(pc); pc = null; port = 0; }
}
