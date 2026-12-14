package au.com.brumbys.pakenham.orders;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;

import java.util.HashSet;
import java.util.Set;

public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;

        // Re-schedule all saved order alarms after device reboot
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            SharedPreferences prefs = context.getSharedPreferences(
                OrderAlarmPlugin.PREFS_NAME, Context.MODE_PRIVATE
            );
            boolean enabled = prefs.getBoolean(OrderAlarmPlugin.KEY_ENABLED, true);
            if (enabled) {
                Set<String> dates = prefs.getStringSet(OrderAlarmPlugin.KEY_DATES, new HashSet<>());
                OrderAlarmPlugin.scheduleAlarmsForDates(context, dates);
            }
            return;
        }

        // Acquire brief wake lock so Android doesn't sleep before ForegroundService starts
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            PowerManager.WakeLock wl = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "brumbys:alarm_receiver"
            );
            wl.acquire(10_000L);
        }

        String dateISO = intent.getStringExtra("dateISO");
        String slotId = intent.getStringExtra("slotId");
        String slotLabel = intent.getStringExtra("slotLabel");
        int burstCount = intent.getIntExtra("burstCount", 1);

        // Save pending trigger so MainActivity opens directly to the Daily Alarm overlay
        context.getSharedPreferences(OrderAlarmPlugin.PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(OrderAlarmPlugin.KEY_PENDING_DATE, dateISO != null ? dateISO : "")
            .putString(OrderAlarmPlugin.KEY_PENDING_SLOT, slotId != null ? slotId : "")
            .putString(OrderAlarmPlugin.KEY_PENDING_LABEL, slotLabel != null ? slotLabel : "Daily Order Alarm")
            .apply();

        Intent svc = new Intent(context, AlarmRingerService.class);
        svc.setAction(AlarmRingerService.ACTION_START);
        svc.putExtra("dateISO", dateISO);
        svc.putExtra("slotId", slotId);
        svc.putExtra("slotLabel", slotLabel);
        svc.putExtra("burstCount", burstCount);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(svc);
        } else {
            context.startService(svc);
        }
    }
}
