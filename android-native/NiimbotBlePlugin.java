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
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.Base64;
import android.util.Log;
import android.widget.ArrayAdapter;
import android.widget.ListView;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Method;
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
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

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
@SuppressLint("MissingPermission")
public class NiimbotBlePlugin extends Plugin {
    private static final String TAG = "NiimbotBlePlugin";
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final String NIIMBOT_SERVICE_PREFIX = "e7810a71-";

    private static final String PREFS_NAME = "niimbot_ble_prefs";
    private static final String KEY_LAST_ADDR = "last_printer_addr";
    private static final String KEY_LAST_NAME = "last_printer_name";

    private static final int MAX_CONNECT_ATTEMPTS = 3;
    private static final long POST_STOP_SCAN_DELAY_MS = 350L;
    private static final long RETRY_BACKOFF_MS = 650L;
    private static final long CONNECT_ATTEMPT_TIMEOUT_MS = 10000L;
    private static final long AUTO_CONNECT_SETTLE_MS = 1200L;
    private static final long AUTO_CONNECT_WINDOW_MS = 4000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService writeExecutor = Executors.newSingleThreadExecutor();

    private BluetoothAdapter bluetoothAdapter;
    private BluetoothLeScanner bleScanner;
    private ScanCallback activeScanCallback;
    private AlertDialog pickerDialog;

    private BluetoothGatt bluetoothGatt;
    private BluetoothGattCharacteristic rwCharacteristic;
    private BluetoothSocket sppSocket;
    private OutputStream sppOutputStream;
    private InputStream sppInputStream;
    private Thread sppReadThread;
    private volatile boolean isSppConnected = false;

    private String connectedDeviceName = "Niimbot Printer";
    private String connectedDeviceAddress = "";
    private int negotiatedMtu = 23;
    private volatile boolean isGattConnected = false;

    private PluginCall pendingConnectCall;
    private Runnable pendingTimeoutRunnable;
    private Runnable pendingScanStopRunnable;
    private Runnable pendingAutoConnectRunnable;
    private Runnable pendingPickerFallbackRunnable;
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

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private String getSavedPrinterAddress() {
        return getPrefs().getString(KEY_LAST_ADDR, "");
    }

    private void saveLastPrinter(String address, String name) {
        if (address == null || address.trim().isEmpty()) return;
        getPrefs().edit()
            .putString(KEY_LAST_ADDR, address.trim())
            .putString(KEY_LAST_NAME, name != null ? name.trim() : "Niimbot Printer")
            .apply();
    }

