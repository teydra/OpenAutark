// The second way to a screen that stays apart from the person's (2.1.98, 22.12.2026, seen on a Galaxy S23 Ultra with Android 17).
// Since Android 16's later releases a phone may keep all virtual displays in the person's own screen group, whatever they ask
// for (LogicalDisplayMapper, flag separate_timeouts); such a screen would go dark and lock with the person's, or keep theirs
// awake. A display of a "virtual device", which Android has for sending apps to a car or a PC, still gets a group of its own.
// Android ties such a device to a paired companion. So the shell pairs with itself: an address no real device has
// (02:41:55 and this process's number), only while this screen is open. close() takes the pairing back, and the next start
// takes back what a killed helper left (sweep). Nothing is searched for or connected, no radio is used.
// Everything PhoneDisplay asks of a second screen it asks of this one too, and one thing more: Android would give it an
// on-screen keyboard of its own. It is set back to what a plain second screen has, so the keyboard stays with the person.

package com.teydra.autark.display;

import android.app.role.RoleManager;
import android.companion.AssociationInfo;
import android.companion.CompanionDeviceManager;
import android.hardware.display.VirtualDisplay;
import android.hardware.display.VirtualDisplayConfig;
import android.net.MacAddress;
import android.os.Process;
import android.os.SystemClock;
import android.view.Surface;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Executor;
import java.util.function.Supplier;

final class DeviceDisplay {
    /** Android's companion roles that may have a virtual device, the one with the fewest rights first. None is exclusive: a car
     *  or a PC paired with the phone keeps its own. */
    private static final List<String> ROLES = Arrays.asList("android.app.role.COMPANION_DEVICE_VIRTUAL_DEVICE",
            "android.app.role.COMPANION_DEVICE_APP_STREAMING", "android.app.role.COMPANION_DEVICE_NEARBY_DEVICE_STREAMING");
    private static final String OURS = "02:41:55:";
    /** Android gives the role first and tells nobody when the pairing is there. For each role; second-screen-helper.ts waits
     *  for all of them. */
    private static final long PAIRED_MS = 6_000;
    // VirtualDeviceParams.LOCK_STATE_ALWAYS_UNLOCKED, WindowManager.DISPLAY_IME_POLICY_FALLBACK_DISPLAY
    private static final int ALWAYS_UNLOCKED = 1, KEYBOARD_ON_THE_PERSONS_SCREEN = 1;

    private final CompanionDeviceManager companions;
    private final Object device;
    private final int pairing;
    final VirtualDisplay display;
    /** The role it runs under, for the log. */
    final String role;

    private DeviceDisplay(CompanionDeviceManager companions, int pairing, String role, Object device, VirtualDisplay display) {
        this.companions = companions;
        this.pairing = pairing;
        this.role = role;
        this.device = device;
        this.display = display;
    }

    /** Throws with the reason when this phone cannot do it; then nothing of it is left. A role may pair and still be refused
     *  the device, so each is tried to its end. */
    static DeviceDisplay open(CompanionDeviceManager companions, Object devices, RoleManager roles, String name, int width, int height,
            int dpi, Supplier<Surface> picture, int flags, Executor executor) {
        List<String> tried = new ArrayList<>();
        for (String wanted : ROLES) {
            if (!roles.isRoleAvailable(wanted)) continue;
            String role = wanted.substring(wanted.lastIndexOf('.') + 1);
            try {
                String said = pair(wanted);
                AssociationInfo paired = said.isEmpty() ? await(companions, wanted) : null;
                if (paired == null) throw new IllegalStateException(said.isEmpty() ? "no pairing" : said);
                return under(paired, role, companions, devices, name, width, height, dpi, picture.get(), flags, executor);
            } catch (Throwable error) { tried.add(role + " (" + PhoneDisplay.message(error) + ")"); }
        }
        throw new IllegalStateException(tried.isEmpty() ? "no role for a virtual device" : "no virtual device as " + String.join(", ", tried));
    }

