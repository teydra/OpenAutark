// Owns: Android's callbacks that are abstract classes, made from a plain object of the code: new android.content.BroadcastReceiver(
// {onReceive: function (context, intent) {…}}). The script engine makes interfaces by itself, but no classes on a phone, because
// Android runs no Java code made at run time. What the object does not have is left out, as Android's own empty method does.
// Never: a class an older phone lacks before the code asks for it (each stands alone and loads on first use).
package com.teydralab.autark.android.code;

import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.database.ContentObserver;
import android.hardware.Sensor;
import android.hardware.SensorAdditionalInfo;
import android.hardware.SensorEvent;
import android.hardware.SensorEventCallback;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureFailure;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.TotalCaptureResult;
import android.location.GnssStatus;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.speech.tts.UtteranceProgressListener;
import android.telephony.CellInfo;
import android.telephony.TelephonyManager;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimerTask;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.Wrapper;

public final class CodeAdapters {
    private interface Make { Object with(Calls calls, Object[] before); }

    private static final Map<String, Make> MADE = new LinkedHashMap<>();
    static {
        MADE.put("android.content.BroadcastReceiver", (calls, before) -> new Receiver(calls));
        MADE.put("android.database.ContentObserver", (calls, before) -> new Observer(calls, (Handler) first(before, Handler.class)));
        MADE.put("android.bluetooth.le.ScanCallback", (calls, before) -> new Scan(calls));
        MADE.put("android.bluetooth.le.AdvertiseCallback", (calls, before) -> new Advertise(calls));
        MADE.put("android.bluetooth.BluetoothGattCallback", (calls, before) -> new Gatt(calls));
        MADE.put("android.net.ConnectivityManager$NetworkCallback", (calls, before) -> {
            Number flags = (Number) first(before, Number.class);
            return flags != null && Build.VERSION.SDK_INT >= 31 ? new Net(calls, flags.intValue()) : new Net(calls);
        });
        MADE.put("android.net.wifi.WifiManager$ScanResultsCallback", (calls, before) -> new WifiScan(calls));
        MADE.put("android.location.GnssStatus$Callback", (calls, before) -> new Gnss(calls));
        MADE.put("android.hardware.SensorEventCallback", (calls, before) -> new Sensing(calls));
        MADE.put("android.hardware.TriggerEventListener", (calls, before) -> new Trigger(calls));
        MADE.put("android.media.AudioDeviceCallback", (calls, before) -> new AudioDevices(calls));
        MADE.put("android.speech.tts.UtteranceProgressListener", (calls, before) -> new Speech(calls));
        MADE.put("android.telephony.TelephonyManager$CellInfoCallback", (calls, before) -> new Cells(calls));
        MADE.put("android.hardware.camera2.CameraManager$TorchCallback", (calls, before) -> new Torch(calls));
        MADE.put("android.hardware.camera2.CameraDevice$StateCallback", (calls, before) -> new Camera(calls));
        MADE.put("android.hardware.camera2.CameraCaptureSession$StateCallback", (calls, before) -> new CameraSession(calls));
        MADE.put("android.hardware.camera2.CameraCaptureSession$CaptureCallback", (calls, before) -> new Capture(calls));
        MADE.put("java.util.TimerTask", (calls, before) -> new Task(calls));
    }

    private final CodeScript script;

    CodeAdapters(CodeScript script) { this.script = script; }

    /** The ready class for this one, filled with the object that came last; null when there is none. */
    Object make(Class<?> type, Object[] args) {
        Make make = MADE.get(type.getName());
        return make == null ? null : make.with(new Calls(script, (Scriptable) args[args.length - 1]), args);
    }

    static String names() {
        StringBuilder names = new StringBuilder();
        for (String name : MADE.keySet()) names.append(names.length() == 0 ? "" : ", ").append(name.substring(name.lastIndexOf('.') + 1).replace('$', '.'));
        return names.toString();
    }

    /** What stands before the object, as in new ContentObserver(handler, {…}). */
    private static Object first(Object[] args, Class<?> type) {
        Object first = args.length < 2 ? null : args[0] instanceof Wrapper ? ((Wrapper) args[0]).unwrap() : args[0];
        return type.isInstance(first) ? first : null;
    }

    /** The code's object behind an adapter. */
    static final class Calls {
        private final CodeScript script;
        private final Scriptable object;

        Calls(CodeScript script, Scriptable object) { this.script = script; this.object = object; }

        void on(String method, Object... args) { script.invoke(object, method, args); }
    }

    public static final class Receiver extends BroadcastReceiver {
        private final Calls calls;
        Receiver(Calls calls) { this.calls = calls; }
        @Override public void onReceive(Context context, Intent intent) { calls.on("onReceive", context, intent); }
    }

