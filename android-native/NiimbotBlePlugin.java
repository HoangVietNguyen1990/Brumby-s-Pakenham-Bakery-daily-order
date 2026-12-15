package au.com.brumbys.pakenham.orders;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.widget.ArrayAdapter;
import android.widget.ListView;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(
    name = "NiimbotBle",
    permissions = {
        @Permission(
            alias = "bleModern",
            strings = {
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT
            }
        ),
        @Permission(
            alias = "bleLegacy",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION
            }
        )
    }
)
public class NiimbotBlePlugin extends Plugin {
    private static final String TAG = "NiimbotBlePlugin";
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService writeExecutor = Executors.newSingleThreadExecutor();

    private BluetoothAdapter bluetoothAdapter;
    private BluetoothLeScanner bleScanner;
    private ScanCallback activeScanCallback;
    private AlertDialog pickerDialog;

    private BluetoothGatt bluetoothGatt;
    private BluetoothGattCharacteristic rwCharacteristic;
    private int negotiatedMtu = 23;
    private volatile boolean isGattConnected = false;

    private PluginCall pendingConnectCall;
    private volatile CountDownLatch writeLatch;

    private BluetoothAdapter getBluetoothAdapter() {
        if (bluetoothAdapter == null) {
            BluetoothManager mgr = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
            if (mgr != null) {
                bluetoothAdapter = mgr.getAdapter();
            }
        }
        return bluetoothAdapter;
    }

