package au.com.brumbys.pakenham.orders;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(
    name = "OrderAlarmNative",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class OrderAlarmPlugin extends Plugin {
    public static final String PREFS_NAME = "brumbys_alarm_prefs";
    public static final String KEY_DATES = "scheduled_dates";
    public static final String KEY_ENABLED = "alarm_enabled";
    public static final String KEY_SUMMARIES_JSON = "order_summaries_json";
    public static final String KEY_PENDING_DATE = "pending_alarm_date";
    public static final String KEY_PENDING_SLOT = "pending_alarm_slot";
    public static final String KEY_PENDING_LABEL = "pending_alarm_label";
    public static final int SNOOZE_REQ_CODE = 990011;

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(
                getContext(),
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (hasNotificationPermission()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermCallback");
    }

    @PermissionCallback
    private void notificationPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasNotificationPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void syncOrderDates(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        JSArray datesArr = call.getArray("dates");
        JSObject summariesObj = call.getObject("summaries");
        Set<String> dateSet = new HashSet<>();
        if (datesArr != null) {
            for (int i = 0; i < datesArr.length(); i++) {
                try {
                    String d = datesArr.getString(i);
                    if (d != null && d.matches("\\d{4}-\\d{2}-\\d{2}")) {
                        dateSet.add(d);
                    }
                } catch (JSONException ignored) {}
            }
        }

        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Set<String> oldDates = prefs.getStringSet(KEY_DATES, new HashSet<>());
        cancelAlarmsForDates(ctx, oldDates);

        SharedPreferences.Editor editor = prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putStringSet(KEY_DATES, dateSet);
        if (summariesObj != null) {
            editor.putString(KEY_SUMMARIES_JSON, summariesObj.toString());
        }
        editor.apply();

        int scheduledCount = 0;
        if (enabled) {
            scheduledCount = scheduleAlarmsForDates(ctx, dateSet);
        }

        JSObject ret = new JSObject();
        ret.put("scheduledCount", scheduledCount);
        ret.put("enabled", enabled);
        ret.put("notificationGranted", hasNotificationPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void stopAlarm(PluginCall call) {
        Context ctx = getContext();
        Intent stopIntent = new Intent(ctx, AlarmRingerService.class);
        stopIntent.setAction(AlarmRingerService.ACTION_STOP);
        ctx.startService(stopIntent);
        cancelSnoozeAlarm(ctx);
        clearPendingTrigger(ctx);
        call.resolve();
    }

    @PluginMethod
    public void testNativeAlarm(PluginCall call) {
        Context ctx = getContext();
        String dateISO = call.getString("dateISO", "");
        Intent svc = new Intent(ctx, AlarmRingerService.class);
        svc.setAction(AlarmRingerService.ACTION_START);
        svc.putExtra("dateISO", dateISO);
        svc.putExtra("slotId", "TEST");
        svc.putExtra("slotLabel", "Test Native Alarm (4:10 / 7:10 AM)");
        svc.putExtra("burstCount", 1);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(svc);
        } else {
            ctx.startService(svc);
        }
        call.resolve();
    }

    @PluginMethod
    public void getPendingAlarmTrigger(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String d = prefs.getString(KEY_PENDING_DATE, "");
        String slot = prefs.getString(KEY_PENDING_SLOT, "");
        String label = prefs.getString(KEY_PENDING_LABEL, "");
        JSObject ret = new JSObject();
        ret.put("hasPending", !d.isEmpty());
        ret.put("dateISO", d);
        ret.put("slotId", slot);
        ret.put("slotLabel", label);
        call.resolve(ret);
    }

    public static void clearPendingTrigger(Context ctx) {
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_PENDING_DATE)
            .remove(KEY_PENDING_SLOT)
            .remove(KEY_PENDING_LABEL)
            .apply();
    }

    public static void cancelSnoozeAlarm(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(ctx, AlarmReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(
            ctx,
            SNOOZE_REQ_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        am.cancel(pi);
    }

    public static void cancelAlarmsForDates(Context ctx, Set<String> dates) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null || dates == null) return;
        int[][] slots = {{4, 10}, {7, 10}};
        for (String dateISO : dates) {
            for (int[] s : slots) {
                int reqCode = makeRequestCode(dateISO, s[0], s[1]);
                Intent intent = new Intent(ctx, AlarmReceiver.class);
                PendingIntent pi = PendingIntent.getBroadcast(
                    ctx,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                am.cancel(pi);
            }
        }
    }

    public static int scheduleAlarmsForDates(Context ctx, Set<String> dates) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null || dates == null) return 0;

        long now = System.currentTimeMillis();
        int count = 0;
        int[][] slots = {{4, 10}, {7, 10}};
        String[] labels = {"04:10 AM (Bakers)", "07:10 AM (Front Counter)"};

        for (String dateISO : dates) {
            String[] parts = dateISO.split("-");
            if (parts.length != 3) continue;
            int y = Integer.parseInt(parts[0]);
            int m = Integer.parseInt(parts[1]) - 1;
            int d = Integer.parseInt(parts[2]);

            for (int idx = 0; idx < slots.length; idx++) {
                int hour = slots[idx][0];
                int min = slots[idx][1];
                Calendar cal = Calendar.getInstance();
                cal.set(y, m, d, hour, min, 0);
                cal.set(Calendar.MILLISECOND, 0);

                long triggerMs = cal.getTimeInMillis();
                if (triggerMs <= now) continue;

                String slotId = String.format("%02d:%02d", hour, min);
                int reqCode = makeRequestCode(dateISO, hour, min);

                Intent intent = new Intent(ctx, AlarmReceiver.class);
                intent.putExtra("dateISO", dateISO);
                intent.putExtra("slotId", slotId);
                intent.putExtra("slotLabel", labels[idx]);
                intent.putExtra("burstCount", 1);

                PendingIntent pi = PendingIntent.getBroadcast(
                    ctx,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );

                scheduleExactAlarmClock(ctx, am, triggerMs, pi);
                count++;
            }
        }
        return count;
    }

    public static void scheduleExactAlarmClock(Context ctx, AlarmManager am, long triggerMs, PendingIntent operation) {
        Intent showIntent = new Intent(ctx, MainActivity.class);
        PendingIntent showPi = PendingIntent.getActivity(
            ctx,
            0,
            showIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        try {
            AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(triggerMs, showPi);
            am.setAlarmClock(info, operation);
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, operation);
        }
    }

    private static int makeRequestCode(String dateISO, int hour, int min) {
        return Math.abs((dateISO + "_" + hour + "_" + min).hashCode() % 1000000);
    }
}