    public static final class Observer extends ContentObserver {
        private final Calls calls;
        Observer(Calls calls, Handler handler) { super(handler); this.calls = calls; }
        @Override public void onChange(boolean self, Uri uri) { calls.on("onChange", self, uri); }
    }

    public static final class Scan extends ScanCallback {
        private final Calls calls;
        Scan(Calls calls) { this.calls = calls; }
        @Override public void onScanResult(int type, ScanResult result) { calls.on("onScanResult", type, result); }
        @Override public void onBatchScanResults(List<ScanResult> results) { calls.on("onBatchScanResults", results); }
        @Override public void onScanFailed(int error) { calls.on("onScanFailed", error); }
    }

    public static final class Advertise extends AdvertiseCallback {
        private final Calls calls;
        Advertise(Calls calls) { this.calls = calls; }
        @Override public void onStartSuccess(AdvertiseSettings settings) { calls.on("onStartSuccess", settings); }
        @Override public void onStartFailure(int error) { calls.on("onStartFailure", error); }
    }

    /** Android 13 brought the read bytes as an argument of their own. The code gets that newer form on every phone. */
    @SuppressWarnings("deprecation")
    public static final class Gatt extends BluetoothGattCallback {
        private final Calls calls;
        Gatt(Calls calls) { this.calls = calls; }
        @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int state) { calls.on("onConnectionStateChange", gatt, status, state); }
        @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) { calls.on("onServicesDiscovered", gatt, status); }
        @Override public void onServiceChanged(BluetoothGatt gatt) { calls.on("onServiceChanged", gatt); }
        @Override public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic of, int status) { onCharacteristicRead(gatt, of, of.getValue(), status); }
        @Override public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic of, byte[] value, int status) {
            calls.on("onCharacteristicRead", gatt, of, value, status);
        }
        @Override public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic of, int status) { calls.on("onCharacteristicWrite", gatt, of, status); }
        @Override public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic of) { onCharacteristicChanged(gatt, of, of.getValue()); }
        @Override public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic of, byte[] value) {
            calls.on("onCharacteristicChanged", gatt, of, value);
        }
        @Override public void onDescriptorRead(BluetoothGatt gatt, BluetoothGattDescriptor of, int status) { onDescriptorRead(gatt, of, status, of.getValue()); }
        @Override public void onDescriptorRead(BluetoothGatt gatt, BluetoothGattDescriptor of, int status, byte[] value) {
            calls.on("onDescriptorRead", gatt, of, status, value);
        }
        @Override public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor of, int status) { calls.on("onDescriptorWrite", gatt, of, status); }
        @Override public void onReliableWriteCompleted(BluetoothGatt gatt, int status) { calls.on("onReliableWriteCompleted", gatt, status); }
        @Override public void onReadRemoteRssi(BluetoothGatt gatt, int rssi, int status) { calls.on("onReadRemoteRssi", gatt, rssi, status); }
        @Override public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) { calls.on("onMtuChanged", gatt, mtu, status); }
        @Override public void onPhyRead(BluetoothGatt gatt, int tx, int rx, int status) { calls.on("onPhyRead", gatt, tx, rx, status); }
        @Override public void onPhyUpdate(BluetoothGatt gatt, int tx, int rx, int status) { calls.on("onPhyUpdate", gatt, tx, rx, status); }
    }

    public static final class Net extends ConnectivityManager.NetworkCallback {
        private final Calls calls;
        Net(Calls calls) { this.calls = calls; }
        @android.annotation.TargetApi(31) Net(Calls calls, int flags) { super(flags); this.calls = calls; }
        @Override public void onAvailable(Network network) { calls.on("onAvailable", network); }
        @Override public void onLosing(Network network, int left) { calls.on("onLosing", network, left); }
        @Override public void onLost(Network network) { calls.on("onLost", network); }
        @Override public void onUnavailable() { calls.on("onUnavailable"); }
        @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities can) { calls.on("onCapabilitiesChanged", network, can); }
        @Override public void onLinkPropertiesChanged(Network network, LinkProperties link) { calls.on("onLinkPropertiesChanged", network, link); }
        @Override public void onBlockedStatusChanged(Network network, boolean blocked) { calls.on("onBlockedStatusChanged", network, blocked); }
    }

    @android.annotation.TargetApi(30)
    public static final class WifiScan extends WifiManager.ScanResultsCallback {
        private final Calls calls;
        WifiScan(Calls calls) { this.calls = calls; }
        @Override public void onScanResultsAvailable() { calls.on("onScanResultsAvailable"); }
    }

    public static final class Gnss extends GnssStatus.Callback {
        private final Calls calls;
        Gnss(Calls calls) { this.calls = calls; }
        @Override public void onStarted() { calls.on("onStarted"); }
        @Override public void onStopped() { calls.on("onStopped"); }
        @Override public void onFirstFix(int ms) { calls.on("onFirstFix", ms); }
        @Override public void onSatelliteStatusChanged(GnssStatus status) { calls.on("onSatelliteStatusChanged", status); }
    }

    public static final class Sensing extends SensorEventCallback {
        private final Calls calls;
        Sensing(Calls calls) { this.calls = calls; }
        @Override public void onSensorChanged(SensorEvent event) { calls.on("onSensorChanged", event); }
        @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { calls.on("onAccuracyChanged", sensor, accuracy); }
        @Override public void onFlushCompleted(Sensor sensor) { calls.on("onFlushCompleted", sensor); }
        @Override public void onSensorAdditionalInfo(SensorAdditionalInfo info) { calls.on("onSensorAdditionalInfo", info); }
    }

    public static final class Trigger extends TriggerEventListener {
        private final Calls calls;
        Trigger(Calls calls) { this.calls = calls; }
        @Override public void onTrigger(TriggerEvent event) { calls.on("onTrigger", event); }
    }

    public static final class AudioDevices extends AudioDeviceCallback {
        private final Calls calls;
        AudioDevices(Calls calls) { this.calls = calls; }
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] devices) { calls.on("onAudioDevicesAdded", (Object) devices); }
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] devices) { calls.on("onAudioDevicesRemoved", (Object) devices); }
    }

    public static final class Speech extends UtteranceProgressListener {
        private final Calls calls;
        Speech(Calls calls) { this.calls = calls; }
        @Override public void onStart(String id) { calls.on("onStart", id); }
        @Override public void onDone(String id) { calls.on("onDone", id); }
        @SuppressWarnings("deprecation") @Override public void onError(String id) { calls.on("onError", id, -1); }
        @Override public void onError(String id, int error) { calls.on("onError", id, error); }
    }

    @android.annotation.TargetApi(29)
    public static final class Cells extends TelephonyManager.CellInfoCallback {
        private final Calls calls;
        Cells(Calls calls) { this.calls = calls; }
        @Override public void onCellInfo(List<CellInfo> cells) { calls.on("onCellInfo", cells); }
        @Override public void onError(int error, Throwable detail) { calls.on("onError", error, detail); }
    }

    public static final class Torch extends CameraManager.TorchCallback {
        private final Calls calls;
        Torch(Calls calls) { this.calls = calls; }
        @Override public void onTorchModeChanged(String camera, boolean on) { calls.on("onTorchModeChanged", camera, on); }
        @Override public void onTorchModeUnavailable(String camera) { calls.on("onTorchModeUnavailable", camera); }
    }

    public static final class Camera extends CameraDevice.StateCallback {
        private final Calls calls;
        Camera(Calls calls) { this.calls = calls; }
        @Override public void onOpened(CameraDevice camera) { calls.on("onOpened", camera); }
        @Override public void onClosed(CameraDevice camera) { calls.on("onClosed", camera); }
        @Override public void onDisconnected(CameraDevice camera) { calls.on("onDisconnected", camera); }
        @Override public void onError(CameraDevice camera, int error) { calls.on("onError", camera, error); }
    }

    public static final class CameraSession extends CameraCaptureSession.StateCallback {
        private final Calls calls;
        CameraSession(Calls calls) { this.calls = calls; }
        @Override public void onConfigured(CameraCaptureSession session) { calls.on("onConfigured", session); }
        @Override public void onConfigureFailed(CameraCaptureSession session) { calls.on("onConfigureFailed", session); }
        @Override public void onReady(CameraCaptureSession session) { calls.on("onReady", session); }
        @Override public void onClosed(CameraCaptureSession session) { calls.on("onClosed", session); }
    }

    public static final class Capture extends CameraCaptureSession.CaptureCallback {
        private final Calls calls;
        Capture(Calls calls) { this.calls = calls; }
        @Override public void onCaptureStarted(CameraCaptureSession session, CaptureRequest request, long at, long frame) {
            calls.on("onCaptureStarted", session, request, at, frame);
        }
        @Override public void onCaptureCompleted(CameraCaptureSession session, CaptureRequest request, TotalCaptureResult result) {
            calls.on("onCaptureCompleted", session, request, result);
        }
        @Override public void onCaptureFailed(CameraCaptureSession session, CaptureRequest request, CaptureFailure failure) {
            calls.on("onCaptureFailed", session, request, failure);
        }
    }

    public static final class Task extends TimerTask {
        private final Calls calls;
        Task(Calls calls) { this.calls = calls; }
        @Override public void run() { calls.on("run"); }
    }
}
