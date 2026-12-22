package com.autark.shellprobe;

import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.system.Os;
import android.system.OsConstants;
import java.io.ByteArrayOutputStream;
import java.io.FileDescriptor;
import java.io.InputStream;
import java.lang.reflect.Method;

/** Runs as `shell` through app_process, hands its Binder to the app and answers only the app. */
public final class Helper extends Binder {
  static final String AUTHORITY = "com.autark.shellprobe.door";
  static final int HELLO = 1, EXEC = 2, PIPE_HERE = 3, PAIR_HERE = 4, PAIR_THERE = 5, EXIT = 6, TRUST = 7;
  static int app;

  public static void main(String[] args) throws Exception {
    Looper.prepareMainLooper();
    app = Integer.parseInt(args[0]);
    say("helper up, pid " + Process.myPid() + " uid " + Process.myUid());
    Helper me = new Helper();
    new Thread(() -> me.keepDelivering()).start();
    Looper.loop();
  }

  static void say(String line) { android.util.Log.i("PROBE", line); System.out.println(line); }

  private void keepDelivering() {
    for (;;) {
      try {
        IBinder there = deliver();
        Object gone = new Object();
        synchronized (gone) {
          there.linkToDeath(() -> { synchronized (gone) { gone.notifyAll(); } }, 0);
          say("helper: delivered");
          gone.wait();
        }
        say("helper: the app's process ended");
        Thread.sleep(3000);
      } catch (Throwable error) {
        say("helper: not delivered: " + cause(error));
        try { Thread.sleep(3000); } catch (InterruptedException ignored) { return; }
      }
    }
  }

  private IBinder deliver() throws Exception {
    Object manager = Class.forName("android.app.ActivityManager").getMethod("getService").invoke(null);
    IBinder token = new Binder();
    Method get = null, drop = null;
    for (Method m : manager.getClass().getMethods()) {
      if (m.getName().equals("getContentProviderExternal")) get = m;
      if (m.getName().equals("removeContentProviderExternalAsUser")) drop = m;
    }
    Object holder = get.invoke(manager, AUTHORITY, 0, token, "probe");
    if (holder == null) throw new IllegalStateException("no holder");
    Object provider = holder.getClass().getField("provider").get(holder);
    Bundle extras = new Bundle();
    extras.putBinder("helper", this);
    extras.putInt("pid", Process.myPid());
    Bundle answer = null;
    for (Method m : Class.forName("android.content.IContentProvider").getMethods()) {
      if (!m.getName().equals("call")) continue;
      int n = m.getParameterTypes().length;
      if (n == 5 && m.getParameterTypes()[0].getSimpleName().equals("AttributionSource")) {
        Object who = new android.content.AttributionSource.Builder(Process.myUid()).setPackageName("com.android.shell").build();
        answer = (Bundle) m.invoke(provider, who, AUTHORITY, "hello", null, extras);
      } else if (n == 6) answer = (Bundle) m.invoke(provider, "com.android.shell", null, AUTHORITY, "hello", null, extras);
    }
    if (drop != null) drop.invoke(manager, AUTHORITY, token, 0);
    return answer.getBinder("app");
  }

  static String cause(Throwable e) { while (e.getCause() != null) e = e.getCause(); return e.toString(); }

  static String exec(String command) throws Exception {
    java.lang.Process p = new ProcessBuilder("/system/bin/sh", "-c", command).redirectErrorStream(true).start();
    p.getOutputStream().close();
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    InputStream in = p.getInputStream();
    byte[] b = new byte[8192];
    for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
    p.waitFor();
    return out.toString("UTF-8").trim();
  }

  /** Trusts the access point the phone is on, without Android's dialog; 17 also takes the network's name. */
  static String trust() throws Exception {
    String status = exec("cmd wifi status");
    java.util.regex.Matcher b = java.util.regex.Pattern.compile("BSSID: ([0-9a-fA-F:]{17})").matcher(status), s = java.util.regex.Pattern.compile("connected to \"([^\"]*)\"").matcher(status);
    if (!b.find()) return "no BSSID in: " + status;
    String ssid = s.find() ? s.group(1) : "";
    IBinder adb = (IBinder) Class.forName("android.os.ServiceManager").getMethod("getService", String.class).invoke(null, "adb");
    Object manager = Class.forName("android.debug.IAdbManager$Stub").getMethod("asInterface", IBinder.class).invoke(null, adb);
    for (Method m : Class.forName("android.debug.IAdbManager").getMethods()) {
      if (!m.getName().equals("allowWirelessDebugging")) continue;
      if (m.getParameterTypes().length == 2) m.invoke(manager, true, b.group(1)); else m.invoke(manager, true, b.group(1), ssid);
      return "allowWirelessDebugging with " + m.getParameterTypes().length + " arguments for " + b.group(1) + " " + ssid;
    }
    return "no allowWirelessDebugging";
  }

  static void echo(FileDescriptor fd) {
    new Thread(() -> {
      byte[] b = new byte[65536];
      try { for (int n; (n = Os.read(fd, b, 0, b.length)) > 0; ) for (int at = 0; at < n; ) at += Os.write(fd, b, at, n - at); }
      catch (Throwable e) { say("helper echo ended: " + e); }
      try { Os.close(fd); } catch (Throwable ignored) { }
    }).start();
  }

  @Override protected boolean onTransact(int code, Parcel in, Parcel out, int flags) {
    if (getCallingUid() != app) { say("helper: refused uid " + getCallingUid()); return false; }
    try {
      switch (code) {
        case HELLO: out.writeString("pid " + Process.myPid() + " uid " + Process.myUid()); return true;
        case EXEC: out.writeString(exec(in.readString())); return true;
        case PIPE_HERE: {
          ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
          String command = in.readString();
          new Thread(() -> { try (ParcelFileDescriptor.AutoCloseOutputStream o = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) { o.write(exec(command).getBytes("UTF-8")); } catch (Throwable e) { say("pipe: " + e); } }).start();
          pipe[0].writeToParcel(out, android.os.Parcelable.PARCELABLE_WRITE_RETURN_VALUE);
          return true;
        }
        case PAIR_HERE: {
          FileDescriptor a = new FileDescriptor(), b = new FileDescriptor();
          Os.socketpair(OsConstants.AF_UNIX, OsConstants.SOCK_STREAM, 0, a, b);
          ParcelFileDescriptor give = ParcelFileDescriptor.dup(b);
          Os.close(b);
          echo(a);
          give.writeToParcel(out, android.os.Parcelable.PARCELABLE_WRITE_RETURN_VALUE);
          return true;
        }
        case PAIR_THERE: echo(ParcelFileDescriptor.CREATOR.createFromParcel(in).getFileDescriptor()); keep.add(in); return true;
        case TRUST: out.writeString(trust()); return true;
        case EXIT: new Thread(() -> { try { Thread.sleep(200); } catch (InterruptedException ignored) { } System.exit(0); }).start(); return true;
        default: return super.onTransact(code, in, out, flags);
      }
    } catch (Throwable e) { out.writeString("FAILED " + cause(e)); return true; }
  }

  static final java.util.List<Object> keep = new java.util.ArrayList<>();
}