    private boolean hasRequiredBlePermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        } else {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        }
    }

    private boolean isPrinterConnected() {
        return (isGattConnected && bluetoothGatt != null && rwCharacteristic != null)
            || (isSppConnected && sppSocket != null && sppOutputStream != null);
    }

    private BluetoothDevice findBondedNiimbotClassic(BluetoothAdapter adapter) {
        if (adapter == null) return null;
        try {
            Set<BluetoothDevice> bonded = adapter.getBondedDevices();
            if (bonded != null) {
                for (BluetoothDevice dev : bonded) {
                    if (isLikelyNiimbot(dev.getName())) {
                        return dev;
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Unable to read bonded devices", e);
        }
        return null;
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BluetoothAdapter adapter = getBluetoothAdapter();
        JSObject ret = new JSObject();
        ret.put("available", adapter != null);
        ret.put("enabled", adapter != null && adapter.isEnabled());
        ret.put("connected", isPrinterConnected());
        ret.put("savedAddress", getSavedPrinterAddress());
        call.resolve(ret);
    }

    @PluginMethod
    public void forgetPrinter(PluginCall call) {
        getPrefs().edit().remove(KEY_LAST_ADDR).remove(KEY_LAST_NAME).apply();
        call.resolve();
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

        boolean forcePicker = Boolean.TRUE.equals(call.getBoolean("forcePicker", false));

        // Reuse live connection immediately if already connected
        if (!forcePicker && isPrinterConnected()) {
            JSObject res = new JSObject();
            res.put("deviceName", connectedDeviceName);
            res.put("address", connectedDeviceAddress);
            res.put("mtu", negotiatedMtu);
            call.resolve(res);
            return;
        }

        if (!hasRequiredBlePermissions()) {
            String alias = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? "bleModern" : "bleLegacy";
            requestPermissionForAlias(alias, call, "blePermissionsCallback");
            return;
        }

        beginScanAndConnect(call, forcePicker);
    }

    @PermissionCallback
    private void blePermissionsCallback(PluginCall call) {
        if (hasRequiredBlePermissions()) {
            boolean forcePicker = Boolean.TRUE.equals(call.getBoolean("forcePicker", false));
            beginScanAndConnect(call, forcePicker);
        } else {
            call.reject("Bluetooth permission denied. Please allow Nearby Devices / Location permission in Android Settings.");
        }
    }

    private boolean isLikelyNiimbot(String name) {
        if (name == null) return false;
        String up = name.toUpperCase(Locale.ROOT).trim();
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
    private String resolveScanDeviceName(BluetoothDevice device, ScanResult result) {
        String name = null;
        if (result != null && result.getScanRecord() != null) {
            name = result.getScanRecord().getDeviceName();
        }
        if ((name == null || name.trim().isEmpty()) && device != null) {
            try {
                name = device.getName();
            } catch (SecurityException ignored) {}
        }
        if ((name == null || name.trim().isEmpty()) && result != null && result.getScanRecord() != null) {
            List<ParcelUuid> uuids = result.getScanRecord().getServiceUuids();
            if (uuids != null) {
                for (ParcelUuid pu : uuids) {
                    if (pu != null && pu.getUuid() != null && pu.getUuid().toString().toLowerCase(Locale.ROOT).startsWith(NIIMBOT_SERVICE_PREFIX)) {
                        return "Niimbot B1";
                    }
                }
            }
        }
        return name != null ? name.trim() : "";
    }

    @SuppressLint("MissingPermission")
    private void beginScanAndConnect(PluginCall call, boolean forcePicker) {
        closeGattInternal(false);
        pendingConnectCall = call;

        final BluetoothAdapter adapter = getBluetoothAdapter();
        final String savedAddr = forcePicker ? "" : getSavedPrinterAddress();

        // Only live BLE-scanned devices are collected (avoids Bluetooth Classic bonded MACs that cause status 133!)
        final Map<String, BluetoothDevice> discoveredDevices = new LinkedHashMap<>();
        final Map<String, String> discoveredNames = new LinkedHashMap<>();
        final Map<String, BluetoothDevice> niimbotCandidates = new LinkedHashMap<>();
        final AtomicBoolean connectionInitiated = new AtomicBoolean(false);
        final AtomicBoolean pickerOpened = new AtomicBoolean(false);

        final List<BluetoothDevice> orderedDevices = new ArrayList<>();
        final List<String> displayLabels = new ArrayList<>();
        final AtomicReference<ArrayAdapter<String>> listAdapterRef = new AtomicReference<>();

        Runnable refreshPickerList = () -> {
            ArrayAdapter<String> adapterRef = listAdapterRef.get();
            if (adapterRef == null) return;
            orderedDevices.clear();
            displayLabels.clear();

            for (Map.Entry<String, BluetoothDevice> entry : discoveredDevices.entrySet()) {
                String addr = entry.getKey();
                BluetoothDevice d = entry.getValue();
                String n = discoveredNames.get(addr);
                if (isLikelyNiimbot(n)) {
                    orderedDevices.add(d);
                    displayLabels.add("\uD83D\uDDA8\uFE0F " + n + "  (" + addr + ")");
                }
            }
            for (Map.Entry<String, BluetoothDevice> entry : discoveredDevices.entrySet()) {
                String addr = entry.getKey();
                BluetoothDevice d = entry.getValue();
                String n = discoveredNames.get(addr);
                if (!isLikelyNiimbot(n)) {
                    orderedDevices.add(d);
                    displayLabels.add((n != null && !n.isEmpty() ? n : "BLE Device") + "  (" + addr + ")");
                }
            }
            if (displayLabels.isEmpty()) {
                displayLabels.add("Scanning for Niimbot B1 (make sure printer is ON)...");
            }
            adapterRef.notifyDataSetChanged();
        };

        Runnable showPickerDialog = () -> {
            if (connectionInitiated.get() || pendingConnectCall == null) return;
            if (!pickerOpened.compareAndSet(false, true)) return;
            if (getActivity() == null || getActivity().isFinishing()) {
                stopScanInternal();
                rejectPendingConnect("Activity unavailable.");
                return;
            }

            ArrayAdapter<String> listAdapter = new ArrayAdapter<>(
                getActivity(),
                android.R.layout.simple_list_item_1,
                displayLabels
            );
            listAdapterRef.set(listAdapter);
            refreshPickerList.run();

            ListView listView = new ListView(getActivity());
            listView.setAdapter(listAdapter);
            listView.setOnItemClickListener((parent, view, which, id) -> {
                if (which < 0 || which >= orderedDevices.size()) return;
                BluetoothDevice selected = orderedDevices.get(which);
                String selName = discoveredNames.get(selected.getAddress());
                if (connectionInitiated.compareAndSet(false, true)) {
                    cancelScanTimers();
                    stopScanInternal();
                    dismissPickerDialog();
                    scheduleConnectToDevice(selected, selName, 1);
                }
            });

            AlertDialog.Builder builder = new AlertDialog.Builder(getActivity());
            builder.setTitle("Select Niimbot Printer (BLE)");
            builder.setView(listView);
            builder.setNegativeButton("Cancel", (dialog, which) -> {
                cancelScanTimers();
                stopScanInternal();
                rejectPendingConnect("Bluetooth selection cancelled.");
            });
            builder.setOnCancelListener(dialog -> {
                cancelScanTimers();
                stopScanInternal();
                rejectPendingConnect("Bluetooth selection cancelled.");
            });

            pickerDialog = builder.create();
            pickerDialog.show();
        };

        mainHandler.post(() -> {
            if (forcePicker) {
                showPickerDialog.run();
            }

            try {
                bleScanner = adapter.getBluetoothLeScanner();
                if (bleScanner == null) {
                    rejectPendingConnect("BLE scanner unavailable. Please toggle Bluetooth OFF/ON and try again.");
                    return;
                }

                activeScanCallback = new ScanCallback() {
                    @Override
                    public void onScanResult(int callbackType, ScanResult result) {
                        if (connectionInitiated.get() || pendingConnectCall == null) return;
                        BluetoothDevice device = result.getDevice();
                        if (device == null || device.getAddress() == null) return;
                        String addr = device.getAddress();
                        String name = resolveScanDeviceName(device, result);
                        if (name.isEmpty()) return;

                        boolean isNew = !discoveredDevices.containsKey(addr);
                        discoveredDevices.put(addr, device);
                        discoveredNames.put(addr, name);

                        if (isLikelyNiimbot(name)) {
                            niimbotCandidates.put(addr, device);

                            // 1. Instant auto-connect if this matches the last working printer
                            if (!forcePicker && !savedAddr.isEmpty() && addr.equalsIgnoreCase(savedAddr)) {
                                if (connectionInitiated.compareAndSet(false, true)) {
                                    Log.i(TAG, "Auto-connecting to remembered Niimbot printer: " + name + " (" + addr + ")");
                                    cancelScanTimers();
                                    stopScanInternal();
                                    dismissPickerDialog();
                                    scheduleConnectToDevice(device, name, 1);
                                    return;
                                }
                            }

                            // 2. Auto-connect to single nearby Niimbot printer after brief settle window
                            if (!forcePicker && pendingAutoConnectRunnable == null) {
                                pendingAutoConnectRunnable = () -> {
                                    pendingAutoConnectRunnable = null;
                                    if (connectionInitiated.get() || pendingConnectCall == null) return;
                                    if (niimbotCandidates.size() == 1) {
                                        Map.Entry<String, BluetoothDevice> only = niimbotCandidates.entrySet().iterator().next();
                                        String onlyAddr = only.getKey();
                                        BluetoothDevice onlyDev = only.getValue();
                                        String onlyName = discoveredNames.get(onlyAddr);
                                        if (connectionInitiated.compareAndSet(false, true)) {
                                            Log.i(TAG, "Auto-connecting to sole nearby Niimbot printer: " + onlyName + " (" + onlyAddr + ")");
                                            cancelScanTimers();
                                            stopScanInternal();
                                            dismissPickerDialog();
                                            scheduleConnectToDevice(onlyDev, onlyName, 1);
                                        }
                                    } else if (niimbotCandidates.size() > 1) {
                                        showPickerDialog.run();
                                    }
                                };
                                mainHandler.postDelayed(pendingAutoConnectRunnable, AUTO_CONNECT_SETTLE_MS);
                            }
                        }

                        if (isNew && pickerOpened.get()) {
                            mainHandler.post(refreshPickerList);
                        }
                    }

                    @Override
                    public void onScanFailed(int errorCode) {
                        Log.w(TAG, "BLE scan failed with errorCode=" + errorCode);
                        if (!connectionInitiated.get()) {
                            showPickerDialog.run();
                        }
                    }
                };

                ScanSettings settings = new ScanSettings.Builder()
                    .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                    .build();
                bleScanner.startScan(null, settings, activeScanCallback);

                // If auto-connect hasn't found a BLE Niimbot within 4s, try bonded Classic SPP printer first, else show picker
                if (!forcePicker) {
                    pendingPickerFallbackRunnable = () -> {
                        pendingPickerFallbackRunnable = null;
                        if (!connectionInitiated.get() && pendingConnectCall != null) {
                            BluetoothDevice bondedClassic = findBondedNiimbotClassic(adapter);
                            if (bondedClassic != null && connectionInitiated.compareAndSet(false, true)) {
                                Log.i(TAG, "No BLE Niimbot found in 4s -> falling back to paired Classic SPP: " + bondedClassic.getName());
                                cancelScanTimers();
                                stopScanInternal();
                                dismissPickerDialog();
                                connectViaClassicSpp(bondedClassic, bondedClassic.getName(), showPickerDialog);
                            } else {
                                showPickerDialog.run();
                            }
                        }
                    };
                    mainHandler.postDelayed(pendingPickerFallbackRunnable, AUTO_CONNECT_WINDOW_MS);
                }

                // Auto-stop scan after 15 seconds to save battery
                pendingScanStopRunnable = this::stopScanInternal;
                mainHandler.postDelayed(pendingScanStopRunnable, 15000L);
            } catch (Exception e) {
                Log.e(TAG, "Failed to start BLE scan", e);
                rejectPendingConnect("Failed to start Bluetooth scan: " + e.getMessage());
            }
        });
    }

    private void cancelScanTimers() {
        if (pendingAutoConnectRunnable != null) {
            mainHandler.removeCallbacks(pendingAutoConnectRunnable);
            pendingAutoConnectRunnable = null;
        }
        if (pendingPickerFallbackRunnable != null) {
            mainHandler.removeCallbacks(pendingPickerFallbackRunnable);
            pendingPickerFallbackRunnable = null;
        }
        if (pendingScanStopRunnable != null) {
            mainHandler.removeCallbacks(pendingScanStopRunnable);
            pendingScanStopRunnable = null;
        }
    }

    private void cancelConnectTimeout() {
        if (pendingTimeoutRunnable != null) {
            mainHandler.removeCallbacks(pendingTimeoutRunnable);
            pendingTimeoutRunnable = null;
        }
    }

    private void dismissPickerDialog() {
        mainHandler.post(() -> {
            if (pickerDialog != null && pickerDialog.isShowing()) {
                try {
                    pickerDialog.dismiss();
                } catch (Exception ignored) {}
            }
            pickerDialog = null;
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

    private void refreshDeviceCache(BluetoothGatt gatt) {
        if (gatt == null) return;
        try {
            Method refresh = gatt.getClass().getMethod("refresh");
            refresh.invoke(gatt);
            Log.i(TAG, "Refreshed Android GATT cache");
        } catch (Exception e) {
            Log.d(TAG, "GATT refresh not available: " + e.getMessage());
        }
    }

    @SuppressLint("MissingPermission")
    private void closeGattSilently(BluetoothGatt gatt, boolean refreshCache) {
        if (gatt == null) return;
        if (refreshCache) {
            refreshDeviceCache(gatt);
        }
        try {
            gatt.disconnect();
        } catch (Exception ignored) {}
        try {
            gatt.close();
        } catch (Exception ignored) {}
    }

    private void scheduleConnectToDevice(BluetoothDevice device, String deviceName, int attempt) {
        long delayMs = (attempt == 1) ? POST_STOP_SCAN_DELAY_MS : RETRY_BACKOFF_MS;
        mainHandler.postDelayed(() -> {
            if (pendingConnectCall == null) return;
            connectToDeviceAttempt(device, deviceName, attempt);
        }, delayMs);
    }

    @SuppressLint("MissingPermission")
    private void connectToDeviceAttempt(BluetoothDevice device, String deviceName, int attempt) {
        cancelConnectTimeout();
        if (bluetoothGatt != null) {
            closeGattSilently(bluetoothGatt, true);
            bluetoothGatt = null;
        }

        negotiatedMtu = 23;
        isGattConnected = false;
        rwCharacteristic = null;

        final String label = (deviceName != null && !deviceName.trim().isEmpty())
            ? deviceName.trim()
            : (device.getName() != null ? device.getName() : "Niimbot Printer");
        final AtomicBoolean attemptFinished = new AtomicBoolean(false);
        final AtomicBoolean servicesStarted = new AtomicBoolean(false);

        Log.i(TAG, "Connecting to " + label + " (" + device.getAddress() + ") - attempt " + attempt + "/" + MAX_CONNECT_ATTEMPTS);

        // Watchdog timer so an unresponsive GATT attempt retries cleanly
        pendingTimeoutRunnable = () -> {
            if (!attemptFinished.compareAndSet(false, true)) return;
            Log.w(TAG, "BLE connect timeout on attempt " + attempt);
            closeGattSilently(bluetoothGatt, true);
            bluetoothGatt = null;
            if (attempt < MAX_CONNECT_ATTEMPTS && pendingConnectCall != null) {
                scheduleConnectToDevice(device, label, attempt + 1);
            } else {
                rejectPendingConnect("Printer connection timed out. Make sure Niimbot B1 is ON, close the official NIIMBOT app, and try again.");
            }
        };
        mainHandler.postDelayed(pendingTimeoutRunnable, CONNECT_ATTEMPT_TIMEOUT_MS);

        BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
            @Override
            public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) {
                    Log.i(TAG, "Connected to GATT server: " + label);
                    // Samsung BLE stability: small delay before MTU / service discovery
                    mainHandler.postDelayed(() -> {
                        if (bluetoothGatt != gatt) return;
                        boolean mtuRequested = false;
                        try {
                            mtuRequested = gatt.requestMtu(247);
                        } catch (Exception e) {
                            Log.w(TAG, "requestMtu failed, discovering services directly", e);
                        }
                        if (!mtuRequested) {
                            if (servicesStarted.compareAndSet(false, true)) {
                                gatt.discoverServices();
                            }
                        } else {
                            // Fallback if onMtuChanged never fires on certain Android builds
                            mainHandler.postDelayed(() -> {
                                if (bluetoothGatt == gatt && !isGattConnected && servicesStarted.compareAndSet(false, true)) {
                                    Log.w(TAG, "onMtuChanged fallback -> calling discoverServices()");
                                    gatt.discoverServices();
                                }
                            }, 2000L);
                        }
                    }, 250L);
                    return;
                }

                if (newState == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
                    Log.w(TAG, "GATT state change: status=" + status + ", newState=" + newState + ", attempt=" + attempt);
                    boolean wasConnected = isGattConnected;

                    if (!wasConnected && pendingConnectCall != null) {
                        if (!attemptFinished.compareAndSet(false, true)) return;
                        cancelConnectTimeout();
                        closeGattSilently(gatt, true);
                        if (bluetoothGatt == gatt) {
                            bluetoothGatt = null;
                        }
                        if (attempt < MAX_CONNECT_ATTEMPTS) {
                            Log.i(TAG, "Retrying Niimbot BLE after status " + status + " (next attempt " + (attempt + 1) + ")");
                            scheduleConnectToDevice(device, label, attempt + 1);
                        } else {
                            BluetoothDevice bondedClassic = findBondedNiimbotClassic(getBluetoothAdapter());
                            if (bondedClassic != null) {
                                Log.i(TAG, "BLE failed after " + MAX_CONNECT_ATTEMPTS + " attempts -> falling back to Classic SPP: " + bondedClassic.getName());
                                connectViaClassicSpp(bondedClassic, bondedClassic.getName(), null);
                            } else {
                                rejectPendingConnect(
                                    "Failed to connect to Niimbot B1 (status " + status + " after " + MAX_CONNECT_ATTEMPTS + " attempts). "
                                    + "Please ensure Niimbot B1 is ON and close the official NIIMBOT app."
                                );
                            }
                        }
                        return;
                    }

                    // Disconnect after previously connected
                    closeGattInternal(false);
                    if (wasConnected) {
                        notifyListeners("bleDisconnect", new JSObject());
                    }
                }
            }

            @Override
            public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
                if (status == BluetoothGatt.GATT_SUCCESS && mtu > 23) {
                    negotiatedMtu = mtu;
                }
                Log.i(TAG, "Negotiated MTU=" + negotiatedMtu);
                if (servicesStarted.compareAndSet(false, true)) {
                    gatt.discoverServices();
                }
            }

            @Override
            public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    if (!attemptFinished.compareAndSet(false, true)) return;
                    cancelConnectTimeout();
                    closeGattSilently(gatt, true);
                    if (bluetoothGatt == gatt) bluetoothGatt = null;
                    if (attempt < MAX_CONNECT_ATTEMPTS && pendingConnectCall != null) {
                        scheduleConnectToDevice(device, label, attempt + 1);
                    } else {
                        rejectPendingConnect("Unable to discover printer services (status " + status + ").");
                    }
                    return;
                }

                BluetoothGattCharacteristic found = findNiimbotCharacteristic(gatt);
                if (found == null) {
                    if (!attemptFinished.compareAndSet(false, true)) return;
                    cancelConnectTimeout();
                    closeGattSilently(gatt, true);
                    if (bluetoothGatt == gatt) bluetoothGatt = null;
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
                        if (attemptFinished.compareAndSet(false, true)) {
                            cancelConnectTimeout();
                            completeConnectionSuccess(device, label);
                        }
                    }
                } else {
                    if (attemptFinished.compareAndSet(false, true)) {
                        cancelConnectTimeout();
                        completeConnectionSuccess(device, label);
                    }
                }
            }

            @Override
            public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor descriptor, int status) {
                if (CCCD_UUID.equals(descriptor.getUuid())) {
                    if (attemptFinished.compareAndSet(false, true)) {
                        cancelConnectTimeout();
                        completeConnectionSuccess(device, label);
                    }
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

        // Attempt 1 & 2 use TRANSPORT_LE; final attempt tries TRANSPORT_AUTO as fallback for dual-mode chips
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            int transport = (attempt < MAX_CONNECT_ATTEMPTS)
                ? BluetoothDevice.TRANSPORT_LE
                : BluetoothDevice.TRANSPORT_AUTO;
            bluetoothGatt = device.connectGatt(getContext(), false, gattCallback, transport);
        } else {
            bluetoothGatt = device.connectGatt(getContext(), false, gattCallback);
        }

        if (bluetoothGatt == null) {
            if (attemptFinished.compareAndSet(false, true)) {
                cancelConnectTimeout();
                if (attempt < MAX_CONNECT_ATTEMPTS) {
                    scheduleConnectToDevice(device, label, attempt + 1);
                } else {
                    rejectPendingConnect("Android Bluetooth stack refused GATT connection. Please toggle Bluetooth OFF/ON.");
                }
            }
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
    private void completeConnectionSuccess(BluetoothDevice device, String label) {
        isGattConnected = true;
        connectedDeviceName = (label != null && !label.isEmpty()) ? label : "Niimbot Printer";
        connectedDeviceAddress = device.getAddress() != null ? device.getAddress() : "";
        saveLastPrinter(connectedDeviceAddress, connectedDeviceName);

        PluginCall call = pendingConnectCall;
        pendingConnectCall = null;
        if (call != null) {
            JSObject res = new JSObject();
            res.put("deviceName", connectedDeviceName);
            res.put("address", connectedDeviceAddress);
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
        cancelScanTimers();
        cancelConnectTimeout();
        PluginCall call = pendingConnectCall;
        pendingConnectCall = null;
        if (call != null) {
            call.reject(message);
        }
    }

    private void connectViaClassicSpp(BluetoothDevice device, String deviceName, Runnable fallbackOnFail) {
        final String label = (deviceName != null && !deviceName.trim().isEmpty()) ? deviceName.trim() : "Niimbot Printer";
        writeExecutor.execute(() -> {
            BluetoothSocket sock = null;
            try {
                BluetoothAdapter adapter = getBluetoothAdapter();
                if (adapter != null && adapter.isDiscovering()) {
                    adapter.cancelDiscovery();
                }
                try {
                    sock = device.createRfcommSocketToServiceRecord(SPP_UUID);
                    sock.connect();
                } catch (Exception firstErr) {
                    Log.w(TAG, "Secure RFCOMM failed, trying insecure RFCOMM: " + firstErr.getMessage());
                    if (sock != null) {
                        try { sock.close(); } catch (Exception ignored) {}
                    }
                    sock = device.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
                    sock.connect();
                }

                sppSocket = sock;
                sppOutputStream = sock.getOutputStream();
                sppInputStream = sock.getInputStream();
                isSppConnected = true;
                connectedDeviceName = label;
                connectedDeviceAddress = device.getAddress() != null ? device.getAddress() : "";
                negotiatedMtu = 247;

                startSppReaderThread();

                mainHandler.post(() -> {
                    PluginCall call = pendingConnectCall;
                    pendingConnectCall = null;
                    if (call != null) {
                        JSObject res = new JSObject();
                        res.put("deviceName", connectedDeviceName);
                        res.put("address", connectedDeviceAddress);
                        res.put("mtu", negotiatedMtu);
                        res.put("transport", "classic_spp");
                        call.resolve(res);
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "Classic SPP connection failed: " + e.getMessage());
                if (sock != null) {
                    try { sock.close(); } catch (Exception ignored) {}
                }
                isSppConnected = false;
                sppSocket = null;
                sppOutputStream = null;
                sppInputStream = null;
                mainHandler.post(() -> {
                    if (fallbackOnFail != null) {
                        fallbackOnFail.run();
                    } else {
                        rejectPendingConnect("Could not connect to Niimbot B1 via BLE or Classic Bluetooth (" + e.getMessage() + "). Make sure printer is ON and not connected to another app.");
                    }
                });
            }
        });
    }

    private void startSppReaderThread() {
        sppReadThread = new Thread(() -> {
            byte[] buf = new byte[1024];
            try {
                while (isSppConnected && sppInputStream != null) {
                    int n = sppInputStream.read(buf);
                    if (n < 0) break;
                    if (n > 0) {
                        byte[] chunk = new byte[n];
                        System.arraycopy(buf, 0, chunk, 0, n);
                        emitIncomingBytes(chunk);
                    }
                }
            } catch (Exception e) {
                Log.i(TAG, "SPP reader stopped: " + e.getMessage());
            } finally {
                if (isSppConnected) {
                    isSppConnected = false;
                    notifyListeners("bleDisconnect", new JSObject());
                }
            }
        }, "NiimbotSppReader");
        sppReadThread.setDaemon(true);
        sppReadThread.start();
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void writeNoResponse(PluginCall call) {
        String b64 = call.getString("base64", "");
        if (!isPrinterConnected()) {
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

        if (isSppConnected && sppOutputStream != null) {
            writeExecutor.execute(() -> {
                try {
                    sppOutputStream.write(payload);
                    sppOutputStream.flush();
                    call.resolve();
                } catch (Exception e) {
                    isSppConnected = false;
                    notifyListeners("bleDisconnect", new JSObject());
                    call.reject("Bluetooth Classic write error: " + e.getMessage());
                }
            });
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
        cancelScanTimers();
        cancelConnectTimeout();
        stopScanInternal();
        dismissPickerDialog();
        boolean wasConnected = isGattConnected || isSppConnected;
        isGattConnected = false;
        isSppConnected = false;
        rwCharacteristic = null;
        if (sppReadThread != null) {
            try { sppReadThread.interrupt(); } catch (Exception ignored) {}
            sppReadThread = null;
        }
        if (sppInputStream != null) {
            try { sppInputStream.close(); } catch (Exception ignored) {}
            sppInputStream = null;
        }
        if (sppOutputStream != null) {
            try { sppOutputStream.close(); } catch (Exception ignored) {}
            sppOutputStream = null;
        }
        if (sppSocket != null) {
            try { sppSocket.close(); } catch (Exception ignored) {}
            sppSocket = null;
        }
        if (bluetoothGatt != null) {
            closeGattSilently(bluetoothGatt, false);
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
