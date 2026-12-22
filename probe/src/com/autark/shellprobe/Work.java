package com.autark.shellprobe;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Binder;
import android.os.IBinder;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.provider.Settings;
import android.system.Os;
import android.system.OsConstants;
import android.util.Log;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** The app's side: looks after every step whether the helper and adbd still answer, and moves the debugging switches itself. */
public final class Work extends Service {
  static volatile IBinder helper;
  static final Binder me = new Binder();

  @Override public IBinder onBind(Intent intent) { return null; }

  static synchronized void say(Context c, String line) {
    Log.i("PROBE", line);
    try (FileOutputStream f = new FileOutputStream(new File(c.getExternalFilesDir(null), "log.txt"), true)) { f.write((line + "\n").getBytes("UTF-8")); } catch (Exception e) { Log.w("PROBE", e.toString()); }
  }

  @Override public int onStartCommand(Intent intent, int flags, int id) {
    NotificationManager nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel("p", "probe", NotificationManager.IMPORTANCE_LOW));
    startForeground(1, new Notification.Builder(this, "p").setSmallIcon(android.R.drawable.ic_menu_info_details).setContentTitle("probe").build());
    if (intent == null) return START_STICKY;
    String todo = String.valueOf(intent.getStringExtra("do")), label = String.valueOf(intent.getStringExtra("label"));
    new Thread(() -> {
      try { act(todo, label); } catch (Throwable e) { say(this, label + ": FAILED " + Log.getStackTraceString(e)); }
      say(this, "== done " + label);
    }).start();
    return START_STICKY;
  }

  private void act(String todo, String label) throws Exception {
    if (todo.equals("look")) look(label);
    else if (todo.equals("streams")) streams(label);
    else if (todo.equals("trust")) { say(this, "[" + label + "] " + ask(Helper.TRUST, null)); Thread.sleep(3000); look(label); put("adb_wifi_enabled", 0); Thread.sleep(2000); }
    else if (todo.equals("wifi-on")) { put("adb_wifi_enabled", 1); Thread.sleep(6000); look(label); }
    else if (todo.equals("wifi-off")) { put("adb_wifi_enabled", 0); Thread.sleep(4000); look(label); }
    else if (todo.equals("usb-off-on")) { put("adb_enabled", 0); Thread.sleep(8000); look(label + " (USB debugging off)"); put("adb_enabled", 1); Thread.sleep(8000); look(label + " (USB debugging on again)"); }
    else if (todo.equals("usb-off-on-wifi-stays")) {
      put("adb_wifi_enabled", 1); Thread.sleep(5000); put("adb_enabled", 0); Thread.sleep(6000); look(label + " (USB off, wireless on)");
      put("adb_enabled", 1); Thread.sleep(5000); put("adb_wifi_enabled", 0); Thread.sleep(5000); look(label + " (USB on, wireless off)");
    } else if (todo.equals("boot")) {
      look(label + " (just started)");
      for (int i = 0; i < 45 && !network().contains("WIFI"); i++) Thread.sleep(2000);
      look(label + " (waited for Wi-Fi)");
      put("adb_wifi_enabled", 1); Thread.sleep(8000);
      look(label + " (wireless debugging asked for by the app)");
      find(label);
    } else if (todo.equals("find")) find(label);
  }

  private void put(String key, int value) { boolean ok = Settings.Global.putInt(getContentResolver(), key, value); say(this, "app sets " + key + "=" + value + " -> " + ok); }

  private String network() {
    ConnectivityManager cm = getSystemService(ConnectivityManager.class);
    NetworkCapabilities c = cm.getNetworkCapabilities(cm.getActiveNetwork());
    if (c == null) return "none";
    return (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "WIFI" : "") + (c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "MOBILE" : "") + (c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "ETHERNET" : "");
  }

  private void look(String label) {
    String answer = ask(Helper.HELLO, null), port = answer.startsWith("pid") ? ask(Helper.EXEC, "getprop service.adb.tls.port") : "?";
    say(this, "[" + label + "] helper: " + answer + " | usb debugging " + Settings.Global.getInt(getContentResolver(), "adb_enabled", -1) + ", wireless " + Settings.Global.getInt(getContentResolver(), "adb_wifi_enabled", -1)
      + ", development " + Settings.Global.getInt(getContentResolver(), "development_settings_enabled", -1) + " | network " + network() + " | tls port " + port + (port.matches("[1-9]\\d*") ? " answers " + greet(Integer.parseInt(port)) : ""));
  }

  private static String ask(int code, String text) {
    IBinder there = helper;
    if (there == null) return "none";
    Parcel in = Parcel.obtain(), out = Parcel.obtain();
    try { if (text != null) in.writeString(text); boolean ok = there.transact(code, in, out, 0); return ok ? out.readString() : "refused"; }
    catch (Exception e) { return "dead (" + e.getClass().getSimpleName() + ")"; } finally { in.recycle(); out.recycle(); }
  }

  /** Says CNXN to a port on the phone itself; adbd's wireless listener answers STLS. */
  private static String greet(int port) {
    try (Socket s = new Socket()) {
      s.connect(new InetSocketAddress("127.0.0.1", port), 1000); s.setSoTimeout(1500);
      byte[] banner = "host::".getBytes("US-ASCII"); int sum = 0; for (byte b : banner) sum += b & 255;
      ByteBuffer p = ByteBuffer.allocate(24 + banner.length).order(ByteOrder.LITTLE_ENDIAN);
      p.putInt(0x4e584e43).putInt(0x01000001).putInt(1024 * 1024).putInt(banner.length).putInt(sum).putInt(~0x4e584e43).put(banner);
      s.getOutputStream().write(p.array());
      byte[] head = new byte[24]; int at = 0; InputStream in = s.getInputStream();
      while (at < 24) { int n = in.read(head, at, 24 - at); if (n < 0) return "closed after " + at; at += n; }
      return new String(head, 0, 4, "US-ASCII");
    } catch (Exception e) { return e.getClass().getSimpleName() + " " + e.getMessage(); }
  }

  private void find(String label) throws Exception {
    long start = System.currentTimeMillis();
    NsdManager nsd = getSystemService(NsdManager.class);
    CountDownLatch found = new CountDownLatch(1);
    NsdManager.DiscoveryListener l = new NsdManager.DiscoveryListener() {
      public void onStartDiscoveryFailed(String t, int e) { say(Work.this, "nsd start failed " + e); }
      public void onStopDiscoveryFailed(String t, int e) { }
      public void onDiscoveryStarted(String t) { }
      public void onDiscoveryStopped(String t) { }
      public void onServiceLost(NsdServiceInfo i) { }
      public void onServiceFound(NsdServiceInfo i) {
        nsd.resolveService(i, new NsdManager.ResolveListener() {
          public void onResolveFailed(NsdServiceInfo x, int e) { say(Work.this, "nsd resolve failed " + e); }
          public void onServiceResolved(NsdServiceInfo x) { say(Work.this, "[" + label + "] mDNS: " + x.getServiceName() + " " + x.getHost() + ":" + x.getPort() + " after " + (System.currentTimeMillis() - start) + " ms, answers " + greet(x.getPort())); found.countDown(); }
        });
      }
    };
    nsd.discoverServices("_adb-tls-connect._tcp", NsdManager.PROTOCOL_DNS_SD, l);
    if (!found.await(20, TimeUnit.SECONDS)) say(this, "[" + label + "] mDNS found nothing in 20 s");
    try { nsd.stopServiceDiscovery(l); } catch (Exception ignored) { }
    long scan = System.currentTimeMillis();
    List<Integer> open = Collections.synchronizedList(new ArrayList<>());
    AtomicInteger next = new AtomicInteger(30000); List<Thread> all = new ArrayList<>();
    for (int i = 0; i < 32; i++) { Thread t = new Thread(() -> { for (int p; (p = next.getAndIncrement()) < 61000; ) try (Socket s = new Socket()) { s.connect(new InetSocketAddress("127.0.0.1", p), 300); open.add(p); } catch (Exception ignored) { } }); t.start(); all.add(t); }
    for (Thread t : all) t.join();
    StringBuilder b = new StringBuilder();
    for (int p : open) b.append(' ').append(p).append('=').append(greet(p));
    say(this, "[" + label + "] scan of 30000-61000 took " + (System.currentTimeMillis() - scan) + " ms, open:" + b);
  }

  private void streams(String label) throws Exception {
    Parcel in = Parcel.obtain(), out = Parcel.obtain();
    try {
      in.writeString("id; cat /proc/self/cgroup; cat /proc/self/oom_score_adj; ps -A -o PID,PPID,USER,NAME | grep -E 'adbd|app_process|shellprobe'");
      helper.transact(Helper.PIPE_HERE, in, out, 0);
      ParcelFileDescriptor read = ParcelFileDescriptor.CREATOR.createFromParcel(out);
      StringBuilder b = new StringBuilder(); byte[] chunk = new byte[4096];
      try (ParcelFileDescriptor.AutoCloseInputStream s = new ParcelFileDescriptor.AutoCloseInputStream(read)) { for (int n; (n = s.read(chunk)) > 0; ) b.append(new String(chunk, 0, n, "UTF-8")); }
      say(this, "[" + label + "] pipe made by the helper: " + b);
    } catch (Throwable e) { say(this, "[" + label + "] pipe made by the helper FAILED " + e); }
    try {
      Parcel i2 = Parcel.obtain(), o2 = Parcel.obtain();
      helper.transact(Helper.PAIR_HERE, i2, o2, 0);
      say(this, "[" + label + "] socket pair made by the helper: " + echo(ParcelFileDescriptor.CREATOR.createFromParcel(o2).getFileDescriptor()));
    } catch (Throwable e) { say(this, "[" + label + "] socket pair made by the helper FAILED " + e); }
    try {
      FileDescriptor a = new FileDescriptor(), b = new FileDescriptor();
      Os.socketpair(OsConstants.AF_UNIX, OsConstants.SOCK_STREAM, 0, a, b);
      Parcel i3 = Parcel.obtain(), o3 = Parcel.obtain();
      ParcelFileDescriptor.dup(b).writeToParcel(i3, 0);
      helper.transact(Helper.PAIR_THERE, i3, o3, 0);
      say(this, "[" + label + "] socket pair made by the app: " + echo(a));
    } catch (Throwable e) { say(this, "[" + label + "] socket pair made by the app FAILED " + e); }
  }

  private static String echo(FileDescriptor fd) throws Exception {
    int size = 32 * 1024 * 1024; long start = System.nanoTime();
    Thread w = new Thread(() -> { byte[] b = new byte[65536]; try { for (int at = 0; at < size; ) at += Os.write(fd, b, 0, Math.min(b.length, size - at)); } catch (Exception e) { Log.w("PROBE", "echo write " + e); } });
    w.start();
    byte[] b = new byte[65536]; int got = 0;
    while (got < size) { int n = Os.read(fd, b, 0, b.length); if (n <= 0) break; got += n; }
    return got + " bytes back in " + (System.nanoTime() - start) / 1000000 + " ms";
  }
}