    private boolean hasRequiredBlePermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        } else {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BluetoothAdapter adapter = getBluetoothAdapter();
        JSObject ret = new JSObject();
        ret.put("available", adapter != null);
        ret.put("enabled", adapter != null && adapter.isEnabled());
        ret.put("connected", isGattConnected && bluetoothGatt != null && rwCharacteristic != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        BluetoothAdapter adapter = getBluetoothAdapter();
        if (adapter == null) {
            call.reject("Bluetooth is not supported on this device.");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("Bluetooth is turned OFF. Please enable Bluetooth on your phone and try again.");
            return;
        }

        if (!hasRequiredBlePermissions()) {
            String alias = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? "bleModern" : "bleLegacy";
            requestPermissionForAlias(alias, call, "blePermissionsCallback");
            return;
        }

        beginScanAndPicker(call);
    }

    @PermissionCallback
    private void blePermissionsCallback(PluginCall call) {
        if (hasRequiredBlePermissions()) {
            beginScanAndPicker(call);
        } else {
            call.reject("Bluetooth permission denied. Please allow Nearby Devices / Location permission in Android Settings.");
        }
    }

    private boolean isLikelyNiimbot(String name) {
        if (name == null) return false;
        String up = name.toUpperCase(Locale.ROOT);
        return up.startsWith("B1")
            || up.startsWith("B21")
            || up.startsWith("B18")
            || up.startsWith("B3")
            || up.startsWith("D11")
            || up.startsWith("D110")
            || up.startsWith("M2")
            || up.startsWith("K3")
            || up.contains("NIIMBOT");
    }

    @SuppressLint("MissingPermission")
    private void beginScanAndPicker(PluginCall call) {
        closeGattInternal(false);
        pendingConnectCall = call;

        final Map<String, BluetoothDevice> discoveredMap = new LinkedHashMap<>();
        final List<BluetoothDevice> orderedDevices = new ArrayList<>();
        final List<String> displayLabels = new ArrayList<>();

        BluetoothAdapter adapter = getBluetoothAdapter();
        // Pre-populate bonded Niimbot printers so user sees them immediately
        try {
            Set<BluetoothDevice> bonded = adapter.getBondedDevices();
            if (bonded != null) {
                for (BluetoothDevice dev : bonded) {
                    String name = dev.getName();
                    if (isLikelyNiimbot(name)) {
                        discoveredMap.put(dev.getAddress(), dev);
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Unable to read bonded devices", e);
        }

        mainHandler.post(() -> {
            if (getActivity() == null || getActivity().isFinishing()) {
                rejectPendingConnect("Activity unavailable.");
                return;
            }

            final ArrayAdapter<String> listAdapter = new ArrayAdapter<>(
                getActivity(),
                android.R.layout.simple_list_item_1,
                displayLabels
            );

            Runnable refreshList = () -> {
                orderedDevices.clear();
                displayLabels.clear();

                // Niimbot printers first
                for (BluetoothDevice d : discoveredMap.values()) {
                    String n = d.getName();
                    if (isLikelyNiimbot(n)) {
                        orderedDevices.add(d);
                        displayLabels.add("\uD83D\uDDA8\uFE0F " + n + "  (" + d.getAddress() + ")");
                    }
                }
                // Other named BLE devices second
                for (BluetoothDevice d : discoveredMap.values()) {
                    String n = d.getName();
                    if (!isLikelyNiimbot(n)) {
                        orderedDevices.add(d);
                        displayLabels.add((n != null && !n.trim().isEmpty() ? n : "Bluetooth Device") + "  (" + d.getAddress() + ")");
                    }
                }
                if (displayLabels.isEmpty()) {
                    displayLabels.add("Scanning for Niimbot B1 printer...");
                }
                listAdapter.notifyDataSetChanged();
            };

            refreshList.run();

            ListView listView = new ListView(getActivity());
            listView.setAdapter(listAdapter);
            listView.setOnItemClickListener((parent, view, which, id) -> {
                if (which < 0 || which >= orderedDevices.size()) {
                    return;
                }
                BluetoothDevice selected = orderedDevices.get(which);
                stopScanInternal();
                if (pickerDialog != null && pickerDialog.isShowing()) {
                    pickerDialog.dismiss();
                }
                connectToDevice(selected);
            });

            AlertDialog.Builder builder = new AlertDialog.Builder(getActivity());
            builder.setTitle("Select Niimbot Printer");
            builder.setView(listView);
            builder.setNegativeButton("Cancel", (dialog, which) -> {
                stopScanInternal();
                rejectPendingConnect("Bluetooth selection cancelled.");
            });
            builder.setOnCancelListener(dialog -> {
                stopScanInternal();
                rejectPendingConnect("Bluetooth selection cancelled.");
            });

            pickerDialog = builder.create();
            pickerDialog.show();

            // Start BLE scan
            try {
                bleScanner = adapter.getBluetoothLeScanner();
                if (bleScanner != null) {
                    activeScanCallback = new ScanCallback() {
                        @Override
                        public void onScanResult(int callbackType, ScanResult result) {
                            BluetoothDevice device = result.getDevice();
                            if (device == null || device.getAddress() == null) return;
                            String name = device.getName();
                            if (name == null && result.getScanRecord() != null) {
                                name = result.getScanRecord().getDeviceName();
                            }
                            if (name == null || name.trim().isEmpty()) return;

                            if (!discoveredMap.containsKey(device.getAddress())) {
                                discoveredMap.put(device.getAddress(), device);
                                mainHandler.post(refreshList);
                            }
                        }

                        @Override
                        public void onScanFailed(int errorCode) {
                            Log.w(TAG, "BLE scan failed with errorCode=" + errorCode);
                        }
                    };

                    ScanSettings settings = new ScanSettings.Builder()
                        .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                        .build();
                    bleScanner.startScan(null, settings, activeScanCallback);

                    // Auto-stop scan after 15 seconds to save battery
                    mainHandler.postDelayed(this::stopScanInternal, 15000);
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to start BLE scan", e);
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void stopScanInternal() {
        try {
            if (bleScanner != null && activeScanCallback != null) {
                bleScanner.stopScan(activeScanCallback);
            }
        } catch (Exception e) {
            Log.w(TAG, "Error stopping BLE scan", e);
        } finally {
            activeScanCallback = null;
        }
    }

    @SuppressLint("MissingPermission")
    private void connectToDevice(BluetoothDevice device) {
        negotiatedMtu = 23;
        isGattConnected = false;
        rwCharacteristic = null;

        BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
            @Override
            public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) {
                    Log.i(TAG, "Connected to GATT server: " + device.getName());
                    boolean mtuRequested = false;
                    try {
                        mtuRequested = gatt.requestMtu(247);
                    } catch (Exception e) {
                        Log.w(TAG, "requestMtu failed, discovering services directly", e);
                    }
                    if (!mtuRequested) {
                        gatt.discoverServices();
                    }
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    Log.i(TAG, "Disconnected from GATT server (status=" + status + ")");
                    boolean wasConnected = isGattConnected;
                    closeGattInternal(false);
                    if (pendingConnectCall != null) {
                        rejectPendingConnect("Failed to connect to printer (status " + status + "). Make sure Niimbot B1 is powered ON and not connected to another phone.");
                    }
                    if (wasConnected) {
                        notifyListeners("bleDisconnect", new JSObject());
                    }
                } else if (status != BluetoothGatt.GATT_SUCCESS) {
                    closeGattInternal(false);
                    rejectPendingConnect("Bluetooth GATT error (status " + status + "). Please try again.");
                }
            }

            @Override
            public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
                if (status == BluetoothGatt.GATT_SUCCESS && mtu > 23) {
                    negotiatedMtu = mtu;
                }
                Log.i(TAG, "Negotiated MTU=" + negotiatedMtu);
                gatt.discoverServices();
            }

            @Override
            public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    closeGattInternal(false);
                    rejectPendingConnect("Unable to discover printer services (status " + status + ").");
                    return;
                }

                BluetoothGattCharacteristic found = findNiimbotCharacteristic(gatt);
                if (found == null) {
                    closeGattInternal(false);
                    rejectPendingConnect("Selected device is not a compatible Niimbot BLE printer.");
                    return;
                }

                rwCharacteristic = found;
                gatt.setCharacteristicNotification(found, true);

                BluetoothGattDescriptor cccd = found.getDescriptor(CCCD_UUID);
                if (cccd != null) {
                    boolean ok;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        int res = gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                        ok = (res == BluetoothGatt.GATT_SUCCESS || res == 0);
                    } else {
                        cccd.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                        ok = gatt.writeDescriptor(cccd);
                    }
                    if (!ok) {
                        // Proceed even if descriptor write returned false on quirks
                        completeConnectionSuccess(device);
                    }
                } else {
                    completeConnectionSuccess(device);
                }
            }

            @Override
            public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor descriptor, int status) {
                if (CCCD_UUID.equals(descriptor.getUuid())) {
                    completeConnectionSuccess(device);
                }
            }

            @Override
            public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, byte[] value) {
                emitIncomingBytes(value);
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    emitIncomingBytes(characteristic.getValue());
                }
            }

            @Override
            public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
                CountDownLatch latch = writeLatch;
                if (latch != null) {
                    latch.countDown();
                }
            }
        };

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            bluetoothGatt = device.connectGatt(getContext(), false, gattCallback, BluetoothDevice.TRANSPORT_LE);
        } else {
            bluetoothGatt = device.connectGatt(getContext(), false, gattCallback);
        }
    }

    private BluetoothGattCharacteristic findNiimbotCharacteristic(BluetoothGatt gatt) {
        BluetoothGattCharacteristic fallback = null;
        for (BluetoothGattService svc : gatt.getServices()) {
            String svcUuid = svc.getUuid().toString().toLowerCase(Locale.ROOT);
            // Skip standard Generic Access (1800) & Generic Attribute (1801)
            if (svcUuid.startsWith("00001800-") || svcUuid.startsWith("00001801-")) {
                continue;
            }
            for (BluetoothGattCharacteristic ch : svc.getCharacteristics()) {
                int props = ch.getProperties();
                boolean hasNotify = (props & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
                boolean hasWriteNoResp = (props & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0;
                boolean hasWrite = (props & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0;
                if (hasNotify && hasWriteNoResp) {
                    return ch;
                }
                if (fallback == null && hasNotify && hasWrite) {
                    fallback = ch;
                }
            }
        }
        return fallback;
    }

    @SuppressLint("MissingPermission")
    private void completeConnectionSuccess(BluetoothDevice device) {
        isGattConnected = true;
        PluginCall call = pendingConnectCall;
        pendingConnectCall = null;
        if (call != null) {
            JSObject res = new JSObject();
            res.put("deviceName", device.getName() != null ? device.getName() : "Niimbot Printer");
            res.put("address", device.getAddress());
            res.put("mtu", negotiatedMtu);
            call.resolve(res);
        }
    }

    private void emitIncomingBytes(byte[] value) {
        if (value == null || value.length == 0) return;
        JSObject data = new JSObject();
        data.put("base64", Base64.encodeToString(value, Base64.NO_WRAP));
        notifyListeners("bleData", data);
    }

    private void rejectPendingConnect(String message) {
        PluginCall call = pendingConnectCall;
        pendingConnectCall = null;
        if (call != null) {
            call.reject(message);
        }
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void writeNoResponse(PluginCall call) {
        String b64 = call.getString("base64", "");
        if (!isGattConnected || bluetoothGatt == null || rwCharacteristic == null) {
            call.reject("Bluetooth printer is not connected.");
            return;
        }
        final byte[] payload;
        try {
            payload = Base64.decode(b64, Base64.DEFAULT);
        } catch (Exception e) {
            call.reject("Invalid base64 payload.");
            return;
        }

        writeExecutor.execute(() -> {
            try {
                int maxChunk = Math.max(20, negotiatedMtu - 3);
                int writeType = (rwCharacteristic.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                    ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                    : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;

                for (int offset = 0; offset < payload.length; offset += maxChunk) {
                    if (!isGattConnected || bluetoothGatt == null || rwCharacteristic == null) {
                        call.reject("Printer disconnected while writing.");
                        return;
                    }
                    int len = Math.min(maxChunk, payload.length - offset);
                    byte[] chunk = new byte[len];
                    System.arraycopy(payload, offset, chunk, 0, len);

                    writeLatch = new CountDownLatch(1);
                    boolean started;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        int res = bluetoothGatt.writeCharacteristic(rwCharacteristic, chunk, writeType);
                        started = (res == BluetoothGatt.GATT_SUCCESS || res == 0);
                    } else {
                        rwCharacteristic.setWriteType(writeType);
                        rwCharacteristic.setValue(chunk);
                        started = bluetoothGatt.writeCharacteristic(rwCharacteristic);
                    }

                    if (!started) {
                        call.reject("BLE write failed to start.");
                        return;
                    }

                    // Wait for Android BLE stack callback so packets never collide
                    writeLatch.await(1500, TimeUnit.MILLISECONDS);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("BLE write error: " + e.getMessage());
            } finally {
                writeLatch = null;
            }
        });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeGattInternal(true);
        call.resolve();
    }

    @SuppressLint("MissingPermission")
    private void closeGattInternal(boolean emitEvent) {
        stopScanInternal();
        if (pickerDialog != null && pickerDialog.isShowing()) {
            mainHandler.post(() -> {
                try { pickerDialog.dismiss(); } catch (Exception ignored) {}
            });
        }
        boolean wasConnected = isGattConnected;
        isGattConnected = false;
        rwCharacteristic = null;
        if (bluetoothGatt != null) {
            try {
                bluetoothGatt.disconnect();
            } catch (Exception ignored) {}
            try {
                bluetoothGatt.close();
            } catch (Exception ignored) {}
            bluetoothGatt = null;
        }
        if (emitEvent && wasConnected) {
            notifyListeners("bleDisconnect", new JSObject());
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeGattInternal(false);
        writeExecutor.shutdownNow();
        super.handleOnDestroy();
    }
}
