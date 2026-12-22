package com.teydralab.autark.android.phonepc;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.Build;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;

/** What LinuxHome has to ask Android: the processor, the APK's assets, the network. The rest of it runs on any Linux, so tests run it there. */
final class AndroidPhone implements LinuxHome.Phone {
    private final Context context;
    private AndroidPhone(Context context) { this.context = context; }

    /** The phone's Linux in the app's own folder, outside backups. */
    static LinuxHome linux(Context any) throws IOException {
        Context context = any.getApplicationContext();
        return new LinuxHome(new File(context.getNoBackupFilesDir(), "phonepc"), new File(context.getApplicationInfo().nativeLibraryDir), new AndroidPhone(context));
    }

    @Override public String[] abis() { return Build.SUPPORTED_ABIS; }
    @Override public InputStream asset(String name) throws IOException { return context.getAssets().open("phonepc/" + name); }
    @Override public String[] assets(String folder) throws IOException { String[] names = context.getAssets().list("phonepc/" + folder); return names == null ? new String[0] : names; }
    @Override public boolean online() { ConnectivityManager net = net(); return net == null || net.getActiveNetwork() != null; }
    @Override public List<String> nameServers() {
        List<String> servers = new ArrayList<>();
        ConnectivityManager net = net();
        Network active = net == null ? null : net.getActiveNetwork();
        LinkProperties link = active == null ? null : net.getLinkProperties(active);
        if (link != null) for (InetAddress server : link.getDnsServers()) if (!server.isLinkLocalAddress()) servers.add(server.getHostAddress());
        return servers;
    }
    private ConnectivityManager net() { return context.getSystemService(ConnectivityManager.class); }
}
