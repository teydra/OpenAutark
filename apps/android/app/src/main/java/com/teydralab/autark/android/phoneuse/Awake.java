// Owns: the two wake locks of phone use (25.11.2026, owner: the AI should reach and wake the phone while it is closed).
// `reach` keeps the processor awake after the screen went off (AwakeRule), so the connection to the PC answers – without
// it the S918B dropped out of phone.status right after the screen went off. `lit` keeps a screen the AI woke (phone.act
// press wakeup, WakeActivity) on between its steps, or under the black cover until Relock ends it. Both end by themselves; UseService starts and stops this with the service.
// `seen` begins the phone's own display time anew for the person who is given it (key show).
// Never: turns the screen on by itself, or holds anything while phone use is not agreed.
package com.teydralab.autark.android.phoneuse;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.PowerManager;

final class Awake {
    private final Context context;
    private final PowerManager.WakeLock reach;
    private final PowerManager.WakeLock lit;
    private final PowerManager.WakeLock seen;
    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent intent) {
            String action = intent.getAction();
            if (Intent.ACTION_SCREEN_ON.equals(action)) release(reach); // the screen keeps the processor awake itself
            else if (Intent.ACTION_SCREEN_OFF.equals(action)) { release(lit); hold(); }
            else if (!PhoneReport.lit(context)) hold(!Intent.ACTION_POWER_DISCONNECTED.equals(action) && charging()); // the cable came or went with the screen off; just pulled, Android may still call it charging
        }
    };

    @SuppressWarnings("deprecation") // SCREEN_DIM_WAKE_LOCK and SCREEN_BRIGHT_WAKE_LOCK: the one way a service keeps a lit screen on
    Awake(Context context) {
        this.context = context;
        PowerManager power = context.getSystemService(PowerManager.class);
        reach = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:phone-use");
        reach.setReferenceCounted(false);
        lit = power.newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK, "autark:phone-use-screen");
        lit.setReferenceCounted(false);
        seen = power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ON_AFTER_RELEASE, "autark:phone-use-given");
        seen.setReferenceCounted(false);
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_POWER_CONNECTED);
        filter.addAction(Intent.ACTION_POWER_DISCONNECTED);
        context.registerReceiver(screen, filter); // system broadcasts only: no export flag needed
        if (!PhoneReport.lit(context)) hold();
    }

    /** A step of the AI: reachable for the next one, and a screen it woke stays on. */
    void step() {
        if (!PhoneReport.lit(context)) hold();
        if (lit.isHeld()) lit.acquire(AwakeRule.LIT_MS);
    }

    /** The AI just woke the screen: it stays on until the run is done or AwakeRule.LIT_MS pass without a step. */
    void keepLit() { lit.acquire(AwakeRule.LIT_MS); }

    /** Under the black cover (Relock) the display stays on until Relock ends it; `ms` is only its own end if that never comes. */
    void keepLit(long ms) { lit.acquire(ms); }

    /** The AI's run is over: the screen follows the phone's own timeout again. */
    void done() { release(lit); }

    /** The person gets the phone now. Under the AI's hold its display time ran out unseen, so just letting go would turn the
     *  display off in their hand: a moment of full light, and from its end Android counts the display time from the start. */
    void letSee() {
        seen.acquire(AwakeRule.SEEN_MS);
        release(lit);
    }

    /** The processor is kept up for the PC right now, whatever the phone would do by itself. */
    boolean reaches() { return reach.isHeld(); }

    void close() {
        try { context.unregisterReceiver(screen); } catch (IllegalArgumentException gone) { /* never registered */ }
        release(lit);
        release(seen);
        release(reach);
    }

    private void hold() { hold(charging()); }

    private void hold(boolean charging) {
        if (!UseConsent.agreed(context)) return;
        if (new java.io.File(context.getFilesDir(), "soon").exists() && !new java.io.File(context.getFilesDir(), "holds").exists()) { reach.acquire(7_000); return; } // THROWAWAY (ci/nap-proof-*): as WakeNap.soon
        reach.acquire(AwakeRule.reach(charging));
    }

    private boolean charging() {
        BatteryManager battery = context.getSystemService(BatteryManager.class);
        return battery != null && battery.isCharging();
    }

    private static void release(PowerManager.WakeLock lock) { if (lock.isHeld()) lock.release(); }
}
