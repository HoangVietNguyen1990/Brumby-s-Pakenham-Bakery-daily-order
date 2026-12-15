package au.com.brumbys.pakenham.orders;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.util.Calendar;
import java.util.Locale;

public class AlarmRingerService extends Service {
    public static final String ACTION_START = "au.com.brumbys.ALARM_START";
    public static final String ACTION_STOP = "au.com.brumbys.ALARM_STOP";
    private static final String CHANNEL_ID = "brumbys_daily_alarm_channel";
    private static final int NOTIF_ID = 410710;

    private static final long BURST_MS = 45_000L;         // Ring for 45 seconds
    private static final long SNOOZE_MS = 10 * 60 * 1000L; // Pause 10 minutes then ring again

    private Ringtone ringtone;
    private Vibrator vibrator;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable stopBurstRunnable;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            stopAlarmAndCleanup();
            OrderAlarmPlugin.cancelSnoozeAlarm(this);
            OrderAlarmPlugin.clearPendingTrigger(this);
            stopSelf();
            return START_NOT_STICKY;
        }

        String dateISO = intent.getStringExtra("dateISO");
        String slotId = intent.getStringExtra("slotId");
        String slotLabel = intent.getStringExtra("slotLabel");
        int burstCount = intent.getIntExtra("burstCount", 1);

        createNotificationChannel();
        Notification notif = buildFullScreenNotification(dateISO, slotId, slotLabel, burstCount);
        startForeground(NOTIF_ID, notif);

        // Launch MainActivity directly over lock screen to display today's orders
        Intent launch = new Intent(this, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        launch.putExtra("fromAlarm", true);
        launch.putExtra("dateISO", dateISO);
        launch.putExtra("slotId", slotId);
        launch.putExtra("slotLabel", slotLabel);
        try {
            startActivity(launch);
        } catch (Exception ignored) {}

        startRinging();

        // After 45s burst without user stopping -> pause 10 min and schedule next burst
        if (stopBurstRunnable != null) handler.removeCallbacks(stopBurstRunnable);
        stopBurstRunnable = () -> {
            stopAlarmAndCleanup();
            schedule10MinRepeat(dateISO, slotId, slotLabel, burstCount + 1);
            stopSelf();
        };
        handler.postDelayed(stopBurstRunnable, BURST_MS);

        return START_NOT_STICKY;
    }

    private void startRinging() {
        stopAlarmAndCleanup();
        try {
            Uri alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmUri == null) {
                alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            ringtone = RingtoneManager.getRingtone(getApplicationContext(), alarmUri);
            if (ringtone != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    ringtone.setAudioAttributes(
                        new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    );
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    ringtone.setLooping(true);
                }
                ringtone.play();
            }
        } catch (Exception ignored) {}

        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = {0, 600, 300, 600, 300, 800, 500};
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private void stopAlarmAndCleanup() {
        if (stopBurstRunnable != null) {
            handler.removeCallbacks(stopBurstRunnable);
            stopBurstRunnable = null;
        }
        try {
            if (ringtone != null && ringtone.isPlaying()) ringtone.stop();
        } catch (Exception ignored) {}
        ringtone = null;
        try {
            if (vibrator != null) vibrator.cancel();
        } catch (Exception ignored) {}
    }

    private void schedule10MinRepeat(String dateISO, String slotId, String slotLabel, int nextBurst) {
        AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        Intent repeatIntent = new Intent(this, AlarmReceiver.class);
        repeatIntent.putExtra("dateISO", dateISO);
        repeatIntent.putExtra("slotId", slotId);
        repeatIntent.putExtra("slotLabel", slotLabel);
        repeatIntent.putExtra("burstCount", nextBurst);

        PendingIntent pi = PendingIntent.getBroadcast(
            this,
            OrderAlarmPlugin.SNOOZE_REQ_CODE,
            repeatIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        OrderAlarmPlugin.scheduleExactAlarmClock(this, am, System.currentTimeMillis() + SNOOZE_MS, pi);
    }

    private String getNextDayISO(String dateISO) {
        if (dateISO == null || !dateISO.matches("\\d{4}-\\d{2}-\\d{2}")) return "";
        try {
            String[] p = dateISO.split("-");
            Calendar c = Calendar.getInstance();
            c.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2]), 12, 0, 0);
            c.add(Calendar.DAY_OF_MONTH, 1);
            return String.format(
                Locale.US,
                "%04d-%02d-%02d",
                c.get(Calendar.YEAR),
                c.get(Calendar.MONTH) + 1,
                c.get(Calendar.DAY_OF_MONTH)
            );
        } catch (Exception e) {
            return "";
        }
    }

    private Notification buildFullScreenNotification(String dateISO, String slotId, String slotLabel, int burstCount) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        openIntent.putExtra("fromAlarm", true);
        openIntent.putExtra("dateISO", dateISO);
        openIntent.putExtra("slotId", slotId);
        openIntent.putExtra("slotLabel", slotLabel);
        PendingIntent fullScreenPi = PendingIntent.getActivity(
            this, 1001, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, AlarmRingerService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
            this, 1002, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String todaySummary = "";
        String tomorrowSummary = "";
        String tomorrowISO = getNextDayISO(dateISO);
        try {
            SharedPreferences prefs = getSharedPreferences(OrderAlarmPlugin.PREFS_NAME, Context.MODE_PRIVATE);
            String jsonStr = prefs.getString(OrderAlarmPlugin.KEY_SUMMARIES_JSON, "{}");
            JSONObject map = new JSONObject(jsonStr);
            if (dateISO != null && map.has(dateISO)) {
                todaySummary = map.optString(dateISO, "");
            }
            if (!tomorrowISO.isEmpty() && map.has(tomorrowISO)) {
                tomorrowSummary = map.optString(tomorrowISO, "");
            }
        } catch (Exception ignored) {}

        String title = "Brumby's Orders Alarm (" + (slotLabel != null ? slotLabel : "Daily") + ")";
        String shortText = !todaySummary.isEmpty()
            ? "Today: " + todaySummary
            : "Burst #" + burstCount + " — Tap to view today's & tomorrow's orders.";

        StringBuilder bigText = new StringBuilder();
        if (!todaySummary.isEmpty()) {
            bigText.append("TODAY (").append(dateISO).append("): ").append(todaySummary);
        } else {
            bigText.append("TODAY (").append(dateISO != null ? dateISO : "Today").append("): Tap to check orders");
        }
        if (!tomorrowSummary.isEmpty()) {
            bigText.append("\nTOMORROW (").append(tomorrowISO).append("): ").append(tomorrowSummary);
        }
        bigText.append("\n(Burst #").append(burstCount).append(" — Tap to open orders or Stop Alarm)");

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(shortText)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(bigText.toString()))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setFullScreenIntent(fullScreenPi, true)
            .setContentIntent(fullScreenPi)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "STOP ALARM", stopPi)
            .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Brumby's Daily Order Alarms",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("Exact 4:10 AM and 7:10 AM daily bakery order alarms");
            ch.setSound(null, null); // Sound is managed directly on USAGE_ALARM stream
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Override
    public void onDestroy() {
        stopAlarmAndCleanup();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