    private static DeviceDisplay under(AssociationInfo paired, String role, CompanionDeviceManager companions, Object devices, String name,
            int width, int height, int dpi, Surface surface, int flags, Executor executor) throws Exception {
        Object device = null;
        try {
            Class<?> params = Class.forName("android.companion.virtual.VirtualDeviceParams");
            Class<?> builder = Class.forName("android.companion.virtual.VirtualDeviceParams$Builder");
            Object asked = builder.getConstructor().newInstance();
            builder.getMethod("setName", String.class).invoke(asked, name);
            builder.getMethod("setLockState", int.class).invoke(asked, ALWAYS_UNLOCKED);
            device = devices.getClass().getMethod("createVirtualDevice", int.class, params)
                    .invoke(devices, paired.getId(), builder.getMethod("build").invoke(asked));
            VirtualDisplayConfig config = new VirtualDisplayConfig.Builder(name, width, height, dpi).setSurface(surface).setFlags(flags).build();
            VirtualDisplay display = (VirtualDisplay) device.getClass()
                    .getMethod("createVirtualDisplay", VirtualDisplayConfig.class, Executor.class, VirtualDisplay.Callback.class)
                    .invoke(device, config, executor, null);
            if (display == null) throw new IllegalStateException("the virtual device made no display");
            device.getClass().getMethod("setDisplayImePolicy", int.class, int.class)
                    .invoke(device, display.getDisplay().getDisplayId(), KEYBOARD_ON_THE_PERSONS_SCREEN);
            return new DeviceDisplay(companions, paired.getId(), role, device, display);
        } catch (Throwable error) {
            if (device != null) shut(device);
            companions.disassociate(paired.getId());
            throw error;
        }
    }

    void close() {
        try { display.release(); } catch (Throwable ignored) { /* the device below ends it */ }
        shut(device);
        unpair();
    }

    /** Alone for a helper that ends at once: its screen goes with its process, the pairing would not. */
    void unpair() {
        try { companions.disassociate(pairing); } catch (Throwable ignored) { /* the next start sweeps it */ }
    }

    private static void shut(Object device) {
        try { ((AutoCloseable) device).close(); } catch (Throwable ignored) { /* it ends with its pairing */ }
    }

    /** Pairings of helpers that were killed before they could take them back. Those of one still at work stay: the number in the
     *  address is its process. */
    static void sweep(CompanionDeviceManager companions) {
        for (AssociationInfo old : companions.getMyAssociations()) {
            String address = address(old);
            if (!address.startsWith(OURS)) continue;
            int pid = Integer.parseInt(address.substring(OURS.length()).replace(":", ""), 16);
            if (pid == Process.myPid() || !running(pid)) companions.disassociate(old.getId());
        }
    }

    private static boolean running(int pid) {
        try {
            String started = new String(Files.readAllBytes(Paths.get("/proc/" + pid + "/cmdline")), StandardCharsets.UTF_8);
            return started.contains(PhoneDisplay.class.getName());
        } catch (Exception gone) { return false; }
    }

    private static String address(AssociationInfo of) {
        MacAddress address = of.getDeviceMacAddress();
        return address == null ? "" : address.toString().toLowerCase(Locale.ROOT);
    }

    private static String mine() {
        int pid = Process.myPid();
        return String.format(Locale.ROOT, "%s%02x:%02x:%02x", OURS, pid >> 16 & 255, pid >> 8 & 255, pid & 255);
    }

    /** By the phone's own command, because an app may only pair by a dialog. Its words changed in Android 17. The newer ones go
     *  first: an older phone takes "--mac-address" for the address itself and refuses. Returns why not, or nothing. */
    private static String pair(String role) throws Exception {
        String user = String.valueOf(Process.myUid() / 100_000);
        String said = PhoneDisplay.command(Arrays.asList("/system/bin/cmd", "companiondevice", "associate", user, PhoneDisplay.SHELL,
                "--mac-address", mine(), "--profile", role, "--self-managed", "false"));
        if (refused(said)) said = PhoneDisplay.command(Arrays.asList("/system/bin/cmd", "companiondevice", "associate", user, PhoneDisplay.SHELL,
                mine(), role, "false"));
        if (!refused(said)) return "";
        said = said.replaceAll("\\s+", " ").trim();
        return said.substring(0, Math.min(160, said.length()));
    }

    private static boolean refused(String said) { return said.contains("Exception") || said.contains("Error") || said.contains("Unknown"); }

    /** By its role too: the pairing of a role tried before may still be on its way out, under the same address. */
    private static AssociationInfo await(CompanionDeviceManager companions, String role) {
        for (long end = SystemClock.uptimeMillis() + PAIRED_MS; SystemClock.uptimeMillis() < end; SystemClock.sleep(100)) {
            for (AssociationInfo info : companions.getMyAssociations()) {
                if (address(info).equals(mine()) && role.equals(info.getDeviceProfile())) return info;
            }
        }
        return null;
    }
}
